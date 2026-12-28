"""Strict schema and TWD-only validator for all data/*.json datasets."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
VALID_TIERS = {"A1", "A2", "B", "C"}
VALID_PROMO_STATUS = {"active", "upcoming", "near_full", "full", "ended"}
VALID_PAYOUT = {"monthly", "maturity", "both", "unknown"}
FORBIDDEN_FX_TERMS = ("USD", "JPY", "EUR", "CNY", "AUD", "GBP", "HKD", "美元", "美金", "日圓", "歐元", "人民幣", "澳幣", "外幣定存")


def _check_date(val: Any, label: str, errors: list[str]) -> None:
    if val is not None and (not isinstance(val, str) or not ISO_DATE_RE.match(val)):
        errors.append(f"{label}: invalid ISO date {val!r}")


def _check_rate(val: Any, label: str, errors: list[str]) -> None:
    if val is None:
        return
    if not isinstance(val, (int, float)) or not (0 < float(val) <= 15.0):
        errors.append(f"{label}: rate out of bounds {val!r}")


def validate_all(data_dir: Path = DATA_DIR) -> list[str]:
    """Validate all 7 JSON files under data_dir. Returns list of error messages."""
    errors: list[str] = []
    required_files = [
        "macro_rates.json",
        "banks.json",
        "board_rates.json",
        "promo_deposits.json",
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
    macro_doc = json.loads((data_dir / "macro_rates.json").read_text(encoding="utf-8"))

    # 1. Macro rates check
    if macro_doc.get("currency") != "TWD":
        errors.append("macro_rates.json currency must be TWD")
    _check_rate(macro_doc.get("current", {}).get("discount_rate_pct"), "macro.discount_rate_pct", errors)

    # 2. Banks check (exact 37 unique)
    banks = banks_doc.get("banks", [])
    if len(banks) != 37:
        errors.append(f"Expected 37 banks in banks.json, found {len(banks)}")
    bank_ids: set[str] = set()
    for b in banks:
        bid = b.get("bank_id")
        if not bid or bid in bank_ids:
            errors.append(f"Duplicate or missing bank_id: {bid!r}")
        bank_ids.add(str(bid))
        if b.get("tier") not in VALID_TIERS:
            errors.append(f"{bid}: invalid tier {b.get('tier')!r}")

    # 3. Board rates check (exact 37 matching entries)
    rates = board_doc.get("rates", [])
    if len(rates) != 37:
        errors.append(f"Expected 37 entries in board_rates.json, found {len(rates)}")
    rate_bank_ids: set[str] = set()
    for entry in rates:
        bid = entry.get("bank_id")
        if bid not in bank_ids:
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

    missing_in_board = bank_ids - rate_bank_ids
    if missing_in_board:
        errors.append(f"board_rates.json missing banks: {sorted(missing_in_board)}")

    # 4. Promo deposits check (pure TWD, valid references & bounds)
    if promo_doc.get("currency") != "TWD":
        errors.append("promo_deposits.json currency must be TWD")
    promo_ids: set[str] = set()
    for p in promo_doc.get("promos", []):
        pid = p.get("id")
        if not pid or pid in promo_ids:
            errors.append(f"Duplicate or missing promo id: {pid!r}")
        promo_ids.add(str(pid))
        bid = p.get("bank_id")
        if bid not in bank_ids:
            errors.append(f"promo[{pid}]: unknown bank_id {bid!r}")
        if p.get("status") not in VALID_PROMO_STATUS:
            errors.append(f"promo[{pid}]: invalid status {p.get('status')!r}")
        if p.get("interest_payout") not in VALID_PAYOUT:
            errors.append(f"promo[{pid}]: invalid interest_payout {p.get('interest_payout')!r}")
        _check_rate(p.get("headline_rate_pct"), f"promo[{pid}].headline_rate_pct", errors)
        _check_date(p.get("start_date"), f"promo[{pid}].start_date", errors)
        _check_date(p.get("end_date"), f"promo[{pid}].end_date", errors)
        _check_date(p.get("verified_at"), f"promo[{pid}].verified_at", errors)

        # Ensure zero foreign-currency leaks
        haystack = json.dumps(p, ensure_ascii=False)
        for fx in FORBIDDEN_FX_TERMS:
            if fx in haystack:
                errors.append(f"promo[{pid}]: forbidden foreign-currency marker detected ({fx!r})")

        for i, tier in enumerate(p.get("rate_tiers", [])):
            _check_rate(tier.get("rate_pct"), f"promo[{pid}].rate_tiers[{i}].rate_pct", errors)

    return errors


def main() -> int:
    errors = validate_all(DATA_DIR)
    if errors:
        print(f"VALIDATION FAILED ({len(errors)} error(s)):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    banks_count = len(json.loads((DATA_DIR / "banks.json").read_text(encoding="utf-8"))["banks"])
    promos_count = len(json.loads((DATA_DIR / "promo_deposits.json").read_text(encoding="utf-8"))["promos"])
    print(f"VALIDATION PASSED: {banks_count} banks, {banks_count} board rates, {promos_count} TWD promos (0 FX leaks).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
