/**
 * T-232: the affiliate programme's terms in one place. The Affiliate Terms page (/affiliate-terms) prints
 * these. The affiliate platform (not yet chosen, T-232b) must be set to the same figures:
 * change both together.
 */
export const AFFILIATE_TERMS_PATH = '/affiliate-terms'

export const AFFILIATE_PROGRAM = {
  /** Share of what a referred business pays us, on every payment */
  commissionPercent: 30,
  /** For how long after the business first pays */
  commissionMonths: 12,
  /** How long a click on a referral link counts */
  cookieDays: 60,
  /** Paid out once the balance reaches this, in US dollars */
  payoutThresholdUsd: 50,
} as const
