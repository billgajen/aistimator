'use client'

import { MurphNumberCard } from '@/components/assistant/MurphNumberCard'
import { useEffect, useState } from 'react'
import { PageHeader } from '@/components/dashboard/EmptyState'
import { quoteLinkUrl } from '@/lib/quote-link-url'
import { QuoteLinkCard } from './QuoteLinkCard'
import { OwnAddressCard } from './OwnAddressCard'
import type { AddressView } from '@/lib/own-address'
import { QrCode } from './QrCode'
import { WebsiteTab } from './WebsiteTab'
import { PromoteTab } from './PromoteTab'
import { QUOTE_TURN_COPY } from '@qolumns/shared'
import { GuideLink } from '@/components/guide/GuideLink'

type Tab = 'link' | 'website' | 'promote'
const TABS: Array<[Tab, string]> = [
  ['link', 'Your quote link'],
  ['website', 'Add to your website'],
  ['promote', 'Promote'],
]

/**
 * T-149: the Quote link page (was "Share" until T-160). T-227: "Get it live", in three tabs: the link (with
 * its QR code), the website (qolumns-app.js), and the places to promote it. `?tab=website|promote` opens one.
 */
export function SharePageClient(props: {
  appOrigin: string
  tenantKey: string
  businessName: string
  region?: string | null
  initialSlug: string
  changeable: boolean
  /** T-174: the link still ends in random characters, so cleaner ones are offered */
  random?: boolean
  /** T-199: the business's own address: what it has, whether it can choose one, the links to show */
  address?: AddressView | null
  /** T-227: WhatsApp quoting's mark for today ("Releasing 13 December", then "Coming soon") */
  whatsappMark: string
  /** T-229: the business's Murph number, when it has one (to copy and give out) */
  murphNumber?: string | null
}) {
  const [tab, setTab] = useState<Tab>('link')
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab')
    if (asked === 'website' || asked === 'promote') setTab(asked)
  }, [])
  const [slug, setSlug] = useState(props.initialSlug)
  const [changeable, setChangeable] = useState(props.changeable)
  // T-174: the offer stays up after a replacement (it then says what happened); the one-time change returns on the next visit
  const [random] = useState(Boolean(props.random))
  const [address, setAddress] = useState<AddressView | null>(props.address ?? null)
  const quoteLink = quoteLinkUrl(props.appOrigin, slug)
  // T-199: the address is the main link (the QR code, every copy button, the wording to paste) when the
  // business has one and can use it; its quote link is shown under it and keeps working
  const ownAddress = address?.links.addressHostname ? { url: address.links.main, tag: address.tag } : null
  const link = ownAddress?.url ?? quoteLink

  return (
    <div className="space-y-6">
      {/* T-207: the guide for this page, under its title */}
      <PageHeader title={QUOTE_TURN_COPY.menu.quoteLink} description="Put your instant quotes in front of customers." below={<GuideLink id="quote-link" />} />

      <div role="tablist" aria-label={QUOTE_TURN_COPY.menu.quoteLink} className="-mt-2 flex gap-5 overflow-x-auto border-b border-border">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`panel-${key}`}
            onClick={() => setTab(key)}
            className={`inline-flex min-h-[44px] shrink-0 items-center border-b-2 px-1 text-sm font-semibold transition-colors ${tab === key ? 'border-primary text-text-primary' : 'border-transparent text-text-secondary hover:text-text-primary'}`}
            data-testid={`live-tab-${key}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'link' && (
        <div role="tabpanel" id="panel-link" aria-labelledby="tab-link" className="space-y-6">
          {address?.canChoose && <OwnAddressCard view={address} place="quote-link" onChosen={setAddress} />}
          {props.murphNumber && <MurphNumberCard number={props.murphNumber} />}

          <QuoteLinkCard
            address={ownAddress}
            planLine={address?.planLine ?? null}
            appOrigin={props.appOrigin}
            slug={slug}
            changeable={changeable}
            random={random}
            onChanged={(next) => {
              setSlug(next)
              setChangeable(false)
            }}
            onReplaced={setSlug}
          />

          <section className="rounded-xl bg-surface p-6 shadow-warm">
            <h2 className="mb-4 text-lg font-medium text-text-primary">QR code</h2>
            <QrCode value={link} fileName={`${slug}-quote-qr.png`} />
          </section>
        </div>
      )}

      {tab === 'website' && (
        <div role="tabpanel" id="panel-website" aria-labelledby="tab-website">
          <WebsiteTab appOrigin={props.appOrigin} tenantKey={props.tenantKey} businessName={props.businessName} link={link} />
        </div>
      )}

      {tab === 'promote' && (
        <div role="tabpanel" id="panel-promote" aria-labelledby="tab-promote">
          <PromoteTab businessName={props.businessName} link={link} region={props.region} slug={slug} whatsappMark={props.whatsappMark} />
        </div>
      )}
    </div>
  )
}
