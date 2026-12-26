// Home bills (electricity, water, gas, internet): amounts that change every month. Pure: type-only imports, so `node --test` runs it.
// A bill is an expense line (source 'home_bill'): its money is the line's own, and paying it anywhere pays the bill.
import { HOME_BILL_KINDS, type HomeBillKind, type Transaction } from '../types.ts'

export type HomeBill = Transaction & { bill_kind: HomeBillKind; bill_month: string }

export const isHomeBill = (t: Transaction): t is HomeBill => t.source_type === 'home_bill'

/** Where a bill opens: its line in Expenses is changed through it, so the two always agree. */
export const billLink = (id: string) => `/money/recurring?type=home&bill=${id}`

/** A kind's bills for a month ('YYYY-MM'), oldest first: at most one, except internet, which is topped up any number of times. */
export const billsOf = (bills: HomeBill[], kind: HomeBillKind, month: string) =>
  bills.filter((b) => b.bill_kind === kind && b.bill_month.slice(0, 7) === month).sort((a, b) => a.date.localeCompare(b.date))

/** The date a bill starts on: today for this month, an older month's last day, so an old bill's money never lands today. */
export function billDate(month: string, today: string): string {
  if (month === today.slice(0, 7)) return today
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

/** The date after switching a bill between paid and not paid in the form. A waiting bill marked paid is paid today, as with
 *  "Mark paid"; switched back it keeps the day it came. A date already typed stays. */
export function dateForPaid(bill: Pick<HomeBill, 'status' | 'date'> | null, paid: boolean, date: string, today: string): string {
  if (!bill || bill.status === 'completed') return date
  if (paid && date === bill.date) return today
  if (!paid && date === today) return bill.date
  return date
}

/** The months the form offers: this one and the `count - 1` before it, never a later one, plus `keep` (a bill's own month). */
export function billMonths(thisMonth: string, count: number, keep?: string): string[] {
  let [y, m] = thisMonth.split('-').map(Number)
  const months: string[] = []
  for (let i = 0; i < count; i++) {
    months.push(`${y}-${String(m).padStart(2, '0')}`)
    if (--m === 0) { m = 12; y-- }
  }
  return keep && !months.includes(keep) ? [...months, keep] : months
}

/** About how much a month's bill will be: the average of that kind's 3 newest months, while the month has none of its own.
 *  null with no bills to go on, or once the bill is in. */
export function billEstimate(bills: Pick<HomeBill, 'bill_kind' | 'bill_month' | 'amount'>[], kind: HomeBillKind, month: string): number | null {
  const mine = bills.filter((b) => b.bill_kind === kind)
  if (mine.length === 0 || mine.some((b) => b.bill_month.slice(0, 7) === month)) return null
  const months = new Map<string, number>()  // a month's internet payments add up
  for (const b of mine) months.set(b.bill_month, (months.get(b.bill_month) ?? 0) + Number(b.amount))
  const newest = [...months].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 3)
  return Math.round(newest.reduce((sum, [, amount]) => sum + amount, 0) / newest.length)
}

/** What's still owed, oldest first. */
export const unpaidBills = (bills: HomeBill[]) =>
  bills.filter((b) => b.status !== 'completed').sort((a, b) => a.date.localeCompare(b.date))

/** Newest month first, in the kinds' order within a month; `kind` keeps only that one. */
export const pastBills = (bills: HomeBill[], kind: HomeBillKind | null) =>
  bills.filter((b) => kind === null || b.bill_kind === kind).sort((a, b) =>
    b.bill_month.localeCompare(a.bill_month) || HOME_BILL_KINDS.indexOf(a.bill_kind) - HOME_BILL_KINDS.indexOf(b.bill_kind)
    || b.date.localeCompare(a.date))

/** How far the meter moved since that kind's previous reading; null without a reading on both sides. */
export function readingChange(bill: HomeBill, bills: HomeBill[]): number | null {
  if (bill.meter_reading === null || bill.meter_reading === undefined) return null
  const before = bills
    .filter((b) => b.bill_kind === bill.bill_kind && b.bill_month < bill.bill_month && b.meter_reading !== null && b.meter_reading !== undefined)
    .sort((a, b) => b.bill_month.localeCompare(a.bill_month))[0]
  return before ? Number(bill.meter_reading) - Number(before.meter_reading) : null
}
