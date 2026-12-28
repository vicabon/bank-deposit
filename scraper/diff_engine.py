"""Track 2: 0-token expiry sweep, quota-full circuit breaker, section hashing & rule parser."""

from __future__ import annotations

import hashlib
import html
import re
from typing import Any

QUOTA_FULL_PATTERNS = re.compile(
    r"(額滿|已額滿|提前結束|提前終止|停止受理|本活動已截止|名額已滿|總額度已滿)",
    re.IGNORECASE,
)

RATE_TERM_PATTERN = re.compile(
    r"(?P<term>\d{1,2})\s*(?:個月|M|月)[^0-9%]{0,20}(?P<rate>[1-6]\.\d{1,3})\s*%",
    re.IGNORECASE,
)

END_DATE_PATTERN = re.compile(
    r"(?P<year>202[6-9])[年/\-.](?P<month>\d{1,2})[月/\-.](?P<day>\d{1,2})"
)

FOREIGN_CURRENCY_MARKERS = ("USD", "JPY", "EUR", "CNY", "AUD", "GBP", "HKD", "美元", "美金", "日圓", "歐元", "人民幣", "澳幣")


def clean_html_to_text(raw_html: str) -> str:
    """Strip scripts, styles, and tags using stdlib only (no external dependency required)."""
    text = re.sub(r"(?is)<(script|style|noscript|svg).*?>.*?</\1>", " ", raw_html)
    text = re.sub(r"(?s)<[^>]+>", "\n", text)
    text = html.unescape(text)
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def detect_quota_full(text: str) -> str | None:
    """0-token circuit breaker: returns matched quota-full keyword or None."""
    match = QUOTA_FULL_PATTERNS.search(text or "")
    return match.group(1) if match else None


def sweep_expired_promos(
    promos: list[dict[str, Any]], today_str: str
) -> tuple[list[dict[str, Any]], list[str]]:
    """0-token daily status sweep based purely on start_date / end_date vs today_str (YYYY-MM-DD)."""
    changes: list[str] = []
    for promo in promos:
        status = promo.get("status")
        start_date = promo.get("start_date")
        end_date = promo.get("end_date")
        pid = promo.get("id", "unknown")

        if end_date and end_date < today_str and status in {"active", "near_full", "upcoming"}:
            promo["status"] = "ended"
            changes.append(f"{pid}: {status} -> ended (expired {end_date})")
        elif start_date and start_date <= today_str and status == "upcoming":
            promo["status"] = "active"
            changes.append(f"{pid}: upcoming -> active (launched {start_date})")
    return promos, changes


def compute_section_hashes(raw_text: str, chunk_size: int = 350) -> list[dict[str, str]]:
    """Split cleaned text into logical blocks and hash each with SHA-256."""
    cleaned = clean_html_to_text(raw_text) if "<" in raw_text else raw_text
    lines = [line.strip() for line in cleaned.splitlines() if line.strip()]
    sections: list[dict[str, str]] = []
    buf: list[str] = []
    buf_len = 0

    for line in lines:
        if buf and buf_len + len(line) > chunk_size:
            block = "\n".join(buf)
            sections.append(
                {
                    "hash": hashlib.sha256(block.encode("utf-8")).hexdigest()[:16],
                    "text": block,
                }
            )
            buf = [line]
            buf_len = len(line)
        else:
            buf.append(line)
            buf_len += len(line)

    if buf:
        block = "\n".join(buf)
        sections.append(
            {
                "hash": hashlib.sha256(block.encode("utf-8")).hexdigest()[:16],
                "text": block,
            }
        )
    return sections


def compute_page_hash(raw_text: str) -> str:
    """Compute a stable SHA-256 fingerprint for normalized page text."""
    cleaned = clean_html_to_text(raw_text) if "<" in raw_text else raw_text
    return hashlib.sha256(cleaned.encode("utf-8")).hexdigest()


def extract_micro_diff(old_sections: list[dict[str, str]], new_text: str, max_chars: int = 800) -> str:
    """Return ONLY changed text sections (<= max_chars) to minimize LLM tokens."""
    old_hashes = {s["hash"] for s in old_sections}
    new_sections = compute_section_hashes(new_text)
    changed = [s["text"] for s in new_sections if s["hash"] not in old_hashes]
    snippet = "\n---\n".join(changed)
    return snippet[:max_chars]


def parse_deterministic_promos(bank_id: str, raw_text: str) -> dict[str, Any]:
    """0-token deterministic rule parser extracting TWD rate/term candidates & quota flags."""
    cleaned = clean_html_to_text(raw_text) if "<" in raw_text else raw_text
    quota_flag = detect_quota_full(cleaned)

    twd_lines = [
        line
        for line in cleaned.splitlines()
        if not any(fx in line.upper() for fx in FOREIGN_CURRENCY_MARKERS)
    ]
    twd_text = "\n".join(twd_lines)

    candidates: list[dict[str, Any]] = []
    for match in RATE_TERM_PATTERN.finditer(twd_text):
        term = int(match.group("term"))
        rate = float(match.group("rate"))
        if 1 <= term <= 60 and 0.5 <= rate <= 8.0:
            candidates.append({"term_months": term, "rate_pct": rate})

    end_dates: list[str] = []
    for m in END_DATE_PATTERN.finditer(twd_text):
        end_dates.append(f"{int(m.group('year')):04d}-{int(m.group('month')):02d}-{int(m.group('day')):02d}")

    return {
        "bank_id": bank_id,
        "quota_full_keyword": quota_flag,
        "rate_candidates": candidates[:10],
        "date_mentions": sorted(set(end_dates))[:10],
    }
