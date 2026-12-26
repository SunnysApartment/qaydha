// Exchange rates (Stage 4): live daily rates shared by everyone, and the rates a user types. Relative imports only so
// `node --test` runs it.
import { CURRENCIES, type Currency } from '../types.ts'
import type { Rates } from './calculations.ts'

/** One row of the shared live table: units of this currency for 1 USD. */
export type LiveRate = { currency: Currency; per_usd: number; rate_date: string; fetched_at: string }

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/**
 * The rates the app converts with, as "1 <currency> = rate × base": the live ones (when automatic rates are on and the
 * base has a live rate), with the user's own rate winning for its currency. Also says where each came from.
 */
export function combinedRates(opts: { base: Currency; own: Rates; live: LiveRate[]; auto: boolean }) {
  const rates: Rates = {}
  const source: Record<Currency, 'own' | 'live'> = {}
  const perUsd = new Map(opts.live.map((r) => [r.currency, Number(r.per_usd)]))
  const basePerUsd = perUsd.get(opts.base)
  if (opts.auto && basePerUsd) {
    for (const [currency, per] of perUsd) {
      if (currency === opts.base || !(per > 0)) continue
      rates[currency] = round6(basePerUsd / per)
      source[currency] = 'live'
    }
  }
  for (const [currency, rate] of Object.entries(opts.own)) {
    if (currency === opts.base || !rate) continue
    rates[currency] = rate
    source[currency] = 'own'
  }
  return { rates, source }
}

/** When the live rates were last fetched (the newest row), or null when there are none. */
export const liveUpdatedAt = (live: LiveRate[]): string | null =>
  live.reduce<string | null>((max, r) => (max === null || r.fetched_at > max ? r.fetched_at : max), null)

/** The currencies a menu offers: the main four first, then every other known one (live or in use) in code order. */
export function currencyChoices(known: Currency[], inUse: Currency[] = []): Currency[] {
  const rest = [...new Set([...known, ...inUse])].filter((c) => !(CURRENCIES as readonly string[]).includes(c)).sort()
  return [...CURRENCIES, ...rest]
}
