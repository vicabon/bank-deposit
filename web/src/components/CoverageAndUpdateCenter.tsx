import { useState } from "react";
import {
  Activity,
  Building2,
  GitBranch,
  Landmark,
  PlayCircle,
  RefreshCw,
  Terminal,
} from "lucide-react";
import { Bank, BankTier, ChangelogDoc, HealthDoc, MacroRatesDoc } from "../types";

interface Props {
  banks: Bank[];
  macro: MacroRatesDoc;
  health: HealthDoc;
  changelog: ChangelogDoc;
}

const REPO = "vicabon/bank-deposite";
const TIER_META: Record<BankTier, { title: string; desc: string; badge: string }> = {
  A1: {
    title: "Tier A1 高頻優利行（16 家）",
    desc: "每週一、四 + 每月 1、2 日自動檢查",
    badge: "bg-emerald-100 text-emerald-800",
  },
  A2: {
    title: "Tier A2 中頻優利行（10 家）",
    desc: "每週一 + 每月 1 日自動檢查",
    badge: "bg-sky-100 text-sky-800",
  },
  B: {
    title: "Tier B 無常態專案行（7 家）",
    desc: "每兩週 0-Token 關鍵字快掃（偵測新專案即升格）",
    badge: "bg-slate-100 text-slate-700",
  },
  C: {
    title: "Tier C 停業／合併封存（4 家）",
    desc: "不排程爬取，保留歷史與承接行導流",
    badge: "bg-amber-100 text-amber-800",
  },
};

export function CoverageAndUpdateCenter({ banks, macro, health, changelog }: Props) {
  const [pat, setPat] = useState(() => {
    try {
      return localStorage.getItem("bank_deposite_pat") ?? "";
    } catch {
      return "";
    }
  });
  const [selectedScope, setSelectedScope] = useState("board_rates");
  const [dispatchMsg, setDispatchMsg] = useState<string | null>(null);
  const [dispatching, setDispatching] = useState(false);

  const handleSavePat = (value: string) => {
    setPat(value);
    try {
      if (value) {
        localStorage.setItem("bank_deposite_pat", value);
      } else {
        localStorage.removeItem("bank_deposite_pat");
      }
    } catch {
      // ignore storage errors
    }
  };

  const handleDispatch = async () => {
    if (!pat.trim()) {
      setDispatchMsg("請先輸入具備 Actions: write 權限的 Fine-Grained PAT（僅存本地瀏覽器），或直接點擊上方 GitHub Actions 連結手動執行。");
      return;
    }
    setDispatching(true);
    setDispatchMsg(null);
    try {
      const res = await fetch(
        `https://api.github.com/repos/${REPO}/actions/workflows/update-data.yml/dispatches`,
        {
          method: "POST",
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${pat.trim()}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ref: "gemini",
            inputs: {
              scope: selectedScope,
              llm_mode: "deterministic_only",
              publish_mode: "auto_commit",
            },
          }),
        }
      );
      if (res.status === 204) {
        setDispatchMsg(`已成功觸發 ${selectedScope}（gemini 分支・零 Token 模式）！約 1–2 分鐘後自動更新。`);
      } else {
        setDispatchMsg(`GitHub API 回傳 HTTP ${res.status}，請確認 PAT 權限與 repo 設定。`);
      }
    } catch (err) {
      setDispatchMsg(`觸發失敗：${String(err)}`);
    } finally {
      setDispatching(false);
    }
  };

  const tiers: BankTier[] = ["A1", "A2", "B", "C"];

  return (
    <div className="space-y-5">
      {/* Manual Update Center */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <RefreshCw className="h-5 w-5 text-emerald-600" />
            手動更新中心（Zero-Token 優先・全免費）
          </h2>
          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
            累計消耗 LLM Token：{health.total_llm_tokens_used.toLocaleString("zh-TW")}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          <a
            href={`https://github.com/${REPO}/actions/workflows/update-data.yml`}
            target="_blank"
            rel="noreferrer"
            className="flex flex-col rounded-xl border border-slate-200 bg-slate-50 p-3.5 transition hover:border-emerald-400 hover:bg-emerald-50/40"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <PlayCircle className="h-4 w-4 text-emerald-600" />
              方式一：GitHub Actions 一鍵觸發
            </div>
            <p className="mt-1 text-xs text-slate-600">
              前往 Actions 頁面點選 Run workflow（可選更新牌告、優利或單一銀行，僅走 `gemini` 分支）。
            </p>
          </a>

          <a
            href={`https://github.com/${REPO}/issues/new?template=report-rate-update.yml`}
            target="_blank"
            rel="noreferrer"
            className="flex flex-col rounded-xl border border-slate-200 bg-slate-50 p-3.5 transition hover:border-sky-400 hover:bg-sky-50/40"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Terminal className="h-4 w-4 text-sky-600" />
              方式二：IssueOps（免開電腦・0 Key）
            </div>
            <p className="mt-1 text-xs text-slate-600">
              在 Issue 留言 <code>/update esun --no-llm</code> 或{" "}
              <code>/mark-full &lt;promo_id&gt;</code> 即自動提交更新。
            </p>
          </a>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <GitBranch className="h-4 w-4 text-purple-600" />
              方式三：本地瀏覽器 PAT 觸發（選填）
            </div>
            <div className="mt-2 flex gap-1.5">
              <select
                value={selectedScope}
                onChange={(e) => setSelectedScope(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
              >
                <option value="board_rates">牌告利率 (0 Token)</option>
                <option value="expiry_sweep">過期清理 (0 Token)</option>
                <option value="tier_a1">Tier A1 優利</option>
                <option value="tier_a2">Tier A2 優利</option>
              </select>
              <button
                onClick={handleDispatch}
                disabled={dispatching}
                className="rounded-lg bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {dispatching ? "觸發中" : "觸發"}
              </button>
            </div>
            <input
              type="password"
              value={pat}
              onChange={(e) => handleSavePat(e.target.value)}
              placeholder="Fine-Grained PAT（僅存 localStorage）"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px]"
            />
            {dispatchMsg && <p className="mt-1 text-[11px] text-emerald-800">{dispatchMsg}</p>}
          </div>
        </div>
      </div>

      {/* 2027/01/01 Merger Notice */}
      <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold text-amber-900">
          <Building2 className="h-4 w-4" />
          2027/01/01 銀行合併與停服專區
        </h3>
        <div className="mt-2 grid grid-cols-1 gap-3 text-xs text-amber-900 sm:grid-cols-2">
          <div className="rounded-xl bg-white/80 p-3">
            <div className="font-bold">臺灣新光商業銀行 → 併入台新國際商業銀行</div>
            <p className="mt-1 text-amber-800">
              2026/12/31 18:00 官網／網銀／App 永久停服（ATM 15:20）。既有定存續效至到期，自動續存改依台新牌告；原新光優利專案已全數停辦。
            </p>
          </div>
          <div className="rounded-xl bg-white/80 p-3">
            <div className="font-bold">京城商業銀行 → 併入永豐商業銀行</div>
            <p className="mt-1 text-amber-800">
              2026/12/31 15:00 網銀／App 永久停服。既有固定定存依原約續用至到期，機動定存改依永豐牌告；原優利專案已全數停辦。
            </p>
          </div>
        </div>
      </div>

      {/* 37-Bank Coverage Grid */}
      <div className="space-y-4">
        {tiers.map((tier) => {
          const list = banks.filter((b) => b.tier === tier);
          const meta = TIER_META[tier];
          return (
            <div key={tier} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">{meta.title}</h3>
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${meta.badge}`}>
                  {meta.desc}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {list.map((b) => {
                  const hb = health.banks[b.bank_id];
                  const dotColor =
                    hb?.status === "ok"
                      ? "bg-emerald-500"
                      : hb?.status === "partial_spa"
                        ? "bg-sky-500"
                        : hb?.status === "archived"
                          ? "bg-slate-400"
                          : "bg-rose-500";
                  return (
                    <div
                      key={b.bank_id}
                      className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-slate-900">
                          {b.code} {b.short_name}
                        </span>
                        <span className={`h-2 w-2 rounded-full ${dotColor}`} title={hb?.status} />
                      </div>
                      <div className="mt-1 line-clamp-2 text-[11px] text-slate-500">{b.notes}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Central Bank Timeline & Changelog */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Landmark className="h-4 w-4 text-emerald-600" />
            台灣央行重貼現率調整歷程
          </h3>
          <div className="mt-3 space-y-2.5">
            {macro.history.map((item) => (
              <div
                key={item.effective_date}
                className="flex items-start justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-xs"
              >
                <div>
                  <div className="tabular-nums font-bold text-slate-900">
                    {item.effective_date}（公布 {item.announced_date}）
                  </div>
                  <div className="text-slate-600">{item.note}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="tabular-nums text-sm font-extrabold text-emerald-700">
                    {item.discount_rate_pct.toFixed(3)}%
                  </div>
                  <div className="tabular-nums text-[10px] text-rose-700">
                    +{item.change_pct.toFixed(3)}%
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Activity className="h-4 w-4 text-sky-600" />
            資料異動與零 Token 更新紀錄
          </h3>
          <div className="mt-3 space-y-2">
            {changelog.entries.slice(0, 10).map((entry, i) => (
              <div key={i} className="rounded-xl bg-slate-50 px-3 py-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="tabular-nums font-semibold text-slate-900">{entry.date}</span>
                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                    {entry.scope} · {entry.tokens_used} tokens
                  </span>
                </div>
                <p className="mt-1 text-slate-600">{entry.summary}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
