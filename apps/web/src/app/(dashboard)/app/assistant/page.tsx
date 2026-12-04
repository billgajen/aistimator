import { ASSISTANT_MENU_LABEL, ASSISTANT_NAME } from '@qolumns/shared'
import { PageHeader } from '@/components/ui/PageHeader'
import { AssistantHome } from '@/components/assistant/AssistantHome'
import { requireOpenAssistant } from '@/lib/assistant/page-guard'

export const dynamic = 'force-dynamic'

/**
 * T-214, T-216: the AI Assistant page. First the guided setup (meet her, teach her, check what she
 * learned, say what she does and how she sounds, try her, switch her on); after it, two tabs:
 * Calls and Settings. Only for a business the assistant is open for (ASSISTANT_OPEN); not found
 * for any other.
 */
export default async function AssistantPage() {
  const { businessName } = await requireOpenAssistant()
  return (
    <div>
      <PageHeader title={ASSISTANT_MENU_LABEL} description={`${ASSISTANT_NAME} answers your customers' calls on the web and on the phone, in your prices.`} />
      <AssistantHome businessName={businessName} />
    </div>
  )
}
