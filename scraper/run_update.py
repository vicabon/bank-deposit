"""CLI entrypoint for the dual-track zero-token-first TWD deposit updater."""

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
    compute_page_hash,
    detect_quota_full,
    parse_deterministic_promos,
    sweep_expired_promos,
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


def fetch_page_conditional(url: str, etag: str | None = None, timeout: int = 12) -> tuple[int, str, str | None]:
    """Fetch public HTML with ETag conditional request. Never bypasses WAF/CAPTCHA."""
    headers = {
        "User-Agent": "tw-bank-deposit-zero-token/1.0 (+https://github.com/vicabon/bank-deposite)",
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


def mark_promo_full(promo_id: str, today_str: str) -> str:
    """Instant 0-token IssueOps helper to mark a promo as quota-full."""
    promo_doc = load_json("promo_deposits.json")
    found = False
    for promo in promo_doc.get("promos", []):
        if promo.get("id") == promo_id:
            promo["status"] = "full"
            promo["verified_at"] = today_str
            promo.setdefault("limits", {})["quota_note"] = f"已額滿（{today_str} IssueOps 標記）"
            found = True
            break
    if not found:
        return f"ERROR: promo_id '{promo_id}' not found."
    promo_doc["verified_at"] = today_str
    save_json("promo_deposits.json", promo_doc)

    changelog = load_json("changelog.json")
    changelog.setdefault("entries", []).insert(
        0,
        {
            "date": today_str,
            "scope": "issueops_mark_full",
            "tokens_used": 0,
            "summary": f"IssueOps 標記專案 {promo_id} 為已額滿（full）。",
        },
    )
    changelog["entries"] = changelog["entries"][:100]
    save_json("changelog.json", changelog)
    return f"Marked '{promo_id}' as full on {today_str} (0 tokens)."


def run_promo_scan(
    target_banks: list[dict[str, Any]],
    llm_mode: str,
    today_str: str,
) -> tuple[list[str], list[str], int]:
    """Scan bank promo pages using 0-token ETag, SHA-256 hash, quota breaker & optional Micro-Diff."""
    fingerprints = load_json("fingerprints.json")
    fp_banks = fingerprints.setdefault("banks", {})
    health = load_json("health.json")
    health_banks = health.setdefault("banks", {})
    promo_doc = load_json("promo_deposits.json")

    notes: list[str] = []
    pending_issues: list[str] = []
    tokens_used = 0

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

        # 0-token quota-full alert
        if parsed["quota_full_keyword"]:
            kw = parsed["quota_full_keyword"]
            pending_issues.append(
                f"### [{bank['short_name']} (`{bid}`)] 偵測到額滿/截止關鍵字：`{kw}`\n"
                f"- 來源：{url}\n"
                f"- 建議確認後於此 Issue 留言 `/mark-full <promo_id>`"
            )
            notes.append(f"[{bid}] quota-full keyword '{kw}' detected (0 tokens)")

        # Optional Micro-Diff LLM (only if changed and not deterministic_only)
        if old_hash is not None and llm_mode != "deterministic_only":
            snippet = "\n".join(
                [
                    f"偵測利率候選：{parsed['rate_candidates']}",
                    f"偵測日期：{parsed['date_mentions']}",
                    f"額滿關鍵字：{parsed['quota_full_keyword']}",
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

        hb["status"] = "ok"
        _ = promo_doc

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
    parser.add_argument("--mark-full", default="", help="0-token quick mark promo_id as full")
    args = parser.parse_args()

    today_str = datetime.now(TZ_TW).strftime("%Y-%m-%d")
    summary_lines: list[str] = [f"Run date: {today_str} | scope={args.scope} | llm_mode={args.llm_mode}"]

    if args.mark_full:
        msg = mark_promo_full(args.mark_full.strip(), today_str)
        print(msg)
        return 0 if not msg.startswith("ERROR:") else 1

    if args.scope == "validate_only":
        errors = validate_all(DATA_DIR)
        if errors:
            for e in errors:
                print(f"ERROR: {e}", file=sys.stderr)
            return 1
        print(f"Validation passed ({today_str}, 0 tokens).")
        return 0

    banks = load_json("banks.json")["banks"]
    total_tokens = 0
    pending_issues: list[str] = []

    # Stage 0: always run 0-token expiry sweep on promo updates
    if args.scope in {"expiry_sweep", "tier_a1", "tier_a2", "all_active", "single_bank"}:
        promo_doc = load_json("promo_deposits.json")
        promos, sweep_changes = sweep_expired_promos(promo_doc["promos"], today_str)
        if sweep_changes:
            promo_doc["promos"] = promos
            promo_doc["verified_at"] = today_str
            save_json("promo_deposits.json", promo_doc)
            changelog = load_json("changelog.json")
            changelog.setdefault("entries", []).insert(
                0,
                {
                    "date": today_str,
                    "scope": "expiry_sweep",
                    "tokens_used": 0,
                    "summary": "；".join(sweep_changes),
                },
            )
            changelog["entries"] = changelog["entries"][:100]
            save_json("changelog.json", changelog)
            summary_lines.append("Expiry sweep changes: " + "; ".join(sweep_changes))
        else:
            summary_lines.append("Expiry sweep: no status changes (0 tokens).")

    # Track 1: Central Bank OpenData board rates (permanent 0 tokens)
    if args.scope in {"board_rates", "all_active"}:
        board_doc = load_json("board_rates.json")
        board_doc, cbc_report = sync_board_rates_from_cbc(board_doc)
        if cbc_report["status"] == "updated":
            save_json("board_rates.json", board_doc)
            changelog = load_json("changelog.json")
            changelog.setdefault("entries", []).insert(
                0,
                {
                    "date": today_str,
                    "scope": "board_rates",
                    "tokens_used": 0,
                    "summary": cbc_report["message"],
                },
            )
            changelog["entries"] = changelog["entries"][:100]
            save_json("changelog.json", changelog)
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
        notes, issues, used = run_promo_scan(targets, args.llm_mode, today_str)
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

    errors = validate_all(DATA_DIR)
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
