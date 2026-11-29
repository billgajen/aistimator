import { DEMO_BUSINESS_NAME } from '@qolumns/shared'
import { demoLive } from '@/lib/assistant/demo'
import { MURPH_HOME } from '@/lib/marketing/murph-copy'
import { demoCalls, hasDemoCall } from '@/lib/marketing/murph-demo'
import { DemoPlayer } from './DemoPlayer'
import { MurphDemo } from './MurphDemo'
import { SampleCall, type MurphExample } from './MurphParts'

/**
 * T-220: the site's demo of the assistant, on Home and on her own page. It is the pre-made sample
 * call in its player. Two things can stand in for or beside it, and neither is the default:
 *   - no recording has been made yet: the written sample call is shown, never a player with
 *     nothing to play;
 *   - a deployment has switched the LIVE demo on (DEMO_LIVE): its button is under the player, with
 *     its own limits (lib/assistant/demo.ts).
 */
export function MurphHear({ example, className = '' }: { example: MurphExample; className?: string }) {
  const sample = <SampleCall example={example} heading={MURPH_HOME.demo.sample} line={MURPH_HOME.demo.sampleLine} />
  return (
    <div className={`flex h-full flex-col gap-4 ${className}`} data-testid="murph-hear" data-live={demoLive()}>
      {hasDemoCall() ? <DemoPlayer calls={demoCalls()} words={MURPH_HOME.hear.player} className="flex-1" /> : sample}
      {demoLive() ? (
        <div className="rounded-3xl border border-border bg-white p-5 sm:p-6" data-testid="murph-demo-card">
          <h4 className="font-display text-lg font-bold text-text-primary">{MURPH_HOME.demo.heading}</h4>
          <p className="mt-1 text-sm text-text-secondary">{MURPH_HOME.demo.line}</p>
          <div className="mt-4">
            <MurphDemo businessName={DEMO_BUSINESS_NAME} turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null} sample={sample} />
          </div>
        </div>
      ) : null}
    </div>
  )
}
