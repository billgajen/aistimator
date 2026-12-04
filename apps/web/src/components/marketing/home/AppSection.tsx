import { Soon } from '@/components/marketing/Soon'
import { Picture } from '@/components/marketing/screens/ProductScreens'
import { AppListScreen, AppPhone, AppQuoteScreen, RoomScanCard, type AppListRow } from '@/components/marketing/screens/AppScreens'
import { StoreBadges } from '@/components/stores/StoreBadges'
import { AppQr } from '@/components/stores/AppQr'
import { APP_LINE } from '@/lib/app-stores'
import { isLive } from '@/lib/marketing/plan-claims'
import { UPCOMING, appAvailability } from '@/lib/marketing/plan-claims'
import { WATCH } from '@/lib/marketing/home-copy'
import { WatchButton } from '@/components/guide/WatchButton'

/**
 * T-187: the on-site app, on Home: "Price a job while you are standing in
 * it". Words on the left (what it does in three short lines, when it comes,
 * the room scan card); two of the app's screens on the right, in phones: the
 * quotes list and one quote.
 *
 * T-220: the app is live, in both stores. The section says so with the stores' own badges
 * (components/stores/StoreBadges: a phone's own store first, and on a desktop both with a QR code that
 * sends a phone to its store), under one line of what the app is for. Whether it is live is still ONE
 * flag (lib/marketing/plan-claims.ts): with it off, the badges go and "Coming soon" comes back.
 */
export function AppSection({
  listRows,
  quote,
  currency = 'USD',
  locale = 'en-US',
}: {
  listRows: AppListRow[]
  quote: { customer: string; service: string; total: number; receivedOn: string; lines: Array<{ name: string; amount: number; rate?: number; quantity?: number; unit?: string }> }
  /** T-228 (D1): the page's currency (the UK twin: GBP) */
  currency?: string
  locale?: string
}) {
  const app = UPCOMING.app
  const scan = UPCOMING.roomScan
  const live = isLive('app')
  return (
    <div className="grid items-start gap-12 lg:grid-cols-[minmax(0,22rem)_1fr] lg:gap-14" data-testid="app-section">
      <div>
        <h2 className="font-display text-3xl font-extrabold tracking-tight text-text-primary sm:text-4xl">{app.heading}</h2>
        <ul className="mt-5 space-y-3 text-text-primary" data-testid="app-lines">
          {app.lines.map((line) => (
            <li key={line} className="flex gap-3">
              <span aria-hidden="true" className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
              {line}
            </li>
          ))}
        </ul>
        {/* T-208: the app pricing a job in a room, in the same window as the hero's video */}
        <div className="mt-3 flex justify-start">
          <WatchButton id="on-site" words={WATCH.onSite} />
        </div>
        <p className="mt-3 font-display text-lg font-bold text-text-primary" data-testid="app-availability">
          {appAvailability()}
        </p>
        {live ? (
          <div className="mt-4" data-testid="app-get">
            <p className="text-text-primary" data-testid="app-line">{APP_LINE}</p>
            <StoreBadges className="mt-3" qr={<AppQr />} />
          </div>
        ) : null}

        <div className="mt-8" data-testid="app-room-scan">
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
            {scan.name}
            <Soon of="roomScan" />
          </p>
          <Picture label={scan.screen}>
            <RoomScanCard />
          </Picture>
          <p className="mt-3 text-sm text-text-secondary">{scan.lines[2]}</p>
        </div>
      </div>

      <div className="grid gap-8 sm:grid-cols-2 sm:gap-6" data-testid="app-screens">
        <Picture label={app.screens.list} testId="app-screen">
          <AppPhone>
            <AppListScreen rows={listRows} currency={currency} locale={locale} />
          </AppPhone>
        </Picture>
        <Picture label={app.screens.quote} testId="app-screen">
          <AppPhone>
            <AppQuoteScreen customer={quote.customer} service={quote.service} lines={quote.lines} total={quote.total} receivedOn={quote.receivedOn} currency={currency} locale={locale} />
          </AppPhone>
        </Picture>
      </div>
    </div>
  )
}
