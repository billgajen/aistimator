import { headers } from 'next/headers'
import { EstimateWidget } from '@/components/embed/EstimateWidget'
import { firstWidgetConfig } from '@/lib/widget-config-first'

/**
 * Embedded widget page, loaded in an iframe on the business's website by
 * public/qolumns-app.js (AD-024, T-227). The widget itself lives in EstimateWidget so the
 * hosted quote page (/quote/[slug], T-149) renders the same implementation.
 *
 * T-224 (C3): the form's settings are read here, on the server, and handed to the form with the
 * page. It used to load its script, show "Loading...", and only then ask for them. They are read
 * afresh for every request (a business that changes its form sees the change at once), under the
 * same rate limit the settings' own API has. If they cannot be read here the form asks for them
 * itself, as it always did.
 */
export const dynamic = 'force-dynamic'

export default async function EmbedPage({ params }: { params: { tenantKey: string } }) {
  const initialConfig = await firstWidgetConfig(params.tenantKey, { headers: headers() })
  return <EstimateWidget tenantKey={params.tenantKey} initialConfig={initialConfig} framed />
}
