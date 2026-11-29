/**
 * T-214: the assistant's emails. All three go to the BUSINESS (the product's logo, no "Powered
 * by"), in the one shared page every email is put in. Nothing about a call is ever emailed to a
 * customer: a customer gets the normal quote and booking emails and nothing else.
 *
 *   the notes of a call   who, what they wanted, the job, prices, what was booked or sent, what she
 *                         promised and could not answer, complaints, the next step; three buttons;
 *                         the whole transcript below
 *   urgent                sent at once, during the call
 *   minutes               once, when 80% of the month's minutes are used
 */
import { ASSISTANT_NAME, EMAIL_COLOR, emailShell, productLogoRow, textOnColourForEmail } from '@qolumns/shared'
import type { TranscriptLine } from './calls'
import type { CallNotesDoc } from './notes'

const esc = (text: string): string => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

const button = (href: string, label: string, main: boolean) =>
  `<a href="${esc(href)}" style="display: inline-block; margin: 0 8px 8px 0; padding: 12px 20px; background-color: ${main ? EMAIL_COLOR.juniper : EMAIL_COLOR.card}; color: ${main ? textOnColourForEmail(EMAIL_COLOR.juniper) : EMAIL_COLOR.ink}; border: 1px solid ${main ? EMAIL_COLOR.juniper : EMAIL_COLOR.borderStrong}; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 8px;">${esc(label)}</a>`

const list = (title: string, items: readonly string[]) =>
  items.length === 0
    ? ''
    : `<p style="margin: 20px 0 6px; font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${EMAIL_COLOR.muted};">${esc(title)}</p>
              <ul style="margin: 0; padding: 0 0 0 18px; color: ${EMAIL_COLOR.ink}; font-size: 14px; line-height: 1.6;">${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`

export function callNotesSubject(notes: Pick<CallNotesDoc, 'who' | 'wanted'>, outcome: string, isTest: boolean): string {
  return `${isTest ? '[Test] ' : ''}${outcome}: ${notes.who} called ${ASSISTANT_NAME}`
}

export function generateCallNotesEmailHtml(data: {
  businessName: string
  notes: CallNotesDoc
  /** "Urgent", "Call-back wanted", "Estimate sent"… */
  outcome: string
  needsAction: boolean
  /** "Tuesday 1 December, 10:42 am · 3 minutes" */
  when: string
  phone: string | null
  email: string | null
  transcript: readonly TranscriptLine[]
  /** The request or estimate the call made (or was about); null when there is none */
  openUrl: string | null
  openLabel: string
  /** Where the business answers what she could not; null when she was asked nothing she could not answer */
  answerUrl: string | null
  callUrl: string
  isTest: boolean
}): string {
  const tone = data.needsAction ? { bg: EMAIL_COLOR.surface, fg: EMAIL_COLOR.warning } : { bg: EMAIL_COLOR.successLight, fg: EMAIL_COLOR.success }
  const tel = data.phone ? `tel:${data.phone.replace(/[^0-9+]/g, '')}` : null
  const content = `<div style="margin: 0 0 20px; padding: 8px 16px; display: inline-block; background-color: ${tone.bg}; border-radius: 6px;">
                <span style="font-weight: 600; font-size: 14px; color: ${tone.fg};">${esc(data.outcome)}${data.isTest ? ' (your own test call)' : ''}</span>
              </div>
              <h1 style="margin: 0 0 6px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">${esc(data.notes.who)} called ${esc(ASSISTANT_NAME)}</h1>
              <p style="margin: 0 0 20px; color: ${EMAIL_COLOR.muted}; font-size: 14px;">${esc(data.when)}${data.phone ? ` &middot; ${esc(data.phone)}` : ''}${data.email ? ` &middot; ${esc(data.email)}` : ''}</p>
              <table role="presentation" data-role="call-next-step" style="width: 100%; margin: 0 0 8px; background-color: ${EMAIL_COLOR.mint}; border-radius: 8px;"><tr><td style="padding: 16px;">
                <p style="margin: 0 0 4px; font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${EMAIL_COLOR.textSecondary};">Next step</p>
                <p style="margin: 0; font-size: 16px; font-weight: 600; color: ${EMAIL_COLOR.ink};">${esc(data.notes.nextStep)}</p>
              </td></tr></table>
              <p style="margin: 20px 0 0; color: ${EMAIL_COLOR.ink}; font-size: 16px; line-height: 1.5;"><strong>They wanted:</strong> ${esc(data.notes.wanted)}</p>
              ${list('The job', data.notes.jobDetails)}
              ${list('Prices given', data.notes.prices)}
              ${list('Booked or sent', data.notes.done)}
              ${list(`${ASSISTANT_NAME} promised`, data.notes.promised)}
              ${list('Answered from what you gave her', data.notes.answeredFrom ?? [])}
              ${list('She could not answer', data.notes.couldNotAnswer)}
              ${list('Complaints', data.notes.complaints)}
              <div style="margin: 28px 0 8px;">
                ${data.openUrl ? button(data.openUrl, data.openLabel, true) : ''}
                ${tel ? button(tel, 'Call them back', !data.openUrl) : ''}
                ${data.answerUrl ? button(data.answerUrl, 'Answer her questions', false) : ''}
                ${button(data.callUrl, 'Open the call', !data.openUrl && !tel)}
              </div>
              <p style="margin: 28px 0 8px; font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${EMAIL_COLOR.muted};">Transcript</p>
              <table role="presentation" data-role="call-transcript" style="width: 100%; border-top: 1px solid ${EMAIL_COLOR.border};">
                ${
                  data.transcript.length === 0
                    ? `<tr><td style="padding: 10px 0; color: ${EMAIL_COLOR.muted}; font-size: 14px;">Nobody spoke.</td></tr>`
                    : data.transcript.map((t) => `<tr><td style="padding: 8px 12px 8px 0; width: 76px; vertical-align: top; color: ${EMAIL_COLOR.muted}; font-size: 13px;">${t.who === 'her' ? esc(ASSISTANT_NAME) : 'Caller'}</td><td style="padding: 8px 0; color: ${EMAIL_COLOR.ink}; font-size: 14px; line-height: 1.5;">${esc(t.text)}</td></tr>`).join('')
                }
              </table>
              <p style="margin: 20px 0 0; color: ${EMAIL_COLOR.muted}; font-size: 12px; line-height: 1.5;">The call was transcribed, not recorded: no audio is kept. This transcript and these notes are deleted after 90 days.</p>`
  return emailShell({ title: `${ASSISTANT_NAME}: a call`, content, above: productLogoRow() })
}

export function generateUrgentCallEmailHtml(data: { businessName: string; who: string; phone: string | null; reason: string; callUrl: string }): string {
  const tel = data.phone ? `tel:${data.phone.replace(/[^0-9+]/g, '')}` : null
  const content = `<div style="margin: 0 0 20px; padding: 8px 16px; display: inline-block; background-color: ${EMAIL_COLOR.dangerLight}; border-radius: 6px;">
                <span style="font-weight: 600; font-size: 14px; color: ${EMAIL_COLOR.danger};">Urgent</span>
              </div>
              <h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">${esc(data.who)} needs a call back now</h1>
              <p style="margin: 0 0 20px; color: ${EMAIL_COLOR.ink}; font-size: 16px; line-height: 1.5;">${esc(data.reason)}</p>
              <p style="margin: 0 0 20px; color: ${EMAIL_COLOR.textSecondary}; font-size: 14px; line-height: 1.5;">${esc(ASSISTANT_NAME)} told them she has alerted you and that someone will call them back as soon as they can. They are still on the call, or have just finished.</p>
              <div>${tel ? button(tel, `Call ${data.phone}`, true) : ''}${button(data.callUrl, 'Open the call', !tel)}</div>`
  return emailShell({ title: 'Urgent call', content, above: productLogoRow() })
}

export function generateMinutesEmailHtml(data: { businessName: string; line: string; left: number; per: 'month' | 'total'; billingUrl: string; assistantUrl: string }): string {
  const content = `<h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">Most of ${esc(ASSISTANT_NAME)}'s minutes are used</h1>
              <p style="margin: 0 0 16px; color: ${EMAIL_COLOR.ink}; font-size: 16px; line-height: 1.5;">${esc(data.line)}. About ${data.left} ${data.left === 1 ? 'minute is' : 'minutes are'} left${data.per === 'month' ? ' this month' : ''}.</p>
              <p style="margin: 0 0 20px; color: ${EMAIL_COLOR.textSecondary}; font-size: 14px; line-height: 1.6;">When they run out, a call that is under way is never cut off. After it, customers see "Request a call-back" in place of her button, and you get each request by email. ${data.per === 'month' ? 'Your minutes start again next month.' : 'Choosing a plan gives you minutes every month.'}</p>
              <div>${button(data.billingUrl, 'See your plan', true)}${button(data.assistantUrl, `Open ${ASSISTANT_NAME}`, false)}</div>`
  return emailShell({ title: `${ASSISTANT_NAME}'s minutes`, content, above: productLogoRow() })
}

export function generateCallBackEmailHtml(data: { who: string; phone: string | null; email: string | null; reason: string; when: string | null; callUrl: string }): string {
  const tel = data.phone ? `tel:${data.phone.replace(/[^0-9+]/g, '')}` : null
  const content = `<div style="margin: 0 0 20px; padding: 8px 16px; display: inline-block; background-color: ${EMAIL_COLOR.surface}; border-radius: 6px;">
                <span style="font-weight: 600; font-size: 14px; color: ${EMAIL_COLOR.warning};">Call-back wanted</span>
              </div>
              <h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">${esc(data.who)} asked for a call back</h1>
              <p style="margin: 0 0 8px; color: ${EMAIL_COLOR.muted}; font-size: 14px;">${[data.phone, data.email].filter(Boolean).map((v) => esc(String(v))).join(' &middot; ')}</p>
              <p style="margin: 0 0 8px; color: ${EMAIL_COLOR.ink}; font-size: 16px; line-height: 1.5;">${esc(data.reason || 'They did not say what it is about.')}</p>
              ${data.when ? `<p style="margin: 0 0 20px; color: ${EMAIL_COLOR.textSecondary}; font-size: 14px;">Best time: ${esc(data.when)}</p>` : ''}
              <div style="margin-top: 20px;">${tel ? button(tel, 'Call them back', true) : ''}${button(data.callUrl, 'Open it', !tel)}</div>`
  return emailShell({ title: 'Call-back wanted', content, above: productLogoRow() })
}

/**
 * T-216: once after a monthly re-read of the business's website that found something new. Nothing
 * new is used until the business confirms it: the one button goes to where it does that.
 */
export function generateNewFactsEmailHtml(data: { businessName: string; site: string; added: number; confirmUrl: string }): string {
  const content = `<h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 700; color: ${EMAIL_COLOR.ink};">${esc(ASSISTANT_NAME)} found something new on your website</h1>
              <p style="margin: 0 0 16px; color: ${EMAIL_COLOR.ink}; font-size: 16px; line-height: 1.5;">She read ${esc(data.site)} again and found ${data.added} new ${data.added === 1 ? 'fact' : 'facts'} about ${esc(data.businessName)}.</p>
              <p style="margin: 0 0 20px; color: ${EMAIL_COLOR.textSecondary}; font-size: 14px; line-height: 1.6;">She does not use ${data.added === 1 ? 'it' : 'them'} yet. Look ${data.added === 1 ? 'it' : 'them'} over, change or delete what is wrong, and confirm. Until you do, she carries on with what you confirmed before.</p>
              <div>${button(data.confirmUrl, 'See what she found', true)}</div>`
  return emailShell({ title: `${ASSISTANT_NAME}: something to confirm`, content, above: productLogoRow() })
}
