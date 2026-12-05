/**
 * T-231: the two emails of a UK business's phone line approval (pure; the sending is in
 * uk-register.ts): "Your Murph phone line is ready" once the number is given, and "one detail to
 * fix" when the details were not approved. One button each: the Phone tab.
 */
import { ASSISTANT_NAME, PRODUCT_NAME, emailFootnote, emailShell, phoneDisplay, productLogoRow } from '@qolumns/shared'

const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

function page(input: { title: string; label: string; heading: string; paragraphs: string[]; href: string; button: string; role: string }): string {
  return emailShell({
    title: input.title,
    above: productLogoRow(),
    below: emailFootnote(PRODUCT_NAME),
    content: `<p style="margin:0;font-size:14px;color:#626C66;">${escape(input.label)}</p>
      <h1 style="margin:8px 0 0;font-size:24px;font-weight:700;color:#1B2823;" data-role="heading">${escape(input.heading)}</h1>
      ${input.paragraphs.map((p) => `<p style="margin:16px 0 0;font-size:15px;line-height:1.5;color:#4F5D57;">${p}</p>`).join('\n      ')}
      <table role="presentation" style="width:100%;margin:24px 0 4px;"><tr><td style="text-align:center;"><a href="${escape(input.href)}" data-role="${input.role}" style="display:inline-block;padding:14px 28px;background-color:#205E56;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:15px;border-radius:8px;">${escape(input.button)}</a></td></tr></table>`,
  })
}

/** Where the button goes: Assistant Murph › Phone */
export const phoneTabUrl = (appUrl: string) => `${appUrl.replace(/\/+$/, '')}/app/assistant?tab=phone`

export function lineReadyEmail(input: { businessName: string; number: string; appUrl: string }): { subject: string; html: string } {
  return {
    subject: `Your ${ASSISTANT_NAME} phone line is ready`,
    html: page({
      title: `Your ${ASSISTANT_NAME} phone line is ready`,
      label: input.businessName,
      heading: `Your ${ASSISTANT_NAME} phone line is ready`,
      paragraphs: [
        `Your business is approved, and your ${ASSISTANT_NAME} number is <strong style="white-space:nowrap;">${escape(phoneDisplay(input.number))}</strong>.`,
        `Open the Phone tab to choose which calls ${ASSISTANT_NAME} takes and to send your calls to her. It takes a few minutes.`,
      ],
      href: phoneTabUrl(input.appUrl),
      button: 'Open the Phone tab',
      role: 'open-phone',
    }),
  }
}

export function notApprovedEmail(input: { businessName: string; reason: string; needsId: boolean; appUrl: string }): { subject: string; html: string } {
  return {
    subject: `Your ${ASSISTANT_NAME} phone line: one thing to fix`,
    html: page({
      title: 'One thing to fix',
      label: input.businessName,
      heading: 'Your details were not approved yet',
      paragraphs: [
        `The phone company that provides UK numbers could not approve your business details for your ${ASSISTANT_NAME} phone line. It said:`,
        `<em>${escape(input.reason)}</em>`,
        input.needsId
          ? 'For a business with no company number it asks for a photo ID and a proof of address. You can add them on the Phone tab; they are deleted once you are approved.'
          : 'Fix the detail on the Phone tab and send it again. It costs nothing.',
        `${ASSISTANT_NAME} keeps answering on your website and quote link meanwhile.`,
      ],
      href: phoneTabUrl(input.appUrl),
      button: input.needsId ? 'Add my documents' : 'Fix my details',
      role: 'fix-details',
    }),
  }
}
