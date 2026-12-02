/**
 * T-224 (D4): the address of a business's logo on its own pages.
 *
 * Until now the request form's settings, the customer's quote page and the branding settings each
 * handed out a freshly signed storage address for the logo on every request. Its signature changed
 * every time, so no browser could keep the picture. They now give the logo's own lasting address,
 * `/api/public/logo/<id>` (T-201), which answers with a cache header.
 *
 * Two checks, both kept:
 *   - at each place the address is given, first: the picture is an image of THIS business's own
 *     (T-221's `ownLogoKey`: an id that points at another business's file gets no address at all);
 *   - in the logo route itself: it serves a picture only when it is the logo that picture's own
 *     business has set today.
 *
 * The address is relative on purpose: every page that shows it is served by us (the main address, a
 * business's own address, the form's frame), and each of those serves `/api/public/`. Emails and
 * PDFs do not use this (an email needs a whole address: `businessLogoUrl`; a PDF embeds the file).
 */
import { BUSINESS_LOGO_PATH } from '@qolumns/shared'

/** The same shape of id the logo route accepts: anything else would be a broken picture */
const LOGO_ID = /^[A-Za-z0-9_-]{6,80}$/

/** `/api/public/logo/<id>`, or null for an id the logo route would refuse */
export function logoAddress(logoAssetId: unknown): string | null {
  return typeof logoAssetId === 'string' && LOGO_ID.test(logoAssetId) ? `${BUSINESS_LOGO_PATH}/${logoAssetId}` : null
}
