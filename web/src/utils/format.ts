import { BankCategory, InterestPayout, PromoStatus } from "../types";

export const CATEGORY_LABELS: Record<BankCategory, string> = {
  public: "公股行庫",
  major_private: "大型民營",
  mid_private: "中小型民營",
  foreign: "外商銀行",
  regional: "地區銀行",
  digital: "數位銀行",
  neobank: "純網銀",
};

export const STATUS_LABELS: Record<PromoStatus, string> = {
  active: "進行中",
  upcoming: "即將開跑",
  near_full: "逼近額滿",
  full: "已額滿",
  ended: "已截止",
};

export const PAYOUT_LABELS: Record<InterestPayout, string> = {
  monthly: "僅限月領息",
  maturity: "到期一次",
  both: "可選月領／到期",
  unknown: "詳洽銀行",
};

export function formatTwdShort(amount: number | null | undefined): string {
  if (amount == null) return "無明訂";
  if (amount >= 100000000) {
    const val = amount / 100000000;
    return `${Number.isInteger(val) ? val : val.toFixed(1)} 億`;
  }
  if (amount >= 10000) {
    const val = amount / 10000;
    return `${Number.isInteger(val) ? val : val.toFixed(1)} 萬`;
  }
  return `${amount.toLocaleString("zh-TW")} 元`;
}

export function formatCurrency(amount: number): string {
  return `NT$${Math.round(amount).toLocaleString("zh-TW")}`;
}

export function formatRate(rate: number | null | undefined, digits = 3): string {
  if (rate == null) return "—";
  return `${rate.toFixed(digits)}%`;
}

export function daysUntil(dateStr: string | null | undefined, refDateStr?: string): number | null {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00+08:00`);
  const ref = refDateStr
    ? new Date(`${refDateStr}T00:00:00+08:00`)
    : new Date();
  const diffMs = target.getTime() - ref.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export const ARCHIVE_REASON_LABELS: Record<string, string> = {
  expired: "已截止",
  quota_full: "已額滿",
  terminated: "已提前終止",
  bank_merged: "銀行合併停辦",
};

export function isPromoLiveNow(promo: { status: PromoStatus; end_date: string | null; cutoff_time: string | null }, now = new Date()): boolean {
  if (promo.status !== "active" && promo.status !== "upcoming" && promo.status !== "near_full") {
    return false;
  }
  if (!promo.end_date) return true;
  const hhmm = promo.cutoff_time && /^\d{2}:\d{2}$/.test(promo.cutoff_time) ? promo.cutoff_time : "23:59";
  const deadline = new Date(`${promo.end_date}T${hhmm}:59+08:00`);
  return now.getTime() <= deadline.getTime();
}

export function isOnlineOnlyChannel(channels: string[]): boolean {
  return (
    channels.length > 0 &&
    channels.every((c) => c === "App" || c === "網銀")
  );
}

export function hasSpecialQualification(promo: {
  eligibility: {
    wealth_aum_min_twd: number | null;
    invite_only: boolean;
    age_min: number | null;
  };
}): boolean {
  return (
    promo.eligibility.wealth_aum_min_twd != null ||
    promo.eligibility.invite_only ||
    promo.eligibility.age_min != null
  );
}
