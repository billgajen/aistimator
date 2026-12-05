/**
 * T-232: the affiliate programme (run on Reditus), its terms in one place. The Affiliate Terms page
 * (/affiliate-terms) prints these; the same figures are set in the Reditus dashboard by the owner, which is
 * what actually counts and pays commission. Change both together.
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
  /** Where partners sign up, see their numbers and are paid */
  platform: 'Reditus',
} as const
