import { useMemo, useState } from "react";
import { AlertTriangle, Calculator, CheckCircle2, ExternalLink, Info } from "lucide-react";
import { Bank, BoardRateEntry, PromoDeposit } from "../types";
import { formatCurrency, hasSpecialQualification, isOnlineOnlyChannel } from "../utils/format";
import {
  CalcResult,
  NHI_THRESHOLD_TWD,
  TAX_THRESHOLD_TWD,
  evaluateOfferForPrincipal,
  pickBestTierForCalc,
} from "../utils/nhiCalculator";

interface Props {
  promos: PromoDeposit[];
  boardRates: BoardRateEntry[];
  banksMap: Record<string, Bank>;
}

const PRESETS = [1000000, 3000000, 5000000, 10000000, 30000000];

export function NhiSplitCalculator({ promos, boardRates, banksMap }: Props) {
  const [principalInput, setPrincipalInput] = useState("5000000");
  const [termFilter, setTermFilter] = useState<"all" | "3m" | "6m" | "12m+">("all");
  const [fundingMode, setFundingMode] = useState<"all" | "no_new">("all");
  const [includeSpecial, setIncludeSpecial] = useState(false);
  const [onlineOnly, setOnlineOnly] = useState(false);

  const principal = useMemo(() => {
    const num = Number(principalInput.replace(/[^\d]/g, ""));
    return Number.isFinite(num) && num > 0 ? num : 0;
  }, [principalInput]);

  const results = useMemo<CalcResult[]>(() => {
    if (principal <= 0) return [];
    const list: CalcResult[] = [];

    for (const p of promos) {
      if (p.status === "ended" || p.status === "full") continue;
      if (p.eligibility.new_customer_only) continue;
      const specialQual = hasSpecialQualification(p);
      if (!includeSpecial && specialQual) continue;
      if (fundingMode === "no_new" && p.funding.new_fund_required) continue;
      const onlineAvailable = p.channels.includes("App") || p.channels.includes("網銀");
      if (onlineOnly && !isOnlineOnlyChannel(p.channels)) continue;

      const bestTier = pickBestTierForCalc(p, termFilter);
      if (!bestTier) continue;
      // Check tier min/max
      const tierMin = bestTier.min_amount_twd ?? p.limits.min_amount_twd;
      const preferredPayout =
        p.interest_payout === "monthly" || p.interest_payout === "both"
          ? "monthly"
          : "maturity";

      const evaluated = evaluateOfferForPrincipal({
        id: p.id,
        bankId: p.bank_id,
        bankShortName: banksMap[p.bank_id]?.short_name ?? p.bank_id,
        title: `${p.name}（${bestTier.term_label}）`,
        termMonths: bestTier.term_months,
        ratePct: bestTier.rate_pct,
        preferredPayout,
        compoundAtMaturity: p.compound_at_maturity && preferredPayout === "maturity",
        newFundRequired: p.funding.new_fund_required,
        onlineAvailable,
        specialQual,
        principal,
        minAmount: tierMin,
        maxPerCert: bestTier.max_amount_twd ?? p.limits.max_per_cert_twd,
        maxPerPerson: p.limits.max_per_person_twd,
        maxCerts: p.limits.max_certs,
        sourceUrl: p.source_url,
      });
      if (evaluated) list.push(evaluated);
    }

    // Also include top general board rate benchmarks (LINE Bank, UBOT, First Bank)
    const benchmarkIds = ["linebank", "ubot", "firstbank"];
    for (const bid of benchmarkIds) {
      if (termFilter !== "all" && termFilter !== "12m+") continue;
      const br = boardRates.find((r) => r.bank_id === bid);
      const rate1y = br?.savings_deposit["1y"]?.fixed;
      if (!br || rate1y == null) continue;
      const evaluated = evaluateOfferForPrincipal({
        id: `board-${bid}-1y`,
        bankId: bid,
        bankShortName: banksMap[bid]?.short_name ?? bid,
        title: "一般牌告基準：1Y 定儲固定（月領）",
        termMonths: 12,
        ratePct: rate1y,
        preferredPayout: "monthly",
        compoundAtMaturity: false,
        newFundRequired: false,
        onlineAvailable: true,
        specialQual: false,
        principal,
        minAmount: br.min_deposit_twd,
        maxPerCert:
          br.large_deposit_threshold_twd != null
            ? br.large_deposit_threshold_twd - 10000
            : 3000000,
        maxPerPerson: null,
        maxCerts: null,
        sourceUrl: br.source_url,
      });
      if (evaluated) list.push(evaluated);
    }

    return list.sort((a, b) => b.effectiveApyPct - a.effectiveApyPct);
  }, [promos, boardRates, banksMap, principal, termFilter, fundingMode, includeSpecial, onlineOnly]);

  return (
    <div className="space-y-4">
      {/* Explainer & Input Panel */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Calculator className="h-5 w-5 text-emerald-600" />
              純本地精算：二代健保補充保費（2.11%）× 10% 預扣稅自動拆單器
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              單筆利息給付 <strong>≥ {formatCurrency(NHI_THRESHOLD_TWD)}</strong> 扣繳{" "}
              <strong className="text-rose-700">2.11% 二代健保（不可退）</strong>；
              <strong>≥ {formatCurrency(TAX_THRESHOLD_TWD)}</strong> 另預扣{" "}
              <strong>10% 所得稅</strong>（可於隔年綜所稅抵扣）。優先建議「<strong>按月領息</strong>」；若僅能到期一次領息，下方自動反推安全拆單筆數。
            </p>
          </div>
          <div className="rounded-xl bg-emerald-50 px-3 py-2 text-[11px] font-medium text-emerald-800">
            全程於您的瀏覽器本地運算・不回傳任何金額資料
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <label className="block text-xs font-semibold text-slate-700">
              預計投入新臺幣本金（元）
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={principalInput}
              onChange={(e) => setPrincipalInput(e.target.value)}
              className="tabular-nums mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-lg font-bold text-slate-900 outline-none focus:border-emerald-500"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESETS.map((amt) => (
                <button
                  key={amt}
                  onClick={() => setPrincipalInput(String(amt))}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    principal === amt
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {amt / 10000} 萬
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:col-span-7 lg:items-center">
            <div>
              <label className="block text-[11px] font-medium text-slate-500">目標天期</label>
              <select
                value={termFilter}
                onChange={(e) => setTermFilter(e.target.value as typeof termFilter)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs"
              >
                <option value="all">不限天期</option>
                <option value="3m">2–4 個月</option>
                <option value="6m">5–9 個月</option>
                <option value="12m+">12 個月+</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500">資金來源</label>
              <select
                value={fundingMode}
                onChange={(e) => setFundingMode(e.target.value as typeof fundingMode)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs"
              >
                <option value="all">全部（含新資金）</option>
                <option value="no_new">僅免新資金</option>
              </select>
            </div>
            <label className="mt-4 flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={onlineOnly}
                onChange={(e) => setOnlineOnly(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              僅純線上
            </label>
            <label className="mt-4 flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={includeSpecial}
                onChange={(e) => setIncludeSpecial(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              含財管/專屬
            </label>
          </div>
        </div>
      </div>

      {/* Results Table */}
      <div className="space-y-3">
        {results.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-10 text-center text-sm text-slate-500">
            請輸入有效台幣金額，或放寬天期／資金篩選條件。
          </div>
        ) : (
          results.map((r, idx) => (
            <div
              key={r.id}
              className={`rounded-2xl border bg-white p-4 shadow-sm ${
                idx === 0 ? "border-emerald-300 ring-1 ring-emerald-200" : "border-slate-200"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 font-bold text-white">
                      #{idx + 1} {r.bankShortName}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-semibold ${
                        r.payoutMode === "monthly"
                          ? "bg-sky-100 text-sky-800"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {r.payoutMode === "monthly" ? "按月領息" : r.compoundAtMaturity ? "到期一次（複利）" : "到期一次"}
                    </span>
                    {!r.newFundRequired && (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
                        免新資金
                      </span>
                    )}
                    {r.splitPlan.cappedByLimits && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                        受個人額度上限限制，以 {formatCurrency(r.effectivePrincipal)} 計
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-sm font-bold text-slate-900">{r.title}</div>
                </div>

                <div className="flex items-center gap-4 text-right">
                  <div>
                    <div className="text-[10px] text-slate-400">扣健保後實質年化</div>
                    <div className="tabular-nums text-xl font-extrabold text-emerald-600">
                      {r.effectiveApyPct.toFixed(3)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">期間實拿（扣健保）</div>
                    <div className="tabular-nums text-sm font-bold text-slate-900">
                      {formatCurrency(r.netInterestAfterNhi)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Split plan details */}
              <div className="mt-3 grid grid-cols-1 gap-2 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <span className="block text-[10px] text-slate-400">建議拆單方式</span>
                  <span className="font-semibold text-slate-900">{r.splitPlan.description}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">單筆最高領息金額</span>
                  <span className="tabular-nums font-semibold text-slate-800">
                    {formatCurrency(r.splitPlan.maxSinglePayoutGross)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">
                    二代健保 (2.11%)：不拆 → 拆單後
                  </span>
                  <span className="tabular-nums font-semibold">
                    <span className={r.unsplitNhiFee > 0 ? "text-rose-600 line-through" : "text-slate-500"}>
                      {formatCurrency(r.unsplitNhiFee)}
                    </span>
                    <span className="mx-1 text-slate-400">→</span>
                    <span className={r.splitNhiFee === 0 ? "text-emerald-700" : "text-rose-700"}>
                      {formatCurrency(r.splitNhiFee)}
                    </span>
                    {r.nhiSaved > 0 && (
                      <span className="ml-1 rounded bg-emerald-100 px-1 py-0.5 text-[10px] text-emerald-800">
                        省 {formatCurrency(r.nhiSaved)}
                      </span>
                    )}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-400">10% 預扣稅避險</span>
                  <span className="tabular-nums font-semibold text-slate-800">
                    {r.splitTaxWithheld === 0 ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> $0 免預扣
                      </span>
                    ) : (
                      <span className="text-amber-700">
                        預扣 {formatCurrency(r.splitTaxWithheld)}（報稅可抵）
                      </span>
                    )}
                  </span>
                </div>
              </div>

              {r.splitPlan.staggerDaysAdvice && (
                <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>
                    到期一次領息提醒：<strong>建議錯開不同營業日開立存單</strong>，避免同日到期給付金額遭銀行系統合併計算而觸發二代健保（≥NT$20,000）！
                  </span>
                </div>
              )}

              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Info className="h-3 w-3" /> 掛牌利率 {r.ratePct.toFixed(2)}% × {r.termMonths} 個月（毛息{" "}
                  {formatCurrency(r.grossInterest)}）
                </span>
                <a
                  href={r.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sky-700 hover:underline"
                >
                  官方連結 <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
