/**
 * T-242: small pieces of the sign-up page that hold no plan data, so the form's script stays as light as it was.
 */

/** The line under the "Create account" button: what happens next (nothing about how long it takes: not measured) */
export const SIGNUP_NEXT_STEP = 'Next: add your services and prices, then share your quote link.'

/** The ids of the form's three fields: a focus on anything else (the hidden honeypot, the button) is not "started typing" */
export const SIGNUP_FIELD_IDS = ['businessName', 'email', 'password'] as const

/**
 * `send` once, the first time one of the form's fields gets the focus, and never again on this page load (the
 * `signup_form_focus` event of lib/page-views.ts). A new page load makes a new one.
 */
export function firstFieldFocus(send: () => void): (target: { id?: string } | null | undefined) => boolean {
  let sent = false
  return (target) => {
    if (sent || !target || !(SIGNUP_FIELD_IDS as readonly string[]).includes(target.id ?? '')) return false
    sent = true
    send()
    return true
  }
}
