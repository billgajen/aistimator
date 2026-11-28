import Link from 'next/link'

/** T-213: the Calendar page's two parts */
export function CalendarTabs({ active }: { active: 'bookings' | 'availability' }) {
  const tab = (key: 'bookings' | 'availability', href: string, label: string) => (
    <Link
      href={href}
      aria-current={active === key ? 'page' : undefined}
      className={`inline-flex min-h-[44px] items-center border-b-2 px-1 text-sm font-semibold transition-colors ${active === key ? 'border-primary text-text-primary' : 'border-transparent text-text-secondary hover:text-text-primary'}`}
      data-testid={`calendar-tab-${key}`}
    >
      {label}
    </Link>
  )
  return (
    <nav aria-label="Calendar" className="-mt-3 mb-6 flex gap-6 border-b border-border">
      {tab('bookings', '/app/calendar', 'Bookings')}
      {tab('availability', '/app/calendar/availability', 'Availability')}
    </nav>
  )
}
