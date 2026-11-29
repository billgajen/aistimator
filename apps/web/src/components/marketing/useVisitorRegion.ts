'use client'

import { useEffect, useState } from 'react'
import { DEFAULT_REGION, type RegionCode } from '@qolumns/shared'
import { visitorRegion } from '@/lib/marketing/visitor-region'

/**
 * T-220: the visitor's market, for how a sample's money and dates are written. The page is built
 * as the default market's and puts itself right once it is in the visitor's browser.
 */
export function useVisitorRegion(): RegionCode {
  const [region, setRegion] = useState<RegionCode>(DEFAULT_REGION)
  useEffect(() => {
    let zone: string | null = null
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    } catch {
      zone = null
    }
    setRegion(visitorRegion(zone, typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language])))
  }, [])
  return region
}
