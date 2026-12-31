import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Filter,
  LayoutGrid,
  List,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { ArchivedPromoDeposit, Bank, BankCategory, PromoDeposit } from "../types";
import {
  ARCHIVE_REASON_LABELS,
  CATEGORY_LABELS,
  PAYOUT_LABELS,
  STATUS_LABELS,
  daysUntil,
  formatTwdShort,
  hasSpecialQualification,
  isOnlineOnlyChannel,
} from "../utils/format";

interface Props {
  promos: PromoDeposit[];
  archivedPromos: ArchivedPromoDeposit[];
  banksMap: Record<string, Bank>;
  verifiedAt: string;
}

type SortKey = "rate_desc" | "end_asc" | "term_asc" | "term_desc";

export function PromoExplorer({ promos, archivedPromos, banksMap, verifiedAt }: Props) {
  const [search, setSearch] = useState("");
  const [hideNewCustomerOnly, setHideNewCustomerOnly] = useState(true);
  const [hideEndedAndFull, setHideEndedAndFull] = useState(true);
  const [retailOnly, setRetailOnly] = useState(false);

  const [fundingFilter, setFundingFilter] = useState<"all" | "no_new" | "new_only">("all");
  const [payoutFilter, setPayoutFilter] = useState<"all" | "monthly" | "maturity">("all");
  const [termFilter, setTermFilter] = useState<"all" | "1-3m" | "6m" | "12-13m" | "18m+">("all");
  const [channelFilter, setChannelFilter] = useState<"all" | "online" | "branch">("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | BankCategory>("all");
  const [sortKey, setSortKey] = useState<SortKey>("rate_desc");
  const [viewMode, setViewMode] = useState<"card" | "table">("card");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const archiveReasonMap = useMemo(() => {
    return Object.fromEntries(archivedPromos.map((a) => [a.id, a.archive_reason]));
  }, [archivedPromos]);

  const pool = useMemo<PromoDeposit[]>(() => {
    return hideEndedAndFull ? promos : [...promos, ...archivedPromos];
  }, [promos, archivedPromos, hideEndedAndFull]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pool
      .filter((p) => {
        if (hideNewCustomerOnly && p.eligibility.new_customer_only) return false;
        if (hideEndedAndFull && (p.status === "ended" || p.status === "full")) return false;
        if (retailOnly && hasSpecialQualification(p)) return false;

        if (fundingFilter === "no_new" && p.funding.new_fund_required) return false;
        if (fundingFilter === "new_only" && !p.funding.new_fund_required) return false;

        if (
          payoutFilter === "monthly" &&
          p.interest_payout !== "monthly" &&
          p.interest_payout !== "both"
        ) {
          return false;
        }
        if (payoutFilter === "maturity" && p.interest_payout !== "maturity") return false;

        if (termFilter === "1-3m" && p.headline_term_months > 4) return false;
        if (
          termFilter === "6m" &&
          (p.headline_term_months < 5 || p.headline_term_months > 9)
        ) {
          return false;
        }
        if (
          termFilter === "12-13m" &&
          (p.headline_term_months < 10 || p.headline_term_months > 14)
        ) {
          return false;
        }
        if (termFilter === "18m+" && p.headline_term_months < 18) return false;

        if (channelFilter === "online" && !isOnlineOnlyChannel(p.channels)) return false;
        if (channelFilter === "branch" && !p.channels.includes("臨櫃")) return false;

        const bank = banksMap[p.bank_id];
        if (categoryFilter !== "all" && bank?.category !== categoryFilter) return false;

        if (q) {
          const hay = `${bank?.name ?? ""} ${bank?.short_name ?? ""} ${p.name} ${p.eligibility.summary} ${p.funding.new_fund_note}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortKey === "rate_desc") return b.headline_rate_pct - a.headline_rate_pct;
        if (sortKey === "term_asc") return a.headline_term_months - b.headline_term_months;
        if (sortKey === "term_desc") return b.headline_term_months - a.headline_term_months;
        const aEnd = a.end_date ?? "9999-12-31";
        const bEnd = b.end_date ?? "9999-12-31";
        return aEnd.localeCompare(bEnd);
      });
  }, [
    pool,
    banksMap,
    search,
    hideNewCustomerOnly,
    hideEndedAndFull,
    retailOnly,
    fundingFilter,
    payoutFilter,
    termFilter,
    channelFilter,
    categoryFilter,
    sortKey,
  ]);

  const hiddenCounts = useMemo(() => {
    return {
      newCust: promos.filter((p) => p.eligibility.new_customer_only).length,
      endedFull: archivedPromos.length,
      special: promos.filter((p) => hasSpecialQualification(p) && !p.eligibility.new_customer_only).length,
    };
  }, [promos, archivedPromos]);

  return (
    <div className="space-y-4">
      {/* Smart Filter Panel */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜尋銀行或專案名稱（例如：樂天、LINE Bank、王道、免新資金）"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none transition focus:border-emerald-500 focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setRetailOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                retailOnly
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              一鍵只看一般散戶（排除財管/專屬/55+：{hiddenCounts.special}）
            </button>

            <button
              onClick={() => setViewMode(viewMode === "card" ? "table" : "card")}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {viewMode === "card" ? (
                <>
                  <List className="h-3.5 w-3.5" /> 比較表模式
                </>
              ) : (
                <>
                  <LayoutGrid className="h-3.5 w-3.5" /> 卡片模式
                </>
              )}
            </button>
          </div>
        </div>

        {/* Toggle switches & dropdowns */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-xs">
          <span className="inline-flex items-center gap-1 font-medium text-slate-500">
            <Filter className="h-3.5 w-3.5" /> 預設過濾：
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={hideNewCustomerOnly}
              onChange={(e) => setHideNewCustomerOnly(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            隱藏限新戶專屬（{hiddenCounts.newCust}）
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={hideEndedAndFull}
              onChange={(e) => setHideEndedAndFull(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            隱藏已截止／終止／額滿封存（{hiddenCounts.endedFull}）
          </label>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
            已驗證：僅顯示未截止、未終止、未限額額滿方案
          </span>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <select
            value={fundingFilter}
            onChange={(e) => setFundingFilter(e.target.value as typeof fundingFilter)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">資金條件：全部</option>
            <option value="no_new">僅看免新資金</option>
            <option value="new_only">僅看限新資金</option>
          </select>

          <select
            value={payoutFilter}
            onChange={(e) => setPayoutFilter(e.target.value as typeof payoutFilter)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">領息方式：全部</option>
            <option value="monthly">支援按月領息</option>
            <option value="maturity">僅到期一次</option>
          </select>

          <select
            value={termFilter}
            onChange={(e) => setTermFilter(e.target.value as typeof termFilter)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">天期：全部</option>
            <option value="1-3m">短期 1–3 個月</option>
            <option value="6m">中期 6 個月</option>
            <option value="12-13m">一年期 12–13 個月</option>
            <option value="18m+">長天期 18 個月+</option>
          </select>

          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value as typeof channelFilter)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">通路：全部</option>
            <option value="online">純線上 App／網銀</option>
            <option value="branch">含臨櫃通路</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as typeof categoryFilter)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">銀行類別：全部</option>
            {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>

          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="rate_desc">排序：年利率最高</option>
            <option value="end_asc">排序：截止日最近</option>
            <option value="term_asc">排序：天期最短</option>
            <option value="term_desc">排序：天期最長</option>
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between px-1 text-xs text-slate-500">
        <span>
          符合條件：<strong className="text-slate-900">{filtered.length}</strong> 檔純台幣優利定存專案
        </span>
        <span>資料驗證基準日：{verifiedAt}</span>
      </div>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-12 text-center text-sm text-slate-500">
          目前篩選條件無符合的台幣優利專案，請嘗試放寬條件。
        </div>
      ) : viewMode === "table" ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">銀行 / 專案</th>
                <th className="px-3 py-3 text-right font-semibold">最高利率</th>
                <th className="px-3 py-3 font-semibold">主力天期</th>
                <th className="px-3 py-3 font-semibold">資金 / 資格</th>
                <th className="px-3 py-3 font-semibold">領息方式</th>
                <th className="px-3 py-3 font-semibold">通路</th>
                <th className="px-3 py-3 font-semibold">截止日</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((p) => {
                const bank = banksMap[p.bank_id];
                const d = daysUntil(p.end_date, verifiedAt);
                return (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{bank?.short_name}</div>
                      <div className="text-slate-600">{p.name}</div>
                    </td>
                    <td className="tabular-nums px-3 py-3 text-right text-sm font-bold text-emerald-700">
                      {p.headline_rate_pct.toFixed(2)}%
                    </td>
                    <td className="px-3 py-3 text-slate-700">
                      {p.headline_term_months < 1
                        ? "7–14 天"
                        : `${p.headline_term_months} 個月`}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1">
                        {!p.funding.new_fund_required ? (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-800">
                            免新資金
                          </span>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                            限新資金
                          </span>
                        )}
                        {p.eligibility.wealth_label && (
                          <span className="rounded bg-purple-100 px-1.5 py-0.5 font-medium text-purple-800">
                            {p.eligibility.wealth_label}
                          </span>
                        )}
                        {p.eligibility.new_customer_only && (
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 font-medium text-slate-700">
                            限新戶
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-700">
                      {PAYOUT_LABELS[p.interest_payout]}
                    </td>
                    <td className="px-3 py-3 text-slate-600">{p.channels.join("／")}</td>
                    <td className="tabular-nums px-3 py-3">
                      {p.end_date ?? "常態"}
                      {d != null && d >= 0 && d <= 7 && (
                        <span className="ml-1 rounded bg-rose-100 px-1 py-0.5 text-[10px] font-semibold text-rose-700">
                          倒數 {d} 天
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((p) => {
            const bank = banksMap[p.bank_id];
            const d = daysUntil(p.end_date, verifiedAt);
            const isExpanded = expandedId === p.id;
            const supportsMonthly =
              p.interest_payout === "monthly" || p.interest_payout === "both";
            const isUrgent = d != null && d >= 0 && d <= 7 && p.status !== "ended";

            return (
              <div
                key={p.id}
                className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-emerald-300"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="rounded-md bg-slate-900 px-2 py-0.5 font-semibold text-white">
                        {bank?.short_name ?? p.bank_id}
                      </span>
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">
                        {bank ? CATEGORY_LABELS[bank.category] : ""}
                      </span>
                      {p.status === "upcoming" && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-100 px-1.5 py-0.5 font-semibold text-indigo-700">
                          <Sparkles className="h-3 w-3" /> {STATUS_LABELS[p.status]}
                        </span>
                      )}
                      {p.status === "near_full" && (
                        <span className="rounded-md bg-orange-100 px-1.5 py-0.5 font-semibold text-orange-800">
                          逼近額滿
                        </span>
                      )}
                      {(p.status === "ended" || p.status === "full") && (
                        <span className="rounded-md bg-slate-200 px-1.5 py-0.5 font-semibold text-slate-700">
                          {ARCHIVE_REASON_LABELS[archiveReasonMap[p.id]] ?? STATUS_LABELS[p.status]}
                        </span>
                      )}
                      {p.needs_manual_check && (
                        <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-amber-700 ring-1 ring-amber-200">
                          細則待 DM 補齊
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1.5 text-base font-bold text-slate-900">{p.name}</h3>
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="tabular-nums text-2xl font-extrabold text-emerald-600">
                      {p.headline_rate_pct.toFixed(2)}%
                    </div>
                    <div className="text-[11px] font-medium text-slate-500">
                      主力{" "}
                      {p.headline_term_months < 1
                        ? "7–14 天"
                        : `${p.headline_term_months} 個月`}
                    </div>
                  </div>
                </div>

                {/* Badges */}
                <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  {!p.funding.new_fund_required ? (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-emerald-800">
                      免新資金
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-800">
                      限新資金
                      {p.funding.new_fund_base_date ? `（基準 ${p.funding.new_fund_base_date.slice(5)}）` : ""}
                    </span>
                  )}

                  {supportsMonthly ? (
                    <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-sky-800">
                      {PAYOUT_LABELS[p.interest_payout]}
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700">
                      {PAYOUT_LABELS[p.interest_payout]}
                      {p.compound_at_maturity ? "・複利" : ""}
                    </span>
                  )}

                  {p.eligibility.wealth_label && (
                    <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-purple-800">
                      {p.eligibility.wealth_label}
                    </span>
                  )}
                  {p.eligibility.new_customer_only && (
                    <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-slate-700">
                      限新戶專屬
                    </span>
                  )}
                  {isUrgent && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-rose-700">
                      <AlertTriangle className="h-3 w-3" /> 倒數 {d} 天截止
                    </span>
                  )}
                </div>

                {/* Key specs */}
                <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-xs text-slate-700 sm:grid-cols-4">
                  <div>
                    <span className="block text-[10px] text-slate-400">起存金額</span>
                    <span className="font-semibold">{formatTwdShort(p.limits.min_amount_twd)}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-400">單筆／歸戶上限</span>
                    <span className="font-semibold">
                      {p.limits.max_per_person_twd != null
                        ? formatTwdShort(p.limits.max_per_person_twd)
                        : p.limits.max_per_cert_twd != null
                          ? `單筆 ${formatTwdShort(p.limits.max_per_cert_twd)}`
                          : "無明訂"}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-400">通路</span>
                    <span className="font-semibold">{p.channels.join("／")}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-400">活動截止</span>
                    <span className="tabular-nums font-semibold">
                      {p.end_date ?? "常態"}
                      {p.cutoff_time ? ` ${p.cutoff_time}` : ""}
                    </span>
                  </div>
                </div>

                {/* Expandable details */}
                <div className="mt-3 flex items-center justify-between pt-1 text-xs">
                  <button
                    onClick={() => setExpandedId(isExpanded ? null : p.id)}
                    className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-emerald-700"
                  >
                    {isExpanded ? (
                      <>
                        收合完整條件 <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        展開利率級距與完整條款 <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                  <a
                    href={p.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline"
                  >
                    官方頁面 <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                {isExpanded && (
                  <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-700">
                    <div>
                      <div className="mb-1 font-semibold text-slate-900">利率與天期級距</div>
                      <ul className="space-y-1">
                        {p.rate_tiers.map((t, idx) => (
                          <li
                            key={idx}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5"
                          >
                            <span>
                              <strong className="text-slate-900">{t.term_label}</strong>
                              <span className="ml-2 text-slate-500">{t.tier_condition}</span>
                            </span>
                            <span className="tabular-nums font-bold text-emerald-700">
                              {t.rate_pct.toFixed(2)}%{" "}
                              <span className="font-normal text-slate-400">
                                ({t.rate_type === "stepped" ? "階梯" : t.rate_type === "floating" ? "機動" : "固定"})
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      <div>
                        <span className="text-slate-400">資格說明：</span>
                        {p.eligibility.summary}
                      </div>
                      <div>
                        <span className="text-slate-400">資金條件：</span>
                        {p.funding.new_fund_note}
                      </div>
                      <div>
                        <span className="text-slate-400">總額度與筆數：</span>
                        {p.limits.quota_note}
                      </div>
                      <div>
                        <span className="text-slate-400">活動期間：</span>
                        <CalendarClock className="mr-1 inline h-3 w-3 text-slate-400" />
                        {p.start_date ?? "—"} 至 {p.end_date ?? "常態"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-amber-50/70 px-2.5 py-1.5 text-amber-900">
                      <span className="font-semibold">提前解約與續存：</span>
                      {p.early_termination_rule}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
