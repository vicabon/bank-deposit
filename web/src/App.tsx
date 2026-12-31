import { useEffect, useMemo, useState } from "react";
import { Calculator, Database, Landmark, Sparkles, TableProperties } from "lucide-react";
import {
  ArchivedPromoDeposit,
  ArchivedPromosDoc,
  Bank,
  BanksDoc,
  BoardRatesDoc,
  ChangelogDoc,
  HealthDoc,
  MacroRatesDoc,
  PromoDeposit,
  PromoDepositsDoc,
} from "./types";
import { isPromoLiveNow } from "./utils/format";
import { PromoExplorer } from "./components/PromoExplorer";
import { BoardRatesMatrix } from "./components/BoardRatesMatrix";
import { NhiSplitCalculator } from "./components/NhiSplitCalculator";
import { CoverageAndUpdateCenter } from "./components/CoverageAndUpdateCenter";

type TabId = "promos" | "board" | "calculator" | "coverage";

interface LoadedData {
  macro: MacroRatesDoc;
  banksDoc: BanksDoc;
  boardDoc: BoardRatesDoc;
  promoDoc: PromoDepositsDoc;
  archivedDoc: ArchivedPromosDoc;
  changelog: ChangelogDoc;
  health: HealthDoc;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>("promos");
  const [data, setData] = useState<LoadedData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const base = `${import.meta.env.BASE_URL}data/`;
    Promise.all([
      fetch(`${base}macro_rates.json`).then((r) => r.json()),
      fetch(`${base}banks.json`).then((r) => r.json()),
      fetch(`${base}board_rates.json`).then((r) => r.json()),
      fetch(`${base}promo_deposits.json`).then((r) => r.json()),
      fetch(`${base}archived_promos.json`)
        .then((r) => (r.ok ? r.json() : { currency: "TWD", updated_at: "", archived: [] }))
        .catch(() => ({ currency: "TWD", updated_at: "", archived: [] })),
      fetch(`${base}changelog.json`).then((r) => r.json()),
      fetch(`${base}health.json`).then((r) => r.json()),
    ])
      .then(([macro, banksDoc, boardDoc, promoDoc, archivedDoc, changelog, health]) => {
        setData({ macro, banksDoc, boardDoc, promoDoc, archivedDoc, changelog, health });
      })
      .catch((err) => {
        setError(`載入定存資料失敗：${String(err)}`);
      });
  }, []);

  const banksMap = useMemo<Record<string, Bank>>(() => {
    if (!data) return {};
    return Object.fromEntries(data.banksDoc.banks.map((b) => [b.bank_id, b]));
  }, [data]);

  const { livePromos, archivedPromos } = useMemo<{
    livePromos: PromoDeposit[];
    archivedPromos: ArchivedPromoDeposit[];
  }>(() => {
    if (!data) return { livePromos: [], archivedPromos: [] };
    const now = new Date();
    const live: PromoDeposit[] = [];
    const clientExpired: ArchivedPromoDeposit[] = [];
    for (const p of data.promoDoc.promos) {
      if (isPromoLiveNow(p, now)) {
        live.push(p);
      } else {
        clientExpired.push({
          ...p,
          status: p.status === "full" ? "full" : "ended",
          archived_at: data.promoDoc.verified_at,
          archive_reason: p.status === "full" ? "quota_full" : "expired",
        });
      }
    }
    const mergedArchivedMap = new Map<string, ArchivedPromoDeposit>();
    for (const a of [...clientExpired, ...(data.archivedDoc.archived ?? [])]) {
      if (!mergedArchivedMap.has(a.id)) mergedArchivedMap.set(a.id, a);
    }
    return {
      livePromos: live,
      archivedPromos: Array.from(mergedArchivedMap.values()),
    };
  }, [data]);

  const activePromoCount = useMemo(() => {
    return livePromos.filter((p) => !p.eligibility.new_customer_only).length;
  }, [livePromos]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          {error}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        載入台灣 37 家銀行新臺幣定存資料中…
      </div>
    );
  }

  const tabs: { id: TabId; label: string; icon: typeof Sparkles }[] = [
    { id: "promos", label: `台幣優利總覽 (${activePromoCount})`, icon: Sparkles },
    { id: "board", label: "37 家牌告與大額斷崖", icon: TableProperties },
    { id: "calculator", label: "二代健保 2.11% 拆單精算", icon: Calculator },
    { id: "coverage", label: "覆蓋地圖與手動更新", icon: Database },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  純新臺幣 TWD
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                  Zero-Token 優先更新
                </span>
              </div>
              <h1 className="mt-1 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
                台灣 37 家銀行台幣定存瀏覽器
              </h1>
              <p className="mt-0.5 text-xs text-slate-500">
                一般牌告 × 優利定存專案全條件 × 二代健保補充保費（2.11%）與 10% 預扣稅拆單精算
              </p>
            </div>

            <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs">
              <Landmark className="h-5 w-5 shrink-0 text-emerald-700" />
              <div>
                <div className="font-bold text-emerald-900">
                  台灣央行重貼現率{" "}
                  <span className="tabular-nums text-sm">
                    {data.macro.current.discount_rate_pct.toFixed(3)}%
                  </span>{" "}
                  <span className="text-rose-700">
                    (+{data.macro.current.change_pct.toFixed(3)}%)
                  </span>
                </div>
                <div className="text-[11px] text-emerald-800">
                  {data.macro.current.announced_date} 升息半碼・{data.macro.current.effective_date} 生效
                </div>
              </div>
            </div>
          </div>

          {/* Nav Tabs */}
          <nav className="mt-4 flex gap-1.5 overflow-x-auto pb-0.5">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                    isActive
                      ? "bg-slate-900 text-white shadow-sm"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        {activeTab === "promos" && (
          <PromoExplorer
            promos={livePromos}
            archivedPromos={archivedPromos}
            banksMap={banksMap}
            verifiedAt={data.promoDoc.verified_at}
          />
        )}
        {activeTab === "board" && (
          <BoardRatesMatrix
            rates={data.boardDoc.rates}
            banksMap={banksMap}
            verifiedAt={data.boardDoc.verified_at}
          />
        )}
        {activeTab === "calculator" && (
          <NhiSplitCalculator
            promos={livePromos}
            boardRates={data.boardDoc.rates}
            banksMap={banksMap}
          />
        )}
        {activeTab === "coverage" && (
          <CoverageAndUpdateCenter
            banks={data.banksDoc.banks}
            macro={data.macro}
            health={data.health}
            changelog={data.changelog}
          />
        )}
      </main>

      <footer className="mt-8 border-t border-slate-200 bg-white py-5 text-center text-[11px] text-slate-500">
        本網站資料僅供整理參考（純新臺幣 TWD，不含外幣）。實際利率、剩餘額度、新資金基準日與承作條件請以各銀行官方公告與當下 App／臨櫃顯示為準。
      </footer>
    </div>
  );
}
