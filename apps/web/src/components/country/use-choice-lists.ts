'use client'

/**
 * T-226 (A): the country and currency lists, named in the browser's own languages. They are made after the
 * page has loaded: Node's and the browser's names can differ ("Falkland Islands" / "Falkland Islands (Islas
 * Malvinas)"), so a list made on the server would not match the one the browser makes (a hydration error).
 * Until then each list holds only what is chosen, which is all a select shows before it can be used.
 */
import { useEffect, useMemo, useState } from 'react'
import { countryOptions, currencyOptions } from '@qolumns/shared/src/countries'

export type Choice = { code: string; name: string }

function browserLanguages(): string[] {
  if (typeof navigator === 'undefined') return ['en']
  return [...(navigator.languages ?? []), navigator.language].filter((l): l is string => typeof l === 'string' && l.length > 0)
}

/** The browser's languages, once the page has loaded (null before: on the server and in the first render) */
export function useBrowserLanguages(): string[] | null {
  const [languages, setLanguages] = useState<string[] | null>(null)
  useEffect(() => setLanguages(browserLanguages()), [])
  return languages
}

export function useCountryChoices(chosen: string): Choice[] {
  const languages = useBrowserLanguages()
  const all = useMemo(() => (languages ? countryOptions(languages) : null), [languages])
  return all ?? (chosen ? [{ code: chosen, name: englishCountryName(chosen) }] : [])
}

/** The chosen country's English name for the first render (its option is marked suppressHydrationWarning) */
function englishCountryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

export function useCurrencyChoices(chosen: string): Choice[] {
  const languages = useBrowserLanguages()
  const all = useMemo(() => (languages ? currencyOptions(languages) : null), [languages])
  return all ?? (chosen ? [{ code: chosen, name: chosen }] : [])
}
