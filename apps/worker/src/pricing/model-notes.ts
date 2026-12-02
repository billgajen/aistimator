/**
 * T-225 (the 30 Nov 2026 review): a warning the photo-reading model wrote, and its reason for
 * recommending a site visit, are shown to the customer among the estimate's notes. The model reads
 * the customer's photos and note, so text in either can end up in its warning word for word: a
 * web address, a price, a discount. Such a line is the model's (or a stranger's), never the
 * business's, and it is left out of what the customer reads.
 *
 * What is kept is everything else, unchanged: "The photo is dark", "No images provided", "Access
 * looks tight". Pure, and it knows no trade, service or price of anybody's.
 */

/**
 * A web or email address: a scheme, "www.", a name with a path, or a name ending in a common top-level
 * domain (only endings that are not also everyday words: a full stop with no space after it is common in a note)
 */
const ADDRESS = /https?:|www\.|[a-z0-9-]+\.[a-z]{2,}\/|[a-z0-9._-]+@[a-z0-9-]+\.[a-z]{2,}|\b[a-z0-9-]{2,}\.(?:com|net|org|io|uk|ca|au|biz|xyz)\b/i
/**
 * An amount of money: a currency sign or code beside a figure, or a figure beside a word of money.
 * "Pounds" is not among the words: beside a figure it is as often a weight ("about 200 pounds"), and a
 * note about a heavy item must stay. (The assistant's own price filter, in the web app, has its own list.)
 */
const MONEY = /[£$€¥₹]\s?\d|\d\s?[£$€¥₹]|\b(?:usd|gbp|eur|cad|aud|nzd|inr)\s?\d|\b\d[\d,.]*\s?(?:usd|gbp|eur|cad|aud|nzd|inr|dollars?|euros?|pence|cents?|rupees?)\b/i
/** A give-away: a share off, or a word for one */
const GIVE_AWAY = /\b\d[\d.]*\s?%\s?(?:off|discount)\b|\b(?:discounts?|coupons?|vouchers?|promo(?:tion)?\s?codes?|refunds?|free of charge|no charge)\b/i

/** The note exactly as it was given when the customer may read it, or null when it is not one to show */
export function customerSafeModelNote(text: unknown): string | null {
  if (typeof text !== 'string' || !text.trim()) return null
  if (ADDRESS.test(text) || MONEY.test(text) || GIVE_AWAY.test(text)) return null
  return text
}
