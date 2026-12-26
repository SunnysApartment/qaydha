// Fuel maths (car stage 1): prices by date, money or liters, km per liter between full tanks, totals by period.
// Pure with relative imports only, so `node --test` runs it.
import { numberLocale } from './display.ts'
import { startWallet } from './walletRules.ts'
import type { WalletKind } from '../types.ts'

export const FUEL_TYPES = ['80', '92', '95'] as const
export type FuelType = (typeof FUEL_TYPES)[number]

/** The official prices in force since 10 Mar 2026: used until the account saves its own. */
export const STARTING_PRICES: { from: string; price: Record<FuelType, number> } = {
  from: '2026-03-10',
  price: { '80': 20.75, '92': 22.25, '95': 24 },
}

export type PriceRow = { fuel_type: FuelType; price: number; effective_from: string }
export type OfficialPrice = { fuel_type: FuelType; price: number; fetched_at: string }
export type FillUpLike = {
  id: string; car_id: string; filled_at: string; day: string; fuel_type: FuelType; liters: number
  price_per_liter: number; fuel_cost: number; full_tank: boolean; odometer: number | null
  attendant_tip: number; windshield_tip: number
}
/** One km-per-liter measurement: from one full tank with km to the next one of the same car. */
export type Segment = { car_id: string; endDay: string; km: number; liters: number; cost: number }
export type FuelStats = {
  count: number; fuel: number; attendant: number; windshield: number; tips: number; total: number; liters: number
  perFill: number | null; pricePerLiter: number | null; kmPerLiter: number | null; costPerKm: number | null
}
export type PeriodRow = { key: string; fuel: number; tips: number; liters: number; kmPerLiter: number | null }

export const round2 = (n: number) => Math.round(n * 100) / 100
const ratio = (a: number, b: number) => (b > 0 ? round2(a / b) : null)

/** The price on a day: the account's latest row from that day or before, otherwise the starting official price. */
export function priceOn(rows: PriceRow[], type: FuelType, day: string): { price: number; from: string } {
  const row = rows
    .filter((r) => r.fuel_type === type && r.effective_from <= day)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0]
  return row ? { price: row.price, from: row.effective_from } : { price: STARTING_PRICES.price[type], from: STARTING_PRICES.from }
}

/** "I paid": the money stays as typed, the liters follow. */
export const fromMoney = (cost: number, price: number) => ({ liters: round2(cost / price), cost })
/** "I got": the liters stay as typed, the money follows. */
export const fromLiters = (liters: number, price: number) => ({ liters, cost: round2(liters * price) })

export const tipsOf = (f: Pick<FillUpLike, 'attendant_tip' | 'windshield_tip'>) => f.attendant_tip + f.windshield_tip

const byTime = (a: FillUpLike, b: FillUpLike) => a.filled_at.localeCompare(b.filled_at)

/** Full-to-full: the km between two full tanks with km ÷ every liter added after the first, up to the second. */
export function segments(fills: FillUpLike[]): Segment[] {
  const out: Segment[] = []
  const cars = new Map<string, FillUpLike[]>()
  for (const f of fills) cars.set(f.car_id, [...(cars.get(f.car_id) ?? []), f])
  for (const [car_id, list] of cars) {
    let start: number | null = null
    let liters = 0
    let cost = 0
    for (const f of [...list].sort(byTime)) {
      liters += f.liters
      cost += f.fuel_cost
      if (!f.full_tank || f.odometer === null) continue
      const km = start === null ? 0 : f.odometer - start
      if (km > 0) out.push({ car_id, endDay: f.day, km, liters: round2(liters), cost: round2(cost) })
      start = f.odometer
      liters = 0
      cost = 0
    }
  }
  return out
}

const within = (day: string, from: string | null, to: string | null) => (!from || day >= from) && (!to || day <= to)

export function fuelStats(fills: FillUpLike[], segs: Segment[], from: string | null, to: string | null): FuelStats {
  const shown = fills.filter((f) => within(f.day, from, to))
  const sum = (pick: (f: FillUpLike) => number) => round2(shown.reduce((n, f) => n + pick(f), 0))
  const fuel = sum((f) => f.fuel_cost)
  const attendant = sum((f) => f.attendant_tip)
  const windshield = sum((f) => f.windshield_tip)
  const tips = round2(attendant + windshield)
  const total = round2(fuel + tips)
  const liters = sum((f) => f.liters)
  const measured = segs.filter((s) => within(s.endDay, from, to))
  const km = measured.reduce((n, s) => n + s.km, 0)
  return {
    count: shown.length, fuel, attendant, windshield, tips, total, liters,
    perFill: ratio(total, shown.length),
    pricePerLiter: ratio(fuel, liters),
    kmPerLiter: ratio(km, measured.reduce((n, s) => n + s.liters, 0)),
    costPerKm: ratio(measured.reduce((n, s) => n + s.cost, 0), km),
  }
}

/** Totals per month ('YYYY-MM') or year ('YYYY'), newest first. */
export function byPeriod(fills: FillUpLike[], segs: Segment[], unit: 'month' | 'year'): PeriodRow[] {
  const keyOf = (day: string) => day.slice(0, unit === 'month' ? 7 : 4)
  const keys = [...new Set(fills.map((f) => keyOf(f.day)))].sort().reverse()
  return keys.map((key) => {
    const s = fuelStats(fills.filter((f) => keyOf(f.day) === key), segs.filter((x) => keyOf(x.endDay) === key), null, null)
    return { key, fuel: s.fuel, tips: s.tips, liters: s.liters, kmPerLiter: s.kmPerLiter }
  })
}

/** A km reading below an earlier fill-up of the same car, or above a later one (the fill-up itself is ignored). */
export function odometerProblem(
  fills: FillUpLike[], f: Pick<FillUpLike, 'id' | 'car_id' | 'filled_at' | 'odometer'>,
): 'lower' | 'higher' | null {
  if (f.odometer === null) return null
  const others = fills.filter((x) => x.car_id === f.car_id && x.id !== f.id && x.odometer !== null)
  if (others.some((x) => x.filled_at < f.filled_at && x.odometer! > f.odometer!)) return 'lower'
  if (others.some((x) => x.filled_at > f.filled_at && x.odometer! < f.odometer!)) return 'higher'
  return null
}

/** The fuel types whose official price differs from the account's price today. */
export const changedPrices = (mine: PriceRow[], official: OfficialPrice[], day: string): FuelType[] =>
  FUEL_TYPES.filter((type) => {
    const o = official.find((x) => x.fuel_type === type)
    return !!o && o.price !== priceOn(mine, type, day).price
  })

/** Fuel prices are in EGP: fill-ups work when the account's main currency is EGP. */
export const fuelAllowed = (baseCurrency: string) => baseCurrency === 'EGP'

/** Where "Keep mine" remembers the official prices on this phone. */
export const PRICES_SEEN = 'raqib.fuelPricesSeen'

/** The official prices as one short text: "Keep mine" remembers it, so the same prices aren't offered again. */
export const pricesKey = (official: OfficialPrice[]) => official.map((o) => `${o.fuel_type}:${o.price}`).join(',')

/** A number in the user's digits and separators: liters and prices with 2 decimals, km with none. */
export const formatNumber = (n: number, lang: string, decimals = 2) =>
  new Intl.NumberFormat(numberLocale(lang), { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n)

/** The bell's "fuel prices may have changed": the official prices' key while some differ and weren't kept, else null. */
export function pricesNotice(changed: FuelType[], official: OfficialPrice[], seen: string | null): string | null {
  const key = pricesKey(official)
  return changed.length > 0 && key !== seen ? key : null
}

type FillWallets = { fuel_wallet_id: string | null; tips_wallet_id: string | null }
/**
 * The wallets a fill-up starts with: editing keeps its own; a new one takes the car's last fill-up's while they are
 * still live (not archived), else the wallet last used for an expense. The tips follow the fuel unless set apart.
 */
export function fillWalletDefaults(opts: {
  fill: FillWallets | null
  last: FillWallets | undefined
  remembered: string | null
  wallets: { id: string; archived: boolean; kind?: WalletKind }[]
}): { fuel: string | null; tips: string | null } {
  if (opts.fill) return { fuel: opts.fill.fuel_wallet_id, tips: opts.fill.tips_wallet_id }
  const live = (id: string | null | undefined) => startWallet({ current: null, remembered: id ?? null, wallets: opts.wallets })
  const fuel = live(opts.last?.fuel_wallet_id) ?? live(opts.remembered)
  return { fuel, tips: live(opts.last?.tips_wallet_id) ?? fuel }
}

/**
 * The fill-up a link opens (?fillup=<id> from Expenses), looked up among the rows with waiting changes applied: one still
 * waiting to be sent isn't opened, since sending it later would undo an edit or bring back a deleted one.
 */
export function linkedFill<T extends { id: string; pending?: true }>(fills: T[], id: string | null): { fill: T | null; waiting: boolean } {
  const f = id ? fills.find((x) => x.id === id) : undefined
  return f?.pending ? { fill: null, waiting: true } : { fill: f ?? null, waiting: false }
}
