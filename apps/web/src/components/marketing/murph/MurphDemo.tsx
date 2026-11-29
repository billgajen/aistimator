'use client'

import { useState } from 'react'
import { AssistantCall } from '@/components/assistant/AssistantCall'

/**
 * T-219: the site's live demo: a visitor talks to the assistant as the example business. It is the
 * product's own call component (one for every place a call starts), with the place "demo": no
 * details are asked for, the bot check runs first, the call is two minutes at most, and nothing
 * she does is real (lib/assistant/demo.ts). When a call cannot start (the day's cap, a visitor's
 * limit, the engine, a refused microphone) the sample call is shown under it instead.
 */
export function MurphDemo({ businessName, turnstileSiteKey, sample }: { businessName: string; turnstileSiteKey: string | null; sample: React.ReactNode }) {
  const [showSample, setShowSample] = useState(false)
  return (
    <div data-testid="murph-demo">
      <AssistantCall place={{ type: 'demo' }} businessName={businessName} engine="gemini" available turnstileSiteKey={turnstileSiteKey} onUnavailable={() => setShowSample(true)} />
      {showSample && <div className="mt-4" data-testid="murph-demo-sample">{sample}</div>}
    </div>
  )
}
