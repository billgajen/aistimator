/**
 * T-225: a template picked on the site rides to setup.
 *
 * A card on "Who it's for", or a link in the site's footer, for a template with
 * no page of its own goes to sign-up with that template in the address:
 * /signup?template=<the template's id>. It travels the way the plan picked on
 * the Pricing page does (T-150): sign-up keeps it in the new user's own details
 * (the business does not exist until the address is confirmed), and setup's
 * first screen opens with that template already ticked. Nothing is saved and
 * nothing is skipped: the business still presses Continue, and can untick it.
 *
 * Pure, and small on purpose: the sign-up page is drawn in the browser, so this
 * file knows no template. Whether an id IS a template is asked of the caller
 * (`isTemplate`), where the templates already are.
 */

/** The name in the address: /signup?template=… */
export const SIGNUP_TEMPLATE_PARAM = 'template'

/** Where it waits in the new user's own details */
export const TEMPLATE_METADATA_KEY = 'selected_template'

/** The shape of a template's id: lower-case letters, digits and hyphens */
const ID_SHAPE = /^[a-z0-9][a-z0-9-]{0,59}$/

/** What sign-up keeps of what a browser sent: an id of the right shape, or nothing */
export function cleanTemplateId(value: unknown): string | null {
  return typeof value === 'string' && ID_SHAPE.test(value) ? value : null
}

/** The template in an address's query ("?template=…"), or null */
export function templateInQuery(search: string): string | null {
  return cleanTemplateId(new URLSearchParams(search).get(SIGNUP_TEMPLATE_PARAM))
}

/**
 * The template setup's first screen starts with: the one picked on the site, when it is a real
 * template. What a user's own details hold is never trusted to be one.
 */
export function pickedTemplate(userMetadata: Record<string, unknown> | null | undefined, isTemplate: (id: string) => boolean): string | null {
  const id = cleanTemplateId(userMetadata?.[TEMPLATE_METADATA_KEY])
  return id && isTemplate(id) ? id : null
}
