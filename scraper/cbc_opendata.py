"""Track 1: Permanent 0-token Central Bank OpenData / data.gov.tw board-rate sync."""

from __future__ import annotations

import csv
import io
import json
import urllib.error
import urllib.request
from datetime import datetime, timezone, timedelta
from typing import Any

TZ_TW = timezone(timedelta(hours=8))

# Official Taiwan Central Bank OpenData API endpoint (0 Token)
CBC_OPENDATA_URL = "https://cpx.cbc.gov.tw/API/DataAPI/Get?FileName=EF19Y01"
DATA_GOV_TW_URL = (
    "https://www.cbc.gov.tw/tw/dl-135948-908c7a368a1b43e09f4e90bc99e845c9.html"
)

# Map common bank names in official CSV/JSON feeds to internal bank_id
BANK_NAME_TO_ID: dict[str, str] = {
    "臺灣銀行": "bot",
    "台灣銀行": "bot",
    "臺灣土地銀行": "landbank",
    "土地銀行": "landbank",
    "合作金庫": "tcb",
    "第一銀行": "firstbank",
    "第一商業銀行": "firstbank",
    "華南銀行": "hncb",
    "華南商業銀行": "hncb",
    "彰化銀行": "chb",
    "彰化商業銀行": "chb",
    "兆豐銀行": "megabank",
    "兆豐國際商業銀行": "megabank",
    "臺灣企銀": "tbb",
    "台灣企銀": "tbb",
    "臺灣中小企業銀行": "tbb",
    "上海商銀": "scsb",
    "上海商業儲蓄銀行": "scsb",
    "台北富邦": "fubon",
    "國泰世華": "cathay",
    "高雄銀行": "bok",
    "花旗": "citi",
    "澳盛": "anz",
    "王道": "obank",
    "滙豐": "hsbc",
    "匯豐": "hsbc",
    "三信": "cota",
    "渣打": "scb",
    "台中銀行": "tcbbank",
    "台中商業銀行": "tcbbank",
    "京城": "ktb",
    "瑞興": "ruixing",
    "華泰": "hwatai",
    "新光": "skbank",
    "陽信": "sunny",
    "板信": "bop",
    "聯邦": "ubot",
    "遠東": "feib",
    "元大": "yuanta",
    "永豐": "sinopac",
    "玉山": "esun",
    "凱基": "kgi",
    "星展": "dbs",
    "台新": "taishin",
    "中國信託": "ctbc",
    "將來": "nextbank",
    "連線": "linebank",
    "LINE Bank": "linebank",
    "樂天": "rakuten",
}


def resolve_bank_id(raw_name: str) -> str | None:
    """Resolve an official Taiwanese bank name string to internal bank_id."""
    cleaned = raw_name.strip()
    for key, bid in BANK_NAME_TO_ID.items():
        if key in cleaned:
            return bid
    return None


def parse_rate_value(raw: Any) -> float | None:
    """Parse rate string/number into float within sane TWD bounds."""
    if raw is None:
        return None
    text = str(raw).strip().replace("%", "").replace(",", "")
    if not text or text in {"-", "—", "N/A", "null"}:
        return None
    try:
        val = float(text)
    except ValueError:
        return None
    if 0 < val <= 15.0:
        return round(val, 4)
    return None


def _http_get_text(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "tw-bank-deposit-zero-token/1.0 (+https://github.com/vicabon/bank-deposite)",
            "Accept": "application/json, text/csv, text/plain, */*",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        charset = resp.headers.get_content_charset() or "utf-8"
        return resp.read().decode(charset, errors="replace")


def parse_cbc_csv_rows(csv_text: str) -> dict[str, dict[str, Any]]:
    """Parse structured CSV board-rate rows if provided by official OpenData."""
    updates: dict[str, dict[str, Any]] = {}
    reader = csv.DictReader(io.StringIO(csv_text))
    for row in reader:
        name = row.get("銀行名稱") or row.get("金融機構") or row.get("bank_name") or ""
        bid = resolve_bank_id(name)
        if not bid:
            continue
        one_y_fixed = parse_rate_value(row.get("一年期定期存款固定") or row.get("1y_fixed"))
        one_y_float = parse_rate_value(row.get("一年期定期存款機動") or row.get("1y_floating"))
        if one_y_fixed is not None or one_y_float is not None:
            updates[bid] = {
                "1y_time_fixed": one_y_fixed,
                "1y_time_floating": one_y_float,
            }
    return updates


def sync_board_rates_from_cbc(board_data: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Attempt 0-token sync from Central Bank OpenData API.

    Gracefully falls back without corrupting existing verified data if the
    endpoint returns non-JSON, 403/429, or times out.
    """
    now_str = datetime.now(TZ_TW).strftime("%Y-%m-%d")
    report: dict[str, Any] = {
        "source": CBC_OPENDATA_URL,
        "status": "unchanged",
        "updated_banks": [],
        "message": "",
    }

    try:
        raw = _http_get_text(CBC_OPENDATA_URL, timeout=15)
    except urllib.error.HTTPError as exc:
        report["status"] = "blocked_manual_required" if exc.code in (403, 429) else "fetch_error"
        report["message"] = f"CBC OpenData HTTP {exc.code}; retaining verified local snapshot."
        return board_data, report
    except Exception as exc:  # noqa: BLE001
        report["status"] = "fetch_error"
        report["message"] = f"CBC OpenData unreachable ({exc}); retaining verified local snapshot."
        return board_data, report

    # Try JSON first, then CSV
    parsed_updates: dict[str, dict[str, Any]] = {}
    stripped = raw.lstrip()
    if stripped.startswith("{") or stripped.startswith("["):
        try:
            payload = json.loads(stripped)
            records = payload if isinstance(payload, list) else payload.get("data", payload.get("result", []))
            if isinstance(records, list):
                for item in records:
                    if not isinstance(item, dict):
                        continue
                    name = str(item.get("銀行名稱") or item.get("bank_name") or item.get("機構名稱") or "")
                    bid = resolve_bank_id(name)
                    if not bid:
                        continue
                    fx = parse_rate_value(item.get("一年期固定") or item.get("1y_fixed"))
                    fl = parse_rate_value(item.get("一年期機動") or item.get("1y_floating"))
                    if fx is not None or fl is not None:
                        parsed_updates[bid] = {"1y_time_fixed": fx, "1y_time_floating": fl}
        except json.JSONDecodeError:
            report["status"] = "parse_skipped"
            report["message"] = "CBC OpenData returned non-standard JSON format; retained snapshot."
            return board_data, report
    elif "," in raw and ("\n" in raw):
        parsed_updates = parse_cbc_csv_rows(raw)
    else:
        report["status"] = "parse_skipped"
        report["message"] = "CBC OpenData payload format unrecognized; retained snapshot."
        return board_data, report

    if not parsed_updates:
        report["status"] = "ok_no_diff"
        report["message"] = "CBC OpenData fetched successfully; no matching bank-level rate diffs."
        return board_data, report

    updated_ids: list[str] = []
    for entry in board_data.get("rates", []):
        bid = entry["bank_id"]
        if bid not in parsed_updates:
            continue
        upd = parsed_updates[bid]
        td = entry.setdefault("time_deposit", {})
        cur_1y = td.get("1y") or {"fixed": None, "floating": None}
        changed = False
        if upd.get("1y_time_fixed") is not None and upd["1y_time_fixed"] != cur_1y.get("fixed"):
            cur_1y["fixed"] = upd["1y_time_fixed"]
            changed = True
        if upd.get("1y_time_floating") is not None and upd["1y_time_floating"] != cur_1y.get("floating"):
            cur_1y["floating"] = upd["1y_time_floating"]
            changed = True
        if changed:
            td["1y"] = cur_1y
            entry["effective_date"] = now_str
            entry["needs_live_sync"] = False
            updated_ids.append(bid)

    if updated_ids:
        board_data["verified_at"] = now_str
        report["status"] = "updated"
        report["updated_banks"] = updated_ids
        report["message"] = f"Updated {len(updated_ids)} banks from CBC OpenData (0 tokens)."
    else:
        report["status"] = "ok_no_diff"
        report["message"] = "CBC OpenData matched existing rates with 0 changes."
    return board_data, report
