/**
 * T-225 (E1): how a copy's files are written: CSV for the row-like things, JSON for the nested
 * ones. Pure.
 *
 * CSV: comma separated, CRLF line ends, a field quoted when it holds a comma, a quote or a line
 * break (RFC 4180), and a byte-order mark first so a spreadsheet program reads accents right.
 * A customer typed some of these words, and a spreadsheet runs a cell that begins with `=` or `@`
 * as a formula: such a cell is written with an apostrophe in front, which a spreadsheet shows as
 * plain text. A cell that begins with `+` or `-` is left alone when it is only a number or a phone
 * number ("+44 7700 900123", "-12.50"), and gets the apostrophe otherwise.
 */

export const CSV_BOM = '﻿'

const PLAIN_SIGNED = /^[+-][\d\s().-]*$/

function cell(value: unknown): string {
  if (value === null || value === undefined) return ''
  let text: string
  if (typeof value === 'string') text = value
  else if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') text = String(value)
  else text = JSON.stringify(value) ?? ''
  if (typeof value === 'string' && text.length > 0) {
    const first = text[0]!
    if (first === '=' || first === '@' || first === '\t' || first === '\r' || ((first === '+' || first === '-') && !PLAIN_SIGNED.test(text))) text = `'${text}`
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const csvLine = (values: unknown[]): string => `${values.map(cell).join(',')}\r\n`

/** The first line of a CSV file: the mark and the column names */
export const csvHeader = (columns: readonly string[]): string => CSV_BOM + csvLine([...columns])

/** One row, in the columns' order; a column the row does not have is an empty cell */
export const csvRow = (columns: readonly string[], row: Record<string, unknown>): string => csvLine(columns.map((column) => row[column]))

/** Only the named keys of a row, in that order. What is not named is not copied. */
export function pick(row: Record<string, unknown> | null | undefined, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!row) return out
  for (const key of keys) if (key in row) out[key] = row[key]
  return out
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A stored JSON object without our own working keys (the ones that begin with an underscore). Anything else is passed as it is. */
export function withoutWorkingKeys(value: unknown): unknown {
  if (!isObject(value)) return value ?? null
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) if (!key.startsWith('_')) out[key] = inner
  return out
}

/** Only the named keys of a stored JSON object; null when it is not an object */
export function pickObject(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  return isObject(value) ? pick(value, keys) : null
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** How one person is told from another across requests: the email address, else the phone's digits, else the name */
export function customerKey(customer: { name?: unknown; email?: unknown; phone?: unknown }): string | null {
  const email = text(customer.email).toLowerCase()
  if (email) return `e:${email}`
  const phone = text(customer.phone).replace(/[^\d+]/g, '')
  if (phone.length >= 6) return `p:${phone}`
  const name = text(customer.name).toLowerCase()
  return name ? `n:${name}` : null
}

export interface CustomerRow {
  name: string
  email: string
  phone: string
  address: string
  postcode: string
  requests: number
  first_request: string
  last_request: string
}

export const CUSTOMER_COLUMNS = ['name', 'email', 'phone', 'address', 'postcode', 'requests', 'first_request', 'last_request'] as const

/** Everyone who asked for a quote, one row each, built up a request at a time */
export class CustomerList {
  private readonly byKey = new Map<string, CustomerRow>()

  add(customer: { name?: unknown; email?: unknown; phone?: unknown; address?: unknown; postcode?: unknown }, at: unknown): void {
    const key = customerKey(customer)
    if (!key) return
    const when = text(at)
    const row = this.byKey.get(key)
    if (!row) {
      this.byKey.set(key, { name: text(customer.name), email: text(customer.email), phone: text(customer.phone), address: text(customer.address), postcode: text(customer.postcode), requests: 1, first_request: when, last_request: when })
      return
    }
    row.requests++
    // the newest details win; an empty one never replaces a known one
    const newer = when >= row.last_request
    for (const field of ['name', 'email', 'phone', 'address', 'postcode'] as const) {
      const value = text(customer[field])
      if (value && (newer || !row[field])) row[field] = value
    }
    if (when && (!row.first_request || when < row.first_request)) row.first_request = when
    if (when > row.last_request) row.last_request = when
  }

  get size(): number {
    return this.byKey.size
  }

  rows(): CustomerRow[] {
    return [...this.byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email))
  }
}
