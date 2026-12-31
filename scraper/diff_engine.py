"""Track 2: 0-token live-only enforcement, negative-aware closure detectors, hashing & rule parser."""

from __future__ import annotations

import hashlib
import html
import re
from datetime import datetime, timedelta, timezone
from typing import Any

TZ_TW = timezone(timedelta(hours=8))

# Disclaimer phrases that must NOT trigger quota-full / terminated false positives
QUOTA_DISCLAIMER_PATTERN = re.compile(
    r"(尚未額滿|未額滿|額滿即止|額滿為止|額滿提前截止|額滿提前結束|若額滿|如額滿|逼近額滿|接近額滿|額滿前)",
    re.IGNORECASE,
)

TERMINATED_DISCLAIMER_PATTERN = re.compile(
    r"(保留[^。\n]{0,12}(?:提前終止|提前結束|停止受理)[^。\n]{0,8}(?:之權利|權利)?|"
    r"得(?:隨時|依)?[^。\n]{0,8}(?:提前終止|提前結束|停止受理)|"
    r"(?:若|如|倘)[^。\n]{0,12}額滿[^。\n]{0,8}(?:提前終止|提前結束|停止受理))",
    re.IGNORECASE,
)

# Confirmed exhaustion only (after stripping disclaimers)
QUOTA_FULL_PATTERNS = re.compile(
    r"((?<!未)(?<!尚未)已額滿|名額已滿|總額度已滿|額度已滿|已提前額滿|額滿並停止受理|本活動額滿|額滿截止|總額已滿)",
    re.IGNORECASE,
)

# Confirmed closure / termination only (after stripping disclaimers)
TERMINATED_PATTERNS = re.compile(
    r"(已提前結束|已提前終止|提前終止受理|已停止受理|停止受理申辦|已停辦|本活動已截止|專案已截止|活動已結束|已結束受理|官網已標示截止)",
    re.IGNORECASE,
)

RATE_TERM_PATTERN = re.compile(
    r"(?P<term>\d{1,2})\s*(?:個月|M|月)[^0-9%]{0,20}(?P<rate>[1-6]\.\d{1,3})\s*%",
    re.IGNORECASE,
)

END_DATE_PATTERN = re.compile(
    r"(?P<year>202[6-9])[年/\-.](?P<month>\d{1,2})[月/\-.](?P<day>\d{1,2})"
)

FOREIGN_CURRENCY_MARKERS = (
    "USD",
    "JPY",
    "EUR",
    "CNY",
    "AUD",
    "GBP",
    "HKD",
    "美元",
    "美金",
    "日圓",
    "歐元",
    "人民幣",
    "澳幣",
)


def clean_html_to_text(raw_html: str) -> str:
    """Strip scripts, styles, and tags using stdlib only (no external dependency required)."""
    text = re.sub(r"(?is)<(script|style|noscript|svg).*?>.*?</\1>", " ", raw_html)
    text = re.sub(r"(?s)<[^>]+>", "\n", text)
    text = html.unescape(text)
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def detect_quota_full(text: str) -> str | None:
    """0-token negative-aware quota-full detector: returns matched keyword or None."""
    if not text:
        return None
    scrubbed = QUOTA_DISCLAIMER_PATTERN.sub(" ", text)
    match = QUOTA_FULL_PATTERNS.search(scrubbed)
    return match.group(1) if match else None


def detect_terminated(text: str) -> str | None:
    """0-token negative-aware termination/closure detector: returns matched keyword or None."""
    if not text:
        return None
    scrubbed = TERMINATED_DISCLAIMER_PATTERN.sub(" ", text)
    match = TERMINATED_PATTERNS.search(scrubbed)
    return match.group(1) if match else None


def is_past_deadline(end_date: str | None, cutoff_time: str | None, now_tw: datetime) -> bool:
    """Return True if Taiwan time (UTC+8) has passed end_date + cutoff_time (default 23:59)."""
    if not end_date:
        return False
    ref = now_tw.astimezone(TZ_TW) if now_tw.tzinfo else now_tw.replace(tzinfo=TZ_TW)
    hhmm = (cutoff_time or "23:59").strip()
    if not re.match(r"^\d{2}:\d{2}$", hhmm):
        hhmm = "23:59"
    try:
        year, month, day = (int(x) for x in end_date.split("-"))
        hour, minute = (int(x) for x in hhmm.split(":"))
        deadline = datetime(year, month, day, hour, minute, 59, tzinfo=TZ_TW)
    except ValueError:
        return False
    return ref > deadline


def promo_status_text(promo: dict[str, Any]) -> str:
    """Collect the promo's own descriptive text fields for closure/exhaustion checks."""
    parts = [
        str(promo.get("name") or ""),
        str((promo.get("limits") or {}).get("quota_note") or ""),
        str((promo.get("eligibility") or {}).get("summary") or ""),
    ]
    for tier in promo.get("rate_tiers") or []:
        if isinstance(tier, dict):
            parts.append(str(tier.get("tier_condition") or ""))
    return "\n".join(parts)


def enforce_live_promos(
    promos: list[dict[str, Any]],
    banks_by_id: dict[str, dict[str, Any]],
    now_tw: datetime,
    archived_promos: list[dict[str, Any]] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    """Enforce that promo_deposits.json contains strictly live promos (未截止、未終止、未額滿).

    Moves expired, terminated, quota-full, or merged-bank promos into archived_promos
    and promotes upcoming promos once start_date <= today_str.
    """
    ref_tw = now_tw.astimezone(TZ_TW) if now_tw.tzinfo else now_tw.replace(tzinfo=TZ_TW)
    today_str = ref_tw.strftime("%Y-%m-%d")

    live: list[dict[str, Any]] = []
    archived_map: dict[str, dict[str, Any]] = {
        str(item["id"]): item for item in (archived_promos or []) if item.get("id")
    }
    changes: list[str] = []

    def archive_item(promo: dict[str, Any], new_status: str, reason: str, detail: str) -> None:
        pid = str(promo.get("id") or "unknown")
        prev_status = promo.get("status")
        entry = dict(promo)
        entry["status"] = new_status
        entry["archived_at"] = today_str
        entry["archive_reason"] = reason
        archived_map[pid] = entry
        changes.append(f"{pid}: {prev_status} -> archived({reason}; {detail})")

    for promo in promos:
        pid = str(promo.get("id") or "unknown")
        bid = str(promo.get("bank_id") or "")
        bank = banks_by_id.get(bid, {})
        status = str(promo.get("status") or "")
        start_date = promo.get("start_date")
        end_date = promo.get("end_date")
        cutoff_time = promo.get("cutoff_time")
        retail_status = bank.get("retail_status")

        # 1. Bank exited retail or merged on/after 2027-01-01
        if retail_status == "exited_retail" or (
            retail_status == "merging_2027_01_01" and today_str >= "2027-01-01"
        ):
            archive_item(promo, "ended", "bank_merged", f"bank={bid} {retail_status}")
            continue

        # 2. Explicit closed statuses
        if status == "full":
            archive_item(promo, "full", "quota_full", "status=full")
            continue
        if status in {"ended", "terminated"}:
            reason = "terminated" if status == "terminated" or detect_terminated(promo_status_text(promo)) else "expired"
            archive_item(promo, "ended", reason, f"status={status}")
            continue

        # 3. Exact Taiwan deadline check (end_date + cutoff_time)
        if is_past_deadline(end_date, cutoff_time, ref_tw):
            dl_label = f"{end_date} {cutoff_time or '23:59'}"
            archive_item(promo, "ended", "expired", f"deadline {dl_label}")
            continue

        # 4. Internal text checks for confirmed exhaustion / termination
        own_text = promo_status_text(promo)
        full_kw = detect_quota_full(own_text)
        if full_kw:
            archive_item(promo, "full", "quota_full", f"keyword={full_kw}")
            continue
        term_kw = detect_terminated(own_text)
        if term_kw:
            archive_item(promo, "ended", "terminated", f"keyword={term_kw}")
            continue

        # 5. Live promo — promote upcoming once start_date arrives
        if status == "upcoming" and start_date and start_date <= today_str:
            promo["status"] = "active"
            changes.append(f"{pid}: upcoming -> active (launched {start_date})")

        live.append(promo)

    # Sort archived newest first by archived_at then end_date
    archived_list = sorted(
        archived_map.values(),
        key=lambda x: (str(x.get("archived_at") or ""), str(x.get("end_date") or "")),
        reverse=True,
    )
    return live, archived_list, changes


def sweep_expired_promos(
    promos: list[dict[str, Any]], today_str: str
) -> tuple[list[dict[str, Any]], list[str]]:
    """Backward-compatible date sweep helper using enforce_live_promos."""
    now_tw = datetime.strptime(f"{today_str} 12:00", "%Y-%m-%d %H:%M").replace(tzinfo=TZ_TW)
    live, archived, changes = enforce_live_promos(promos, {}, now_tw, archived_promos=[])
    # Preserve callers expecting in-place status list of same length
    archived_by_id = {str(p["id"]): p for p in archived if p.get("id")}
    merged: list[dict[str, Any]] = []
    live_by_id = {str(p["id"]): p for p in live if p.get("id")}
    for orig in promos:
        pid = str(orig.get("id"))
        if pid in live_by_id:
            merged.append(live_by_id[pid])
        elif pid in archived_by_id:
            merged.append(archived_by_id[pid])
        else:
            merged.append(orig)
    return merged, changes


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
    """0-token deterministic rule parser extracting TWD rate/term candidates & closure flags."""
    cleaned = clean_html_to_text(raw_text) if "<" in raw_text else raw_text
    quota_flag = detect_quota_full(cleaned)
    terminated_flag = detect_terminated(cleaned)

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
        "terminated_keyword": terminated_flag,
        "rate_candidates": candidates[:10],
        "date_mentions": sorted(set(end_dates))[:10],
    }
