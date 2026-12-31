"""Optional free-tier Micro-Diff LLM client.

Strict fallback chain (excluding GitHub Models, retired 2026-07-30):
  1. Gemini 2.5 Flash-Lite  (GEMINI_API_KEY)
  2. Groq                   (GROQ_API_KEY)
  3. OpenRouter :free       (OPENROUTER_API_KEY)
  4. Cloudflare Workers AI  (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN)
  5. Zero-API-Key IssueOps  (returns None; caller writes pending_diff_issue.md)
"""

from __future__ import annotations

import json
import os
import urllib.request
from typing import Any


PROMPT_TEMPLATE = (
    "你是一位台灣銀行新臺幣定存資料校對員。以下為官網變動的極短純文字片段（僅限新臺幣 TWD，忽略所有外幣）。"
    "請萃取任何定存年利率(%)、天期(月)、截止日(YYYY-MM-DD)、是否已額滿、是否已提前終止、是否已截止，並以精簡 JSON 回傳："
    '{"summary": "...", "quota_full": false, "terminated": false, "ended": false, "rates": [{"term_months": 12, "rate_pct": 2.5}]}\n\n片段：\n'
)


def _post_json(url: str, payload: dict[str, Any], headers: dict[str, str], timeout: int = 20) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={"Content-Type": "application/json", **headers},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def analyze_micro_diff(bank_id: str, diff_snippet: str) -> tuple[dict[str, Any] | None, str, int]:
    """Analyze a short diff snippet (<=800 chars) using the free-tier fallback chain.

    Returns (parsed_json_or_none, provider_name, estimated_tokens).
    """
    prompt = PROMPT_TEMPLATE + diff_snippet[:800]
    est_tokens = max(1, len(prompt) // 3)

    # 1. Gemini 2.5 Flash-Lite
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    if gemini_key:
        try:
            url = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"gemini-2.5-flash-lite:generateContent?key={gemini_key}"
            )
            res = _post_json(
                url,
                {
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"responseMimeType": "application/json", "temperature": 0},
                },
                {},
            )
            text = res["candidates"][0]["content"]["parts"][0]["text"]
            return json.loads(text), "gemini-2.5-flash-lite", est_tokens
        except Exception:  # noqa: BLE001
            pass

    # 2. Groq
    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    if groq_key:
        try:
            res = _post_json(
                "https://api.groq.com/openai/v1/chat/completions",
                {
                    "model": "llama-3.1-8b-instant",
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0,
                    "response_format": {"type": "json_object"},
                },
                {"Authorization": f"Bearer {groq_key}"},
            )
            text = res["choices"][0]["message"]["content"]
            return json.loads(text), "groq", est_tokens
        except Exception:  # noqa: BLE001
            pass

    # 3. OpenRouter :free
    openrouter_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if openrouter_key:
        try:
            res = _post_json(
                "https://openrouter.ai/api/v1/chat/completions",
                {
                    "model": "google/gemma-3-12b-it:free",
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0,
                },
                {"Authorization": f"Bearer {openrouter_key}"},
            )
            text = res["choices"][0]["message"]["content"]
            return json.loads(text), "openrouter-free", est_tokens
        except Exception:  # noqa: BLE001
            pass

    # 4. Cloudflare Workers AI
    cf_account = os.getenv("CLOUDFLARE_ACCOUNT_ID", "").strip()
    cf_token = os.getenv("CLOUDFLARE_API_TOKEN", "").strip()
    if cf_account and cf_token:
        try:
            res = _post_json(
                f"https://api.cloudflare.com/client/v4/accounts/{cf_account}/ai/run/@cf/meta/llama-3.1-8b-instruct",
                {"messages": [{"role": "user", "content": prompt}]},
                {"Authorization": f"Bearer {cf_token}"},
            )
            text = res["result"]["response"]
            return json.loads(text), "cloudflare-workers-ai", est_tokens
        except Exception:  # noqa: BLE001
            pass

    # 5. Zero-API-Key IssueOps fallback
    _ = bank_id
    return None, "issueops-manual", 0
