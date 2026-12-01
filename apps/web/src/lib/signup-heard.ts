/**
 * T-223 (E3): the sign-up page's one optional question, "How did you hear about us?".
 *
 * Six fixed choices, written once here and read by the sign-up page (the dropdown), the server
 * (what it accepts) and the admin's Sign-ups page (what it shows). What is kept is the choice's
 * short id, never typed words, so it holds nothing that identifies a person.
 *
 * It is optional: no choice is selected to begin with, and "nothing chosen" is stored as nothing.
 * The server cleans it twice, as it does the first-visit source (AD-072): at sign-up, and again
 * before it is written to the business. Anything that is not one of the six ids is dropped.
 *
 * No imports from the server: the sign-up page runs this in the browser.
 */
import { PRODUCT_NAME } from '@qolumns/shared'

export const HEARD_FROM_QUESTION = 'How did you hear about us?'

export const HEARD_FROM_CHOICES = [
  { id: 'email', label: `Email from ${PRODUCT_NAME}` },
  { id: 'search', label: 'Google search' },
  { id: 'ai', label: 'AI assistant such as ChatGPT' },
  { id: 'social', label: 'Social media' },
  { id: 'friend', label: 'A friend or colleague' },
  { id: 'other', label: 'Other' },
] as const

export type HeardFrom = (typeof HEARD_FROM_CHOICES)[number]['id']

/** The key it rides under in the new account's metadata until the business exists */
export const HEARD_FROM_METADATA_KEY = 'signup_heard_from'

/** What the server keeps of an answer a browser sent: one of the six ids, or nothing */
export function cleanHeardFrom(value: unknown): HeardFrom | null {
  if (typeof value !== 'string') return null
  return HEARD_FROM_CHOICES.find((choice) => choice.id === value)?.id ?? null
}

/** The answer as the admin reads it; null when none was given (or what is stored is not a choice) */
export function heardFromLabel(value: unknown): string | null {
  const id = cleanHeardFrom(value)
  return id ? (HEARD_FROM_CHOICES.find((choice) => choice.id === id)?.label ?? null) : null
}
