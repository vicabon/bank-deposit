import { PromoDeposit, RateTier } from "../types";

export const NHI_THRESHOLD_TWD = 20000;
export const NHI_SAFETY_BUFFER_TWD = 19900;
export const NHI_RATE = 0.0211;

export const TAX_THRESHOLD_TWD = 20010;
export const TAX_RATE = 0.1;

export interface SplitPlan {
  certCount: number;
  standardCertAmount: number;
  remainderAmount: number;
  maxSinglePayoutGross: number;
  description: string;
  staggerDaysAdvice: boolean;
  cappedByLimits: boolean;
  effectivePrincipal: number;
}

export interface CalcResult {
  id: string;
  bankId: string;
  bankShortName: string;
  title: string;
  termMonths: number;
  ratePct: number;
  payoutMode: "monthly" | "maturity";
  compoundAtMaturity: boolean;
  newFundRequired: boolean;
  onlineAvailable: boolean;
  specialQual: boolean;
  effectivePrincipal: number;
  grossInterest: number;
  unsplitSinglePayout: number;
  unsplitNhiFee: number;
  unsplitTaxWithheld: number;
  splitPlan: SplitPlan;
  splitNhiFee: number;
  splitTaxWithheld: number;
  nhiSaved: number;
  taxAvoided: number;
  netInterestAfterNhi: number;
  effectiveApyPct: number;
  sourceUrl: string;
}

function calcPeriodGross(
  principal: number,
  ratePct: number,
  termMonths: number,
  payoutMode: "monthly" | "maturity",
  compoundAtMaturity: boolean
): { totalGross: number; singlePayoutGross: number } {
  const r = ratePct / 100;
  if (payoutMode === "monthly") {
    const monthly = (principal * r) / 12;
    return {
      totalGross: monthly * termMonths,
      singlePayoutGross: monthly,
    };
  }
  const gross = compoundAtMaturity
    ? principal * (Math.pow(1 + r / 12, termMonths) - 1)
    : principal * r * (termMonths / 12);
  return {
    totalGross: gross,
    singlePayoutGross: gross,
  };
}

function calcFeeAndTax(singlePayoutGross: number, times: number): { nhi: number; tax: number } {
  const nhiPer = singlePayoutGross >= NHI_THRESHOLD_TWD ? Math.round(singlePayoutGross * NHI_RATE) : 0;
  const taxPer = singlePayoutGross >= TAX_THRESHOLD_TWD ? Math.round(singlePayoutGross * TAX_RATE) : 0;
  return {
    nhi: nhiPer * times,
    tax: taxPer * times,
  };
}

function maxSafePrincipalForSinglePayout(
  ratePct: number,
  termMonths: number,
  payoutMode: "monthly" | "maturity",
  compoundAtMaturity: boolean
): number {
  const r = ratePct / 100;
  let factor = 0;
  if (payoutMode === "monthly") {
    factor = r / 12;
  } else if (compoundAtMaturity) {
    factor = Math.pow(1 + r / 12, termMonths) - 1;
  } else {
    factor = (r * termMonths) / 12;
  }
  if (factor <= 0) return Number.MAX_SAFE_INTEGER;
  const rawMax = NHI_SAFETY_BUFFER_TWD / factor;
  // Round down to nearest NT$10,000 for practical bank certificate splitting
  const roundedWan = Math.floor(rawMax / 10000) * 10000;
  return roundedWan >= 10000 ? roundedWan : Math.floor(rawMax);
}

export function evaluateOfferForPrincipal(params: {
  id: string;
  bankId: string;
  bankShortName: string;
  title: string;
  termMonths: number;
  ratePct: number;
  preferredPayout: "monthly" | "maturity";
  compoundAtMaturity: boolean;
  newFundRequired: boolean;
  onlineAvailable: boolean;
  specialQual: boolean;
  principal: number;
  minAmount: number | null;
  maxPerCert: number | null;
  maxPerPerson: number | null;
  maxCerts: number | null;
  sourceUrl: string;
}): CalcResult | null {
  const {
    principal,
    termMonths,
    ratePct,
    preferredPayout,
    compoundAtMaturity,
    minAmount,
    maxPerCert,
    maxPerPerson,
    maxCerts,
  } = params;

  if (principal <= 0 || termMonths <= 0 || ratePct <= 0) return null;
  if (minAmount != null && principal < minAmount) return null;

  let cappedByLimits = false;
  let effectivePrincipal = principal;
  if (maxPerPerson != null && effectivePrincipal > maxPerPerson) {
    effectivePrincipal = maxPerPerson;
    cappedByLimits = true;
  }
  if (maxCerts != null && maxPerCert != null && effectivePrincipal > maxCerts * maxPerCert) {
    effectivePrincipal = maxCerts * maxPerCert;
    cappedByLimits = true;
  }

  // Unsplit comparison (single certificate if allowed)
  const unsplit = calcPeriodGross(effectivePrincipal, ratePct, termMonths, preferredPayout, compoundAtMaturity);
  const unsplitFees = calcFeeAndTax(
    unsplit.singlePayoutGross,
    preferredPayout === "monthly" ? Math.max(1, Math.round(termMonths)) : 1
  );

  // Safe principal per certificate to stay below NT$20,000 single payout
  const nhiSafePerCert = maxSafePrincipalForSinglePayout(
    ratePct,
    termMonths,
    preferredPayout,
    compoundAtMaturity
  );
  const certCap =
    maxPerCert != null ? Math.min(nhiSafePerCert, maxPerCert) : nhiSafePerCert;

  // If splitting isn't permitted beyond maxCerts, handle realistically
  let stdCertAmount = certCap;
  let certCount = Math.ceil(effectivePrincipal / Math.max(1, stdCertAmount));
  if (maxCerts != null && certCount > maxCerts) {
    certCount = maxCerts;
    stdCertAmount = Math.ceil(effectivePrincipal / certCount);
  }
  if (minAmount != null && stdCertAmount < minAmount) {
    // Cannot split below minAmount
    stdCertAmount = effectivePrincipal;
    certCount = 1;
  }

  const fullCerts = certCount > 1 ? Math.floor(effectivePrincipal / stdCertAmount) : 1;
  const remainderAmount =
    certCount > 1 ? Math.max(0, effectivePrincipal - fullCerts * stdCertAmount) : 0;
  const totalCerts = remainderAmount > 0 ? fullCerts + 1 : fullCerts;
  const actualStdAmount = certCount > 1 ? stdCertAmount : effectivePrincipal;

  const timesPerCert = preferredPayout === "monthly" ? Math.max(1, Math.round(termMonths)) : 1;
  const fullGross = calcPeriodGross(
    actualStdAmount,
    ratePct,
    termMonths,
    preferredPayout,
    compoundAtMaturity
  );
  const fullFees = calcFeeAndTax(fullGross.singlePayoutGross, timesPerCert);

  let remFees = { nhi: 0, tax: 0 };
  if (remainderAmount > 0) {
    const remGross = calcPeriodGross(
      remainderAmount,
      ratePct,
      termMonths,
      preferredPayout,
      compoundAtMaturity
    );
    remFees = calcFeeAndTax(remGross.singlePayoutGross, timesPerCert);
  }

  const splitNhiFee = fullFees.nhi * fullCerts + remFees.nhi;
  const splitTaxWithheld = fullFees.tax * fullCerts + remFees.tax;
  const netInterestAfterNhi = Math.round(unsplit.totalGross) - splitNhiFee;
  const effectiveApyPct =
    effectivePrincipal > 0
      ? (netInterestAfterNhi / effectivePrincipal) * (12 / termMonths) * 100
      : 0;

  const formatWan = (n: number) =>
    n >= 10000 ? `${+(n / 10000).toFixed(1)}萬` : `NT$${Math.round(n).toLocaleString("zh-TW")}`;

  let description = "";
  if (totalCerts === 1) {
    description = `單筆 ${formatWan(actualStdAmount)}（${preferredPayout === "monthly" ? "按月領息" : "到期一次"}）`;
  } else if (remainderAmount > 0) {
    description = `拆 ${totalCerts} 筆（${fullCerts} 筆 × ${formatWan(actualStdAmount)} + 1 筆 × ${formatWan(remainderAmount)}）`;
  } else {
    description = `拆 ${totalCerts} 筆 × ${formatWan(actualStdAmount)}`;
  }

  return {
    id: params.id,
    bankId: params.bankId,
    bankShortName: params.bankShortName,
    title: params.title,
    termMonths,
    ratePct,
    payoutMode: preferredPayout,
    compoundAtMaturity,
    newFundRequired: params.newFundRequired,
    onlineAvailable: params.onlineAvailable,
    specialQual: params.specialQual,
    effectivePrincipal,
    grossInterest: Math.round(unsplit.totalGross),
    unsplitSinglePayout: Math.round(unsplit.singlePayoutGross),
    unsplitNhiFee: unsplitFees.nhi,
    unsplitTaxWithheld: unsplitFees.tax,
    splitPlan: {
      certCount: totalCerts,
      standardCertAmount: actualStdAmount,
      remainderAmount,
      maxSinglePayoutGross: Math.round(fullGross.singlePayoutGross),
      description,
      staggerDaysAdvice: totalCerts > 1 && preferredPayout === "maturity",
      cappedByLimits,
      effectivePrincipal,
    },
    splitNhiFee,
    splitTaxWithheld,
    nhiSaved: Math.max(0, unsplitFees.nhi - splitNhiFee),
    taxAvoided: Math.max(0, unsplitFees.tax - splitTaxWithheld),
    netInterestAfterNhi,
    effectiveApyPct,
    sourceUrl: params.sourceUrl,
  };
}

export function pickBestTierForCalc(
  promo: PromoDeposit,
  termFilter: string
): RateTier | null {
  const matching = promo.rate_tiers.filter((t) => {
    if (termFilter === "all") return t.term_months >= 2;
    if (termFilter === "3m") return t.term_months >= 2 && t.term_months <= 4;
    if (termFilter === "6m") return t.term_months >= 5 && t.term_months <= 9;
    if (termFilter === "12m+") return t.term_months >= 10;
    return true;
  });
  if (matching.length === 0) return null;
  return matching.reduce((best, cur) => (cur.rate_pct > best.rate_pct ? cur : best));
}
