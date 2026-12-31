"""CLI entrypoint for the dual-track zero-token-first TWD deposit updater.

Guarantees on EVERY automatic and manual update that data/promo_deposits.json
contains strictly live promos (未截止、未終止、未限額額滿), moving closed
promos into data/archived_promos.json and enforcing hard checks via validator.py.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
DATA_DIR = ROOT_DIR / "data"
OUT_DIR = SCRIPT_DIR / "out"

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from cbc_opendata import sync_board_rates_from_cbc  # noqa: E402
from diff_engine import (  # noqa: E402
    clean_html_to_text,
    compute_page_hash,
    enforce_live_promos,
    parse_deterministic_promos,
)
from llm_client import analyze_micro_diff  # noqa: E402
from validator import validate_all  # noqa: E402

TZ_TW = timezone(timedelta(hours=8))


def load_json(name: str) -> dict[str, Any]:
    return json.loads((DATA_DIR / name).read_text(encoding="utf-8"))


def save_json(name: str, payload: dict[str, Any]) -> None:
    (DATA_DIR / name).write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def load_archived_promos() -> dict[str, Any]:
    path = DATA_DIR / "archived_promos.json"
    if not path.exists():
        return {"currency": "TWD", "updated_at": datetime.now(TZ_TW).strftime("%Y-%m-%d"), "archived": []}
    return json.loads(path.read_text(encoding="utf-8"))


def save_archived_promos(payload: dict[str, Any]) -> None:
    save_json("archived_promos.json", payload)


def fetch_page_conditional(url: str, etag: str | None = None, timeout: int = 12) -> tuple[int, str, str | None]:
    """Fetch public HTML with ETag conditional request. Never bypasses WAF/CAPTCHA."""
    headers = {
        "User-Agent": "tw-bank-deposit-zero-token/1.0 (+https://github.com/vicabon/bank-deposit)",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    }
    if etag:
        headers["If-None-Match"] = etag
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            charset = resp.headers.get_content_charset() or "utf-8"
            body = resp.read().decode(charset, errors="replace")
            return resp.status, body, resp.headers.get("ETag")
    except urllib.error.HTTPError as exc:
        if exc.code == 304:
            return 304, "", etag
        return exc.code, "", etag


def append_changelog(today_str: str, scope: str, tokens_used: int, summary: str) -> None:
    changelog = load_json("changelog.json")
    changelog.setdefault("entries", []).insert(
        0,
        {
            "date": today_str,
            "scope": scope,
            "tokens_used": tokens_used,
            "summary": summary,
        },
    )
    changelog["entries"] = changelog["entries"][:100]
    save_json("changelog.json", changelog)


def apply_live_only_gate(banks_by_id: dict[str, dict[str, Any]], now_tw: datetime, scope_label: str) -> list[str]:
    """Run enforce_live_promos unconditionally and persist live + archived datasets if changed."""
    today_str = now_tw.astimezone(TZ_TW).strftime("%Y-%m-%d")
    promo_doc = load_json("promo_deposits.json")
    archived_doc = load_archived_promos()

    live, archived, changes = enforce_live_promos(
        promo_doc.get("promos", []),
        banks_by_id,
        now_tw,
        archived_promos=archived_doc.get("archived", []),
    )
    if changes or not (DATA_DIR / "archived_promos.json").exists():
        promo_doc["promos"] = live
        promo_doc["verified_at"] = today_str
        save_json("promo_deposits.json", promo_doc)

        archived_doc["currency"] = "TWD"
        archived_doc["updated_at"] = today_str
        archived_doc["archived"] = archived
        save_archived_promos(archived_doc)

        if changes:
            append_changelog(today_str, scope_label, 0, "；".join(changes))
    return changes


def mark_promo_closed(
    promo_id: str,
    target_status: str,
    reason: str,
    banks_by_id: dict[str, dict[str, Any]],
    now_tw: datetime,
) -> str:
    """Instant 0-token IssueOps helper to mark a promo as full or ended/terminated and archive it."""
    today_str = now_tw.astimezone(TZ_TW).strftime("%Y-%m-%d")
    promo_doc = load_json("promo_deposits.json")
    found = False
    label_zh = "已額滿" if target_status == "full" else "已截止／終止"

    for promo in promo_doc.get("promos", []):
        if promo.get("id") == promo_id:
            promo["status"] = target_status
            promo["verified_at"] = today_str
            promo.setdefault("limits", {})["quota_note"] = f"{label_zh}（{today_str} IssueOps 標記）"
            found = True
            break

    if not found:
        return f"ERROR: promo_id '{promo_id}' not found in live promo_deposits.json."

    save_json("promo_deposits.json", promo_doc)
    apply_live_only_gate(banks_by_id, now_tw, f"issueops_{reason}")
    errors = validate_all(DATA_DIR, now_tw=now_tw)
    if errors:
        return "ERROR: post-archive validation failed: " + "; ".join(errors)
    return f"Archived '{promo_id}' as {target_status} ({reason}) on {today_str} (0 tokens)."


def _match_promos_for_closure(
    bank_promos: list[dict[str, Any]],
    plain_text: str,
    keyword: str | None,
) -> list[dict[str, Any]]:
    """Identify which promo(s) of a bank match a detected closure/quota-full keyword."""
    if len(bank_promos) == 1:
        return bank_promos
    if not keyword:
        return []
    # Check local window around each occurrence of keyword for promo name/term markers
    matched: list[dict[str, Any]] = []
    idx = 0
    windows: list[str] = []
    while True:
        pos = plain_text.find(keyword, idx)
        if pos == -1:
            break
        windows.append(plain_text[max(0, pos - 120) : pos + 120])
        idx = pos + len(keyword)
    if not windows:
        return []
    for promo in bank_promos:
        pname = str(promo.get("name") or "")
        # Build concise unique tokens from promo name
        tokens = [t for t in (pname[:6], f"{promo.get('headline_rate_pct'):.2f}%") if t]
        if any(any(tok in win for tok in tokens) for win in windows):
            matched.append(promo)
    return matched


def run_promo_scan(
    target_banks: list[dict[str, Any]],
    banks_by_id: dict[str, dict[str, Any]],
    llm_mode: str,
    now_tw: datetime,
) -> tuple[list[str], list[str], int]:
    """Scan bank promo pages using 0-token ETag, SHA-256 hash, closure breakers & optional Micro-Diff."""
    today_str = now_tw.astimezone(TZ_TW).strftime("%Y-%m-%d")
    fingerprints = load_json("fingerprints.json")
    fp_banks = fingerprints.setdefault("banks", {})
    health = load_json("health.json")
    health_banks = health.setdefault("banks", {})
    promo_doc = load_json("promo_deposits.json")

    notes: list[str] = []
    pending_issues: list[str] = []
    tokens_used = 0
    mutated_promos = False

    for bank in target_banks:
        bid = bank["bank_id"]
        url = bank.get("promo_url") or bank.get("board_rate_url")
        if not url:
            continue
        fp = fp_banks.setdefault(
            bid,
            {"board_etag": None, "board_hash": None, "promo_etag": None, "promo_hash": None, "last_checked": today_str},
        )
        hb = health_banks.setdefault(
            bid,
            {"status": "ok", "tier": bank["tier"], "last_checked": today_str, "zero_token_runs": 0, "llm_tokens_used": 0, "note": ""},
        )
        hb["last_checked"] = today_str
        hb["zero_token_runs"] = int(hb.get("zero_token_runs", 0)) + 1
        fp["last_checked"] = today_str

        try:
            code, body, new_etag = fetch_page_conditional(url, fp.get("promo_etag"))
        except Exception as exc:  # noqa: BLE001
            hb["status"] = "fetch_error"
            hb["note"] = f"Fetch error: {exc}"
            notes.append(f"[{bid}] fetch error ({exc})")
            continue

        if code == 304:
            notes.append(f"[{bid}] 304 Not Modified (0 tokens)")
            continue
        if code in (403, 429):
            hb["status"] = "blocked_manual_required"
            hb["note"] = f"HTTP {code} (WAF/rate-limit); manual review required."
            notes.append(f"[{bid}] HTTP {code} -> blocked_manual_required")
            continue
        if code >= 400 or not body:
            hb["status"] = "fetch_error"
            hb["note"] = f"HTTP {code}"
            notes.append(f"[{bid}] HTTP {code}")
            continue

        new_hash = compute_page_hash(body)
        old_hash = fp.get("promo_hash")
        fp["promo_etag"] = new_etag

        if old_hash == new_hash and llm_mode != "force_reparse":
            notes.append(f"[{bid}] SHA-256 unchanged (0 tokens)")
            continue

        fp["promo_hash"] = new_hash
        parsed = parse_deterministic_promos(bid, body)
        plain_text = clean_html_to_text(body)
        bank_live_promos = [p for p in promo_doc.get("promos", []) if p.get("bank_id") == bid]

        full_kw = parsed.get("quota_full_keyword")
        term_kw = parsed.get("terminated_keyword")
        closure_triggered_by_llm = False

        # Optional Micro-Diff LLM (only if changed and not deterministic_only)
        if old_hash is not None and llm_mode != "deterministic_only":
            snippet = "\n".join(
                [
                    f"偵測利率候選：{parsed['rate_candidates']}",
                    f"偵測日期：{parsed['date_mentions']}",
                    f"額滿關鍵字：{full_kw}",
                    f"終止關鍵字：{term_kw}",
                ]
            )
            ai_res, provider, used = analyze_micro_diff(bid, snippet)
            tokens_used += used
            hb["llm_tokens_used"] = int(hb.get("llm_tokens_used", 0)) + used
            if ai_res is None:
                pending_issues.append(
                    f"### [{bank['short_name']} (`{bid}`)] 頁面內容異動待人工核對（Zero-API-Key）\n"
                    f"- 來源：{url}\n"
                    f"- 候選資訊：`{snippet}`"
                )
            else:
                notes.append(f"[{bid}] Micro-Diff via {provider} (~{used} tokens)")
                if ai_res.get("quota_full") is True:
                    full_kw = full_kw or "LLM:quota_full"
                    closure_triggered_by_llm = True
                if ai_res.get("terminated") is True or ai_res.get("ended") is True:
                    term_kw = term_kw or "LLM:terminated"
                    closure_triggered_by_llm = True

        # Auto-archive confirmed quota-full / terminated promos
        if full_kw or term_kw:
            target_status = "full" if full_kw else "ended"
            kw_used = full_kw or term_kw
            matched = (
                bank_live_promos
                if closure_triggered_by_llm and len(bank_live_promos) == 1
                else _match_promos_for_closure(bank_live_promos, plain_text, kw_used)
            )
            if matched:
                for p in matched:
                    p["status"] = target_status
                    p["verified_at"] = today_str
                    p.setdefault("limits", {})["quota_note"] = f"偵測到「{kw_used}」自動封存（{today_str}）"
                mutated_promos = True
                ids_str = ", ".join(str(p.get("id")) for p in matched)
                notes.append(f"[{bid}] auto-archived [{ids_str}] ({target_status}; {kw_used})")
            if len(bank_live_promos) > len(matched):
                cmd = "/mark-full" if target_status == "full" else "/mark-ended"
                pending_issues.append(
                    f"### [{bank['short_name']} (`{bid}`)] 偵測到「{kw_used}」（該行有多檔專案，請核對）\n"
                    f"- 來源：{url}\n"
                    f"- 若確認受影響，請留言 `{cmd} <promo_id>`"
                )
                notes.append(f"[{bid}] closure keyword '{kw_used}' flagged for manual check")

        hb["status"] = "ok"

    if mutated_promos:
        save_json("promo_deposits.json", promo_doc)
        apply_live_only_gate(banks_by_id, now_tw, "auto_closure_archive")

    fingerprints["updated_at"] = today_str
    health["updated_at"] = today_str
    health["zero_token_runs"] = int(health.get("zero_token_runs", 0)) + 1
    health["total_llm_tokens_used"] = int(health.get("total_llm_tokens_used", 0)) + tokens_used
    save_json("fingerprints.json", fingerprints)
    save_json("health.json", health)
    return notes, pending_issues, tokens_used


def main() -> int:
    parser = argparse.ArgumentParser(description="Taiwan 37-Bank TWD Time Deposit Updater")
    parser.add_argument(
        "--scope",
        default="expiry_sweep",
        choices=[
            "board_rates",
            "expiry_sweep",
            "tier_a1",
            "tier_a2",
            "tier_b_scan",
            "single_bank",
            "all_active",
            "validate_only",
        ],
    )
    parser.add_argument("--bank", default="", help="Bank ID when --scope=single_bank")
    parser.add_argument(
        "--llm-mode",
        default="auto_free",
        choices=["auto_free", "deterministic_only", "force_reparse"],
    )
    parser.add_argument("--mark-full", default="", help="0-token quick mark promo_id as full & archive")
    parser.add_argument("--mark-ended", default="", help="0-token quick mark promo_id as ended/terminated & archive")
    args = parser.parse_args()

    now_tw = datetime.now(TZ_TW)
    today_str = now_tw.strftime("%Y-%m-%d")
    summary_lines: list[str] = [f"Run date: {today_str} {now_tw.strftime('%H:%M')} UTC+8 | scope={args.scope} | llm_mode={args.llm_mode}"]

    banks = load_json("banks.json")["banks"]
    banks_by_id = {str(b["bank_id"]): b for b in banks}

    if args.mark_full:
        msg = mark_promo_closed(args.mark_full.strip(), "full", "quota_full", banks_by_id, now_tw)
        print(msg)
        return 0 if not msg.startswith("ERROR:") else 1

    if args.mark_ended:
        msg = mark_promo_closed(args.mark_ended.strip(), "ended", "terminated", banks_by_id, now_tw)
        print(msg)
        return 0 if not msg.startswith("ERROR:") else 1

    if args.scope == "validate_only":
        errors = validate_all(DATA_DIR, now_tw=now_tw)
        if errors:
            for e in errors:
                print(f"ERROR: {e}", file=sys.stderr)
            return 1
        print(f"Validation passed ({today_str}, 0 tokens): all promos verified live.")
        return 0

    total_tokens = 0
    pending_issues: list[str] = []

    # Stage 0 (MANDATORY on EVERY scope): enforce live-only promos (未截止、未終止、未額滿)
    gate_changes = apply_live_only_gate(banks_by_id, now_tw, "live_only_sweep")
    if gate_changes:
        summary_lines.append("Live-only gate changes: " + "; ".join(gate_changes))
    else:
        summary_lines.append("Live-only gate: all promos confirmed open/unexpired/not-full (0 tokens).")

    # Track 1: Central Bank OpenData board rates (permanent 0 tokens)
    if args.scope in {"board_rates", "all_active"}:
        board_doc = load_json("board_rates.json")
        board_doc, cbc_report = sync_board_rates_from_cbc(board_doc)
        if cbc_report["status"] == "updated":
            save_json("board_rates.json", board_doc)
            append_changelog(today_str, "board_rates", 0, cbc_report["message"])
        summary_lines.append(f"Track 1 CBC board rates: {cbc_report['status']} — {cbc_report['message']}")

    # Track 2: Targeted promo page scanning
    targets: list[dict[str, Any]] = []
    if args.scope == "tier_a1":
        targets = [b for b in banks if b["tier"] == "A1"]
    elif args.scope == "tier_a2":
        targets = [b for b in banks if b["tier"] == "A2"]
    elif args.scope == "tier_b_scan":
        targets = [b for b in banks if b["tier"] == "B"]
    elif args.scope == "all_active":
        targets = [b for b in banks if b["tier"] in {"A1", "A2", "B"}]
    elif args.scope == "single_bank":
        targets = [b for b in banks if b["bank_id"] == args.bank.strip()]
        if not targets:
            print(f"ERROR: unknown bank_id '{args.bank}'", file=sys.stderr)
            return 1

    if targets:
        notes, issues, used = run_promo_scan(targets, banks_by_id, args.llm_mode, now_tw)
        total_tokens += used
        pending_issues.extend(issues)
        summary_lines.extend(notes)

    if pending_issues:
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        issue_md = (
            f"## 台灣 37 家銀行台幣定存異動待核對 ({today_str})\n\n"
            + "\n\n".join(pending_issues)
            + "\n"
        )
        (OUT_DIR / "pending_diff_issue.md").write_text(issue_md, encoding="utf-8")
        summary_lines.append(f"Wrote {len(pending_issues)} Zero-API-Key IssueOps item(s).")

    # Hard invariant check before returning success
    errors = validate_all(DATA_DIR, now_tw=now_tw)
    if errors:
        print("POST-UPDATE VALIDATION FAILED:", file=sys.stderr)
        for e in errors:
            print(f"  - {e}", file=sys.stderr)
        return 1

    summary_lines.append(f"Total LLM tokens used: {total_tokens}")
    print("\n".join(summary_lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
