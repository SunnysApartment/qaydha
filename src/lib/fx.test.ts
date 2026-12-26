import { test } from 'node:test'
import assert from 'node:assert/strict'
import { combinedRates, currencyChoices, liveUpdatedAt, type LiveRate } from './fx.ts'

const live = (currency: string, per_usd: number, at = '2026-11-02T00:13:21Z'): LiveRate =>
  ({ currency, per_usd, rate_date: '2026-11-01T00:02:31Z', fetched_at: at })
const LIVE = [live('USD', 1), live('EGP', 56), live('SAR', 3.75), live('EUR', 0.875, '2026-11-01T00:40:00Z')]

test('combinedRates: live rates turned into "1 X = n base"; your own rate wins for its currency', () => {
  const { rates, source } = combinedRates({ base: 'EGP', own: { USD: 55.25 }, live: LIVE, auto: true })
  assert.equal(rates.USD, 55.25)
  assert.equal(source.USD, 'own')
  assert.equal(rates.SAR, 14.933333)
  assert.equal(source.SAR, 'live')
  assert.equal(rates.EUR, 64)
  assert.equal(rates.EGP, undefined, 'the base itself needs no rate')
})

test('combinedRates: automatic rates off uses only your own rates (as before)', () => {
  const { rates, source } = combinedRates({ base: 'EGP', own: { USD: 55.25 }, live: LIVE, auto: false })
  assert.deepEqual(rates, { USD: 55.25 })
  assert.deepEqual(source, { USD: 'own' })
})

test('combinedRates: a base the live table lacks, or no live rates at all, falls back to your own', () => {
  assert.deepEqual(combinedRates({ base: 'XYZ', own: { USD: 2 }, live: LIVE, auto: true }).rates, { USD: 2 })
  assert.deepEqual(combinedRates({ base: 'EGP', own: {}, live: [], auto: true }).rates, {})
})

test('liveUpdatedAt: the newest fetch, or null with none', () => {
  assert.equal(liveUpdatedAt(LIVE), '2026-11-02T00:13:21Z')
  assert.equal(liveUpdatedAt([]), null)
})

test('currencyChoices: the main four first, then the rest in code order, each once; a code in use is always offered', () => {
  const list = currencyChoices(['USD', 'AED', 'EGP', 'GBP', 'SAR', 'EUR', 'AED'], ['CHF'])
  assert.deepEqual(list, ['EGP', 'SAR', 'USD', 'EUR', 'AED', 'CHF', 'GBP'])
  assert.deepEqual(currencyChoices([], []).slice(0, 4), ['EGP', 'SAR', 'USD', 'EUR'])
})
