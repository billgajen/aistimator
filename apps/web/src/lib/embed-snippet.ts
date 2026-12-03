/**
 * The website code (public/qolumns-app.js, T-227) — pure. Shared by "Get it live" and the setup flow's last step.
 *
 * - floating: one script tag; the button sits in a corner of every page it is on.
 * - inline:   a div where the form goes (it carries the key) and the script. Any number of divs on a page.
 * - link:     no code: the quote link, for a builder's own button.
 */
import { EMBED_NAMES, PRODUCT_NAME } from '@qolumns/shared'

export type WebsiteLook = 'floating' | 'inline' | 'link'

/** The script's address on this app */
export function appScriptUrl(appOrigin: string): string {
  return `${appOrigin}/${EMBED_NAMES.appScript}`
}

/** The code to paste for a look. `link` is only needed for the no-code look (it is the code then). */
export function embedSnippet(opts: {
  appOrigin: string
  tenantKey: string
  placement: WebsiteLook
  experience?: 'form' | 'conversational'
  link?: string
}): string {
  const displayAttr = opts.experience === 'conversational' ? ` data-display-mode="conversational"` : ''
  const src = appScriptUrl(opts.appOrigin)
  if (opts.placement === 'link') return opts.link ?? ''
  if (opts.placement === 'floating') {
    return `<!-- ${PRODUCT_NAME} Widget (Floating) -->
<script src="${src}" data-tenant-key="${opts.tenantKey}" data-mode="floating"${displayAttr} async></script>`
  }
  return `<!-- ${PRODUCT_NAME} Widget (Inline) -->
<div data-qolumns-form data-tenant-key="${opts.tenantKey}"${displayAttr}></div>
<script src="${src}" async></script>`
}

/** A whole small web page using the business's key, showing all three ways at once */
export function examplePage(opts: { appOrigin: string; tenantKey: string; link: string; businessName: string }): string {
  const src = appScriptUrl(opts.appOrigin)
  const name = opts.businessName.replace(/[<>&"]/g, '')
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${name}: get a quote</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; color: #1B2823; }
    main { max-width: 760px; margin: 0 auto; padding: 32px 20px; }
    .quote-button { display: inline-block; padding: 12px 20px; border-radius: 999px; background: #205E56; color: #fff; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <main>
    <h1>${name}</h1>

    <!-- 1. A simple button: no code needed, it opens your quote page -->
    <p><a class="quote-button" href="${opts.link}">Get an instant quote</a></p>

    <!-- 2. The form on the page (add as many as you like) -->
    <h2>Get your price now</h2>
    <div data-qolumns-form data-tenant-key="${opts.tenantKey}"></div>
  </main>

  <!-- 3. The floating button, and the script for both (once per page, at the end) -->
  <script src="${src}" data-tenant-key="${opts.tenantKey}" data-mode="floating" async></script>
</body>
</html>`
}

/** What a developer may set, and the hosts a strict Content-Security-Policy must allow */
export function developerNotes(appOrigin: string): { options: Array<[string, string]>; csp: string } {
  return {
    options: [
      ['data-button-text', 'The floating button\'s words (up to 60 characters)'],
      ['data-color', 'Its colour: #hex or rgb(). data-text-color sets the words\' colour'],
      ['data-side', 'right (default) or left'],
      ['data-offset / data-offset-x', 'Pixels from the bottom / from the side (24 by default): clear of a cookie banner or chat bubble'],
      ['data-size', 'small, medium (default) or large'],
      ['data-z-index', 'Stacking order (2147483000 by default)'],
      ['data-service-id', 'Open on one service (on the script or on a form\'s div)'],
      ['data-height', 'On a form\'s div: pixels kept free while it loads (620 by default)'],
      ['QolumnsWidget.open() / .close()', 'Open or close the floating form from your own button'],
      ['QolumnsWidget.on(\'opened\' | \'closed\' | \'submitted\', fn)', 'Events, also sent on document as qolumns:opened, qolumns:closed, qolumns:submitted'],
    ],
    csp: `script-src ${appOrigin}; frame-src ${appOrigin}; connect-src ${appOrigin}`,
  }
}
