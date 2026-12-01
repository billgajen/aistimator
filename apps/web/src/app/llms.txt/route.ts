import { llmsText } from '@/lib/marketing/llms'

/**
 * T-223 (D6): GET /llms.txt. The site in plain text for an AI that answers
 * questions about it. Built by lib/marketing/llms.ts from the plan
 * definitions, the one list of pages and the pages' own questions: no hand-typed
 * file, so it cannot go stale.
 *
 * Made again at most once an hour: one line in it (when quotes inside WhatsApp
 * are released) changes with the day, and must not stay as it was built.
 */
export const revalidate = 3600

export function GET(): Response {
  return new Response(llmsText(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
