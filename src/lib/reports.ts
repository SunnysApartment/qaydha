// Report numbers for the Reports page. Relative imports only so `node --test` can run it directly.
import { billEstimatesThrough, monthlyCost, monthRange, payOn, round2, shiftMonth, spentAmount, summarize, toBase, unpaidOccurrences, type Rates } from './calculations.ts'
import { planFinished } from './installments.ts'
import { numberLocale } from './display.ts'
import { isHomeBill } from './homeBills.ts'
import { billTitle, recurringType } from './recurringGroups.ts'
import type { Category, Currency, Gam3ya, InstallmentPlan, RecurringItem, Settings, Transaction, TxType } from '../types.ts'

/** Converts to the base currency and remembers currencies that have no rate. */
export function converter(base: Currency, rates: Rates) {
  const missing = new Set<Currency>()
  const conv = (amount: number, currency: Currency) => {
    const v = toBase(Number(amount), currency, base, rates)
    if (v === null) missing.add(currency)
    return v ?? 0
  }
  return { conv, missing }
}

export type BreakdownRow = { name: string; amount: number; share: number }
export type Breakdown = { rows: BreakdownRow[]; total: number; missingRates: Currency[] }

/** Completed transactions of one type grouped by category, largest first; no or deleted category → `otherLabel`. */
export function breakdown(
  transactions: Transaction[], type: TxType, categories: Pick<Category, 'id' | 'name'>[],
  base: Currency, rates: Rates, otherLabel: string,
): Breakdown {
  const missing = new Set<Currency>()
  const sums = new Map<string, number>()
  for (const t of transactions) {
    if (t.status !== 'completed' || t.type !== type) continue
    // an installment's loan share is money paid back: only the rest is spending, and a payment that is all loan adds nothing
    const amount = type === 'expense' ? spentAmount(t) : Number(t.amount)
    if (amount === 0 && t.loan_part) continue
    const v = toBase(amount, t.currency, base, rates)
    // No rate: leave it out (and report it) rather than show a 0.00 row.
    if (v === null) {
      missing.add(t.currency)
      continue
    }
    const name = categories.find((c) => c.id === t.category_id)?.name ?? otherLabel
    sums.set(name, (sums.get(name) ?? 0) + v)
  }
  const total = [...sums.values()].reduce((s, v) => s + v, 0)
  const rows = [...sums]
    .map(([name, amount]) => ({ name, amount: round2(amount), share: total ? amount / total : 0 }))
    .sort((a, b) => b.amount - a.amount)
  return { rows, total: round2(total), missingRates: [...missing] }
}

/** Whole number in the UI language, e.g. "38,000" / "٣٨٬٠٠٠" (the Year table, where the currency is in the header). */
export const formatWhole = (n: number, lang: string) =>
  // 'negative' keeps the minus for real negatives only: -0.4 rounds to zero and shows "0", not "-0".
  new Intl.NumberFormat(numberLocale(lang), { maximumFractionDigits: 0, signDisplay: 'negative' }).format(n)

export type MonthReport = {
  income: number; expenses: number; net: number
  pendingIncome: number; pendingExpenses: number; recurringMonthly: number
  expensesBy: Breakdown; incomeBy: Breakdown; missingRates: Currency[]
}

/**
 * One month: what was paid and received, what is still expected, and what the active bills cost per month.
 * In the current month, pending income and expenses also include what is overdue from earlier months, as the Dashboard's
 * "To receive" and "To pay" do.
 */
export function monthReport(opts: {
  month: string // 'YYYY-MM'
  today: string // 'YYYY-MM-DD'
  transactions: Transaction[]; recurring: RecurringItem[]; categories: Pick<Category, 'id' | 'name'>[]
  base: Currency; rates: Rates; otherLabel: string
  homeBills?: Transaction[] // every home bill: from this month on, one not in yet is held back, as in the Dashboard's "To pay"
  takeOff?: (salary: RecurringItem, dates: string[]) => number[] // as in summarize(): a salary's advances come off it
}): MonthReport {
  const { month, today, transactions, recurring, categories, base, rates, otherLabel, homeBills = [], takeOff } = opts
  const { start, end } = monthRange(month)
  const inMonth = transactions.filter((t) => t.date >= start && t.date <= end)
  const expensesBy = breakdown(inMonth, 'expense', categories, base, rates, otherLabel)
  const incomeBy = breakdown(inMonth, 'income', categories, base, rates, otherLabel)
  const current = today.slice(0, 7) === month

  const { conv, missing } = converter(base, rates)
  let pendingIncome = 0
  let pendingExpenses = 0
  for (const t of transactions) {
    if (t.status !== 'planned' && t.status !== 'pending') continue // completed is in the breakdowns, cancelled is ignored
    if (t.date > end || (!current && t.date < start)) continue
    if (t.type === 'income') pendingIncome += conv(t.amount, t.currency)
    else pendingExpenses += conv(t.amount, t.currency)
  }

  let recurringMonthly = 0
  for (const r of recurring) {
    if (r.status !== 'active') continue
    // Overdue occurrences belong to the month they fell in, unless this is the current month (then they are still owed).
    const dates = unpaidOccurrences(r, end)
    const counted = (d: string) => current || d >= start
    const due = dates.filter(counted).length
    // a recurring salary is income to come, never a bill; less what its advances take off each payday
    if (r.type === 'income') {
      const offs = takeOff?.(r, dates) ?? []
      dates.forEach((d, i) => { if (counted(d)) pendingIncome += conv(payOn(r, d) - (offs[i] ?? 0), r.currency) })
      continue
    }
    recurringMonthly += conv(monthlyCost(r), r.currency)
    pendingExpenses += due * conv(r.amount, r.currency)
  }
  if (month >= today.slice(0, 7)) {
    pendingExpenses += billEstimatesThrough(homeBills.filter(isHomeBill).map((b) => ({ ...b, amount: conv(b.amount, b.currency) })), month, month)
  }

  return {
    income: incomeBy.total,
    expenses: expensesBy.total,
    net: round2(incomeBy.total - expensesBy.total),
    pendingIncome: round2(pendingIncome),
    pendingExpenses: round2(pendingExpenses),
    recurringMonthly: round2(recurringMonthly),
    expensesBy,
    incomeBy,
    missingRates: [...new Set([...expensesBy.missingRates, ...incomeBy.missingRates, ...missing])],
  }
}

export type YearMonth = { month: string; income: number; expenses: number; net: number }
export type YearReport = {
  months: (YearMonth | null)[] // 12 entries, Jan..Dec; null = month after today's month (future)
  income: number; expenses: number; net: number
  gam3yaPaid: number; gam3yaReceived: number
  subscriptionsSpent: number; toolsSpent: number; homeSpent: number
  expensesBy: Breakdown; incomeBy: Breakdown; missingRates: Currency[]
}

/** The year's completed transactions month by month, plus totals, gam3ya and bill spending, and category breakdowns. */
export function yearReport(opts: {
  year: number; today: string // 'YYYY-MM-DD'
  transactions: Transaction[]; recurring: RecurringItem[]; categories: Pick<Category, 'id' | 'name'>[]
  base: Currency; rates: Rates; otherLabel: string
}): YearReport {
  const { year, today, recurring, categories, base, rates, otherLabel } = opts
  const txns = opts.transactions.filter((t) => t.status === 'completed' && t.date.startsWith(`${year}-`))
  const { conv, missing } = converter(base, rates)
  const kindOf = new Map(recurring.map((r) => [r.id, r.kind]))
  const byMonth = new Map<string, { income: number; expenses: number }>()
  const s = { income: 0, expenses: 0, gam3yaPaid: 0, gam3yaReceived: 0, subscriptionsSpent: 0, toolsSpent: 0, homeSpent: 0 }

  for (const t of txns) {
    const v = conv(t.type === 'expense' ? spentAmount(t) : t.amount, t.currency)
    const m = byMonth.get(t.date.slice(0, 7)) ?? { income: 0, expenses: 0 }
    byMonth.set(t.date.slice(0, 7), m)
    if (t.type === 'income') {
      s.income += v
      m.income += v
      if (t.source_type === 'gam3ya') s.gam3yaReceived += v
    } else {
      s.expenses += v
      m.expenses += v
      if (t.source_type === 'gam3ya') s.gam3yaPaid += v
      if (t.source_type === 'recurring' && t.source_id) {
        const kind = kindOf.get(t.source_id)
        if (kind === 'personal') s.subscriptionsSpent += v
        else if (kind === 'work') s.toolsSpent += v
        else if (kind === 'home') s.homeSpent += v
      }
    }
  }

  const thisMonth = today.slice(0, 7)
  const months = Array.from({ length: 12 }, (_, i): YearMonth | null => {
    const month = shiftMonth(`${year}-01`, i)
    if (month > thisMonth) return null
    const { income, expenses } = byMonth.get(month) ?? { income: 0, expenses: 0 }
    return { month, income: round2(income), expenses: round2(expenses), net: round2(income - expenses) }
  })

  return {
    months,
    income: round2(s.income), expenses: round2(s.expenses), net: round2(s.income - s.expenses),
    gam3yaPaid: round2(s.gam3yaPaid), gam3yaReceived: round2(s.gam3yaReceived),
    subscriptionsSpent: round2(s.subscriptionsSpent), toolsSpent: round2(s.toolsSpent), homeSpent: round2(s.homeSpent),
    expensesBy: breakdown(txns, 'expense', categories, base, rates, otherLabel),
    incomeBy: breakdown(txns, 'income', categories, base, rates, otherLabel),
    missingRates: [...missing], // every completed transaction of the year is converted above, so this is the union
  }
}

// ───────── forecast

export type ForecastMonth = { month: string; expectedIn: number; expectedOut: number; endBalance: number }
export type Forecast = { balanceToday: number; months: ForecastMonth[]; missingRates: Currency[] }

/**
 * Balance today and, for the current month and the ones after it, what is still expected to come in and go out.
 * Built on the dashboard's own `summarize()`: its toReceive / toPay are running totals up to each month's end
 * (overdue items included), so a month's own amounts are the difference from the month before.
 */
export function forecast(opts: {
  today: string // 'YYYY-MM-DD'
  months?: number // default 3
  settings: Pick<Settings, 'base_currency' | 'starting_balance' | 'starting_balance_date'>
  rates: Rates; transactions: Transaction[]; recurring: RecurringItem[]
  wallets?: { total: number; missingRates: Currency[]; moves?: { date: string; amount: number }[] } // as in summarize()
  homeBills?: Transaction[] // as in summarize()
  takeOff?: (salary: RecurringItem, dates: string[]) => number[] // as in summarize()
}): Forecast {
  const { today, months = 3, settings, rates, transactions, recurring, wallets, homeBills, takeOff } = opts
  const missing = new Set<Currency>()
  let balanceToday = 0
  let prevIn = 0
  let prevOut = 0
  const rows: ForecastMonth[] = []
  for (let i = 0; i < months; i++) {
    const month = shiftMonth(today.slice(0, 7), i)
    const s = summarize({ month, today, settings, rates, transactions, recurring, wallets, homeBills, takeOff })
    if (i === 0) balanceToday = s.balance
    rows.push({
      month,
      expectedIn: round2(s.toReceive - prevIn),
      expectedOut: round2(s.toPay - prevOut),
      endBalance: round2(s.expectedEndBalance),
    })
    prevIn = s.toReceive
    prevOut = s.toPay
    for (const c of s.missingRates) missing.add(c)
  }
  return { balanceToday: round2(balanceToday), months: rows, missingRates: [...missing] }
}

export type BillRow = { id: string; name: string; monthly: number; yearly: number; active: boolean }
export type Gam3yaRow = {
  id: string; name: string; monthly: number; monthsLeft: number; leftToPay: number
  payout: number | null // still to come; null when received or cancelled
  payoutCancelled: boolean
}
export type PlanRow = { id: string; name: string; monthly: number; paymentsLeft: number; left: number }
export type Commitments = {
  subscriptions: BillRow[]; tools: BillRow[]; home: BillRow[]
  subscriptionsMonthly: number; toolsMonthly: number; homeMonthly: number
  subscriptionsYearly: number; toolsYearly: number; homeYearly: number; billsYearly: number
  gam3yas: Gam3yaRow[]; gam3yaMonthly: number
  installments: PlanRow[]; installmentsMonthly: number
  fixedMonthly: number
  missingRates: Currency[]
}

/** What fixed commitments cost: bills (active + paused listed, only active counted), open gam3yas and installments still
 *  being paid, in the base currency. */
export function commitments(opts: {
  recurring: RecurringItem[]
  gam3yas: Pick<Gam3ya, 'id' | 'name' | 'monthly_amount' | 'currency' | 'status'>[]
  gam3yaTx: Transaction[] // source_type 'gam3ya' rows: planned/pending, plus cancelled ones (a cancelled payout is shown as such)
  plans?: InstallmentPlan[]
  planTx?: Transaction[] // the installments' payment lines
  base: Currency; rates: Rates
}): Commitments {
  const { conv, missing } = converter(opts.base, opts.rates)
  const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0)

  // Money stays unrounded until the output so yearly = monthly × 12 is exact (weekly 100 → 5200, not 5199.96).
  const bills = (kind: RecurringItem['kind']) => {
    const rows = opts.recurring
      .filter((r) => recurringType(r) === 'expense' && r.kind === kind && (r.status === 'active' || r.status === 'paused'))
      .map((r) => ({ id: r.id, name: billTitle(r), active: r.status === 'active', m: conv(monthlyCost(r), r.currency) }))
      .sort((a, b) => Number(b.active) - Number(a.active) || b.m - a.m)
    return {
      rows: rows.map((r) => ({ id: r.id, name: r.name, monthly: round2(r.m), yearly: round2(r.m * 12), active: r.active })),
      monthly: sum(rows.filter((r) => r.active).map((r) => r.m)),
    }
  }
  const subs = bills('personal')
  const tools = bills('work')
  const home = bills('home')
  const billsMonthly = subs.monthly + tools.monthly + home.monthly

  const open = opts.gam3yaTx.filter((t) => t.status === 'planned' || t.status === 'pending')
  const gam3yas = opts.gam3yas.filter((g) => g.status === 'active').map((g) => {
    const mine = open.filter((t) => t.source_id === g.id)
    const contributions = mine.filter((t) => t.type === 'expense')
    const payout = mine.find((t) => t.type === 'income')
    return {
      id: g.id, name: g.name, m: conv(g.monthly_amount, g.currency), monthsLeft: contributions.length,
      left: sum(contributions.map((t) => conv(t.amount, t.currency))),
      payout: payout ? conv(payout.amount, payout.currency) : null,
      payoutCancelled: !payout && opts.gam3yaTx.some((t) => t.source_id === g.id && t.type === 'income' && t.status === 'cancelled'),
    }
  })
  const gam3yaMonthly = sum(gam3yas.filter((g) => g.monthsLeft > 0).map((g) => g.m))

  const planTx = opts.planTx ?? []
  const plans = (opts.plans ?? []).filter((p) => !planFinished(p, planTx)).map((p) => {
    const open = planTx.filter((t) => t.source_type === 'installment_payment' && t.source_id === p.id && t.status === 'planned')
    return { id: p.id, name: p.name, m: conv(p.monthly_amount, p.currency), paymentsLeft: open.length,
      left: sum(open.map((t) => conv(t.amount, t.currency))) }
  })
  const installmentsMonthly = sum(plans.map((p) => p.m))

  return {
    subscriptions: subs.rows, tools: tools.rows, home: home.rows,
    subscriptionsMonthly: round2(subs.monthly), toolsMonthly: round2(tools.monthly), homeMonthly: round2(home.monthly),
    subscriptionsYearly: round2(subs.monthly * 12), toolsYearly: round2(tools.monthly * 12), homeYearly: round2(home.monthly * 12),
    billsYearly: round2(billsMonthly * 12),
    gam3yas: gam3yas.map((g) => ({
      id: g.id, name: g.name, monthly: round2(g.m), monthsLeft: g.monthsLeft, leftToPay: round2(g.left),
      payout: g.payout === null ? null : round2(g.payout), payoutCancelled: g.payoutCancelled,
    })),
    gam3yaMonthly: round2(gam3yaMonthly),
    installments: plans.map((p) => ({ id: p.id, name: p.name, monthly: round2(p.m), paymentsLeft: p.paymentsLeft, left: round2(p.left) })),
    installmentsMonthly: round2(installmentsMonthly),
    fixedMonthly: round2(billsMonthly + gam3yaMonthly + installmentsMonthly),
    missingRates: [...missing],
  }
}
