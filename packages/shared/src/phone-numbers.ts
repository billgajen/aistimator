/**
 * T-230: phone numbers in the countries a Murph number is offered in (US, Canada, the UK). One way
 * to read what a person types, one way to store it (+E.164) and one way to show it. Pure and client-safe.
 *
 * What people type is accepted as they write it: "(920) 555-0123", "920.555.0123", "1 920 555 0123",
 * "+1 920 555 0123"; "07700 900123", "+44 7700 900123", "0044 7700 900123", "020 8432 5794". A number
 * of another country is refused: we ring and forward only within the business's own country.
 */

export type NumberCountry = 'US' | 'CA' | 'GB'

/** A US or Canadian number as E.164 ("+14155550100"), or null. Ten digits, or eleven starting with 1. */
export function northAmericanE164(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (!/^\+?[\d\s().-]+$/.test(value.trim())) return null
  const digits = value.replace(/\D/g, '')
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits.length === 10 ? digits : null
  // the area code and the exchange never start with 0 or 1 (the North American Numbering Plan)
  if (!ten || !/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null
  return `+1${ten}`
}

/**
 * A UK number as E.164 ("+447700900123"), or null. National form (0 then 9 or 10 digits), or with
 * the country code (+44, 0044 or 44). A UK number never starts 0 after the country code; the first
 * digit is 1, 2, 3, 5, 7, 8 or 9 (geographic, non-geographic, mobile, freephone).
 */
export function ukE164(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null
  let digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('+')) {
    if (!digits.startsWith('44')) return null
    digits = digits.slice(2)
  } else if (digits.startsWith('0044')) digits = digits.slice(4)
  else if (digits.startsWith('44') && digits.length >= 11) digits = digits.slice(2)
  else if (digits.startsWith('0')) digits = digits.slice(1)
  else return null
  // "+44 (0)20 …": the trunk 0 written after the country code
  if (digits.startsWith('0')) digits = digits.slice(1)
  if (!/^[1235789]\d{8,9}$/.test(digits)) return null
  return `+44${digits}`
}

/** A number in the business's country as E.164, or null */
export function toE164(value: unknown, country: NumberCountry): string | null {
  return country === 'GB' ? ukE164(value) : northAmericanE164(value)
}

/** A number as it arrives from the phone network (always with its country code), as E.164: US, Canada or the UK only */
export function knownE164(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (v.startsWith('+44')) return ukE164(v)
  if (v.startsWith('+1')) return northAmericanE164(v)
  return null
}

/** Which of the three countries an E.164 number is in (a +1 number reads as North America: US or Canada) */
export const numberCountryOf = (e164: string | null | undefined): 'NANP' | 'GB' | null => {
  const n = knownE164(e164 ?? '')
  return !n ? null : n.startsWith('+44') ? 'GB' : 'NANP'
}

/**
 * The area code to look for a local number in, from the business's own number. North America: the
 * three-digit area code. UK: the geographic code of an 01 or 02 number (020, 0113, 01632…), without
 * the 0; a mobile or non-geographic number has none. Null when there is none.
 */
export function numberAreaCode(e164: string | null | undefined): string | null {
  const n = knownE164(e164 ?? '')
  if (!n) return null
  if (n.startsWith('+1')) return n.slice(2, 5)
  const national = n.slice(3)
  if (national.startsWith('2')) return national.slice(0, 2)
  if (!national.startsWith('1')) return null
  // 011x and 01x1 are three-digit codes (Leeds 113, Manchester 161); the other 01 codes are four
  return national[1] === '1' || national[2] === '1' ? national.slice(0, 3) : national.slice(0, 4)
}

/** "+14155550100" → "+1 415 555 0100"; "+442084325794" → "+44 20 8432 5794"; "+447700900123" → "+44 7700 900123" */
export function phoneDisplay(e164: string | null | undefined): string {
  const n = knownE164(e164 ?? '')
  if (!n) return e164 ?? ''
  if (n.startsWith('+1')) return `+1 ${n.slice(2, 5)} ${n.slice(5, 8)} ${n.slice(8)}`
  const national = n.slice(3)
  const area = numberAreaCode(n)
  // 020 8432 5794, 0113 496 0000, 01632 960123
  if (area?.length === 2) return `+44 ${area} ${national.slice(2, 6)} ${national.slice(6)}`
  if (area?.length === 3) return `+44 ${area} ${national.slice(3, 6)} ${national.slice(6)}`
  if (area) return `+44 ${area} ${national.slice(area.length)}`
  // mobiles, 03, 08 and 09: four then the rest
  return `+44 ${national.slice(0, 4)} ${national.slice(4)}`
}

/** The number in the way a phone company's code wants it: ten digits, 1 + ten, +E.164, or the UK national 0… */
export type DialFormat = 'ten' | 'one_ten' | 'plus' | 'national'
export function dialForm(e164: string, format: DialFormat): string {
  const n = knownE164(e164)
  if (!n) return e164
  if (format === 'plus') return n
  if (n.startsWith('+44')) return `0${n.slice(3)}`
  return format === 'one_ten' ? n.slice(1) : n.slice(2)
}

/** Two numbers are the same line. One written without its country code is read in the other's country. */
export function sameNumber(a: string | null | undefined, b: string | null | undefined): boolean {
  const read = (v: string | null | undefined, other: string | null) => knownE164(v ?? '') ?? (other?.startsWith('+44') ? ukE164(v) : northAmericanE164(v))
  const y0 = knownE164(b ?? '')
  const x = read(a, y0)
  const y = read(b, x)
  return !!x && x === y
}

/** An example number in the country's own way of writing it, with the country code (a field's placeholder) */
export const PHONE_PLACEHOLDER: Record<NumberCountry, string> = { US: '+1 920 555 0123', CA: '+1 416 555 0123', GB: '+44 7700 900123' }

/** What a field says when the number cannot be read */
export const PHONE_NUMBER_ERROR: Record<NumberCountry, string> = {
  US: 'That number could not be read. Enter a US number with its area code, such as +1 920 555 0123.',
  CA: 'That number could not be read. Enter a Canadian number with its area code, such as +1 416 555 0123.',
  GB: 'That number could not be read. Enter a UK number, such as 07700 900123 or +44 20 7946 0123.',
}

/**
 * The area codes of Canada (the rest of the +1 numbers we hold are taken as US). Used only to tell a
 * spare number we already own in Canada from one in the US. Source: CNAC, Canadian area codes in service.
 */
export const CANADIAN_AREA_CODES: readonly string[] = [
  '204', '226', '236', '249', '250', '257', '263', '289', '306', '343', '354', '365', '367', '368', '382', '403', '416', '418', '428', '431', '437', '438', '450', '460', '468', '474', '506', '514', '519', '548', '579', '581', '584', '587', '604', '613', '639', '647', '672', '683', '705', '709', '742', '753', '778', '780', '782', '807', '819', '825', '867', '873', '879', '902', '905', '942',
]

/** +1 area codes outside the US and Canada (the Caribbean and Atlantic countries): never taken as a US number */
export const OTHER_NANP_AREA_CODES: readonly string[] = ['242', '246', '264', '268', '284', '345', '441', '473', '649', '658', '664', '721', '758', '767', '784', '809', '829', '849', '868', '869', '876']

/** The country of a number we hold: US, CA or GB; null for a +1 number outside both */
export function heldNumberCountry(e164: string): NumberCountry | null {
  const n = knownE164(e164)
  if (!n) return null
  if (n.startsWith('+44')) return 'GB'
  const area = n.slice(2, 5)
  if (CANADIAN_AREA_CODES.includes(area)) return 'CA'
  if (OTHER_NANP_AREA_CODES.includes(area)) return null
  return 'US'
}
