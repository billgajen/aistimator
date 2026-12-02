/**
 * T-225 (E1): the words of the four account emails to a business (pure; the sending is the
 * worker's for the first and the web app's for the other three):
 *
 *   - "Your data is ready to download"            a copy of its data has been made
 *   - "Your account will be deleted on <date>"    the account was closed; how to keep it
 *   - "Your account is open again"                it was kept
 *   - "Your account has been deleted"             the last one, after the deletion
 *
 * Each says what happened, what happens next and when, in plain words, with at most one button.
 * They go to the address the account signs in with. The page is the one every email uses
 * (`emailShell`), with the product's logo above the card, like the billing emails.
 */
import { ACCOUNT_DATA, accountDate, type AccountActor } from './account-data'
import { ASSISTANT_NAME } from './assistant'
import { PRODUCT_NAME, SUPPORT_EMAIL } from './brand'
import { emailFootnote, emailShell } from './email-shell'
import { productLogoRow } from './product-logo'

export interface AccountEmail {
  subject: string
  html: string
}

const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

/** `paragraphs` are plain text: they are escaped here */
function page(input: { title: string; label?: string; heading: string; paragraphs: string[]; button?: { href: string; label: string; role: string } }): string {
  const button = input.button
    ? `<table role="presentation" style="width:100%;margin:24px 0 4px;"><tr><td style="text-align:center;"><a href="${escape(input.button.href)}" data-role="${input.button.role}" style="display:inline-block;padding:14px 28px;background-color:#205E56;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:15px;border-radius:8px;">${escape(input.button.label)}</a></td></tr></table>`
    : ''
  return emailShell({
    title: input.title,
    above: productLogoRow(),
    below: emailFootnote(PRODUCT_NAME),
    content: `${input.label ? `<p style="margin:0;font-size:14px;color:#626C66;">${escape(input.label)}</p>` : ''}
      <h1 style="margin:8px 0 0;font-size:24px;font-weight:700;color:#1B2823;" data-role="heading">${escape(input.heading)}</h1>
      ${input.paragraphs
        .filter(Boolean)
        .map((p) => `<p style="margin:16px 0 0;font-size:15px;line-height:1.5;color:#4F5D57;">${escape(p)}</p>`)
        .join('\n      ')}
      ${button}`,
  })
}

/** What is in a copy, and what is not: the same sentence on the page and in the email */
export const EXPORT_CONTENTS_LINE = 'It has your quotes, your customers, your services and your settings, as spreadsheet (CSV) and JSON files in one zip file. Photos and PDFs are not in it.'

export function exportReadyEmail(input: { businessName: string; settingsUrl: string; expiresAt: string; by: AccountActor }): AccountEmail {
  return {
    subject: 'Your data is ready to download',
    html: page({
      title: 'Your data is ready',
      label: input.businessName,
      heading: 'Your data is ready to download.',
      paragraphs: [
        input.by === 'admin' ? `Our support team made a copy of your ${PRODUCT_NAME} data for you.` : `The copy of your ${PRODUCT_NAME} data you asked for is ready.`,
        EXPORT_CONTENTS_LINE,
        `Sign in to download it from Settings. It is kept until ${accountDate(input.expiresAt)} (${ACCOUNT_DATA.exportLinkDays} days) and then deleted. You can ask for a new copy at any time.`,
        'It holds your customers’ contact details, so keep the file somewhere safe.',
      ],
      button: { href: input.settingsUrl, label: 'Download my data', role: 'download-data' },
    }),
  }
}

/** What closing did to the plan (lib/account/closure.ts decides it; these are the words for it) */
export type ClosePlanOutcome = 'will_not_renew' | 'already_ending' | 'no_plan'

const CLOSE_PLAN_LINES: Record<ClosePlanOutcome, string> = {
  will_not_renew: 'Your plan will not renew, and nothing more will be charged for it.',
  already_ending: 'Your plan was already set to end, and it will not renew.',
  no_plan: '',
}

export function accountClosingEmail(input: { businessName: string; deleteAfter: string; settingsUrl: string; by: AccountActor; plan: ClosePlanOutcome }): AccountEmail {
  const day = accountDate(input.deleteAfter)
  return {
    subject: `Your account will be deleted on ${day}`,
    html: page({
      title: 'Your account is closing',
      label: input.businessName,
      heading: `Your account will be deleted on ${day}.`,
      paragraphs: [
        input.by === 'admin' ? `Our support team closed your ${PRODUCT_NAME} account today.` : `You closed your ${PRODUCT_NAME} account today.`,
        `From now on your website form, your quote link, ${ASSISTANT_NAME} and WhatsApp take no new requests. Estimates you have already sent still open for your customers.`,
        CLOSE_PLAN_LINES[input.plan],
        `On ${day} the account and everything in it is deleted for good: your quotes, your customers’ details, their photos and documents, your services, your settings and your sign-in. After that day it cannot be brought back.`,
        `Until then you can sign in, download a copy of your data in Settings, or keep your account. If you did not ask for this, press the button below and write to ${SUPPORT_EMAIL}.`,
      ],
      button: { href: input.settingsUrl, label: 'Keep my account', role: 'keep-account' },
    }),
  }
}

/** What keeping the account did to the plan */
export type KeepPlanOutcome = 'carries_on' | 'ended' | 'still_ending' | 'not_resumed' | 'no_plan'

export const KEEP_PLAN_LINES: Record<KeepPlanOutcome, string> = {
  carries_on: 'Your plan carries on as before, and renews on its usual date.',
  ended: 'Your plan ended while the account was closed. To price new requests on a plan again, pick one in Settings, under Billing.',
  still_ending: 'Your plan is still set to end on its date, as it was before the account was closed. You can change that in Settings, under Billing.',
  not_resumed: 'We could not set your plan to renew again. Open Settings, then Billing, and choose “Manage billing” to keep it.',
  no_plan: '',
}

export function accountKeptEmail(input: { businessName: string; settingsUrl: string; plan: KeepPlanOutcome }): AccountEmail {
  return {
    subject: 'Your account is open again',
    html: page({
      title: 'Your account is open again',
      label: input.businessName,
      heading: 'Your account is open again.',
      paragraphs: [
        `Your ${PRODUCT_NAME} account will not be deleted. Nothing in it was removed.`,
        `Your website form, your quote link, ${ASSISTANT_NAME} and WhatsApp are switched back on, each as it was before.`,
        KEEP_PLAN_LINES[input.plan],
      ],
      button: { href: input.settingsUrl, label: 'Open Settings', role: 'open-settings' },
    }),
  }
}

/** The last email. It names no business and no person: by now we hold neither. */
export function accountDeletedEmail(): AccountEmail {
  return {
    subject: `Your ${PRODUCT_NAME} account has been deleted`,
    html: page({
      title: 'Your account has been deleted',
      heading: 'Your account has been deleted.',
      paragraphs: [
        `Your ${PRODUCT_NAME} account was closed ${ACCOUNT_DATA.closeUndoDays} days ago and has now been deleted, as we said it would be.`,
        'Your quotes, your customers’ details, their photos and documents, your services, your settings and your sign-in have been deleted.',
        'If you paid for a plan, the receipts for it stay with Stripe, who sold it to you.',
        `This is the last email about this account. If you have a question, write to ${SUPPORT_EMAIL}.`,
      ],
    }),
  }
}
