// Pure money/date math. Relative imports only so `node --test` can run it directly.
import { HOME_BILL_KINDS, OPEN_PROJECT_STATUSES } from '../types.ts'
import { dateLocale, display, formatDayWith, formatMoneyWith, todayIn } from './display.ts'
import { billEstimate, isHomeBill, type HomeBill } from './homeBills.ts'
import { billTitle, recurringType } from './recurringGroups.ts'
import type {
  Currency, Frequency, Gam3ya, InstallmentDraft, PaymentTerms, Project, RecurringItem, Settings, Transaction, TxType,
} from '../types.ts'

// ───────── dates (ISO 'YYYY-MM-DD' strings, UTC math, no timezone drift)

const parse = (d: string) => {
  const [y, m, day] = d.split('-').map(Number)
  return { y, m, day }
}
// Years are padded too: a half-typed year in a date input ("0202") must stay a valid ISO date.
const fmt = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

export function addMonths(date: string, n: number): string {
  const { y, m, day } = parse(date)
  const total = y * 12 + (m - 1) + n
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  return fmt(ny, nm, Math.min(day, daysInMonth(ny, nm)))
}

export function addDays(date: string, n: number): string {
  const { y, m, day } = parse(date)
  return new Date(Date.UTC(y, m - 1, day + n)).toISOString().slice(0, 10)
}

/** Today in the account's time zone (Settings), or the phone's own. */
export const today = () => todayIn(display().timeZone)

export function monthRange(month: string): { start: string; end: string } {
  const { y, m } = parse(`${month}-01`)
  return { start: fmt(y, m, 1), end: fmt(y, m, daysInMonth(y, m)) }
}

export const currentMonth = () => today().slice(0, 7)

/** A date in a month after today's: a recurring one received from there is next month's, received early. */
export const isLaterMonth = (date: string, today: string) => date.slice(0, 7) > today.slice(0, 7)
export const shiftMonth = (month: string, n: number) => addMonths(`${month}-01`, n).slice(0, 7)

// ───────── recurring

const MONTHS_PER_UNIT: Record<Frequency, number> = { daily: 12 / 365, weekly: 12 / 52, monthly: 1, yearly: 12 }

/** Normalized monthly cost: yearly 6000 → 500, quarterly (3 × monthly) 1500 → 500. */
export function monthlyCost(item: Pick<RecurringItem, 'amount' | 'frequency' | 'interval'>): number {
  return item.amount / (item.interval * MONTHS_PER_UNIT[item.frequency])
}

/**
 * Unpaid occurrences of an active item up to `to` (inclusive), starting at next_due_date.
 * Monthly/yearly are anchored to start_date so Jan 31 → Feb 28 → Mar 31 (same rule as pay_recurring in SQL).
 */
export function unpaidOccurrences(item: RecurringItem, to: string, limit = 400): string[] {
  if (item.status !== 'active') return []
  const last = item.end_date && item.end_date < to ? item.end_date : to
  const out: string[] = []
  if (item.frequency === 'monthly' || item.frequency === 'yearly') {
    const step = item.interval * (item.frequency === 'yearly' ? 12 : 1)
    for (let k = 0; out.length < limit; k++) {
      const d = addMonths(item.start_date, step * k)
      if (d > last) break
      if (d >= item.next_due_date) out.push(d)
    }
  } else {
    const step = item.interval * (item.frequency === 'weekly' ? 7 : 1)
    for (let d = item.next_due_date; d <= last && out.length < limit; d = addDays(d, step)) out.push(d)
  }
  return out
}

// ───────── currency

export type Rates = Partial<Record<Currency, number>>

/** Convert to base currency; null when no rate is set (caller reports it rather than guessing). */
/** What an expense line counts as spending: an installment's loan share is money paid back, not spent (never below 0). */
export const spentAmount = (t: Pick<Transaction, 'amount' | 'loan_part'>) => Math.max(0, round2(Number(t.amount) - Number(t.loan_part ?? 0)))

export function toBase(amount: number, currency: Currency, base: Currency, rates: Rates): number | null {
  if (currency === base) return amount
  const r = rates[currency]
  return r ? amount * r : null
}

// ───────── summary

export type UpcomingEntry = {
  key: string
  date: string
  name: string
  type: TxType
  amount: number
  currency: Currency
  source: 'recurring' | 'transaction'
  sourceId: string
  overdue: boolean
}

export type Summary = {
  actualIncome: number
  actualExpenses: number
  net: number
  toReceive: number
  /** The part of toReceive that was due before today (late: not counted on until it arrives). */
  lateIncome: number
  toPay: number
  /** The part of toPay that is estimates for home bills not in yet. */
  homeEstimate: number
  recurringPersonal: number
  recurringWork: number
  recurringHome: number
  balance: number
  expectedEndBalance: number
  missingRates: Currency[]
  upcoming: UpcomingEntry[]
  /** Projects in progress or waiting for payment. */
  activeProjects: number
  /** Unreceived Salla/freelance installments, any date (base currency). */
  pendingPayments: number
  /** Unreceived installments due before today. */
  overduePayments: number
}

export function summarize(opts: {
  month: string
  today: string
  settings: Pick<Settings, 'base_currency' | 'starting_balance' | 'starting_balance_date'>
  rates: Rates
  transactions: Transaction[]
  recurring: RecurringItem[]
  projects?: Pick<Project, 'status'>[]
  upcomingDays?: number
  /** Once the user has wallets: their total (`walletBalances`) is the balance, instead of the starting-balance rule.
   *  `moves`: loan moves (signed, base currency) on counted wallet dates; those dated later this month still change it. */
  wallets?: { total: number; missingRates: Currency[]; moves?: { date: string; amount: number }[] }
  /** Every home bill, however old: an estimate is held back for each month from today's that has no bill yet. */
  homeBills?: Transaction[]
  /** What a salary's advances take off its next paydays (takeOffs in loans.ts): only the rest is still to come. */
  takeOff?: (salary: RecurringItem, dates: string[]) => number[]
}): Summary {
  const { month, settings, rates, transactions, recurring, projects = [] } = opts
  const base = settings.base_currency
  const { start, end } = monthRange(month)
  const missing = new Set<Currency>(opts.wallets?.missingRates)
  const conv = (amount: number, currency: Currency) => {
    const v = toBase(Number(amount), currency, base, rates)
    if (v === null) missing.add(currency)
    return v ?? 0
  }

  const s = {
    actualIncome: 0, actualExpenses: 0, toReceive: 0, lateIncome: 0, toPay: 0,
    recurringPersonal: 0, recurringWork: 0, recurringHome: 0, balance: Number(settings.starting_balance),
    dueLater: 0, // completed rows dated after today, by month end: the wallets total doesn't hold them yet
  }
  const upcomingUntil = addDays(opts.today, opts.upcomingDays ?? 30)
  const upcoming: UpcomingEntry[] = []

  for (const t of transactions) {
    if (t.status === 'cancelled') continue
    const v = conv(t.amount, t.currency)
    const sign = t.type === 'income' ? 1 : -1
    if (t.status === 'completed') {
      if (t.date >= start && t.date <= end) {
        if (t.type === 'income') s.actualIncome += v
        else s.actualExpenses += t.loan_part ? conv(spentAmount(t), t.currency) : v
      }
      if (t.date >= settings.starting_balance_date) s.balance += sign * v
      if (t.date > opts.today && t.date <= end) s.dueLater += sign * v
    } else {
      // planned/pending: still outstanding. Overdue ones from earlier months count too.
      if (t.date <= end) {
        if (t.type === 'income') s.toReceive += v
        else s.toPay += v
      }
      if (t.type === 'income' && t.date < opts.today) s.lateIncome += v
      if (t.date <= upcomingUntil) {
        upcoming.push({
          key: `t-${t.id}`, date: t.date, name: t.description ?? '', type: t.type,
          amount: Number(t.amount), currency: t.currency, source: 'transaction', sourceId: t.id,
          overdue: t.date < opts.today,
        })
      }
    }
  }

  for (const r of recurring) {
    // a recurring salary is money to come, like a planned income; only bills count as costs
    const income = r.type === 'income'
    if (r.status === 'active' && !income) {
      const m = conv(monthlyCost(r), r.currency)
      if (r.kind === 'work') s.recurringWork += m
      else if (r.kind === 'home') s.recurringHome += m
      else s.recurringPersonal += m
    }
    const until = end > upcomingUntil ? end : upcomingUntil
    const dates = unpaidOccurrences(r, until)
    const offs = income && opts.takeOff ? opts.takeOff(r, dates) : []
    for (const [i, d] of dates.entries()) {
      const amount = round2(payOn(r, d) - (offs[i] ?? 0))
      const v = conv(amount, r.currency)
      if (d <= end) {
        if (income) s.toReceive += v
        else s.toPay += v
      }
      if (income && d < opts.today) s.lateIncome += v
      if (d <= upcomingUntil) {
        upcoming.push({
          key: `r-${r.id}-${d}`, date: d, name: billTitle(r), type: income ? 'income' : 'expense',
          amount, currency: r.currency, source: 'recurring', sourceId: r.id,
          overdue: d < opts.today,
        })
      }
    }
  }

  const homeEstimate = billEstimatesThrough(
    (opts.homeBills ?? []).filter(isHomeBill).map((b) => ({ ...b, amount: conv(b.amount, b.currency) })), opts.today.slice(0, 7), month,
  )
  s.toPay += homeEstimate

  // Installments are planned income transactions, already counted above; here they're only summarised.
  const activeProjects = projects.filter((p) => OPEN_PROJECT_STATUSES.includes(p.status)).length
  let pendingPayments = 0
  let overduePayments = 0
  for (const t of transactions) {
    if (!isInstallment(t) || (t.status !== 'planned' && t.status !== 'pending')) continue
    pendingPayments += conv(t.amount, t.currency)
    if (t.date < opts.today) overduePayments++
  }

  upcoming.sort((a, b) => a.date.localeCompare(b.date))
  const round = (n: number) => Math.round(n * 100) / 100
  const balance = opts.wallets ? opts.wallets.total : s.balance
  return {
    actualIncome: round(s.actualIncome),
    actualExpenses: round(s.actualExpenses),
    net: round(s.actualIncome - s.actualExpenses),
    toReceive: round(s.toReceive),
    lateIncome: round(s.lateIncome),
    toPay: round(s.toPay),
    homeEstimate: round(homeEstimate),
    recurringPersonal: round(s.recurringPersonal),
    recurringWork: round(s.recurringWork),
    recurringHome: round(s.recurringHome),
    balance: round(balance),
    expectedEndBalance: round(balance + (opts.wallets ? s.dueLater + movesLater(opts.wallets.moves, opts.today, end) : 0) + s.toReceive - s.toPay),
    missingRates: [...missing],
    upcoming,
    activeProjects,
    pendingPayments: round(pendingPayments),
    overduePayments,
  }
}

/** Estimates for every home bill with none yet, each month from `from` through `to` ('YYYY-MM'). */
export function billEstimatesThrough(bills: Pick<HomeBill, 'bill_kind' | 'bill_month' | 'amount'>[], from: string, to: string): number {
  let total = 0
  for (let m = from; m <= to; m = shiftMonth(m, 1)) {
    for (const kind of HOME_BILL_KINDS) total += billEstimate(bills, kind, m) ?? 0
  }
  return total
}

/** "Safe to spend": a whole amount per day until month end, from the month-end balance (income due this month counted)
 *  without late income or money set aside in goals, over the days left (today included). null when nothing is free. */
export function safePerDay(o: { expectedEnd: number; lateIncome: number; setAside: number; today: string; monthEnd: string }): number | null {
  const free = o.expectedEnd - o.lateIncome - o.setAside
  const days = Math.round((Date.parse(`${o.monthEnd}T00:00:00Z`) - Date.parse(`${o.today}T00:00:00Z`)) / 864e5) + 1
  const perDay = days > 0 ? Math.floor(free / days) : 0
  return perDay > 0 ? perDay : null
}

/** Money in the account's number, digit and currency style (Settings). */
export const formatMoney = (amount: number, currency: Currency, lang: string): string =>
  formatMoneyWith(amount, currency, lang, display())

/** "Mar 2027" / "مارس ٢٠٢٧" for an ISO date; '' for a date that isn't one yet (e.g. a 5-digit year mid-typing). */
export function formatMonth(date: string, lang: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat(dateLocale(lang), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d)
}

/** A day in the account's date format (Settings): by default "22 Oct" / "٢٢ أكتوبر" in today's year, with the year
 *  otherwise; '' for a date that isn't one. A timestamp counts by its day. */
export const formatDay = (date: string, lang: 'en' | 'ar', today: string): string => formatDayWith(date, lang, today, display())

// ───────── life

/** Pharmacy item needs buying: never bought, or a repeating item whose reminder has arrived. */
export function pharmacyDue(item: { purchased: boolean; next_reminder: string | null }, today: string): boolean {
  return !item.purchased && (item.next_reminder === null || item.next_reminder <= today)
}

// ───────── client work

// `|| 0` turns -0 (from float leftovers like 0.3 − 0.1 − 0.2) into 0.
export const round2 = (n: number) => Math.round(n * 100) / 100 || 0

export const isInstallment = (t: Pick<Transaction, 'type' | 'source_type' | 'source_id'>) =>
  t.type === 'income' && (t.source_type === 'salla' || t.source_type === 'freelance') && !!t.source_id

/** Default installments from the client's payment terms. Rows always add up to the total exactly. */
export function buildSchedule(opts: {
  total: number
  terms: PaymentTerms
  depositPercent: number
  start: string
  deadline: string | null
  labels: { deposit: string; final: string; full: string }
}): InstallmentDraft[] {
  const { total, terms, start, labels } = opts
  if (!(total > 0)) return []
  const deadline = opts.deadline ?? addDays(start, 30)
  if (terms === 'upfront') return [{ label: labels.full, amount: round2(total), due_date: start }]
  if (terms === 'delivery') return [{ label: labels.final, amount: round2(total), due_date: deadline }]
  const deposit = round2((total * opts.depositPercent) / 100)
  return [
    { label: labels.deposit, amount: deposit, due_date: start },
    { label: labels.final, amount: round2(total - deposit), due_date: deadline }, // absorbs rounding
  ]
}

/** What is still unscheduled: total − already received − rows. Empty or invalid amounts count as 0. */
export function scheduleDifference(total: number, received: number, rows: { amount: number | string }[]): number {
  return round2(total - received - rows.reduce((s, r) => s + (Number(r.amount) || 0), 0))
}

/** Installments grouped by project id, earliest due first. */
export function installmentsByProject(txns: Transaction[]): Record<string, Transaction[]> {
  const out: Record<string, Transaction[]> = {}
  for (const t of txns) if (isInstallment(t)) (out[t.source_id!] ??= []).push(t)
  for (const k in out) out[k].sort((a, b) => a.date.localeCompare(b.date))
  return out
}

export type ClientBalance = { received: number; expected: number; overdue: number; nextDue: string | null }

/** Per-client money from installments (base currency). Projects without a client are skipped. */
export function clientBalances(opts: {
  projects: Pick<Project, 'id' | 'client_id'>[]
  transactions: Transaction[]
  base: Currency
  rates: Rates
  today: string
}): { byClient: Record<string, ClientBalance>; missingRates: Currency[] } {
  const clientOf = new Map(opts.projects.map((p) => [p.id, p.client_id]))
  const byClient: Record<string, ClientBalance> = {}
  const missing = new Set<Currency>()
  for (const t of opts.transactions) {
    if (!isInstallment(t) || t.status === 'cancelled') continue
    const cid = clientOf.get(t.source_id!)
    if (!cid) continue
    const v = toBase(Number(t.amount), t.currency, opts.base, opts.rates)
    if (v === null) {
      missing.add(t.currency)
      continue
    }
    const b = (byClient[cid] ??= { received: 0, expected: 0, overdue: 0, nextDue: null })
    if (t.status === 'completed') {
      b.received = round2(b.received + v)
    } else {
      b.expected = round2(b.expected + v)
      if (t.date < opts.today) b.overdue = round2(b.overdue + v)
      if (!b.nextDue || t.date < b.nextDue) b.nextDue = t.date
    }
  }
  return { byClient, missingRates: [...missing] }
}

// ───────── gam3ya

/** Every month of a gam3ya from its start, the months you pay, and your payout date. Half-typed input gives an empty schedule. */
export function gam3yaSchedule(
  g: Pick<Gam3ya, 'start_date' | 'number_of_months' | 'receiving_month' | 'pays_in_turn'>,
  today: string,
) {
  const n = Number.isInteger(g.number_of_months) && g.start_date ? Math.min(Math.max(g.number_of_months, 0), 60) : 0
  const months = Array.from({ length: n }, (_, i) => ({ month: i + 1, due_date: addMonths(g.start_date, i) }))
  const contributions = g.pays_in_turn ? months : months.filter((m) => m.month !== g.receiving_month)
  const payout_date = months.find((m) => m.month === g.receiving_month)?.due_date ?? null
  return {
    months,
    contributions,
    payout_date,
    dueBefore: contributions.filter((m) => m.due_date < today).length,
    payoutPast: !!payout_date && payout_date < today,
  }
}

/** The pot: every month's share, minus yours when it is deducted from the payout. */
export const defaultPayout = (monthly: number, months: number, paysInTurn: boolean) =>
  round2(monthly * (paysInTurn ? months : months - 1))

export type Gam3yaProgress = {
  paid: number
  total: number
  paidIn: number
  next: Transaction | null
  overdue: boolean
  payout: Transaction | null
  received: boolean
}

/** Where a gam3ya stands, from its transaction rows. */
export function gam3yaProgress(
  g: Pick<Gam3ya, 'id' | 'number_of_months' | 'pays_in_turn'>,
  transactions: Transaction[],
  today: string,
): Gam3yaProgress {
  const own = transactions.filter((t) => t.source_type === 'gam3ya' && t.source_id === g.id && t.status !== 'cancelled')
  const contributions = own.filter((t) => t.type === 'expense')
  const done = contributions.filter((t) => t.status === 'completed')
  const next = contributions.filter((t) => t.status !== 'completed').sort((a, b) => a.date.localeCompare(b.date))[0] ?? null
  const payouts = own.filter((t) => t.type === 'income')
  const payout = payouts.find((t) => t.status === 'completed') ?? payouts[0] ?? null
  return {
    paid: done.length,
    total: g.number_of_months - (g.pays_in_turn ? 0 : 1),
    paidIn: round2(done.reduce((s, t) => s + Number(t.amount), 0)),
    next,
    overdue: !!next && next.date < today,
    payout,
    received: payout?.status === 'completed',
  }
}

/** "Your turn" as shown and saved: capped at the last month, but kept while the month count is being retyped. */
export const effectiveTurn = (turn: number, months: number) =>
  Number.isInteger(months) && months >= 1 && turn > Math.min(months, 60) ? Math.min(months, 60) : turn

/** The Dashboard's dates. `until` is what it shows (30 days ahead, at least the viewed month); `from`/`fetchUntil` are what
 *  it loads and only change with the month, so the copy saved for offline use keeps matching every day of the month. */
export function dashboardRange(month: string, today: string, startingBalanceDate: string) {
  const { start, end } = monthRange(month)
  const ahead = addDays(today, 30)
  const twoMonthsOn = monthRange(shiftMonth(today.slice(0, 7), 2)).end
  return {
    from: startingBalanceDate < start ? startingBalanceDate : start,
    until: ahead > end ? ahead : end,
    fetchUntil: twoMonthsOn > end ? twoMonthsOn : end,
  }
}

/** Loan moves dated after today and by `end`: not in the wallets yet, but they will be by then. */
const movesLater = (moves: { date: string; amount: number }[] = [], today: string, end: string) =>
  moves.reduce((sum, m) => (m.date > today && m.date <= end ? sum + m.amount : sum), 0)

/** What a kind of recurring item comes to per month (active ones, in the base currency): bills or income. */
export function recurringTotals(items: RecurringItem[], type: RecurringItem['type'], base: Currency, rates: Rates): number {
  return items.filter((r) => r.status === 'active' && recurringType(r) === type)
    .reduce((n, r) => n + (toBase(monthlyCost(r), r.currency, base, rates) ?? 0), 0)
}

/** Recurring income to receive by `end` (the Income page's "Coming in"), earliest first. */
export const comingIn = (items: RecurringItem[], end: string) =>
  items.filter((r) => r.type === 'income' && r.status === 'active' && r.next_due_date <= end)
    .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date))

/** A job you left: income that stopped (it moves to Past jobs). Paused income may still come back, so it stays. */
export const isPastJob = (r: Pick<RecurringItem, 'type' | 'status'>) => r.type === 'income' && (r.status === 'cancelled' || r.status === 'expired')

/** A stopped salary reads Left or Ended: "Cancelled" and "Expired" fit a subscription, not a job. */
export const statusKey = (type: RecurringItem['type'], s: RecurringItem['status']) =>
  type === 'income' && (s === 'cancelled' || s === 'expired') ? (`job.status.${s}` as const) : (`rstatus.${s}` as const)

/** What a recurring item brings on one of its dates: a salary's first payday (start_date) can be a part month. */
export const payOn = (r: Pick<RecurringItem, 'amount'> & Partial<Pick<RecurringItem, 'start_date' | 'first_amount'>>, d: string) =>
  r.first_amount != null && d === r.start_date ? Number(r.first_amount) : Number(r.amount)

/** What a salary paid you over its life, from the lines it was received as: the total and the first payday. */
export function earnedFrom(itemId: string, lines: Pick<Transaction, 'type' | 'status' | 'source_type' | 'source_id' | 'amount' | 'date'>[]) {
  const own = lines.filter((t) => t.type === 'income' && t.status === 'completed' && t.source_type === 'recurring' && t.source_id === itemId)
  if (!own.length) return null
  return { total: round2(own.reduce((s, t) => s + Number(t.amount), 0)), from: own.map((t) => t.date).sort()[0] }
}
