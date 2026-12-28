import { useMemo, useState } from "react";
import { AlertCircle, ArrowUpRight, ExternalLink, Search, TrendingUp } from "lucide-react";
import { Bank, BankCategory, BoardRateEntry } from "../types";
import { CATEGORY_LABELS, formatRate, formatTwdShort } from "../utils/format";

interface Props {
  rates: BoardRateEntry[];
  banksMap: Record<string, Bank>;
  verifiedAt: string;
}

export function BoardRatesMatrix({ rates, banksMap, verifiedAt }: Props) {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"all" | BankCategory>("all");
  const [mode, setMode] = useState<"fixed" | "floating">("fixed");

  const maxRates = useMemo(() => {
    const getMax = (selector: (r: BoardRateEntry) => number | null | undefined) => {
      let m = -1;
      for (const r of rates) {
        const v = selector(r);
        if (v != null && v > m) m = v;
      }
      return m > 0 ? m : null;
    };
    return {
      t1m: getMax((r) => r.time_deposit["1m"]?.[mode]),
      t3m: getMax((r) => r.time_deposit["3m"]?.[mode]),
      t6m: getMax((r) => r.time_deposit["6m"]?.[mode]),
      t1y: getMax((r) => r.time_deposit["1y"]?.[mode]),
      s1y: getMax((r) => r.savings_deposit["1y"]?.[mode]),
      s3y: getMax((r) => r.savings_deposit["3y"]?.[mode]),
    };
  }, [rates, mode]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rates
      .filter((r) => {
        const b = banksMap[r.bank_id];
        if (!b) return false;
        if (categoryFilter !== "all" && b.category !== categoryFilter) return false;
        if (q) {
          const hay = `${b.name} ${b.short_name} ${b.code} ${r.large_deposit_note}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const av = a.savings_deposit["1y"]?.[mode] ?? a.time_deposit["1y"]?.[mode] ?? -1;
        const bv = b.savings_deposit["1y"]?.[mode] ?? b.time_deposit["1y"]?.[mode] ?? -1;
        return bv - av;
      });
  }, [rates, banksMap, search, categoryFilter, mode]);

  const cellClass = (val: number | null | undefined, colMax: number | null) => {
    if (val == null) return "text-slate-300";
    if (colMax != null && val === colMax) {
      return "rounded bg-emerald-100 px-1.5 py-0.5 font-extrabold text-emerald-800";
    }
    return "text-slate-700";
  };

  return (
    <div className="space-y-4">
      {/* Highlights */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-emerald-900">
            <TrendingUp className="h-4 w-4" /> 1 年期定儲固定最高
          </div>
          <p className="mt-1 text-emerald-800">
            LINE Bank <strong>1.935%</strong> ＞ 聯邦 <strong>1.910%</strong>（實體最高）＞ 一銀／板信{" "}
            <strong>1.890%</strong>（公股最高一銀）
          </p>
        </div>

        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-rose-900">
            <AlertCircle className="h-4 w-4" /> 大額降息斷崖警示
          </div>
          <p className="mt-1 text-rose-800">
            多數銀行 ≥300–500 萬後 1Y 驟降至 <strong>0.665%–0.96%</strong>；<strong>土銀公告 2027/02/15 調升門檻至 ≥500 萬</strong>。
          </p>
        </div>

        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-sky-900">
            <ArrowUpRight className="h-4 w-4" /> 超大額逆勢加碼特例
          </div>
          <p className="mt-1 text-sky-800">
            瑞興 <strong>≥5,000 萬 1Y 定儲 2.78%</strong>、陽信 <strong>≥1 億固定 2.10%</strong>、台中銀 2,000 萬~2 億固定 1.825% 不降息。
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜尋銀行名稱／代碼"
              className="w-48 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs outline-none focus:border-emerald-500"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as typeof categoryFilter)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">全部類別（37 家）</option>
            {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold">
          <button
            onClick={() => setMode("fixed")}
            className={`rounded-lg px-3 py-1 transition ${
              mode === "fixed" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
            }`}
          >
            固定利率
          </button>
          <button
            onClick={() => setMode("floating")}
            className={`rounded-lg px-3 py-1 transition ${
              mode === "floating" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
            }`}
          >
            機動利率
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-[980px] divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 px-4 py-3 text-left font-semibold">
                銀行（代碼）
              </th>
              <th className="px-2 py-3 text-center font-semibold">起存</th>
              <th className="px-2 py-3 text-right font-semibold">1M 定存</th>
              <th className="px-2 py-3 text-right font-semibold">3M 定存</th>
              <th className="px-2 py-3 text-right font-semibold">6M 定存</th>
              <th className="px-2 py-3 text-right font-semibold">1Y 定存</th>
              <th className="px-2 py-3 text-right font-semibold">1Y 定儲</th>
              <th className="px-2 py-3 text-right font-semibold">3Y 定儲</th>
              <th className="px-3 py-3 text-left font-semibold">大額門檻與斷崖 / 逆勢特例</th>
              <th className="px-3 py-3 text-center font-semibold">來源</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((r) => {
              const bank = banksMap[r.bank_id];
              if (!bank) return null;
              const isCliff =
                r.large_deposit_1y.time_fixed != null &&
                r.large_deposit_1y.time_fixed < 1.3;
              const hasBonus = r.large_deposit_1y.special_high_tiers.length > 0;
              return (
                <tr
                  key={r.bank_id}
                  className={`hover:bg-slate-50 ${
                    bank.tier === "C" ? "bg-slate-50/70 text-slate-500" : ""
                  }`}
                >
                  <td className="sticky left-0 z-10 bg-inherit px-4 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="tabular-nums text-[10px] text-slate-400">{bank.code}</span>
                      <span className="font-semibold text-slate-900">{bank.short_name}</span>
                      {bank.retail_status === "merging_2027_01_01" && (
                        <span className="rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-800">
                          2027/1/1 合併
                        </span>
                      )}
                      {bank.retail_status === "exited_retail" && (
                        <span className="rounded bg-slate-200 px-1 py-0.5 text-[10px] text-slate-600">
                          僅企金
                        </span>
                      )}
                      {r.needs_live_sync && (
                        <span className="rounded bg-sky-50 px-1 py-0.5 text-[10px] text-sky-700 ring-1 ring-sky-200">
                          待同步
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-2.5 text-center text-slate-600">
                    {formatTwdShort(r.min_deposit_twd)}
                  </td>
                  <td className="tabular-nums px-2 py-2.5 text-right">
                    <span className={cellClass(r.time_deposit["1m"]?.[mode], maxRates.t1m)}>
                      {formatRate(r.time_deposit["1m"]?.[mode])}
                    </span>
                  </td>
                  <td className="tabular-nums px-2 py-2.5 text-right">
                    <span className={cellClass(r.time_deposit["3m"]?.[mode], maxRates.t3m)}>
                      {formatRate(r.time_deposit["3m"]?.[mode])}
                    </span>
                  </td>
                  <td className="tabular-nums px-2 py-2.5 text-right">
                    <span className={cellClass(r.time_deposit["6m"]?.[mode], maxRates.t6m)}>
                      {formatRate(r.time_deposit["6m"]?.[mode])}
                    </span>
                  </td>
                  <td className="tabular-nums px-2 py-2.5 text-right">
                    <span className={cellClass(r.time_deposit["1y"]?.[mode], maxRates.t1y)}>
                      {formatRate(r.time_deposit["1y"]?.[mode])}
                    </span>
                  </td>
                  <td className="tabular-nums px-2 py-2.5 text-right">
                    <span className={cellClass(r.savings_deposit["1y"]?.[mode], maxRates.s1y)}>
                      {formatRate(r.savings_deposit["1y"]?.[mode])}
                    </span>
                  </td>
                  <td className="tabular-nums px-2 py-2.5 text-right">
                    <span className={cellClass(r.savings_deposit["3y"]?.[mode], maxRates.s3y)}>
                      {formatRate(r.savings_deposit["3y"]?.[mode])}
                    </span>
                  </td>
                  <td className="max-w-[300px] px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {r.large_deposit_threshold_twd != null && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            isCliff
                              ? "bg-rose-100 text-rose-700"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          門檻 {formatTwdShort(r.large_deposit_threshold_twd)}
                        </span>
                      )}
                      {hasBonus && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                          逆勢高息
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-snug text-slate-600">
                      {r.large_deposit_note}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <a
                      href={r.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center rounded-lg p-1 text-sky-700 hover:bg-sky-50"
                      title={`官方牌告（生效日 ${r.effective_date}）`}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="px-1 text-[11px] text-slate-500">
        註：驗證基準日 {verifiedAt}。空白「—」代表該行未提供該項目（如純網銀無機動、渣打個人僅固定、滙豐無新承作定儲）或動態 SPA 頁面待央行 OpenData 同步補齊。
      </div>
    </div>
  );
}
