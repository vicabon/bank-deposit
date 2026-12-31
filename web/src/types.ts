export type BankCategory =
  | "public"
  | "major_private"
  | "mid_private"
  | "foreign"
  | "regional"
  | "digital"
  | "neobank";

export type BankTier = "A1" | "A2" | "B" | "C";

export type RetailStatus = "active" | "merging_2027_01_01" | "exited_retail";

export type PromoStatus = "active" | "upcoming" | "near_full" | "full" | "ended";

export type InterestPayout = "monthly" | "maturity" | "both" | "unknown";

export interface MacroRatesDoc {
  currency: string;
  source: string;
  source_url: string;
  opendata_api_url: string;
  current: {
    discount_rate_pct: number;
    change_pct: number;
    announced_date: string;
    effective_date: string;
    summary: string;
  };
  history: {
    effective_date: string;
    announced_date: string;
    discount_rate_pct: number;
    change_pct: number;
    note: string;
  }[];
}

export interface Bank {
  bank_id: string;
  code: string;
  name: string;
  short_name: string;
  category: BankCategory;
  tier: BankTier;
  retail_status: RetailStatus;
  successor_bank_id: string | null;
  board_rate_url: string;
  promo_url: string | null;
  notes: string;
}

export interface BanksDoc {
  currency: string;
  verified_at: string;
  total_count: number;
  banks: Bank[];
}

export interface RatePair {
  fixed: number | null;
  floating: number | null;
}

export interface SpecialHighTier {
  min_twd: number;
  term_months: number;
  rate: number;
  label: string;
}

export interface BoardRateEntry {
  bank_id: string;
  effective_date: string;
  min_deposit_twd: number | null;
  large_deposit_threshold_twd: number | null;
  large_deposit_note: string;
  time_deposit: {
    "1m": RatePair | null;
    "3m": RatePair | null;
    "6m": RatePair | null;
    "9m": RatePair | null;
    "1y": RatePair | null;
    "2y": RatePair | null;
    "3y": RatePair | null;
  };
  savings_deposit: {
    "1y": RatePair | null;
    "2y": RatePair | null;
    "3y": RatePair | null;
  };
  large_deposit_1y: {
    time_fixed: number | null;
    savings_fixed: number | null;
    special_high_tiers: SpecialHighTier[];
  };
  source_url: string;
  needs_live_sync: boolean;
}

export interface BoardRatesDoc {
  currency: string;
  verified_at: string;
  note: string;
  rates: BoardRateEntry[];
}

export interface RateTier {
  term_months: number;
  term_label: string;
  rate_pct: number;
  rate_type: "fixed" | "floating" | "stepped";
  min_amount_twd: number | null;
  max_amount_twd: number | null;
  tier_condition: string;
}

export interface PromoDeposit {
  id: string;
  bank_id: string;
  name: string;
  status: PromoStatus;
  headline_rate_pct: number;
  headline_term_months: number;
  rate_tiers: RateTier[];
  eligibility: {
    new_customer_only: boolean;
    wealth_aum_min_twd: number | null;
    wealth_label: string | null;
    invite_only: boolean;
    age_min: number | null;
    digital_account_only: boolean;
    summary: string;
  };
  funding: {
    new_fund_required: boolean;
    new_fund_base_date: string | null;
    new_fund_note: string;
  };
  limits: {
    min_amount_twd: number | null;
    max_per_cert_twd: number | null;
    max_per_person_twd: number | null;
    max_certs: number | null;
    total_quota_twd: number | null;
    quota_note: string;
  };
  interest_payout: InterestPayout;
  compound_at_maturity: boolean;
  channels: string[];
  start_date: string | null;
  end_date: string | null;
  cutoff_time: string | null;
  early_termination_rule: string;
  auto_renew_allowed: boolean;
  pledge_allowed: boolean;
  source_url: string;
  verified_at: string;
  needs_manual_check: boolean;
}

export interface PromoDepositsDoc {
  currency: string;
  verified_at: string;
  promos: PromoDeposit[];
}

export interface ArchivedPromoDeposit extends PromoDeposit {
  archived_at: string;
  archive_reason: string;
}

export interface ArchivedPromosDoc {
  currency: string;
  updated_at: string;
  archived: ArchivedPromoDeposit[];
}

export interface ChangelogDoc {
  entries: {
    date: string;
    scope: string;
    tokens_used: number;
    summary: string;
  }[];
}

export interface HealthDoc {
  updated_at: string;
  total_banks: number;
  zero_token_runs: number;
  total_llm_tokens_used: number;
  banks: Record<
    string,
    {
      status: string;
      tier: BankTier;
      last_checked: string;
      zero_token_runs: number;
      llm_tokens_used: number;
      note: string;
    }
  >;
}
