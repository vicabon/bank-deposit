"""Unit tests for the zero-token TWD deposit update pipeline."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

SCRAPER_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = SCRAPER_DIR.parent
if str(SCRAPER_DIR) not in sys.path:
    sys.path.insert(0, str(SCRAPER_DIR))

from diff_engine import (  # noqa: E402
    compute_section_hashes,
    detect_quota_full,
    extract_micro_diff,
    parse_deterministic_promos,
    sweep_expired_promos,
)
from validator import validate_all  # noqa: E402


class DepositPipelineTests(unittest.TestCase):
    def test_seed_data_valid_and_pure_twd(self) -> None:
        errors = validate_all(ROOT_DIR / "data")
        self.assertEqual(errors, [], f"Seed validation errors: {errors}")

    def test_sweep_expired_and_upcoming_promos(self) -> None:
        promos = [
            {"id": "p1", "status": "active", "start_date": "2026-12-01", "end_date": "2026-12-27"},
            {"id": "p2", "status": "upcoming", "start_date": "2026-12-28", "end_date": "2027-03-31"},
            {"id": "p3", "status": "active", "start_date": "2026-12-01", "end_date": "2026-12-31"},
        ]
        updated, changes = sweep_expired_promos(promos, "2026-12-28")
        self.assertEqual(updated[0]["status"], "ended")
        self.assertEqual(updated[1]["status"], "active")
        self.assertEqual(updated[2]["status"], "active")
        self.assertEqual(len(changes), 2)

    def test_quota_full_circuit_breaker(self) -> None:
        self.assertIsNotNone(detect_quota_full("本專案總額度已額滿，提前結束。"))
        self.assertIsNotNone(detect_quota_full("注意：活動提前終止，停止受理"))
        self.assertIsNone(detect_quota_full("總額 520 億元，目前開放承作中"))

    def test_isolated_section_micro_diff(self) -> None:
        old_text = "樂天 18 個月 2.60%\n\n" + ("條款說明A" * 60) + "\n\n總額 40 億元"
        new_text = "樂天 18 個月 2.75%\n\n" + ("條款說明A" * 60) + "\n\n總額 40 億元"
        old_sections = compute_section_hashes(old_text)
        diff = extract_micro_diff(old_sections, new_text)
        self.assertIn("2.75%", diff)
        self.assertLessEqual(len(diff), 800)

    def test_deterministic_parser_filters_fx(self) -> None:
        sample = (
            "新臺幣 12 個月優利定存年利率 2.50%，活動至 2027/03/31。\n"
            "USD 美元 3 個月高利定存 5.20%\n"
        )
        parsed = parse_deterministic_promos("rakuten", sample)
        rates = [c["rate_pct"] for c in parsed["rate_candidates"]]
        self.assertIn(2.5, rates)
        self.assertNotIn(5.2, rates)
        self.assertIn("2027-03-31", parsed["date_mentions"])


if __name__ == "__main__":
    unittest.main()
