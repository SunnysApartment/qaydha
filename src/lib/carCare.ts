// Car care (car stage 2): other car costs and the reminders for papers and service.
// Relative imports only so `node --test` runs it.
import { addDays, addMonths } from './calculations.ts'
import type { TranslationKey } from '../i18n/en.ts'
import type { Car, CarCost } from '../types.ts'

export const COST_TYPES = ['service', 'wash', 'parking', 'repair', 'papers', 'insurance', 'fine', 'other'] as const
export type CostType = (typeof COST_TYPES)[number]

export type CarReminder = { car_id: string; kind: 'license' | 'insurance' | 'service'; state: 'soon' | 'due'; date: string | null; kmLeft: number | null }

/** Papers remind from this many days before they end. */
const PAPERS_DAYS = 30
/** The service reminds once the car is this close to its next service. */
const SERVICE_KM = 500

const round2 = (n: number) => Math.round(n * 100) / 100

/** The car's km now: the highest reading among its fill-ups and costs. */
export function currentKm(carId: string, fills: { car_id: string; odometer: number | null }[], costs: { car_id: string; odometer: number | null }[]): number | null {
  const readings = [...fills, ...costs].filter((x) => x.car_id === carId && x.odometer !== null).map((x) => x.odometer!)
  return readings.length ? Math.max(...readings) : null
}

/** License and insurance from 30 days before they end; service when 500 km close, or due by km or months. Due first. */
export function carReminders(car: Car, km: number | null, today: string): CarReminder[] {
  const out: CarReminder[] = []
  const papers = (kind: 'license' | 'insurance', ends: string | null) => {
    if (ends && addDays(ends, -PAPERS_DAYS) <= today) {
      out.push({ car_id: car.id, kind, state: today >= ends ? 'due' : 'soon', date: ends, kmLeft: null })
    }
  }
  papers('license', car.license_ends)
  papers('insurance', car.insurance_ends)

  const nextKm = car.last_service_km !== null && car.service_every_km ? car.last_service_km + car.service_every_km : null
  const nextDate = car.last_service_date && car.service_every_months ? addMonths(car.last_service_date, car.service_every_months) : null
  const kmLeft = nextKm !== null && km !== null ? nextKm - km : null
  const due = (kmLeft !== null && kmLeft <= 0) || (nextDate !== null && today >= nextDate)
  if (due || (kmLeft !== null && kmLeft <= SERVICE_KM)) {
    out.push({ car_id: car.id, kind: 'service', state: due ? 'due' : 'soon', date: nextDate, kmLeft })
  }
  return out.sort(byUrgency)
}

const byUrgency = (a: CarReminder, b: CarReminder) =>
  Number(b.state === 'due') - Number(a.state === 'due') || (a.date ?? '9999').localeCompare(b.date ?? '9999')

/** The one reminder to show first (the Dashboard card): due before soon, then the nearest date. */
export const firstReminder = (rs: CarReminder[]): CarReminder | null => [...rs].sort(byUrgency)[0] ?? null

/** A period's costs: total, how many, and the amount per type (biggest first, types with none left out). */
export function costStats(costs: CarCost[], from: string | null, to: string | null) {
  const shown = costs.filter((c) => (!from || c.day >= from) && (!to || c.day <= to))
  const per = new Map<CostType, number>()
  for (const c of shown) per.set(c.type, (per.get(c.type) ?? 0) + c.amount)
  return {
    total: round2(shown.reduce((n, c) => n + c.amount, 0)),
    count: shown.length,
    byType: [...per].map(([type, amount]) => ({ type, amount: round2(amount) })).sort((a, b) => b.amount - a.amount),
  }
}

/** "License ends 20 Nov" / "Service due: 400 km left": `{d}` is the date, `{x}` the km left. */
export function reminderText(r: CarReminder, t: (k: TranslationKey) => string, formatDay: (d: string) => string, formatKm: (n: number) => string): string {
  const key = `reminder.${r.kind}${r.state === 'soon' ? 'Soon' : 'Due'}` as TranslationKey
  let text = t(key)
  if (r.date) text = text.replace('{d}', formatDay(r.date))
  if (r.kmLeft !== null) text = text.replace('{x}', formatKm(r.kmLeft))
  return text
}

export type Period = 'month' | 'year' | 'all' | 'range'
export type Bounds = [string | null, string | null]

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5)

/** The period's first and last day, and the one of the same length just before it (none for "all time"). */
export function periodBounds(period: Period, range: Bounds, now: string): { cur: Bounds; prev: Bounds | null } {
  const month = now.slice(0, 7)
  const year = now.slice(0, 4)
  if (period === 'month') {
    const before = addMonths(`${month}-01`, -1).slice(0, 7)
    return { cur: [`${month}-01`, `${month}-31`], prev: [`${before}-01`, `${before}-31`] }
  }
  if (period === 'year') return { cur: [`${year}-01-01`, `${year}-12-31`], prev: [`${+year - 1}-01-01`, `${+year - 1}-12-31`] }
  if (period === 'range' && range[0] && range[1]) {
    const len = daysBetween(range[0], range[1])
    return { cur: range, prev: [addDays(range[0], -len - 1), addDays(range[0], -1)] }
  }
  return { cur: period === 'range' ? range : [null, null], prev: null }
}
