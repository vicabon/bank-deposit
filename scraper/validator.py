"""Strict schema, TWD-only, and live-only validator for all data/*.json datasets."""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
DATA_DIR = ROOT_DIR / "data"

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from diff_engine import (  # noqa: E402
    detect_quota_full,
    detect_terminated,
    is_past_deadline,
    promo_status_text,
)

TZ_TW = timezone(timedelta(hours=8))
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
VALID_TIERS = {"A1", "A2", "B", "C"}
VALID_LIVE_PROMO_STATUS = {"active", "upcoming", "near_full"}
VALID_ARCHIVED_PROMO_STATUS = {"ended", "full", "terminated"}
VALID_PAYOUT = {"monthly", "maturity", "both", "unknown"}
FORBIDDEN_FX_TERMS = (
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
    "外幣定存",
)


def _check_date(val: Any, label: str, errors: list[str]) -> None:
    if val is not None and (not isinstance(val, str) or not ISO_DATE_RE.match(val)):
        errors.append(f"{label}: invalid ISO date {val!r}")


def _check_rate(val: Any, label: str, errors: list[str]) -> None:
    if val is None:
        return
    if not isinstance(val, (int, float)) or not (0 < float(val) <= 15.0):
        errors.append(f"{label}: rate out of bounds {val!r}")


def validate_all(data_dir: Path = DATA_DIR, now_tw: datetime | None = None) -> list[str]:
    """Validate all datasets under data_dir including hard live-only invariant."""
    errors: list[str] = []
    ref_tw = (now_tw.astimezone(TZ_TW) if now_tw.tzinfo else now_tw.replace(tzinfo=TZ_TW)) if now_tw else datetime.now(TZ_TW)
    today_str = ref_tw.strftime("%Y-%m-%d")

    required_files = [
        "macro_rates.json",
        "banks.json",
        "board_rates.json",
        "promo_deposits.json",
        "archived_promos.json",
        "fingerprints.json",
        "changelog.json",
        "health.json",
    ]
    for fname in required_files:
        if not (data_dir / fname).exists():
            errors.append(f"Missing required dataset: {fname}")
    if errors:
        return errors

    banks_doc = json.loads((data_dir / "banks.json").read_text(encoding="utf-8"))
    board_doc = json.loads((data_dir / "board_rates.json").read_text(encoding="utf-8"))
    promo_doc = json.loads((data_dir / "promo_deposits.json").read_text(encoding="utf-8"))
    archived_doc = json.loads((data_dir / "archived_promos.json").read_text(encoding="utf-8"))
    macro_doc = json.loads((data_dir / "macro_rates.json").read_text(encoding="utf-8"))

    # 1. Macro rates check
    if macro_doc.get("currency") != "TWD":
        errors.append("macro_rates.json currency must be TWD")
    _check_rate(macro_doc.get("current", {}).get("discount_rate_pct"), "macro.discount_rate_pct", errors)

    # 2. Banks check (exact 37 unique)
    banks = banks_doc.get("banks", [])
    if len(banks) != 37:
        errors.append(f"Expected 37 banks in banks.json, found {len(banks)}")
    banks_by_id: dict[str, dict[str, Any]] = {}
    for b in banks:
        bid = b.get("bank_id")
        if not bid or bid in banks_by_id:
            errors.append(f"Duplicate or missing bank_id: {bid!r}")
        banks_by_id[str(bid)] = b
        if b.get("tier") not in VALID_TIERS:
            errors.append(f"{bid}: invalid tier {b.get('tier')!r}")

    # 3. Board rates check (exact 37 matching entries)
    rates = board_doc.get("rates", [])
    if len(rates) != 37:
        errors.append(f"Expected 37 entries in board_rates.json, found {len(rates)}")
    rate_bank_ids: set[str] = set()
    for entry in rates:
        bid = entry.get("bank_id")
        if bid not in banks_by_id:
            errors.append(f"board_rates.json unknown bank_id: {bid!r}")
        if bid in rate_bank_ids:
            errors.append(f"board_rates.json duplicate bank_id: {bid!r}")
        rate_bank_ids.add(str(bid))
        _check_date(entry.get("effective_date"), f"board[{bid}].effective_date", errors)
        for group_name in ("time_deposit", "savings_deposit"):
            grp = entry.get(group_name, {})
            for term, pair in grp.items():
                if pair is None:
                    continue
                _check_rate(pair.get("fixed"), f"board[{bid}].{group_name}.{term}.fixed", errors)
                _check_rate(pair.get("floating"), f"board[{bid}].{group_name}.{term}.floating", errors)
        large = entry.get("large_deposit_1y", {})
        _check_rate(large.get("time_fixed"), f"board[{bid}].large_deposit_1y.time_fixed", errors)
        _check_rate(large.get("savings_fixed"), f"board[{bid}].large_deposit_1y.savings_fixed", errors)
        for sp in large.get("special_high_tiers", []):
            _check_rate(sp.get("rate"), f"board[{bid}].special_high_tiers.rate", errors)

    missing_in_board = set(banks_by_id) - rate_bank_ids
    if missing_in_board:
        errors.append(f"board_rates.json missing banks: {sorted(missing_in_board)}")

    # 4. Live Promo deposits check (pure TWD + HARD live-only invariant)
    if promo_doc.get("currency") != "TWD":
        errors.append("promo_deposits.json currency must be TWD")
    promo_ids: set[str] = set()
    for p in promo_doc.get("promos", []):
        pid = p.get("id")
        if not pid or pid in promo_ids:
            errors.append(f"Duplicate or missing promo id: {pid!r}")
        promo_ids.add(str(pid))
        bid = str(p.get("bank_id") or "")
        if bid not in banks_by_id:
            errors.append(f"promo[{pid}]: unknown bank_id {bid!r}")
        else:
            retail_status = banks_by_id[bid].get("retail_status")
            if retail_status == "exited_retail" or (
                retail_status == "merging_2027_01_01" and today_str >= "2027-01-01"
            ):
                errors.append(f"promo[{pid}]: bank {bid} is exited/merged ({retail_status}) as of {today_str}")

        # HARD RULE 1: status must be live
        status = p.get("status")
        if status not in VALID_LIVE_PROMO_STATUS:
            errors.append(f"promo[{pid}]: non-live status {status!r} forbidden in promo_deposits.json")

        # HARD RULE 2: must not be past deadline
        end_date = p.get("end_date")
        cutoff_time = p.get("cutoff_time")
        if is_past_deadline(end_date, cutoff_time, ref_tw):
            errors.append(f"promo[{pid}]: expired past deadline {end_date} {cutoff_time or '23:59'} (now {today_str})")

        # HARD RULE 3: own descriptive text must not declare exhausted/terminated
        own_text = promo_status_text(p)
        full_kw = detect_quota_full(own_text)
        if full_kw:
            errors.append(f"promo[{pid}]: live promo contains quota-full marker {full_kw!r}")
        term_kw = detect_terminated(own_text)
        if term_kw:
            errors.append(f"promo[{pid}]: live promo contains terminated/ended marker {term_kw!r}")

        if p.get("interest_payout") not in VALID_PAYOUT:
            errors.append(f"promo[{pid}]: invalid interest_payout {p.get('interest_payout')!r}")
        _check_rate(p.get("headline_rate_pct"), f"promo[{pid}].headline_rate_pct", errors)
        _check_date(p.get("start_date"), f"promo[{pid}].start_date", errors)
        _check_date(end_date, f"promo[{pid}].end_date", errors)
        _check_date(p.get("verified_at"), f"promo[{pid}].verified_at", errors)

        haystack = json.dumps(p, ensure_ascii=False)
        for fx in FORBIDDEN_FX_TERMS:
            if fx in haystack:
                errors.append(f"promo[{pid}]: forbidden foreign-currency marker detected ({fx!r})")

        for i, tier in enumerate(p.get("rate_tiers", [])):
            _check_rate(tier.get("rate_pct"), f"promo[{pid}].rate_tiers[{i}].rate_pct", errors)

    # 5. Archived promos check (pure TWD, valid references & statuses)
    if archived_doc.get("currency") != "TWD":
        errors.append("archived_promos.json currency must be TWD")
    archived_ids: set[str] = set()
    for p in archived_doc.get("archived", []):
        pid = p.get("id")
        if not pid or pid in archived_ids:
            errors.append(f"archived duplicate or missing promo id: {pid!r}")
        archived_ids.add(str(pid))
        if pid in promo_ids:
            errors.append(f"promo[{pid}]: appears in both promo_deposits.json and archived_promos.json")
        if p.get("status") not in VALID_ARCHIVED_PROMO_STATUS:
            errors.append(f"archived[{pid}]: invalid archived status {p.get('status')!r}")
        _check_date(p.get("archived_at"), f"archived[{pid}].archived_at", errors)
        haystack = json.dumps(p, ensure_ascii=False)
        for fx in FORBIDDEN_FX_TERMS:
            if fx in haystack:
                errors.append(f"archived[{pid}]: forbidden foreign-currency marker detected ({fx!r})")

    return errors


def main() -> int:
    errors = validate_all(DATA_DIR)
    if errors:
        print(f"VALIDATION FAILED ({len(errors)} error(s)):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    banks_count = len(json.loads((DATA_DIR / "banks.json").read_text(encoding="utf-8"))["banks"])
    live_count = len(json.loads((DATA_DIR / "promo_deposits.json").read_text(encoding="utf-8"))["promos"])
    arch_count = len(json.loads((DATA_DIR / "archived_promos.json").read_text(encoding="utf-8"))["archived"])
    print(
        f"VALIDATION PASSED: {banks_count} banks, {banks_count} board rates, "
        f"{live_count} LIVE TWD promos (0 expired/terminated/full), {arch_count} archived (0 FX leaks)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
