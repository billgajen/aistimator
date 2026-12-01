import { ldJson, type JsonLdObject } from '@/lib/marketing/structured-data'

/**
 * T-223 (D4): one block of structured data in a page. What it says is built in
 * lib/marketing/structured-data.ts from the plan definitions and the page's own
 * words; nothing is typed here. It draws nothing a person sees.
 */
export function JsonLd({ data, id }: { data: JsonLdObject; id: string }) {
  return <script type="application/ld+json" data-testid={`json-ld-${id}`} dangerouslySetInnerHTML={{ __html: ldJson(data) }} />
}
