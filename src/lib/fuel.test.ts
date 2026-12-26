import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  byPeriod, changedPrices, fillWalletDefaults, linkedFill, fromLiters, fromMoney, fuelAllowed, fuelStats, odometerProblem, priceOn, pricesKey, pricesNotice, segments,
  type FillUpLike,
} from './fuel.ts'

const f = (id: string, day: string, o: Partial<FillUpLike>): FillUpLike => ({
  id, car_id: 'c1', filled_at: `${day}T10:00:00Z`, day, fuel_type: '92', liters: 0, price_per_liter: 22.25, fuel_cost: 0,
  full_tank: false, odometer: null, attendant_tip: 0, windshield_tip: 0, ...o,
})
// A full at 1000 km, B a top-up without km, C full at 1450 km (with tips), D a top-up in November
const A = f('A', '2026-10-01', { full_tank: true, odometer: 1000, liters: 20, fuel_cost: 445 })
const B = f('B', '2026-10-08', { liters: 10, fuel_cost: 222.5 })
const C = f('C', '2026-10-15', { full_tank: true, odometer: 1450, liters: 15, fuel_cost: 333.75, attendant_tip: 10, windshield_tip: 5 })
const D = f('D', '2026-11-01', { odometer: 1600, liters: 5, fuel_cost: 111.25 })
const ALL = [A, B, C, D]

test('priceOn: the starting official prices until a row of your own; then the latest row on or before the day', () => {
  assert.deepEqual(priceOn([], '92', '2026-11-02'), { price: 22.25, from: '2026-03-10' })
  const rows = [
    { fuel_type: '92' as const, price: 23, effective_from: '2026-11-05' },
    { fuel_type: '92' as const, price: 22.5, effective_from: '2026-10-01' },
  ]
  assert.equal(priceOn(rows, '92', '2026-11-02').price, 22.5)
  assert.equal(priceOn(rows, '92', '2026-11-05').price, 23)
})

test('fromMoney keeps the money typed and works out liters; fromLiters works out the money', () => {
  assert.deepEqual(fromMoney(300, 22.25), { liters: 13.48, cost: 300 })
  assert.deepEqual(fromLiters(20, 22.25), { liters: 20, cost: 445 })
})

test('segments: km per liter between two full tanks with km, top-ups in between counted', () => {
  assert.deepEqual(segments(ALL), [{ car_id: 'c1', endDay: '2026-10-15', km: 450, liters: 25, cost: 556.25 }])
})

test('segments never pair two different cars', () => {
  const other = f('X', '2026-10-10', { car_id: 'c2', full_tank: true, odometer: 1200, liters: 30, fuel_cost: 667.5 })
  const segs = segments([A, other, C])
  assert.equal(segs.length, 1)
  assert.equal(segs[0].car_id, 'c1')
  assert.equal(segs[0].km, 450)
})

test('fuelStats over all time: totals, averages and km per liter', () => {
  assert.deepEqual(fuelStats(ALL, segments(ALL), null, null), {
    count: 4, fuel: 1112.5, attendant: 10, windshield: 5, tips: 15, total: 1127.5, liters: 50,
    perFill: 281.88, pricePerLiter: 22.25, kmPerLiter: 18, costPerKm: 1.24,
  })
})

test('fuelStats for a month with no full-to-full measurement has no km per liter', () => {
  const s = fuelStats(ALL, segments(ALL), '2026-11-01', '2026-11-30')
  assert.equal(s.count, 1)
  assert.equal(s.kmPerLiter, null)
  assert.equal(s.costPerKm, null)
})

test('byPeriod by month, newest first', () => {
  const rows = byPeriod(ALL, segments(ALL), 'month')
  assert.deepEqual(rows.map((r) => r.key), ['2026-11', '2026-10'])
  assert.deepEqual(rows[1], { key: '2026-10', fuel: 1001.25, tips: 15, liters: 45, kmPerLiter: 18 })
  assert.equal(rows[0].kmPerLiter, null)
})

test('odometerProblem: lower than an earlier fill-up or higher than a later one of the same car', () => {
  assert.equal(odometerProblem(ALL, { id: 'new', car_id: 'c1', filled_at: '2026-10-20T10:00:00Z', odometer: 1400 }), 'lower')
  assert.equal(odometerProblem(ALL, { id: 'new', car_id: 'c1', filled_at: '2026-10-10T10:00:00Z', odometer: 1500 }), 'higher')
  assert.equal(odometerProblem(ALL, { id: 'new', car_id: 'c1', filled_at: '2026-10-20T10:00:00Z', odometer: null }), null)
  assert.equal(odometerProblem(ALL, { id: 'C', car_id: 'c1', filled_at: C.filled_at, odometer: 1460 }), null)
})

test('changedPrices: the fuel types whose official price differs from yours today', () => {
  const official = [
    { fuel_type: '80' as const, price: 20.75, fetched_at: '2026-11-02T06:15:00Z' },
    { fuel_type: '92' as const, price: 23, fetched_at: '2026-11-02T06:15:00Z' },
    { fuel_type: '95' as const, price: 24, fetched_at: '2026-11-02T06:15:00Z' },
  ]
  assert.deepEqual(changedPrices([], official, '2026-11-02'), ['92'])
  assert.deepEqual(changedPrices([], [], '2026-11-02'), [])
})

test('fuelAllowed: fill-ups need EGP as the main currency', () => {
  assert.equal(fuelAllowed('EGP'), true)
  assert.equal(fuelAllowed('USD'), false)
})

test('pricesKey: the official prices as one short text, to remember a "Keep mine"', () => {
  assert.equal(pricesKey([
    { fuel_type: '80', price: 20.75, fetched_at: 'x' }, { fuel_type: '92', price: 23, fetched_at: 'x' },
  ]), '80:20.75,92:23')
})

test('pricesNotice: the bell offers changed official prices once; "Keep mine" for those prices hides it', () => {
  const official = [{ fuel_type: '92' as const, price: 23, fetched_at: 'x' }]
  assert.equal(pricesNotice(['92'], official, null), '92:23')
  assert.equal(pricesNotice(['92'], official, '92:23'), null)
  assert.equal(pricesNotice(['92'], official, '92:22.5'), '92:23')
  assert.equal(pricesNotice([], official, null), null)
})

test('fillWalletDefaults: the last fill-up\'s wallets while still live, else the remembered one; editing keeps its own', () => {
  const w = (id: string, archived = false) => ({ id, archived, kind: 'cash' as const })
  const wallets = [w('meeza'), w('cash'), w('old', true)]
  assert.deepEqual(fillWalletDefaults({ fill: null, last: { fuel_wallet_id: 'meeza', tips_wallet_id: 'cash' }, remembered: null, wallets }),
    { fuel: 'meeza', tips: 'cash' })
  assert.deepEqual(fillWalletDefaults({ fill: null, last: { fuel_wallet_id: 'old', tips_wallet_id: 'old' }, remembered: 'cash', wallets }),
    { fuel: 'cash', tips: 'cash' }, 'an archived last wallet is not picked')
  assert.deepEqual(fillWalletDefaults({ fill: null, last: undefined, remembered: null, wallets }), { fuel: null, tips: null })
  assert.deepEqual(fillWalletDefaults({ fill: { fuel_wallet_id: 'old', tips_wallet_id: 'cash' }, last: undefined, remembered: null, wallets }),
    { fuel: 'old', tips: 'cash' }, 'editing keeps the fill-up\'s own wallets')
})

test('linkedFill: a fill-up opened from Expenses, unless it is still waiting to be sent (its replay would undo a change)', () => {
  const sent = { id: 'a' }
  const waiting = { id: 'b', pending: true as const }
  assert.deepEqual(linkedFill([sent, waiting], 'a'), { fill: sent, waiting: false })
  assert.deepEqual(linkedFill([sent, waiting], 'b'), { fill: null, waiting: true })
  assert.deepEqual(linkedFill([sent, waiting], 'zzz'), { fill: null, waiting: false })
  assert.deepEqual(linkedFill([sent, waiting], null), { fill: null, waiting: false })
})
