// T-226, the "area" section of verify-t226 (Part C): where a business works, in every country. Against the
// real servers (the built web app, the local worker and database). No model is asked, and the free postcode
// lookup (postcodes.io, Zippopotam.us) is never reached: the checks' web app runs with POSTCODE_LOOKUP=off.
//
// What it proves
//   C5  the service-area settings route: the country's words (Postcode / ZIP code / Postal code) and unit
//       (miles in the UK and US, km elsewhere); saving a list and a distance; what it refuses; clearing it
//   C2  a postcode list per country through the real request form: UK outward codes whole (ME16 is not
//       ME1), a sector, a code typed without its space; Canada by its first three characters; the
//       Netherlands, Germany and the US by their leading digits; outside = today's "outside" answer
//   C1  a distance: a business whose base was found (coordinates written by hand, as the lookup would
//       have) lets a customer through when the distance cannot be checked, never refuses on a guess;
//       a list AND a distance: inside either is inside
//   C5  the Settings card in a browser: the country's words, the distance inputs, the note after saving
import type { Harness } from '../t201/harness.mts'
import { http } from '../lib.mjs'
import { browserCookies } from '../t224/kit.mts'
import { accepted, ask, countryBusiness, refused, said, type CountryBiz } from './area-kit.mts'

type AreaAnswer = {
  serviceArea?: { mode?: string; values?: string[]; distance?: { base: string; radius: number; unit: string; found: boolean } | null }
  country?: { postalLabel?: string; postalNoun?: string; postalExample?: string; unit?: string }
  lookupAvailable?: boolean
  error?: { code?: string; message?: string }
}

export async function run(h: Harness): Promise<void> {
  const { check, section, rows, app } = h
  const route = `${app}/api/tenant/service-area`
  const read = async (biz: CountryBiz) => {
    const res = await http('GET', route, { headers: biz.cookie })
    return { status: res.status, json: (res.json ?? {}) as AreaAnswer }
  }
  const save = async (biz: CountryBiz, body: unknown) => {
    const res = await http('PUT', route, { headers: biz.cookie, body })
    return { status: res.status, json: (res.json ?? {}) as AreaAnswer }
  }
  const tenantArea = async (biz: CountryBiz) =>
    (await rows('tenants', `id=eq.${biz.tenantId}&select=service_area_mode,service_area_values,service_area_base,service_area_base_lat,service_area_base_lng,service_area_radius,service_area_radius_unit`))[0] ?? {}

  const [gb, us, nl, ca, de, far] = await Promise.all([
    countryBusiness('t226gb', 'GB', 'GBP'),
    countryBusiness('t226us', 'US', 'USD'),
    countryBusiness('t226nl', 'NL', 'EUR'),
    countryBusiness('t226ca', 'CA', 'CAD'),
    countryBusiness('t226de', 'DE', 'EUR'),
    countryBusiness('t226far', 'GB', 'GBP'),
  ])

  // =========================================================================
  section('C5. The service-area settings speak the business\'s country')
  // =========================================================================
  {
    const [g, u, n] = await Promise.all([read(gb), read(us), read(nl)])
    check('a UK business is asked for a "Postcode" list and its distance is in miles', g.status === 200 && g.json.country?.postalLabel === 'Postcode' && g.json.country?.unit === 'mi', g)
    check('a US business is asked for a "ZIP code" list and its distance is in miles', u.status === 200 && u.json.country?.postalLabel === 'ZIP code' && u.json.country?.unit === 'mi', u)
    check('a Dutch business is asked for a "Postal code" list and its distance is in kilometres', n.status === 200 && n.json.country?.postalLabel === 'Postal code' && n.json.country?.unit === 'km', n)
    check('a new business has no area set: no list and no distance', g.json.serviceArea?.mode === 'none' && (g.json.serviceArea?.values ?? []).length === 0 && g.json.serviceArea?.distance === null, g.json.serviceArea)
    check('with the postcode lookup switched off on this server, the settings say a distance cannot be checked (lookupAvailable false)', g.json.lookupAvailable === false && n.json.lookupAvailable === false, { gb: g.json.lookupAvailable, nl: n.json.lookupAvailable })

    const saved = await save(gb, { mode: 'postcode_allowlist', values: ['me16', ' TN1 '], distance: { base: 'me16 9ah', radius: 25 } })
    const area = saved.json.serviceArea
    check('a UK business saves the list "me16, TN1" and 25 from base "me16 9ah": kept as ME16 and TN1, 25 miles from ME16 9AH', saved.status === 200 && JSON.stringify(area?.values) === JSON.stringify(['ME16', 'TN1']) && area?.distance?.base === 'ME16 9AH' && area?.distance?.radius === 25 && area?.distance?.unit === 'mi', saved)
    check('…and, with nothing looked up, its base is "not found" (so the distance turns nobody away)', area?.distance?.found === false, area?.distance)
    const row = await tenantArea(gb)
    check('…the business row holds the list, 25 miles and no coordinates', row.service_area_mode === 'postcode_allowlist' && Number(row.service_area_radius) === 25 && row.service_area_radius_unit === 'mi' && row.service_area_base_lat === null && row.service_area_base_lng === null, row)

    const usSaved = await save(us, { mode: 'none', values: [], distance: { base: '63021', radius: 40 } })
    check('a US business saves 40 from ZIP code 63021: in miles', usSaved.status === 200 && usSaved.json.serviceArea?.distance?.unit === 'mi' && usSaved.json.serviceArea?.distance?.radius === 40, usSaved)
    const nlSaved = await save(nl, { mode: 'none', values: [], distance: { base: '1012 AB', radius: 30 } })
    check('a Dutch business saves 30 from postal code 1012 AB: in kilometres', nlSaved.status === 200 && nlSaved.json.serviceArea?.distance?.unit === 'km', nlSaved)

    const badMode = await save(gb, { mode: 'x', values: [] })
    check('a mode that does not exist is refused (400, INVALID_INPUT)', badMode.status === 400 && badMode.json.error?.code === 'INVALID_INPUT', badMode)
    for (const radius of [0, 5000, 'far']) {
      const bad = await save(gb, { mode: 'none', values: [], distance: { base: 'ME16 9AH', radius } })
      check(`a distance of ${JSON.stringify(radius)} is refused with "Enter a distance between 1 and 1000"`, bad.status === 400 && bad.json.error?.message === 'Enter a distance between 1 and 1000', bad)
    }
    const noBase = await save(gb, { mode: 'none', values: [], distance: { base: '  ', radius: 10 } })
    check('a distance with no base is refused with "Enter the postcode the distance is measured from"', noBase.status === 400 && noBase.json.error?.message === 'Enter the postcode the distance is measured from', noBase)
    const usNoBase = await save(us, { mode: 'none', values: [], distance: { base: '', radius: 10 } })
    check('…and for a US business with "Enter the ZIP code the distance is measured from"', usNoBase.status === 400 && usNoBase.json.error?.message === 'Enter the ZIP code the distance is measured from', usNoBase)
    const after = await tenantArea(gb)
    check('…and none of the refused saves changed what the UK business had saved', after.service_area_mode === 'postcode_allowlist' && Number(after.service_area_radius) === 25, after)

    const cleared = await save(us, { mode: 'none', values: [], distance: null })
    const usRow = await tenantArea(us)
    check('saving "no distance" clears the base, its coordinates, the distance and its unit', cleared.status === 200 && cleared.json.serviceArea?.distance === null && ['service_area_base', 'service_area_base_lat', 'service_area_base_lng', 'service_area_radius', 'service_area_radius_unit'].every((c) => usRow[c] === null), usRow)
    const signedOut = await http('GET', route)
    check('the route answers no one who is not signed in (401)', signedOut.status === 401, signedOut.status)
  }

  // =========================================================================
  section('C2. A postcode list, read the way each country writes its postcodes')
  // =========================================================================
  {
    // the UK: ME16 only (the distance saved above is taken off first, so the list alone decides)
    await save(gb, { mode: 'postcode_allowlist', values: ['ME16'], distance: null })
    const [inside, outside, noSpace] = await Promise.all([ask(gb, 'ME16 9AH'), ask(gb, 'ME1 6AB'), ask(gb, 'me169ah')])
    check('a UK business that covers "ME16" takes a request from ME16 9AH', accepted(inside), said(inside))
    check('…turns away ME1 6AB, a different area, with today\'s "outside the service area" answer', refused(outside), said(outside))
    check('…and takes "me169ah", typed in small letters without its space', accepted(noSpace), said(noSpace))

    await save(gb, { mode: 'postcode_allowlist', values: ['ME16 9'], distance: null })
    const [sectorIn, sectorOut] = await Promise.all([ask(gb, 'ME16 9AH'), ask(gb, 'ME16 8AB')])
    check('a UK business that covers the sector "ME16 9" takes ME16 9AH and turns away ME16 8AB', accepted(sectorIn) && refused(sectorOut), { in: said(sectorIn), out: said(sectorOut) })

    await save(far, { mode: 'postcode_allowlist', values: ['E', 'W1', 'SW1A 1AA'], distance: null })
    const [eShort, w1, wholeNoSpace] = await Promise.all([ask(far, 'EC1Y 8SY'), ask(far, 'W1A 1AA'), ask(far, 'sw1a1aa')])
    check('a UK list with "E" does not cover EC1Y 8SY (E is a different area from EC1)', refused(eShort), said(eShort))
    check('…"W1" covers W1A 1AA (the letter after the digits starts a new part)', accepted(w1), said(w1))
    check('…and the whole postcode "SW1A 1AA" covers "sw1a1aa" typed without its space', accepted(wholeNoSpace), said(wholeNoSpace))

    await save(ca, { mode: 'postcode_allowlist', values: ['K1A'], distance: null })
    const [caIn, caOut] = await Promise.all([ask(ca, 'K1A 0B1'), ask(ca, 'K1B 1A1')])
    check('a Canadian business that covers "K1A" takes K1A 0B1 and turns away K1B 1A1', accepted(caIn) && refused(caOut), { in: said(caIn), out: said(caOut) })

    await save(nl, { mode: 'postcode_allowlist', values: ['1012'], distance: null })
    const [nlIn, nlOut] = await Promise.all([ask(nl, '1012 AB'), ask(nl, '1013 AB')])
    check('a Dutch business that covers "1012" takes 1012 AB and turns away 1013 AB', accepted(nlIn) && refused(nlOut), { in: said(nlIn), out: said(nlOut) })

    await save(de, { mode: 'postcode_allowlist', values: ['101'], distance: null })
    const [deIn, deOut] = await Promise.all([ask(de, '10115'), ask(de, '20095')])
    check('a German business that covers "101" takes 10115 and turns away 20095', accepted(deIn) && refused(deOut), { in: said(deIn), out: said(deOut) })

    await save(us, { mode: 'postcode_allowlist', values: ['112'], distance: null })
    const [usIn, usOut] = await Promise.all([ask(us, '11201-1234'), ask(us, '90210')])
    check('a US business that covers "112" takes 11201-1234 and turns away 90210, as before', accepted(usIn) && refused(usOut), { in: said(usIn), out: said(usOut) })
  }

  // =========================================================================
  section('C1. A distance from the base never turns a customer away on a guess')
  // =========================================================================
  {
    // A business that works within 25 miles of its base, with no list. Its base "was found": the coordinates
    // are written by hand, as the lookup would have written them. The customer's postcode cannot be looked
    // up on this server (the lookup is off), so the distance is "not checked": the customer is let through.
    const set = await save(far, { mode: 'none', values: [], distance: { base: 'ME16 9AH', radius: 25 } })
    const placed = await h.patch('tenants', `id=eq.${far.tenantId}`, { service_area_base_lat: 51.2741, service_area_base_lng: 0.4954 })
    const back = await read(far)
    check('the fixture: a UK business set 25 miles from ME16 9AH, and its base\'s place written by hand reads as found', set.status === 200 && placed.ok && back.json.serviceArea?.distance?.found === true, { set: set.status, placed: placed.status, back: back.json.serviceArea })
    const [nearBy, farAway] = await Promise.all([ask(far, 'ME16 9AH'), ask(far, 'EH1 1YZ')])
    check('…a customer at ME16 9AH is taken', accepted(nearBy), said(nearBy))
    check('…and a customer at EH1 1YZ (Edinburgh) is let through too: the distance could not be checked, so it refuses nobody', accepted(farAway), said(farAway))

    // A list AND a distance: inside either is inside; with the distance not checkable, the list refuses nobody
    await save(gb, { mode: 'postcode_allowlist', values: ['ME16'], distance: { base: 'ME16 9AH', radius: 25 } })
    await h.patch('tenants', `id=eq.${gb.tenantId}`, { service_area_base_lat: 51.2741, service_area_base_lng: 0.4954 })
    const [listed, unlisted] = await Promise.all([ask(gb, 'ME16 9AH'), ask(gb, 'ME1 6AB')])
    check('a UK business with the list "ME16" AND 25 miles from its base takes ME16 9AH', accepted(listed), said(listed))
    check('…and lets ME1 6AB through: outside the list, but the distance could not be checked', accepted(unlisted), said(unlisted))
    await save(gb, { mode: 'postcode_allowlist', values: ['ME16'], distance: null })
    const again = await ask(gb, 'ME1 6AB')
    check('with the distance taken off again, the list alone turns ME1 6AB away', refused(again), said(again))
  }

  // =========================================================================
  section('C5. The Settings card in a browser')
  // =========================================================================
  {
    const fresh = await countryBusiness('t226card', 'GB', 'GBP')
    const { browserDeps } = await import('../browser.mjs')
    const browser = await browserDeps().chromium.launch()
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Europe/London', locale: 'en-GB' })
      await ctx.addCookies(browserCookies(fresh))
      const page = await ctx.newPage()
      await page.goto(`${app}/app/settings`, { waitUntil: 'networkidle' })
      const card = page.getByTestId('service-area-settings')
      const shown = await card.getByText('Postcode list').waitFor({ timeout: 30_000 }).then(() => true, () => false)
      check('Settings shows the Service Area card with a "Postcode list" choice to a UK business', shown, shown ? undefined : (await card.innerText().catch(() => '(no card)')).replace(/\s+/g, ' ').slice(0, 300))
      await card.getByText('Postcode list').click()
      const listLabel = await page.locator('label[for="service-area-list"]').innerText().catch(() => '')
      check('…choosing it asks for "Postcodes you cover"', listLabel.trim() === 'Postcodes you cover', listLabel)
      await page.locator('#service-area-list').fill('ME16, TN1')
      await page.getByTestId('service-area-by-distance').check()
      const inputs = (await page.locator('#service-area-radius').count()) === 1 && (await page.locator('#service-area-base').count()) === 1
      const baseLabel = await page.locator('label[for="service-area-base"]').innerText().catch(() => '')
      const cardText = (await card.innerText()).replace(/\s+/g, ' ')
      check('ticking "By distance from your base" shows a distance in miles and "Your base postcode"', inputs && cardText.includes('miles') && baseLabel.trim() === 'Your base postcode', { inputs, baseLabel, cardText: cardText.slice(0, 400) })
      await page.locator('#service-area-radius').fill('25')
      await page.locator('#service-area-base').fill('ME16 9AH')
      await page.getByRole('button', { name: 'Save Service Area' }).click()
      const savedNote = await page.getByText('Service area saved.').waitFor({ timeout: 20_000 }).then(() => true, () => false)
      const note = await page.getByTestId('service-area-not-found').innerText().catch(() => '')
      check('saving says "Service area saved." and, the lookup being off here, that the distance turns nobody away', savedNote && note.includes('turns nobody away'), { savedNote, note })
      const row = await tenantArea(fresh)
      check('…and the business row holds ME16, TN1 and 25 miles from ME16 9AH', JSON.stringify(row.service_area_values) === JSON.stringify(['ME16', 'TN1']) && Number(row.service_area_radius) === 25 && row.service_area_radius_unit === 'mi' && row.service_area_base === 'ME16 9AH', row)
      await page.reload({ waitUntil: 'networkidle' })
      await page.locator('#service-area-base').waitFor({ timeout: 20_000 }).catch(() => undefined)
      const kept = (await page.locator('#service-area-base').inputValue().catch(() => '')) === 'ME16 9AH' && (await page.locator('#service-area-radius').inputValue().catch(() => '')) === '25'
      check('…after a reload the card shows the same distance and base', kept)
      await ctx.close()
    } finally {
      await browser.close()
    }
  }
}
