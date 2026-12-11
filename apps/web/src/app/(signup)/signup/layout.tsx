import type { Metadata } from 'next'
import { SIGNUP_PATH, pageMetadata } from '@/lib/marketing/site-pages'

/**
 * T-223 (D3): sign-up's own head tags. The page is reached with a plan in its
 * address (/signup?plan=…), and a search engine had indexed one of those as a
 * page of its own. The canonical address says every one of them is this page,
 * /signup. The title, description and social tags come from the same helper as
 * every marketing page (lib/marketing/site-pages.ts). It draws nothing: the
 * account pages' own layout does that.
 */
export const metadata: Metadata = pageMetadata(SIGNUP_PATH)

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return children
}
