/**
 * T-234: a quantity as a person says or types it ("8 ft", "8'6\"", "eight feet six inches", "two and a
 * half metres", "10 by 12 ft", "30 sq m"), read into the unit the question asks for. One converter for
 * the call tools and the request form (and so WhatsApp, whose estimates are made on the form).
 *
 * Deterministic: the model never converts or multiplies; it passes what the caller said, unit and all.
 * Nothing here knows a trade, a service or an amount. Lengths, areas and volumes are converted by
 * units.ts; weights and the UK gallon are the only units added here.
 *
 *  - A bare number is in the question's own unit, or, for a question with none, as said.
 *  - A number with a unit is converted into the question's unit; a question with no unit takes the
 *    region's usual unit of that kind.
 *  - "W by L" is multiplied when the question asks for an area; for a length the caller is asked which side.
 *  - A value outside the question's usual range (its configuration, else a generic bound) is returned
 *    with `check`: one plain question to confirm it ("Is that 8 feet?", "Just to check, 20?").
 */
import { convertUnit, normalizeUnit, preferredUnit, unitDisplayLabel, type UnitKind } from './units'
import type { UnitSystem } from './regions/types'

export type QuantityKind = UnitKind | 'weight'

export interface QuantityRegion {
  system: UnitSystem
  /** A "gallon" here is the UK gallon (4.546 L), not the US one */
  ukGallon?: boolean
}

export interface QuantityTarget {
  /** The question's own unit ("m", "sq ft", "kg"), if it has one */
  unit?: string | null
  /** The usual range, in the question's unit, from the business's configuration */
  bounds?: { min: number; max: number } | null
}

export type QuantityRead =
  | {
      ok: true
      /** In the question's unit (or the region's usual unit, for a question with none), to two places */
      value: number
      unit: string | null
      /** No unit was given */
      bare: boolean
      /** The value is unusual: confirm it once with this question before using it */
      check?: string
    }
  | { ok: false; why: 'not_a_number' | 'which_side' | 'wrong_kind'; ask: string }

// ---------------------------------------------------------------- units of its own

const WEIGHTS: Record<string, { id: string; kg: number; label: string }> = {
  kg: { id: 'kg', kg: 1, label: 'kg' },
  kgs: { id: 'kg', kg: 1, label: 'kg' },
  kilo: { id: 'kg', kg: 1, label: 'kg' },
  kilos: { id: 'kg', kg: 1, label: 'kg' },
  kilogram: { id: 'kg', kg: 1, label: 'kg' },
  kilograms: { id: 'kg', kg: 1, label: 'kg' },
  g: { id: 'g', kg: 0.001, label: 'g' },
  gram: { id: 'g', kg: 0.001, label: 'g' },
  grams: { id: 'g', kg: 0.001, label: 'g' },
  lb: { id: 'lb', kg: 0.45359237, label: 'lb' },
  lbs: { id: 'lb', kg: 0.45359237, label: 'lb' },
  pound: { id: 'lb', kg: 0.45359237, label: 'lb' },
  pounds: { id: 'lb', kg: 0.45359237, label: 'lb' },
  tonne: { id: 't', kg: 1000, label: 't' },
  tonnes: { id: 't', kg: 1000, label: 't' },
}
const UK_GALLON_L = 4.54609

type Unit = { kind: QuantityKind; id: string }

function unitOf(word: string | null | undefined): Unit | null {
  if (!word) return null
  const key = word.toLowerCase().replace(/²/g, '2').replace(/³/g, '3').replace(/[^a-z0-9]/g, '')
  if (WEIGHTS[key]) return { kind: 'weight', id: WEIGHTS[key].id }
  const id = normalizeUnit(key)
  if (!id) return null
  const kind = id === 'l' || id === 'gal' || id === 'cum' || id === 'cuft' || id === 'cuyd' ? 'volume' : ['sqm', 'sqft', 'sqyd'].includes(id) ? 'area' : 'length'
  return { kind, id }
}

/** Convert within a kind; gallons by the region's gallon. Null across kinds. */
function convert(value: number, from: Unit, to: Unit, region: QuantityRegion): number | null {
  if (from.kind !== to.kind) return null
  if (from.kind === 'weight') {
    const f = Object.values(WEIGHTS).find((w) => w.id === from.id)!
    const t = Object.values(WEIGHTS).find((w) => w.id === to.id)!
    return (value * f.kg) / t.kg
  }
  if (from.kind === 'volume' && region.ukGallon && (from.id === 'gal' || to.id === 'gal')) {
    const litres = from.id === 'gal' ? value * UK_GALLON_L : convertUnit(value, from.id, 'l')
    if (litres === null) return null
    return to.id === 'gal' ? litres / UK_GALLON_L : convertUnit(litres, 'l', to.id)
  }
  return convertUnit(value, from.id, to.id)
}

const label = (unit: Unit | null): string => (unit ? (unit.kind === 'weight' ? unit.id : unitDisplayLabel(unit.id)) : '')
/** How a unit is said aloud in a check ("feet", "metres") */
const SAID: Record<string, string> = { m: 'metres', cm: 'centimetres', mm: 'millimetres', ft: 'feet', in: 'inches', yd: 'yards', sqm: 'square metres', sqft: 'square feet', sqyd: 'square yards', l: 'litres', gal: 'gallons', kg: 'kilos', lb: 'pounds' }

/** The unit a question asks in, from its own setting or its label ("Wall height (m)", "Area in sq ft") */
export function questionUnit(labelText: string | null | undefined, configured?: string | null): string | null {
  if (unitOf(configured)) return configured!.trim()
  const text = (labelText ?? '').toLowerCase()
  const inBrackets = text.match(/\(([^)]{1,20})\)\s*[?:]?\s*$/)?.[1]
  const said = inBrackets ?? text.match(/\bin\s+((?:sq(?:uare)?\.?\s*)?[a-z²]+)\s*[?:]?\s*$/)?.[1]
  if (!said) return null
  if (unitOf(said.trim())) return said.trim()
  const squared = normalizeSpoken(said).trim()
  return unitOf(squared) ? squared : null
}

// ---------------------------------------------------------------- reading what was said

const ONES: Record<string, number> = { zero: 0, nought: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 }
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const FRACTIONS: Record<string, number> = { half: 0.5, quarter: 0.25 }
const isNumeral = (t: string | undefined) => !!t && /^\d+(\.\d+)?$/.test(t)
const wordValue = (t: string | undefined): number | null => (t === undefined ? null : ONES[t] ?? TENS[t] ?? null)

/** One number written in words or digits, from `i`: its value and the token after it. Null when there is none. */
function readNumber(tokens: readonly string[], i: number): { value: number; next: number } | null {
  let t = tokens[i]
  let total = 0
  let current: number | null = null
  let j = i
  if ((t === 'a' || t === 'an') && FRACTIONS[tokens[i + 1] ?? '']) return { value: FRACTIONS[tokens[i + 1]!]!, next: i + 2 }
  if ((t === 'a' || t === 'an') && (tokens[i + 1] === 'hundred' || tokens[i + 1] === 'thousand')) {
    current = 1
    j = i + 1
  } else if (t && FRACTIONS[t] !== undefined) return { value: FRACTIONS[t]!, next: i + 1 }
  else if (isNumeral(t)) {
    current = Number(t)
    j = i + 1
  } else if (wordValue(t) !== null) {
    current = wordValue(t)
    j = i + 1
    if (TENS[t!] !== undefined && ONES[tokens[j] ?? ''] !== undefined && ONES[tokens[j]!]! > 0 && ONES[tokens[j]!]! < 10) current! += ONES[tokens[j++]!]!
  } else return null
  for (;;) {
    t = tokens[j]
    if (t === 'hundred') {
      current = (current ?? 1) * 100
      j++
    } else if (t === 'thousand') {
      total += (current ?? 1) * 1000
      current = 0
      j++
    } else if (t === 'and' && (tokens[j + 1] === 'a' || tokens[j + 1] === 'an') && FRACTIONS[tokens[j + 2] ?? ''] !== undefined) {
      current = (current ?? 0) + FRACTIONS[tokens[j + 2]!]!
      j += 3
      break
    } else if (t === 'and' && wordValue(tokens[j + 1]) !== null && (current ?? 0) >= 100) {
      j++
      const more = readNumber(tokens, j)
      if (!more) break
      current = (current ?? 0) + more.value
      j = more.next
      break
    } else if (t === 'point' && (isNumeral(tokens[j + 1]) || ONES[tokens[j + 1] ?? ''] !== undefined)) {
      let digits = ''
      j++
      while (isNumeral(tokens[j]) || (ONES[tokens[j] ?? ''] !== undefined && ONES[tokens[j]!]! < 10)) digits += isNumeral(tokens[j]) ? tokens[j++] : String(ONES[tokens[j++]!])
      current = Number(`${Math.trunc(current ?? 0)}.${digits}`)
      break
    } else if (wordValue(t) !== null && (current ?? 0) % 100 === 0 && (current ?? 0) >= 100) {
      const more = readNumber(tokens, j)
      if (!more) break
      current = (current ?? 0) + more.value
      j = more.next
    } else break
  }
  return { value: total + (current ?? 0), next: j }
}

/** Lower case, unit marks spelt out, "square"/"squared" joined to their unit, dimension marks made " by " */
function normalizeSpoken(text: string): string {
  return ` ${text} `
    .toLowerCase()
    .replace(/[’‘′`]/g, "'")
    .replace(/[”“″]|''/g, '"')
    .replace(/½/g, ' and a half')
    .replace(/(\d)\s+(\d)\/(\d)\b/g, (_m, w: string, n: string, d: string) => `${w}${String(Number(n) / Number(d)).slice(1)}`)
    .replace(/(\d)\s*'\s*(\d+(?:\.\d+)?)\s*"?/g, '$1 ft $2 in ')
    .replace(/(\d)\s*'/g, '$1 ft ')
    .replace(/(\d)\s*"/g, '$1 in ')
    .replace(/(\d)\s*(m|ft|yd)[²2]/g, '$1 sq$2 ')
    .replace(/\b(?:square|sq)\.?\s*(metres?|meters?|m|feet|foot|ft|yards?|yd)\b/g, (_m, u: string) => ` sq${unitOf(u)!.id} `)
    .replace(/\b(metres?|meters?|m|feet|foot|ft|yards?|yd)\s+squared\b/g, (_m, u: string) => ` sq${unitOf(u)!.id} `)
    .replace(/(\d)\s*[x×*]\s*(?=\d)/g, '$1 by ')
    .replace(/\s+(?:x|×|times)\s+/g, ' by ')
    .replace(/(\d),(\d{3})\b/g, '$1$2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/([a-z])-([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9.'" ]/g, ' ')
    .replace(/\s+/g, ' ')
}

type Piece = { value: number; unit: Unit | null; from: number; to: number }
/** Words after which a spoken "in" is a preposition, not inches ("20 in the hall", "3 in total") */
const IN_IS_A_WORD = /^[a-z]+$/

/** Each "by" part as the numbers in it, each with the unit after it (if any) */
function partsOf(text: string): Piece[][] | null {
  const parts = normalizeSpoken(text).split(/\bby\b/)
  const out: Piece[][] = []
  for (const part of parts) {
    const tokens = part.trim().split(' ').filter(Boolean)
    const pieces: Piece[] = []
    for (let i = 0; i < tokens.length; ) {
      const n = readNumber(tokens, i)
      if (!n) {
        i++
        continue
      }
      let unit = unitOf(tokens[n.next])
      if (unit?.id === 'in' && IN_IS_A_WORD.test(tokens[n.next + 1] ?? '') && !unitOf(tokens[n.next + 1])) unit = null
      const to = unit ? n.next + 1 : n.next
      pieces.push({ value: n.value, unit, from: i, to })
      i = to
    }
    if (pieces.length === 0) return null
    out.push(pieces)
  }
  return out
}

/** "8 ft 6 in", "8 foot 6", "2 m 50": one length. Null when the numbers are not one quantity. */
function onePart(pieces: Piece[]): Piece | null {
  if (pieces.length === 1) return pieces[0]!
  const [big, small] = pieces as [Piece, Piece]
  // two numbers make one quantity only side by side ("8 ft 6"), never across other words ("3 m high and 4 wide")
  if (pieces.length !== 2 || !big.unit || small.from !== big.to) return null
  const one = (value: number) => ({ value, unit: big.unit, from: big.from, to: small.to })
  if (big.unit.id === 'ft' && (!small.unit || small.unit.id === 'in') && small.value < 12) return one(big.value + small.value / 12)
  if (big.unit.id === 'm' && (!small.unit || small.unit.id === 'cm') && small.value < 100) return one(big.value + small.value / 100)
  if (big.unit.id === 'yd' && small.unit?.id === 'ft' && small.value < 3) return one(big.value + small.value / 3)
  return null
}

const round2 = (n: number) => Math.round(n * 100) / 100
const plain = (n: number) => String(round2(n))

/** Generic bounds where the business set none, in the canonical unit of each kind (m, sq m, L, kg) and for a count */
const GENERIC_MAX: Record<QuantityKind | 'count', number> = { length: 1_000, area: 100_000, volume: 1_000_000, weight: 100_000, count: 10_000 }
const CANONICAL: Record<QuantityKind, Unit> = { length: { kind: 'length', id: 'm' }, area: { kind: 'area', id: 'sqm' }, volume: { kind: 'volume', id: 'l' }, weight: { kind: 'weight', id: 'kg' } }
const NOT_A_NUMBER = 'needs a number. Ask the caller for a number; any unit is fine.'

/**
 * Read what was said into the question's unit. `said` is the caller's words or the form's value; a
 * finite number is a bare number.
 */
export function readSpokenQuantity(said: unknown, target: QuantityTarget, region: QuantityRegion): QuantityRead {
  const fieldUnit = unitOf(target.unit)
  const parts = typeof said === 'number' ? (Number.isFinite(said) ? [[{ value: said, unit: null, from: 0, to: 1 }]] : null) : typeof said === 'string' && said.length <= 200 ? partsOf(said) : null
  if (!parts || parts.length > 2) return { ok: false, why: 'not_a_number', ask: NOT_A_NUMBER }
  const pieces = parts.map(onePart)
  if (pieces.some((p) => p === null)) return { ok: false, why: 'not_a_number', ask: NOT_A_NUMBER }
  const given = pieces as Piece[]

  let value: number
  let unit: Unit | null
  if (given.length === 2) {
    // W by L: an area, from two lengths; a side's missing unit is the other side's, then the question's
    if (fieldUnit && fieldUnit.kind !== 'area') return { ok: false, why: 'which_side', ask: 'That question asks for one length, not two. Ask which side it is for, or for that one length.' }
    const lengthOfArea = fieldUnit ? ({ sqm: 'm', sqft: 'ft', sqyd: 'yd' } as Record<string, string>)[fieldUnit.id] : preferredUnit('length', region.system)
    const fallback: Unit = given[0]!.unit ?? given[1]!.unit ?? { kind: 'length', id: lengthOfArea ?? 'm' }
    const [a, b] = given.map((p) => convert(p.value, p.unit ?? fallback, CANONICAL.length, region)) as [number | null, number | null]
    if (a === null || b === null) return { ok: false, why: 'not_a_number', ask: 'Two sizes need to be lengths. Ask the caller for the size again; any unit is fine.' }
    value = a * b
    unit = CANONICAL.area
    if (fieldUnit) {
      value = convert(value, unit, fieldUnit, region)!
      unit = fieldUnit
    } else {
      const to: Unit = { kind: 'area', id: preferredUnit('area', region.system) }
      value = convert(value, unit, to, region)!
      unit = to
    }
  } else {
    const one = given[0]!
    if (!one.unit) {
      value = one.value
      unit = fieldUnit
    } else if (fieldUnit) {
      const converted = convert(one.value, one.unit, fieldUnit, region)
      if (converted === null) {
        const kindWord = fieldUnit.kind === 'area' ? 'an area' : fieldUnit.kind === 'length' ? 'a length' : fieldUnit.kind === 'volume' ? 'an amount' : 'a weight'
        return { ok: false, why: 'wrong_kind', ask: `That question asks for ${kindWord} (${label(fieldUnit)}). Ask the caller for that; any unit is fine.${fieldUnit.kind === 'area' ? ' Two sides are fine too.' : ''}` }
      }
      value = converted
      unit = fieldUnit
    } else {
      const to: Unit = one.unit.kind === 'weight' ? { kind: 'weight', id: region.system === 'imperial' ? 'lb' : 'kg' } : { kind: one.unit.kind, id: preferredUnit(one.unit.kind as UnitKind, region.system) }
      value = convert(one.value, one.unit, to, region)!
      unit = to
    }
  }
  if (!Number.isFinite(value) || value < 0) return { ok: false, why: 'not_a_number', ask: NOT_A_NUMBER }
  value = round2(value)
  const bare = given.every((p) => p.unit === null)
  const check = checkOf(value, unit, bare, target, region)
  return { ok: true, value, unit: unit ? label(unit) : null, bare, ...(check && { check }) }
}

/** One plain question when the value is outside the usual range; null when it is within it */
function checkOf(value: number, unit: Unit | null, bare: boolean, target: QuantityTarget, region: QuantityRegion): string | null {
  const within = (v: number) => {
    if (target.bounds) return v >= target.bounds.min && v <= target.bounds.max
    if (!unit) return v <= GENERIC_MAX.count
    const canonical = convert(v, unit, CANONICAL[unit.kind], region)
    return canonical !== null && canonical <= GENERIC_MAX[unit.kind]
  }
  if (within(value)) return null
  // a bare number that fits when read in the region's other everyday unit: ask whether it was that
  if (bare && unit && unit.kind !== 'weight') {
    const other: Unit = { kind: unit.kind, id: preferredUnit(unit.kind as UnitKind, region.system === 'metric' ? 'imperial' : 'metric') }
    const asOther = other.id !== unit.id ? convert(value, other, unit, region) : null
    if (asOther !== null && within(asOther)) return `Is that ${plain(value)} ${SAID[other.id] ?? label(other)}?`
  }
  return `Just to check, ${plain(value)}${unit ? ` ${SAID[unit.id] ?? label(unit)}` : ''}?`
}

/**
 * T-234: the request form's number answers (and so WhatsApp's, whose estimates are made on the form). An
 * answer typed as words or with a unit ("8 ft", "two and a half metres") is read into the question's unit;
 * a plain number, or one that cannot be read, is left as it is (the form's own checks then apply).
 */
export function readNumberAnswers<T extends { fieldId: string; value: unknown }>(answers: readonly T[], fields: ReadonlyArray<{ fieldId: string; label: string; type?: string }>, region: QuantityRegion): T[] {
  const numeric = new Map(fields.filter((f) => f.type === 'number').map((f) => [f.fieldId, f]))
  return answers.map((answer) => {
    const field = numeric.get(answer.fieldId)
    if (!field || typeof answer.value !== 'string' || !answer.value.trim() || Number.isFinite(Number(answer.value))) return answer
    const read = readSpokenQuantity(answer.value, { unit: questionUnit(field.label) }, region)
    return read.ok ? { ...answer, value: read.value } : answer
  })
}
