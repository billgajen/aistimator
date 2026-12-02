/**
 * T-225 (E1): the words of "Your data" and "Close your account", and the two shapes a page is
 * given. Nothing here reads a server: the Settings section (a browser component) and the server
 * both read this file, so what the page says and what a refusal says are the same sentences.
 *
 * Every sentence is ours. An error's own text never reaches a page.
 */
import { ACCOUNT_DATA, ASSISTANT_NAME, EXPORT_CONTENTS_LINE, type AccountActor, type DataExportStatus } from '@qolumns/shared'

/** Where on the Settings page the two sections are (the emails link here) */
export const DATA_SETTINGS_PATH = '/app/settings#your-data'
export const ACCOUNT_SETTINGS_PATH = '/app/settings#your-account'

export const EXPORT_COPY = {
  title: 'Your data',
  intro: `Download a copy of everything you keep in your account. ${EXPORT_CONTENTS_LINE}`,
  how: `We make the copy in the background and email you when it is ready. You download it here, signed in. It is kept for ${ACCOUNT_DATA.exportLinkDays} days and then deleted.`,
  button: 'Download my data',
  starting: 'Starting…',
  working: 'We are making your copy. This page shows it when it is ready, and we email you too.',
  download: 'Download',
  expired: 'This copy has been deleted. Ask for a new one.',
  failed: 'We could not make this copy. Nothing was lost. Try again.',
  tooLarge: 'Your account holds more than one copy can carry. Write to us and we will send it to you.',
  inProgress: 'A copy is already being made. It will be ready here in a few minutes.',
  tooMany: `You can ask for ${ACCOUNT_DATA.exportsPerDay} copies in a day. Try again tomorrow.`,
  notStarted: 'We could not start making your copy. Nothing was lost. Try again in a minute.',
  notThere: 'That copy is not there any more. Ask for a new one.',
  storage: 'We could not get your file just now. Try again in a minute.',
  loadFailed: 'We could not read this just now. Reload the page.',
} as const

/** One copy, as a page reads it */
export interface ExportView {
  id: string
  status: DataExportStatus
  by: AccountActor
  createdAt: string
  /** "9 December 2026": the last day it can be downloaded; null unless ready */
  keptUntil: string | null
  sizeBytes: number | null
  canDownload: boolean
  /** The one line to show under it, or null */
  message: string | null
}

export const CLOSE_COPY = {
  title: 'Close your account',
  what: 'Closing deletes your account and everything in it: your quotes, your customers’ details, their photos and documents, your services, your settings and your sign-in.',
  when: `It is deleted ${ACCOUNT_DATA.closeUndoDays} days after you close it. Until that day you can sign in, download your data, and keep your account after all.`,
  now: `As soon as you close it, your website form, your quote link, ${ASSISTANT_NAME} and WhatsApp stop taking new requests. Estimates you have already sent still open for your customers.`,
  plan: 'If you pay for a plan, it will not renew and nothing more is charged.',
  start: 'Close my account…',
  typeName: 'To close your account, type your business’s name exactly as it is written here:',
  nameLabel: 'Your business’s name',
  button: 'Close my account',
  cancel: 'Cancel',
  closing: 'Closing…',
  keep: 'Keep my account',
  keeping: 'Keeping…',
  wrongName: 'That is not your business’s name as we have it. Type it exactly, with the same capital letters and spaces.',
  already: 'Your account is already closed and waiting to be deleted.',
  billing: 'We could not stop your plan from renewing just now, so nothing was closed. Try again in a minute.',
  demo: 'This is the example business. It cannot be closed.',
  platformAdmin: 'This account runs the admin area. It cannot be closed here.',
  failed: 'We could not close your account just now. Nothing was changed. Try again.',
  notClosing: 'Your account is open. There is nothing to undo.',
  tooLate: 'The deletion of this account has already started, so it can no longer be kept. Write to us if this is a mistake.',
  keepFailed: 'We could not keep your account just now. Try again, or write to us today.',
  kept: 'Your account is open again. Nothing in it was removed.',
  keepWhat: `Keeping it switches your website form, your quote link, ${ASSISTANT_NAME} and WhatsApp back on, each as it was. Your plan carries on if what you paid for has not run out; if it has, you pick a plan again in Billing.`,
} as const

/** The line of the notice while an account is closing: the day, and what is off */
export const closingNoticeLine = (day: string): string => `Your account is closed and will be deleted on ${day}. Your form, quote link, ${ASSISTANT_NAME} and WhatsApp are off until then.`

/** Where an account stands, as a page reads it */
export interface ClosureView {
  closing: boolean
  closedAt: string | null
  /** The time after which it is deleted, as an ISO time; null for an open account */
  deleteAfter: string | null
  closedBy: AccountActor | null
  /** The deletion has started: it can no longer be kept */
  deletionStarted: boolean
}
