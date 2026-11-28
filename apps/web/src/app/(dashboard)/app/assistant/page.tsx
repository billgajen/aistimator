import { ASSISTANT_NAME } from '@qolumns/shared'
import { PageHeader } from '@/components/ui/PageHeader'
import { AssistantPanel } from '@/components/assistant/AssistantPanel'
import { requireOpenAssistant } from '@/lib/assistant/page-guard'

export const dynamic = 'force-dynamic'

/**
 * T-214: the Assistant page: switch her on, try her, say what she does, answer what she could not,
 * and read her calls. Only for a business the assistant is open for (ASSISTANT_OPEN); not found for
 * any other.
 */
export default async function AssistantPage() {
  const { businessName } = await requireOpenAssistant()
  return (
    <div>
      <PageHeader title={ASSISTANT_NAME} description="Your AI assistant. She answers your customers' calls on the web, in your prices." />
      <AssistantPanel businessName={businessName} />
    </div>
  )
}
