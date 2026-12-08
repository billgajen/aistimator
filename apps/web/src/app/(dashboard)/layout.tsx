'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PRODUCT_NAME, QUOTE_TURN_COPY, SUPPORT_COPY, parseHelpParam } from '@qolumns/shared'
import { UNFINISHED_CHANGED_EVENT } from '@/lib/unfinished-leads'
import { NEEDS_YOU_MARK } from '@/lib/status-tone'
import { Wordmark } from '@/components/brand/Wordmark'
import { AccountNotice } from '@/components/billing/AccountNotice'
import { ClosingNotice } from '@/components/settings/ClosingNotice'
import { HelpBoundary } from '@/components/help/HelpBoundary'
import { HelpPanel, type HelpView } from '@/components/help/HelpPanel'
import { clearConversation } from '@/components/help/ask-store'
import { NeedsYouDot } from '@/components/quotes/NeedsYouDot'
import { watchPageErrors } from '@/lib/help-context'
import { useDashboardChanged, useDashboardPulse } from '@/components/dashboard/LivePulse'
import { navIconClass, navItemClass, NAV_ICON_MARK } from '@/components/dashboard/nav-style'
import { GetTheApp } from '@/components/stores/GetTheApp'
import { AffonsoJoined } from '@/components/marketing/AffonsoJoined'
import { MetaRegistered } from '@/components/marketing/MetaRegistered'

/**
 * Dashboard shell — "the studio desk", panel edition.
 * A floating inset left panel (white card, detached from the edges) over the
 * continuous porcelain plane — platform structure, modern materials.
 * No edge-to-edge walls, no dark panels.
 */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const pathname = usePathname()
  // T-160: unfinished requests the business has not seen yet (the menu badge).
  const [newUnfinished, setNewUnfinished] = useState(0)
  // T-213, T-214: the menu's two optional items, each only for a business it is open for (the same answer says so)
  const [calendar, setCalendar] = useState(false)
  const [assistant, setAssistant] = useState(false)
  // T-216: how many of the business's calls are New (the count on the AI Assistant item)
  const [assistantNew, setAssistantNew] = useState(0)
  // T-197: reports with a reply nobody at the business has opened (the dot on the Help item)
  const [helpUnread, setHelpUnread] = useState(0)
  const optional = useMemo(() => ({ calendar, assistant }), [calendar, assistant])
  // T-224: the menu's numbers are no longer read on every click in the menu. They are read once when
  // the dashboard loads (the menu's own read, and the Help dot's), again when a page says it changed
  // one (the Unfinished list, the assistant's calls), and again when the pulse says something changed
  // for the business. In between, the pulse's own answer (every 20 seconds) carries the Unfinished
  // badge and the Help dot.
  const menuRead = useRef(0)
  // has the menu been read at all, and is a read on its way? (a first read that failed is tried again, below)
  const menuKnown = useRef(false)
  const menuReading = useRef(0)
  // when the business last changed a number on this screen: an answer asked for before that is out of date
  const menuTouchedAt = useRef(0)
  const helpTouchedAt = useRef(0)
  const loadMenu = useCallback(() => {
    const read = ++menuRead.current
    menuReading.current += 1
    fetch('/api/leads/new-count')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { count?: number; calendar?: boolean; assistant?: boolean; assistantNew?: number } | null) => {
        if (read !== menuRead.current) return // a later read is on its way: this one is the older answer
        if (json) menuKnown.current = true
        if (typeof json?.count === 'number') setNewUnfinished(json.count)
        if (json) setCalendar(json.calendar === true)
        if (json) setAssistant(json.assistant === true)
        if (json) setAssistantNew(typeof json.assistantNew === 'number' ? json.assistantNew : 0)
      })
      .catch(() => undefined)
      .finally(() => {
        menuReading.current -= 1
      })
  }, [])
  useEffect(() => {
    loadMenu()
    // the Help dot, once: the pulse brings it too, but not to a tab that is opened in the background
    const askedAt = performance.now()
    fetch('/api/support/unread')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { count?: number } | null) => {
        if (typeof json?.count === 'number' && askedAt >= helpTouchedAt.current) setHelpUnread(json.count)
      })
      .catch(() => undefined)
  }, [loadMenu])
  useEffect(() => {
    const changedHere = () => {
      menuTouchedAt.current = performance.now()
      loadMenu()
    }
    window.addEventListener(UNFINISHED_CHANGED_EVENT, changedHere)
    // T-216: a call's status was changed on the AI Assistant page
    window.addEventListener('assistant-calls-changed', changedHere)
    return () => {
      window.removeEventListener(UNFINISHED_CHANGED_EVENT, changedHere)
      window.removeEventListener('assistant-calls-changed', changedHere)
    }
  }, [loadMenu])
  // T-204: the dashboard's pulse. It keeps the badge and the dot right between page changes, and tells
  // the page on screen when something changed for the business (Home and Quotes read again).
  useDashboardPulse((answer, askedAt) => {
    if (typeof answer.newUnfinished === 'number' && askedAt >= menuTouchedAt.current) setNewUnfinished(answer.newUnfinished)
    if (typeof answer.helpUnread === 'number' && askedAt >= helpTouchedAt.current) setHelpUnread(answer.helpUnread)
    // The menu's read on load failed (it used to be tried again at the next click): tried again now
    // that the server answers, until it has worked once. Never while a read is on its way.
    if (!menuKnown.current && menuReading.current === 0) loadMenu()
  })
  // something changed for the business (a finished call among it): the menu's own read, once
  useDashboardChanged(loadMenu)
  const closeMenu = useCallback(() => setSidebarOpen(false), [])

  // T-197: the Help panel. It is an extra: it loads nothing until it is opened, and a fault in it
  // never reaches the page (HelpBoundary). T-224: its dot is read once on load and then comes with
  // the pulse's answer (above); it is no longer read again on every click in the menu.
  const [helpOpen, setHelpOpen] = useState(false)
  const [helpAt, setHelpAt] = useState<HelpView>({ name: 'menu' })
  // the panel learns the number when it is opened and when a report is read there
  const onHelpUnread = useCallback((count: number) => {
    helpTouchedAt.current = performance.now()
    setHelpUnread(count)
  }, [])
  // The last error the page raised is one of the things a problem report includes
  useEffect(() => watchPageErrors(window), [])
  // A link from one of our emails opens the panel on the business's own item: /app?help=report:<id>
  useEffect(() => {
    const target = parseHelpParam(new URLSearchParams(window.location.search).get('help'))
    if (!target) return
    setHelpAt(target.kind === 'report' ? { name: 'report', id: target.id } : target.kind === 'request' ? { name: 'list' } : { name: 'menu' })
    setHelpOpen(true)
  }, [])
  const openHelp = useCallback(() => {
    setHelpAt({ name: 'menu' })
    setHelpOpen(true)
    setSidebarOpen(false)
  }, [])
  const closeHelp = useCallback(() => setHelpOpen(false), [])

  const panel = (
    <div className="flex h-full flex-col rounded-3xl bg-white shadow-warm-md">
      {/* Wordmark */}
      <div className="px-5 pt-5 pb-4">
        <Link href="/app" className="group inline-block">
          <Wordmark height={30} />
          <div className="tape-rule mt-1.5 w-24 opacity-50 group-hover:opacity-90 transition-opacity" />
        </Link>
      </div>

      {/* Navigation — T-160: three sections (Work, Set up, Account). The same
          panel is the phone menu. SMS has no item; /app/sms opens by address. */}
      <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label="Main">
        {/* The Unfinished item is told apart from Quotes by the address's
            ?filter, which needs a Suspense boundary on prerendered pages */}
        <Suspense fallback={<NavSections pathname={pathname} filter={null} badge={newUnfinished} assistantNew={assistantNew} optional={optional} onNavigate={closeMenu} />}>
          <NavWithFilter pathname={pathname} badge={newUnfinished} assistantNew={assistantNew} optional={optional} onNavigate={closeMenu} />
        </Suspense>
      </nav>

      {/* Help (T-197), above Sign out */}
      <div className="border-t border-border px-3 py-3">
        {/* T-220: the app is in both stores: the badges and a QR code, in a small panel */}
        <GetTheApp
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium text-text-secondary hover:bg-surface hover:text-text-primary transition-colors"
          icon={
            <svg className="h-5 w-5 text-text-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6} aria-hidden="true">
              <rect x="7" y="3" width="10" height="18" rx="2.5" />
              <path strokeLinecap="round" d="M11 17.5h2" />
            </svg>
          }
        />
        <button
          type="button"
          onClick={openHelp}
          aria-haspopup="dialog"
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium text-text-secondary hover:bg-surface hover:text-text-primary transition-colors"
          data-testid="help-button"
        >
          <HelpIcon className="h-5 w-5 text-text-muted" />
          <span className="min-w-0 flex-1 text-left">{SUPPORT_COPY.help}</span>
          {helpUnread > 0 && (
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${NEEDS_YOU_MARK}`} data-testid="help-dot" aria-label="New reply">
              <NeedsYouDot />
              New
            </span>
          )}
        </button>
        {/* T-198: the conversation with the assistant ends with the session */}
        <form action="/api/auth/signout" method="POST" onSubmit={clearConversation}>
          <button
            type="submit"
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium text-text-muted hover:bg-surface hover:text-text-primary transition-colors"
          >
            <SignOutIcon className="h-5 w-5" />
            Sign out
          </button>
        </form>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen bg-background">
      {/* T-233: after a sign-up from a partner's link, tells Affonso once; nothing for anyone else */}
      <AffonsoJoined />
      {/* T-239: after a new account's first confirmation, the pixel's CompleteRegistration once; nothing for anyone else */}
      <MetaRegistered />
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-[2px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Floating panel — desktop fixed, mobile slide-in */}
      <aside
        className={`fixed inset-y-3 left-3 z-50 w-72 transform transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-[calc(100%+1rem)]'
        }`}
      >
        {panel}
      </aside>

      {/* Main content */}
      <div className="lg:pl-[19.5rem]">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border/80 bg-background/90 backdrop-blur-md px-4 lg:hidden">
          <button
            onClick={() => setSidebarOpen(true)}
            aria-label="Open menu"
            className="text-text-primary p-1"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <span className="font-display text-lg font-bold tracking-tight text-text-primary">{PRODUCT_NAME}</span>
        </header>

        <main className="mx-auto max-w-[1860px] px-4 py-8 sm:px-8 sm:py-10">
          {/* T-180: a failed payment or a paused account, on every page */}
          <AccountNotice pathname={pathname} />
          {/* T-225 (E1): an account that is closing says so on every page, with the way back */}
          <ClosingNotice />
          {children}
        </main>
      </div>

      <HelpBoundary>
        <HelpPanel open={helpOpen} initial={helpAt} pathname={pathname} onClose={closeHelp} onUnread={onHelpUnread} />
      </HelpBoundary>
    </div>
  )
}

// Navigation components

type NavKey = 'home' | 'quotes' | 'unfinished' | 'analytics' | 'services' | 'quote-link' | 'whatsapp' | 'settings' | 'calendar' | 'assistant'

/** T-213, T-214: a menu item that is there only for a business it is open for (CALENDAR_OPEN, ASSISTANT_OPEN) */
type OptionalItem = 'calendar' | 'assistant'

interface NavEntry {
  key: NavKey
  href: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  /** An optional item: shown only when the business has it. Every other item is always shown. */
  optional?: OptionalItem
  /** T-218, T-229: always marked out: its icon sits in a small filled accent circle (components/dashboard/nav-style.ts) */
  highlighted?: boolean
}

const M = QUOTE_TURN_COPY.menu

/** T-160 (AD-044): the menu in sections. Labels come from the shared map. */
const NAV_SECTIONS: Array<{ key: 'work' | 'set-up' | 'account'; label: string; items: NavEntry[] }> = [
  {
    key: 'work',
    label: M.sections.work,
    items: [
      { key: 'home', href: '/app', label: M.home, icon: HomeIcon },
      { key: 'quotes', href: '/app/quotes', label: M.quotes, icon: QuotesIcon },
      // The Unfinished tab of the quotes list
      { key: 'unfinished', href: '/app/quotes?filter=unfinished', label: M.unfinished, icon: UnfinishedIcon },
      // The two optional items: each is shown only to a business it is open for
      { key: 'calendar', href: '/app/calendar', label: M.calendar, icon: CalendarIcon, optional: 'calendar' },
      { key: 'assistant', href: '/app/assistant', label: M.assistant, icon: AssistantIcon, optional: 'assistant', highlighted: true },
      { key: 'analytics', href: '/app/analytics', label: M.analytics, icon: AnalyticsIcon },
    ],
  },
  {
    key: 'set-up',
    label: M.sections.setUp,
    items: [
      { key: 'services', href: '/app/services', label: M.services, icon: PricesIcon },
      { key: 'quote-link', href: '/app/get-it-live', label: M.quoteLink, icon: ShareIcon },
      { key: 'whatsapp', href: '/app/whatsapp', label: M.whatsapp, icon: WhatsAppIcon },
    ],
  },
  {
    key: 'account',
    label: M.sections.account,
    items: [{ key: 'settings', href: '/app/settings', label: M.settings, icon: SettingsIcon }],
  },
]

/** The items of a section that this business has: every fixed one, and the optional ones that are open for it */
function itemsOf(section: (typeof NAV_SECTIONS)[number], has: Record<OptionalItem, boolean>): NavEntry[] {
  return section.items.filter((item) => !item.optional || has[item.optional])
}

/** Which item the current address belongs to */
function isActiveItem(key: NavKey, href: string, pathname: string, filter: string | null): boolean {
  const onUnfinished = pathname === '/app/quotes' && filter === 'unfinished'
  if (key === 'home') return pathname === '/app'
  if (key === 'unfinished') return onUnfinished
  if (key === 'quotes') return !onUnfinished && (pathname === '/app/quotes' || pathname.startsWith('/app/quotes/'))
  return pathname === href || pathname.startsWith(`${href}/`)
}

function NavWithFilter(props: { pathname: string; badge: number; assistantNew: number; optional: Record<OptionalItem, boolean>; onNavigate: () => void }) {
  const filter = useSearchParams().get('filter')
  return <NavSections {...props} filter={filter} />
}

function NavSections({
  pathname,
  filter,
  badge,
  assistantNew,
  optional,
  onNavigate,
}: {
  pathname: string
  filter: string | null
  badge: number
  /** T-216: calls with the status New */
  assistantNew: number
  optional: Record<OptionalItem, boolean>
  onNavigate: () => void
}) {
  return (
    <div className="space-y-4">
      {NAV_SECTIONS.map((section) => (
        <div key={section.key} data-testid="nav-section" data-section={section.key}>
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">{section.label}</p>
          <div className="space-y-0.5">
            {itemsOf(section, optional).map((item) => (
              <NavItem
                key={item.key}
                item={item}
                active={isActiveItem(item.key, item.href, pathname, filter)}
                badge={item.key === 'unfinished' ? badge : item.key === 'assistant' ? assistantNew : 0}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function NavItem({ item, active, badge, onNavigate }: { item: NavEntry; active: boolean; badge: number; onNavigate: () => void }) {
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      data-testid="nav-item"
      data-key={item.key}
      data-highlighted={item.highlighted ? 'true' : undefined}
      // T-218: one answer for every item, on the desktop panel and the phone menu (components/dashboard/nav-style.ts)
      className={navItemClass({ active, highlighted: item.highlighted })}
    >
      {/* T-229: the highlighted item's icon sits in a small filled circle of the accent; nothing else of it differs */}
      {item.highlighted ? (
        <span className={NAV_ICON_MARK} data-testid="nav-mark">
          <Icon className={navIconClass({ active, highlighted: item.highlighted })} />
        </span>
      ) : (
        <Icon className={navIconClass({ active, highlighted: item.highlighted })} />
      )}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {badge > 0 && (
        <span
          className={`figure rounded-full px-2 py-0.5 text-xs font-semibold ${NEEDS_YOU_MARK}`}
          data-testid="nav-badge"
          aria-label={`${badge} new`}
        >
          {badge}
        </span>
      )}
    </Link>
  )
}

// Icons

function HomeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  )
}

function PricesIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.568 3H5.25A2.25 2.25 0 003 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 005.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 009.568 3z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 6h.008v.008H6V6z" />
    </svg>
  )
}

function ShareIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
    </svg>
  )
}

function AssistantIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
    </svg>
  )
}

function CalendarIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
    </svg>
  )
}

function QuotesIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  )
}

function SettingsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  )
}

function SignOutIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
    </svg>
  )
}

function HelpIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z" />
    </svg>
  )
}

function UnfinishedIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  )
}

function AnalyticsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
    </svg>
  )
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H8.25m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H12m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z" />
    </svg>
  )
}
