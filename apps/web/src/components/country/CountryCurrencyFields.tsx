'use client'

/**
 * T-226 (A): the business's country and the currency it quotes in. Both are dropdowns (a currency is never
 * typed). Choosing a country preselects its currency (ISO 4217, from the country data); the currency can then
 * be changed. Names are in the visitor's own language (Intl.DisplayNames). Used by sign-up, setup and Settings.
 */
import { countryCurrency } from '@qolumns/shared/src/countries'
import { useCountryChoices, useCurrencyChoices } from './use-choice-lists'

export interface CountryCurrencyValue {
  country: string
  currency: string
}

export function CountryCurrencyFields(props: {
  value: CountryCurrencyValue
  onChange: (next: CountryCurrencyValue) => void
  labelClassName: string
  inputClassName: string
  /** the id prefix of the two fields */
  idPrefix?: string
  /** a line under the currency */
  currencyHint?: string
  disabled?: boolean
}) {
  const { value, onChange, labelClassName, inputClassName, idPrefix = 'business', currencyHint, disabled } = props
  // T-226: the full lists are made once the page has loaded (use-choice-lists.ts says why)
  const countries = useCountryChoices(value.country)
  const currencies = useCurrencyChoices(value.currency)

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <label htmlFor={`${idPrefix}-country`} className={labelClassName}>
          Country
        </label>
        <select
          id={`${idPrefix}-country`}
          data-testid="country-select"
          value={value.country}
          disabled={disabled}
          onChange={(e) => onChange({ country: e.target.value, currency: countryCurrency(e.target.value) })}
          className={inputClassName}
        >
          {countries.map((c) => (
            <option key={c.code} value={c.code} suppressHydrationWarning>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-currency`} className={labelClassName}>
          Currency
        </label>
        <select
          id={`${idPrefix}-currency`}
          data-testid="currency-select"
          value={value.currency}
          disabled={disabled}
          onChange={(e) => onChange({ country: value.country, currency: e.target.value })}
          className={inputClassName}
        >
          {currencies.map((c) => (
            <option key={c.code} value={c.code} suppressHydrationWarning>
              {c.name}
            </option>
          ))}
        </select>
        {currencyHint && <p className="mt-1 text-xs text-text-muted">{currencyHint}</p>}
      </div>
    </div>
  )
}
