/**
 * T-232: the affiliate programme's terms in one place. The Affiliate Terms page (/affiliate-terms) prints
 * these. The affiliate platform (Affonso since T-233) must be set to the same figures:
 * change both together. T-233: the cookie's days are also the pixel's `data-cookie_duration` (lib/affonso.ts).
 */
export const AFFILIATE_TERMS_PATH = '/affiliate-terms'
/** T-238: the partner programme's own site (Affonso), linked from the footer beside the Affiliate Terms */
export const PARTNERS_SITE_URL = 'https://qolumnspartners.affonso.io'

export const AFFILIATE_PROGRAM = {
  /** Share of what a referred business pays us, on every payment */
  commissionPercent: 30,
  /** For how long after the business first pays */
  commissionMonths: 12,
  /** How long a click on a referral link counts */
  /** T-233: 90, as Affonso's snippet sets it (was 60) */
  cookieDays: 90,
  /** Paid out once the balance reaches this, in US dollars */
  payoutThresholdUsd: 50,
} as const
