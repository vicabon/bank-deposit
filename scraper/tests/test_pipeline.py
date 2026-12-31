"""Unit tests for the zero-token TWD deposit update pipeline and live-only guarantees."""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

SCRAPER_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = SCRAPER_DIR.parent
if str(SCRAPER_DIR) not in sys.path:
    sys.path.insert(0, str(SCRAPER_DIR))

from diff_engine import (  # noqa: E402
    compute_section_hashes,
    detect_quota_full,
    detect_terminated,
    enforce_live_promos,
    extract_micro_diff,
    is_past_deadline,
    parse_deterministic_promos,
    sweep_expired_promos,
)
from validator import validate_all  # noqa: E402

TZ_TW = timezone(timedelta(hours=8))


class DepositPipelineTests(unittest.TestCase):
    def test_seed_data_valid_and_live_only(self) -> None:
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

    def test_exact_cutoff_time_taiwan(self) -> None:
        before_cutoff = datetime(2026, 12, 31, 15, 29, 0, tzinfo=TZ_TW)
        after_cutoff = datetime(2026, 12, 31, 15, 31, 0, tzinfo=TZ_TW)
        self.assertFalse(is_past_deadline("2026-12-31", "15:30", before_cutoff))
        self.assertTrue(is_past_deadline("2026-12-31", "15:30", after_cutoff))

    def test_negative_aware_quota_and_termination_detectors(self) -> None:
        # True positives
        self.assertIsNotNone(detect_quota_full("本專案總額度已額滿，謝謝支持。"))
        self.assertIsNotNone(detect_quota_full("名額已滿，無法申辦"))
        self.assertIsNotNone(detect_terminated("活動已提前終止"))
        self.assertIsNotNone(detect_terminated("本活動已截止"))
        self.assertIsNotNone(detect_terminated("專案已停辦"))
        # False-positive guards (disclaimers & open status)
        self.assertIsNone(detect_quota_full("總額 520 億元（未額滿）"))
        self.assertIsNone(detect_quota_full("總額 20 億元（額滿即止，依 App 即時額度為準）"))
        self.assertIsNone(detect_quota_full("逼近額滿"))
        self.assertIsNone(detect_terminated("本行保留隨時提前終止之權利"))
        self.assertIsNone(detect_terminated("若額滿得提前終止"))

    def test_enforce_live_promos_archives_merged_banks_on_2027_01_01(self) -> None:
        banks = {
            "skbank": {"bank_id": "skbank", "retail_status": "merging_2027_01_01"},
            "rakuten": {"bank_id": "rakuten", "retail_status": "active"},
        }
        promos = [
            {"id": "sk-live", "bank_id": "skbank", "name": "測試新光", "status": "active", "end_date": "2027-02-28"},
            {"id": "rk-live", "bank_id": "rakuten", "name": "測試樂天", "status": "active", "end_date": "2027-03-31"},
        ]
        live, archived, changes = enforce_live_promos(
            promos, banks, datetime(2027, 1, 1, 0, 15, tzinfo=TZ_TW)
        )
        self.assertEqual([p["id"] for p in live], ["rk-live"])
        self.assertEqual([p["id"] for p in archived], ["sk-live"])
        self.assertEqual(archived[0]["archive_reason"], "bank_merged")
        self.assertEqual(len(changes), 1)

    def test_validator_rejects_non_live_and_expired_promos(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_data = Path(tmp) / "data"
            shutil.copytree(ROOT_DIR / "data", tmp_data)
            promo_path = tmp_data / "promo_deposits.json"
            doc = json.loads(promo_path.read_text(encoding="utf-8"))
            doc["promos"].append(
                {
                    "id": "bad-full",
                    "bank_id": "rakuten",
                    "name": "測試額滿方案",
                    "status": "full",
                    "headline_rate_pct": 2.5,
                    "headline_term_months": 6,
                    "rate_tiers": [],
                    "eligibility": {"new_customer_only": False, "wealth_aum_min_twd": None, "wealth_label": None, "invite_only": False, "age_min": None, "digital_account_only": True, "summary": ""},
                    "funding": {"new_fund_required": False, "new_fund_base_date": None, "new_fund_note": ""},
                    "limits": {"min_amount_twd": 10000, "max_per_cert_twd": 3000000, "max_per_person_twd": None, "max_certs": None, "total_quota_twd": None, "quota_note": "已額滿"},
                    "interest_payout": "monthly",
                    "compound_at_maturity": False,
                    "channels": ["App"],
                    "start_date": "2026-12-01",
                    "end_date": "2026-12-20",
                    "cutoff_time": None,
                    "early_termination_rule": "",
                    "auto_renew_allowed": False,
                    "pledge_allowed": False,
                    "source_url": "https://example.com",
                    "verified_at": "2026-12-31",
                    "needs_manual_check": False,
                }
            )
            promo_path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
            errors = validate_all(tmp_data, now_tw=datetime(2026, 12, 31, 12, 0, tzinfo=TZ_TW))
            self.assertTrue(any("non-live status" in e for e in errors))
            self.assertTrue(any("expired past deadline" in e for e in errors))
            self.assertTrue(any("quota-full marker" in e for e in errors))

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
