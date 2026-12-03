// T-226 (A): writes packages/shared/src/countries/data.json from standard lists. Nothing in it is typed by hand
// except the few labelled overrides at the bottom of this file (each says why).
//
//   npx tsx scripts/generate-country-data.mts            fetch, build, write
//   npx tsx scripts/generate-country-data.mts --check    fetch, build, and fail if the committed file differs
//
// Sources (pinned versions, fetched over HTTPS):
//   - ISO 3166-1 alpha-2 codes:      i18n-iso-countries@7.14.0 codes.json (the ISO 3166 list as data)
//   - currency of each country:      Unicode CLDR 46 supplemental/currencyData.json (current legal tender, ISO 4217)
//   - measurement system:            Unicode CLDR 46 supplemental/measurementData.json (metric / US / UK)
//   - EU membership (tax wording):   Unicode CLDR 46 supplemental/territoryContainment.json ("EU")
//   - calling code:                  libphonenumber-js@1.11.14 metadata.min.json (Google libphonenumber)
//   - postcode format and its name:  Google's address data (chromium-i18n.appspot.com/ssl-address, libaddressinput)
//   - emergency number:              Wikipedia "List of emergency telephone numbers" (fire / ambulance columns)
// Names are not stored: pages show them in the visitor's language with Intl.DisplayNames.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(HERE, '..', 'packages', 'shared', 'src', 'countries', 'data.json')
const CHECK = process.argv.includes('--check')
const CLDR = 'https://cdn.jsdelivr.net/npm/cldr-core@46.0.0/supplemental'
const AGENT = { 'user-agent': 'country-data-script/1.0' }

async function json<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: AGENT, redirect: 'follow', signal: AbortSignal.timeout(20_000) })
      if (!res.ok) throw new Error(`${res.status} ${url}`)
      return (await res.json()) as T
    } catch (error) {
      if (attempt >= 3) throw error
      await new Promise((r) => setTimeout(r, 1000 * attempt))
    }
  }
}

type CurrencyEntry = Record<string, { _from?: string; _to?: string; _tender?: string }>

/** The country's current legal tender: no end date, tender, latest start first */
function currentCurrency(entries: CurrencyEntry[] | undefined): string | null {
  const now = (entries ?? [])
    .map((e) => Object.entries(e)[0]!)
    .filter(([, v]) => !v._to && v._tender !== 'false')
    .sort((a, b) => (b[1]._from ?? '').localeCompare(a[1]._from ?? ''))
  return now[0]?.[0] ?? null
}

/** zip_name_type in Google's data, as the label a form shows */
const POSTAL_LABEL: Record<string, string> = { zip: 'ZIP code', postal: 'Postal code', pin: 'PIN code', eircode: 'Eircode' }

/**
 * Wikipedia's table → { name: number }. A row is "{{Flag|Name}}" then one cell per service (police,
 * ambulance, fire) or one cell spanning all three. We keep the one number to say when the job is a
 * fire, gas or a person hurt: the shared number when there is one, else the fire number (and the
 * ambulance number beside it when it differs).
 */
function parseEmergency(wikitext: string): Map<string, { number: string; ambulance?: string }> {
  const out = new Map<string, { number: string; ambulance?: string }>()
  const strip = (text: string) =>
    text
      .replace(/<ref[^>]*\/>/g, '')
      .replace(/<ref[\s\S]*?<\/ref>/g, '')
      .replace(/\{\{[^{}]*\}\}/g, '')
      .replace(/<[^>]+>/g, ' ')
  for (const row of wikitext.split(/\n\|-/)) {
    // "{{Flag|Name}}", "{{Flagicon|Name}}", "{{Flag|Australia|Cocos (Keeling) Islands|name=…}}" (the territory is the last plain part)
    const flag = row.match(/\{\{\s*flag(?:country|icon)?\s*\|([^}]+)\}\}/i)
    if (!flag) continue
    const parts = flag[1]!.split('|').map((p) => p.trim()).filter((p) => p && !p.includes('='))
    const name = parts[parts.length - 1]!
    // each cell covers one column (police, ambulance, fire), or several with colspan
    const columns: Array<string | null> = []
    for (const line of row.split('\n').slice(1)) {
      if (!line.startsWith('|') || /\{\{\s*flag/i.test(line)) continue
      const span = Number(line.match(/colspan\s*=\s*"?(\d)/)?.[1] ?? 1)
      const body = /^\|[^|]*(align|style|colspan)[^|]*\|/.test(line) ? line.replace(/^\|[^|]*\|/, '') : line.slice(1)
      const number = strip(body).replace(/(\d) (\d)/g, '$1$2').match(/\b(\d{2,5})\b/)?.[1] ?? null
      for (let i = 0; i < span; i++) columns.push(number)
      if (columns.length >= 3) break
    }
    const [police, ambulance, fire] = columns
    if (police && police === ambulance && ambulance === fire) {
      out.set(name, { number: police })
      continue
    }
    const number = fire ?? ambulance
    if (!number) continue
    out.set(name, ambulance && ambulance !== number ? { number, ambulance } : { number })
  }
  return out
}

async function main() {
  const codes = (await json<Array<[string, string, string, string]>>('https://cdn.jsdelivr.net/npm/i18n-iso-countries@7.14.0/codes.json')).map((c) => c[0])
  const currency = (await json<{ supplemental: { currencyData: { region: Record<string, CurrencyEntry[]> } } }>(`${CLDR}/currencyData.json`)).supplemental.currencyData.region
  const measure = (await json<{ supplemental: { measurementData: { measurementSystem: Record<string, string> } } }>(`${CLDR}/measurementData.json`)).supplemental.measurementData.measurementSystem
  const containment = (await json<{ supplemental: { territoryContainment: Record<string, { _contains?: string[] }> } }>(`${CLDR}/territoryContainment.json`)).supplemental.territoryContainment
  const eu = new Set(containment.EU?._contains ?? [])
  const phone = (await json<{ country_calling_codes: Record<string, string[]> }>('https://cdn.jsdelivr.net/npm/libphonenumber-js@1.11.14/metadata.min.json')).country_calling_codes
  const callingOf = new Map<string, string>()
  for (const [code, countries] of Object.entries(phone)) for (const c of countries) if (!callingOf.has(c)) callingOf.set(c, code)

  const wiki = await json<{ parse: { wikitext: string } }>(
    'https://en.wikipedia.org/w/api.php?action=parse&page=List_of_emergency_telephone_numbers&prop=wikitext&format=json&formatversion=2'
  )
  const emergencyByName = parseEmergency(wiki.parse.wikitext)
  const english = new Intl.DisplayNames(['en'], { type: 'region' })
  const nameKey = (name: string) => name.replace(/&/g, 'and').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '')
  const emergencyByKey = new Map([...emergencyByName].map(([n, v]) => [nameKey(n), v]))

  const countries: Record<string, Record<string, unknown>> = {}
  const missing: string[] = []
  for (const code of codes.sort()) {
    const address = await json<{ zip?: string; zipex?: string; zip_name_type?: string }>(`https://chromium-i18n.appspot.com/ssl-address/data/${code}`)
    const names = [english.of(code) ?? code, ...(NAME_ALIASES[code] ?? [])]
    const emergency = names.map((n) => emergencyByKey.get(nameKey(n))).find(Boolean) ?? null
    if (!emergency) missing.push(code)
    const entry: Record<string, unknown> = {
      currency: currentCurrency(currency[code]),
      calling: callingOf.get(code) ?? null,
      measure: measure[code] ?? 'metric',
    }
    if (eu.has(code)) entry.eu = true
    if (address.zip) {
      entry.postal = {
        pattern: address.zip,
        example: (address.zipex ?? '').split(',')[0] || null,
        label: POSTAL_LABEL[address.zip_name_type ?? 'postal'] ?? 'Postal code',
      }
    }
    if (emergency) entry.emergency = emergency
    countries[code] = entry
  }

  // ── Overrides (each one a fact the sources above do not carry) ──
  // Google's data has no zip_name_type for these, so its default "Postal code" shows; locally it is "Postcode".
  for (const code of ['GB', 'AU', 'NZ', 'ZA', 'GG', 'JE', 'IM']) {
    const postal = countries[code]?.postal as { label: string } | undefined
    if (postal) postal.label = 'Postcode'
  }
  // EU law (Universal Service Directive 2002/22/EC, art. 26): 112 works in every member state.
  // It is the number we give in every member state (the ticket: "112 across the EU"), whatever else a country also has.
  for (const code of eu) if (countries[code]) countries[code]!.emergency = { number: '112' }

  const data = {
    _source:
      'Generated by scripts/generate-country-data.mts from ISO 3166-1 (i18n-iso-countries), Unicode CLDR 46, libphonenumber, Google address data and Wikipedia\'s list of emergency numbers. Do not edit by hand.',
    countries,
  }
  const text = `${JSON.stringify(data, null, 1)}\n`
  if (CHECK) {
    const now = readFileSync(OUT, 'utf8')
    if (now !== text) throw new Error('packages/shared/src/countries/data.json differs from the sources: run the script without --check')
    console.log('data.json matches its sources')
    return
  }
  writeFileSync(OUT, text)
  console.log(`${Object.keys(countries).length} countries written; no emergency number found for ${missing.length}: ${missing.join(' ')}`)
}

/** Wikipedia names some countries differently from CLDR's English name */
const NAME_ALIASES: Record<string, string[]> = {
  US: ['United States of America', 'United States'],
  CN: ["People's Republic of China"],
  TW: ['Republic of China', 'Taiwan'],
  GB: ['United Kingdom'],
  CZ: ['Czech Republic'],
  CI: ["Ivory Coast", "Côte d'Ivoire", 'Cote dIvoire'],
  CD: ['Democratic Republic of Congo', 'Democratic Republic of the Congo'],
  CG: ['Republic of Congo', 'Republic of the Congo'],
  SH: ['Saint Helena'],
  TC: ['Turks and Caicos'],
  MF: ['Saint Martin'],
  BL: ['Saint Barthélemy'],
  PM: ['Saint Pierre and Miquelon'],
  CC: ['Cocos (Keeling) Islands'],
  KR: ['South Korea', 'Korea, South'],
  KP: ['North Korea'],
  MM: ['Myanmar', 'Burma'],
  MK: ['North Macedonia'],
  TR: ['Turkey', 'Türkiye'],
  SZ: ['Eswatini', 'Swaziland'],
  CV: ['Cape Verde'],
  TL: ['East Timor', 'Timor-Leste'],
  VA: ['Vatican City'],
  PS: ['Palestine', 'State of Palestine'],
  FM: ['Federated States of Micronesia', 'Micronesia'],
  BA: ['Bosnia and Herzegovina'],
  HK: ['Hong Kong'],
  MO: ['Macau', 'Macao'],
  RU: ['Russia'],
  VN: ['Vietnam'],
  LA: ['Laos'],
  SY: ['Syria'],
  IR: ['Iran'],
  BN: ['Brunei'],
  BO: ['Bolivia'],
  VE: ['Venezuela'],
  TZ: ['Tanzania'],
  MD: ['Moldova'],
  CW: ['Curacao', 'Curaçao'],
  VI: ['United States Virgin Islands', 'U.S. Virgin Islands'],
  VG: ['British Virgin Islands'],
  BQ: ['Caribbean Netherlands'],
  KN: ['Saint Kitts and Nevis'],
  VC: ['Saint Vincent and the Grenadines'],
  LC: ['Saint Lucia'],
  ST: ['São Tomé and Príncipe', 'Sao Tome and Principe'],
  GM: ['The Gambia', 'Gambia'],
  BS: ['The Bahamas', 'Bahamas'],
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
