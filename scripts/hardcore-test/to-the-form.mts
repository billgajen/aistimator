// T-217: a business that has sent a quote now opens its quote link and its website form on a start
// screen of choices ("Get an instant estimate" first). A script that is about the FORM presses that
// choice when the choices are there, and does nothing when the form opened by itself (a business
// with only the form). Works on a page and on a frame.
type Target = { locator: (selector: string) => { or: (other: unknown) => { first: () => { waitFor: (o?: { timeout?: number }) => Promise<void> } }; count: () => Promise<number>; click: (o?: { timeout?: number }) => Promise<void> } }

export async function toTheForm(target: unknown, timeout = 40_000): Promise<boolean> {
  const t = target as Target
  const estimate = t.locator('[data-testid=start-choice][data-choice=estimate]')
  const form = t.locator('[data-testid=form-heading]')
  await estimate.or(form).first().waitFor({ timeout })
  if ((await estimate.count()) === 0) return false
  await estimate.click({ timeout: 10_000 })
  await (form as unknown as { first: () => { waitFor: (o?: { timeout?: number }) => Promise<void> } }).first().waitFor({ timeout })
  return true
}
