import { test } from 'node:test'
import assert from 'node:assert/strict'
import { round2, summarize } from './calculations.ts'
import { breakdown, commitments, forecast, formatWhole, monthReport, yearReport } from './reports.ts'
import type { Gam3ya, InstallmentPlan, RecurringItem, Transaction } from '../types.ts'

const tx = (p: Partial<Transaction>): Transaction => ({
  id: 't', type: 'expense', amount: 100, currency: 'EGP', category_id: null, date: '2026-10-03',
  description: 'x', payment_method: null, source_type: 'manual', source_id: null, status: 'completed', notes: null, ...p,
})
const rec = (p: Partial<RecurringItem>): RecurringItem => ({
  id: 'r', kind: 'personal', name: 'Internet', provider: null, plan: null, amount: 450, currency: 'EGP',
  category_id: null, frequency: 'monthly', interval: 1, start_date: '2026-01-05', next_due_date: '2026-10-05',
  end_date: null, status: 'active', account_identifier: null, notes: null, person_id: null, group_name: null, end_reason: null, type: 'expense', ...p,
})
const CATS = [{ id: 'food', name: 'Food' }, { id: 'rent', name: 'Rent' }, { id: 'sal', name: 'Salary' }]

test('breakdown: groups by category, "Other" for no or deleted category, shares, largest first', () => {
  const b = breakdown([
    tx({ id: '1', amount: 100, category_id: 'food' }),
    tx({ id: '2', amount: 50, category_id: 'food' }),
    tx({ id: '3', amount: 1000, category_id: 'rent' }),
    tx({ id: '4', amount: 30, category_id: null }),
    tx({ id: '5', amount: 20, category_id: 'deleted' }),
    tx({ id: '6', type: 'income', amount: 9999, category_id: 'sal' }), // other type
    tx({ id: '7', amount: 9999, category_id: 'rent', status: 'planned' }), // not completed
    tx({ id: '8', amount: 9999, category_id: 'rent', status: 'cancelled' }),
  ], 'expense', CATS, 'EGP', {}, 'Other')
  assert.deepEqual(b.rows, [
    { name: 'Rent', amount: 1000, share: 1000 / 1200 },
    { name: 'Food', amount: 150, share: 150 / 1200 },
    { name: 'Other', amount: 50, share: 50 / 1200 }, // null + deleted category share one group
  ])
  assert.equal(b.total, 1200)
  assert.ok(Math.abs(b.rows.reduce((s, r) => s + r.share, 0) - 1) < 1e-9)
  assert.deepEqual(b.missingRates, [])
})

test('breakdown: empty and zero-total lists, share is 0 when the total is 0', () => {
  assert.deepEqual(breakdown([], 'income', CATS, 'EGP', {}, 'Other'), { rows: [], total: 0, missingRates: [] })
  const zero = breakdown([tx({ amount: 0 })], 'expense', CATS, 'EGP', {}, 'Other')
  assert.deepEqual(zero.rows, [{ name: 'Other', amount: 0, share: 0 }])
  assert.equal(zero.total, 0)
})

test('breakdown: converts with the rates (1 SAR = 13 EGP); a currency with no rate is left out and reported', () => {
  const b = breakdown([
    tx({ id: '1', amount: 100, currency: 'SAR', category_id: 'food' }), // 1300 EGP
    tx({ id: '2', amount: 200, category_id: 'food' }),
    tx({ id: '3', amount: 50, currency: 'USD', category_id: 'rent' }), // no USD rate: Rent isn't listed at all
  ], 'expense', CATS, 'EGP', { SAR: 13 }, 'Other')
  assert.deepEqual(b.rows, [{ name: 'Food', amount: 1500, share: 1 }])
  assert.equal(b.total, 1500)
  assert.deepEqual(b.missingRates, ['USD'])
})

test('monthReport: completed vs pending, cancelled and other months ignored, converted, grouped', () => {
  const r = monthReport({
    month: '2026-10',
    today: '2026-11-03', // October is over
    categories: CATS,
    base: 'EGP',
    rates: { SAR: 13 },
    otherLabel: 'Other',
    recurring: [],
    transactions: [
      tx({ id: 'a', type: 'income', amount: 5000, category_id: 'sal', date: '2026-10-01' }),
      tx({ id: 'b', type: 'income', amount: 100, currency: 'SAR', date: '2026-10-31' }), // 1300; last day counts
      tx({ id: 'c', amount: 1000, category_id: 'rent', date: '2026-10-02' }),
      tx({ id: 'd', amount: 200, currency: 'SAR', category_id: 'food', date: '2026-10-15' }), // 2600
      tx({ id: 'e', amount: 50, currency: 'USD', category_id: 'food', date: '2026-10-10' }), // no rate: left out
      tx({ id: 'f', amount: 300, status: 'planned', date: '2026-10-20' }),
      tx({ id: 'g', amount: 10, currency: 'SAR', status: 'pending', date: '2026-10-25' }), // 130
      tx({ id: 'h', type: 'income', amount: 700, status: 'planned', date: '2026-10-28' }),
      tx({ id: 'i', type: 'income', amount: 20, currency: 'SAR', status: 'pending', date: '2026-10-29' }), // 260
      tx({ id: 'j', amount: 999, status: 'cancelled', date: '2026-10-12' }),
      tx({ id: 'k', type: 'income', amount: 999, status: 'cancelled', date: '2026-10-12' }),
      tx({ id: 'l', amount: 1, currency: 'EUR', status: 'cancelled', date: '2026-10-12' }), // cancelled: not even a missing rate
      tx({ id: 'm', amount: 777, date: '2026-09-30' }),
      tx({ id: 'n', type: 'income', amount: 666, date: '2026-09-30' }),
      tx({ id: 'o', amount: 888, date: '2026-11-01' }),
      tx({ id: 'p', amount: 555, status: 'planned', date: '2026-11-01' }),
      tx({ id: 'q', amount: 5, currency: 'EUR', date: '2026-11-01' }), // other month: no missing rate either
    ],
  })
  assert.deepEqual(
    [r.income, r.expenses, r.net, r.pendingIncome, r.pendingExpenses, r.recurringMonthly],
    [6300, 3600, 2700, 960, 430, 0],
  )
  assert.deepEqual(r.expensesBy.rows.map((x) => [x.name, x.amount]), [['Food', 2600], ['Rent', 1000]])
  assert.equal(r.expensesBy.total, 3600)
  assert.deepEqual(r.incomeBy.rows.map((x) => [x.name, x.amount]), [['Salary', 5000], ['Other', 1300]])
  assert.equal(r.incomeBy.total, 6300)
  assert.deepEqual(r.missingRates, ['USD'])
})

test('monthReport: recurring bills — unpaid occurrences inside the month are pending, monthly cost counts active items only', () => {
  const r = monthReport({
    month: '2026-10',
    today: '2026-11-03', // October is a past month here, so the Sep 20 occurrence belongs to September
    categories: [],
    base: 'EGP',
    rates: { SAR: 13 },
    otherLabel: 'Other',
    transactions: [tx({ amount: 300, status: 'planned', date: '2026-10-20' })],
    recurring: [
      rec({ id: 'net' }), // due Oct 5 (counts), Nov 5 is next month (does not)
      rec({ id: 'paid', amount: 200, next_due_date: '2026-11-05' }), // October already paid
      rec({ id: 'sar', amount: 100, currency: 'SAR', start_date: '2026-01-20', next_due_date: '2026-09-20' }), // Sep 20 belongs to September; Oct 20 counts
      rec({ id: 'year', amount: 6000, frequency: 'yearly', start_date: '2025-03-10', next_due_date: '2027-03-10' }), // 500 / month, nothing due
      rec({ id: 'off', amount: 1000, status: 'paused' }),
      rec({ id: 'gone', amount: 99, status: 'cancelled' }),
    ],
  })
  assert.equal(r.pendingExpenses, 300 + 450 + 1300)
  assert.equal(r.recurringMonthly, 450 + 200 + 1300 + 500) // paused and cancelled are not counted
  assert.deepEqual([r.income, r.expenses, r.net, r.pendingIncome], [0, 0, 0, 0])
  assert.deepEqual(r.missingRates, [])
})

test('monthReport: a salary advance comes off the salary still to come, as on the Dashboard', () => {
  const r = monthReport({
    month: '2026-12', today: '2026-12-16', categories: [], base: 'EGP', rates: {}, otherLabel: 'Other', transactions: [],
    // late since Dec 5, and due again Jan 5 (not this month)
    recurring: [rec({ id: 'g', type: 'income', amount: 20000, start_date: '2026-11-05', next_due_date: '2026-12-05' })],
    takeOff: (_, dates) => dates.map((_, i) => (i === 0 ? 5000 : 0)),
  })
  assert.equal(r.pendingIncome, 15000)
})

test('monthReport: weekly bill occurrences, 2-decimal rounding, missing rates listed once', () => {
  const week = monthReport({
    month: '2026-10', today: '2026-11-03', categories: [], base: 'EGP', rates: {}, otherLabel: 'Other', transactions: [],
    recurring: [rec({ amount: 100, frequency: 'weekly', start_date: '2026-10-01', next_due_date: '2026-10-01' })],
  })
  assert.equal(week.pendingExpenses, 500) // Oct 1, 8, 15, 22, 29
  assert.equal(week.recurringMonthly, 433.33) // 100 × 52 / 12

  const r = monthReport({
    month: '2026-10', today: '2026-11-03', categories: [], base: 'EGP', rates: {}, otherLabel: 'Other',
    transactions: [
      tx({ amount: 10, currency: 'USD' }),
      tx({ type: 'income', amount: 10, currency: 'USD', status: 'planned' }),
      tx({ amount: 1, currency: 'EUR', status: 'pending' }),
    ],
    recurring: [rec({ currency: 'USD' }), rec({ currency: 'EUR' })],
  })
  assert.deepEqual([...r.missingRates].sort(), ['EUR', 'USD'])
  assert.deepEqual([r.pendingIncome, r.pendingExpenses, r.recurringMonthly], [0, 0, 0])
})

test('monthReport: the current month also counts what is overdue from earlier months, as the Dashboard "To pay" does', () => {
  const transactions = [
    tx({ id: 'aug', amount: 77, status: 'planned', date: '2026-08-10' }), // overdue from August
    tx({ id: 'sep', amount: 300, status: 'planned', date: '2026-09-20' }), // overdue from September
    tx({ id: 'oct', amount: 200, status: 'planned', date: '2026-10-20' }),
    tx({ id: 'late', amount: 999, status: 'planned', date: '2026-11-02' }), // later than this month: not owed yet
    tx({ id: 'done', amount: 50, date: '2026-09-25' }), // completed: in September's breakdowns, not pending
  ]
  const recurring = [rec({ id: 'bill', amount: 450, next_due_date: '2026-09-05' })] // Sep 5 overdue, Oct 5 due
  const base = { categories: [], base: 'EGP' as const, rates: {}, otherLabel: 'Other', transactions, recurring }

  const oct = monthReport({ ...base, month: '2026-10', today: '2026-10-15' })
  assert.equal(oct.pendingExpenses, 77 + 300 + 200 + 450 + 450)
  const dashboard = summarize({
    month: '2026-10', today: '2026-10-15', settings: { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-01-01' },
    rates: {}, transactions, recurring,
  })
  assert.equal(oct.pendingExpenses, dashboard.toPay) // the same number as the Dashboard's "To pay"

  // Viewed as September, the same data counts each September item once and nothing from August or October.
  const sep = monthReport({ ...base, month: '2026-09', today: '2026-10-15' })
  assert.equal(sep.pendingExpenses, 300 + 450)
  assert.equal(sep.expenses, 50)
})

test('formatWhole: whole numbers in the UI language', () => {
  assert.equal(formatWhole(38000.4, 'en'), '38,000')
  assert.equal(formatWhole(-1234.6, 'en'), '-1,235')
  assert.notEqual(formatWhole(38000, 'ar'), '38,000')
  assert.equal(formatWhole(12, 'ar'), '١٢') // Arabic-Indic digits
})

test('formatWhole: a value that rounds to zero shows 0, never -0', () => {
  assert.equal(formatWhole(-0.4, 'en'), '0')
  assert.equal(formatWhole(-0.4, 'ar'), '٠')
  assert.equal(formatWhole(-0, 'en'), '0')
})

const TODAY = '2026-10-15'
const report = (p: Partial<Parameters<typeof yearReport>[0]> = {}) => yearReport({
  year: 2026, today: TODAY, transactions: [], recurring: [], categories: [], base: 'EGP', rates: { USD: 50 },
  otherLabel: 'Other', ...p,
})
const CATEGORIES = [{ id: 'sal', name: 'Salary' }, { id: 'food', name: 'Food' }]

test('yearReport: 12 entries Jan..Dec, null only for months after today\'s month', () => {
  const now = report().months
  assert.equal(now.length, 12)
  assert.deepEqual(now.map((m) => m?.month ?? null), [
    '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', null, null,
  ])
  // past months with no activity are zeros, not null; so is the current month
  assert.deepEqual(now[1], { month: '2026-02', income: 0, expenses: 0, net: 0 })
  assert.deepEqual(now[9], { month: '2026-10', income: 0, expenses: 0, net: 0 })
  // a fully past year has no nulls (even when today is the last day of its last month)
  const past = report({ year: 2025 }).months
  assert.equal(past.length, 12)
  assert.ok(past.every((m) => m !== null))
  assert.deepEqual([past[0]?.month, past[11]?.month], ['2025-01', '2025-12'])
  assert.equal(report({ year: 2026, today: '2026-12-31' }).months.every((m) => m !== null), true)
  // a future year is all null
  const future = report({ year: 2027 }).months
  assert.equal(future.length, 12)
  assert.ok(future.every((m) => m === null))
  // today in January leaves eleven nulls
  assert.equal(report({ today: '2026-01-31' }).months.filter((m) => m === null).length, 11)
})

test('yearReport: month sums, net and totals count only completed transactions of the year, in the base currency', () => {
  const r = report({
    transactions: [
      tx({ id: 'a', type: 'income', amount: 1000, category_id: 'sal', date: '2026-01-10' }),
      tx({ id: 'b', amount: 200, category_id: 'food', date: '2026-01-15' }),
      tx({ id: 'c', amount: 100, date: '2026-01-20' }),
      // float leftovers: 0.1 + 0.2 − 0.3 must come out as exactly 0
      tx({ id: 'd', type: 'income', amount: 0.1, date: '2026-02-01' }),
      tx({ id: 'e', type: 'income', amount: 0.2, date: '2026-02-02' }),
      tx({ id: 'f', amount: 0.3, date: '2026-02-03' }),
      // USD → EGP at 50
      tx({ id: 'g', type: 'income', amount: 20, currency: 'USD', category_id: 'sal', date: '2026-03-05' }),
      tx({ id: 'h', amount: 10, currency: 'USD', category_id: 'food', date: '2026-03-06' }),
      tx({ id: 'p', amount: 50, date: '2026-10-01' }),
      // ignored: not completed
      tx({ id: 'q', amount: 999, date: '2026-06-01', status: 'planned' }),
      tx({ id: 'r', type: 'income', amount: 999, date: '2026-06-02', status: 'pending' }),
      tx({ id: 's', amount: 999, date: '2026-06-03', status: 'cancelled' }),
      // ignored: other years, including the year edges
      tx({ id: 't', type: 'income', amount: 999, date: '2025-12-31' }),
      tx({ id: 'u', amount: 999, date: '2027-01-01' }),
    ],
    categories: CATEGORIES,
  })
  assert.deepEqual(r.months.slice(0, 3), [
    { month: '2026-01', income: 1000, expenses: 300, net: 700 },
    { month: '2026-02', income: 0.3, expenses: 0.3, net: 0 },
    { month: '2026-03', income: 1000, expenses: 500, net: 500 },
  ])
  assert.deepEqual(r.months.slice(3, 9).map((m) => [m?.income, m?.expenses, m?.net]), Array(6).fill([0, 0, 0]))
  assert.deepEqual(r.months[9], { month: '2026-10', income: 0, expenses: 50, net: -50 })
  assert.deepEqual([r.income, r.expenses, r.net], [2000.3, 850.3, 1150])
  assert.deepEqual([r.expensesBy.total, r.incomeBy.total], [r.expenses, r.income])
  assert.deepEqual(r.missingRates, [])

  // a currency without a rate counts as 0, is reported once, and only when a completed transaction of the year uses it
  const m = report({
    transactions: [
      tx({ id: 'x1', amount: 100, currency: 'SAR', date: '2026-02-01' }),
      tx({ id: 'x2', type: 'income', amount: 300, currency: 'SAR', date: '2026-02-02' }),
      tx({ id: 'x3', amount: 70, date: '2026-02-03' }),
      tx({ id: 'x4', amount: 500, currency: 'EUR', date: '2026-02-04', status: 'planned' }),
      tx({ id: 'x5', amount: 500, currency: 'EUR', date: '2025-02-04' }),
    ],
  })
  assert.deepEqual(m.missingRates, ['SAR'])
  assert.deepEqual([m.expenses, m.income, m.months[1]?.expenses, m.months[1]?.income], [70, 0, 70, 0])
  assert.deepEqual([m.expensesBy.missingRates, m.incomeBy.missingRates], [['SAR'], ['SAR']])
})

test('yearReport: gam3ya paid/received, subscriptions vs tools by kind, deleted bill in neither, breakdowns', () => {
  const r = report({
    recurring: [rec({ id: 'net', kind: 'personal' }), rec({ id: 'figma', kind: 'work', amount: 800 }), rec({ id: 'tv', kind: 'home', amount: 160 })],
    categories: CATEGORIES,
    transactions: [
      // gam3ya: two contributions and the payout; planned rows, other years and other sources don't count
      tx({ id: 'g1', amount: 300, date: '2026-04-01', source_type: 'gam3ya', source_id: 'g' }),
      tx({ id: 'g2', amount: 300, date: '2026-05-01', source_type: 'gam3ya', source_id: 'g' }),
      tx({ id: 'g3', type: 'income', amount: 1200, date: '2026-04-10', source_type: 'gam3ya', source_id: 'g' }),
      tx({ id: 'g4', amount: 300, date: '2026-11-01', source_type: 'gam3ya', source_id: 'g', status: 'planned' }),
      tx({ id: 'g5', type: 'income', amount: 5000, date: '2026-12-10', source_type: 'gam3ya', source_id: 'g', status: 'planned' }),
      tx({ id: 'g6', amount: 300, date: '2025-12-01', source_type: 'gam3ya', source_id: 'g' }),
      // bills: personal → subscriptions, work → tools; a deleted bill or a missing source_id counts in neither
      tx({ id: 'b1', amount: 450, date: '2026-05-05', source_type: 'recurring', source_id: 'net', category_id: 'food' }),
      tx({ id: 'b2', amount: 450, date: '2026-06-05', source_type: 'recurring', source_id: 'net' }),
      tx({ id: 'b3', amount: 800, date: '2026-06-20', source_type: 'recurring', source_id: 'figma' }),
      tx({ id: 'b8', amount: 160, date: '2026-06-25', source_type: 'recurring', source_id: 'tv' }),
      tx({ id: 'b4', amount: 70, date: '2026-07-05', source_type: 'recurring', source_id: 'deleted-bill' }),
      tx({ id: 'b5', amount: 5, date: '2026-07-06', source_type: 'recurring', source_id: null }),
      tx({ id: 'b6', amount: 999, date: '2026-08-05', source_type: 'recurring', source_id: 'net', status: 'planned' }),
      tx({ id: 'b7', type: 'income', amount: 999, date: '2026-08-06', source_type: 'recurring', source_id: 'net' }),
      // plain rows for the breakdowns
      tx({ id: 'm1', amount: 200, date: '2026-01-15', category_id: 'food' }),
      tx({ id: 'm2', type: 'income', amount: 1000, date: '2026-01-10', category_id: 'sal' }),
    ],
  })
  assert.deepEqual([r.gam3yaPaid, r.gam3yaReceived], [600, 1200])
  assert.deepEqual([r.subscriptionsSpent, r.toolsSpent, r.homeSpent], [900, 800, 160])
  // deleted-bill and no-source payments are still in the expenses total
  assert.equal(r.expenses, 600 + 450 + 450 + 800 + 160 + 70 + 5 + 200)
  assert.equal(r.income, 1200 + 999 + 1000)
  // breakdowns cover the year's completed rows, largest first, uncategorised ones as one "Other" row
  assert.deepEqual(r.expensesBy.rows.map((x) => [x.name, x.amount]), [['Other', 2085], ['Food', 650]])
  assert.equal(r.expensesBy.total, r.expenses)
  assert.ok(Math.abs(r.expensesBy.rows[0].share - 2085 / 2735) < 1e-9)
  assert.deepEqual(r.incomeBy.rows.map((x) => [x.name, x.amount]), [['Other', 2199], ['Salary', 1000]])
  assert.deepEqual(r.missingRates, [])
})

const settings = { base_currency: 'EGP', starting_balance: 10000, starting_balance_date: '2026-09-01' } as const
const run = (p: Partial<Parameters<typeof forecast>[0]> = {}) =>
  forecast({ today: TODAY, settings, rates: {}, transactions: [], recurring: [], ...p })
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))

test('forecast: first month equals the dashboard; overdue counts in month 1; income two months out lands in month 3 only', () => {
  const transactions = [
    tx({ id: 'in', type: 'income', amount: 5000, date: '2026-10-02' }), // actual: balance 10000 + 5000 − 2000 = 13000
    tx({ id: 'out', amount: 2000 }),
    tx({ id: 'old', amount: 77, date: '2026-08-01' }), // before the starting-balance date: ignored
    tx({ id: 'late', amount: 300, status: 'planned', date: '2026-09-20' }), // overdue → month 1
    tx({ id: 'oct', amount: 700, status: 'planned', date: '2026-10-25' }),
    tx({ id: 'oct-in', type: 'income', amount: 1000, status: 'pending', date: '2026-10-28' }),
    tx({ id: 'nov', amount: 400, status: 'planned', date: '2026-11-10' }),
    tx({ id: 'dec-in', type: 'income', amount: 8000, status: 'planned', date: '2026-12-12' }), // month 3 only
    tx({ id: 'gone', amount: 999, status: 'cancelled', date: '2026-11-05' }),
  ]
  const f = run({ transactions })
  assert.deepEqual(f, {
    balanceToday: 13000,
    months: [
      { month: '2026-10', expectedIn: 1000, expectedOut: 1000, endBalance: 13000 },
      { month: '2026-11', expectedIn: 0, expectedOut: 400, endBalance: 12600 },
      { month: '2026-12', expectedIn: 8000, expectedOut: 0, endBalance: 20600 },
    ],
    missingRates: [],
  })
  const oct = summarize({ month: '2026-10', today: TODAY, settings, rates: {}, transactions, recurring: [] })
  assert.equal(f.balanceToday, oct.balance)
  assert.equal(f.months[0].endBalance, oct.expectedEndBalance)
  // the overdue September expense is in month 1, not in a month of its own
  assert.equal(f.months[0].expectedOut, 300 + 700)
})

test('forecast: a monthly bill adds one occurrence per month; in/out add up to the last month and balances chain', () => {
  const transactions = [
    tx({ id: 'in', type: 'income', amount: 5000, date: '2026-10-02' }),
    tx({ id: 'usd-in', type: 'income', amount: 100, currency: 'USD', status: 'planned', date: '2026-11-15' }), // 5,000 EGP
    tx({ id: 'usd-out', amount: 10, currency: 'USD', status: 'pending', date: '2026-12-05' }), // 500 EGP
    tx({ id: 'late', amount: 123.45, status: 'planned', date: '2026-09-28' }),
  ]
  const recurring = [
    rec({ id: 'net', start_date: '2026-01-20', next_due_date: '2026-10-20' }), // Oct 20, Nov 20, Dec 20
    rec({ id: 'week', name: 'Gym', amount: 50, frequency: 'weekly', start_date: '2026-10-01', next_due_date: '2026-10-22' }),
    rec({ id: 'off', status: 'paused', amount: 9999 }),
  ]
  const rates = { USD: 50 }

  const bill = run({ recurring: [recurring[0]] })
  assert.deepEqual(bill.months.map((m) => m.expectedOut), [450, 450, 450])
  assert.deepEqual(bill.months.map((m) => m.endBalance), [9550, 9100, 8650])

  const f = run({ transactions, recurring, rates })
  const last = summarize({ month: '2026-12', today: TODAY, settings, rates, transactions, recurring })
  assert.equal(sum(f.months.map((m) => m.expectedIn)), last.toReceive)
  assert.equal(sum(f.months.map((m) => m.expectedOut)), last.toPay)
  assert.equal(f.months.at(-1)!.endBalance, last.expectedEndBalance)
  assert.equal(f.months[0].endBalance, summarize({ month: '2026-10', today: TODAY, settings, rates, transactions, recurring }).expectedEndBalance)
  let prev = f.balanceToday
  for (const m of f.months) {
    assert.equal(m.endBalance, round2(prev + m.expectedIn - m.expectedOut))
    prev = m.endBalance
  }
})

test('forecast: months option, month names across a year end, and missing rates listed once', () => {
  assert.equal(run().months.length, 3)
  const one = run({ months: 1 })
  assert.equal(one.months.length, 1)
  assert.equal(one.months[0].month, '2026-10')

  const year = run({ today: '2026-11-30', months: 4 })
  assert.deepEqual(year.months.map((m) => m.month), ['2026-11', '2026-12', '2027-01', '2027-02'])

  const f = run({
    transactions: [
      tx({ id: 'sar', type: 'income', amount: 10, currency: 'SAR', status: 'planned', date: '2026-11-20' }),
      tx({ id: 'sar2', amount: 5, currency: 'SAR', status: 'planned', date: '2026-12-20' }),
      tx({ id: 'eur', amount: 5, currency: 'EUR', status: 'cancelled' }), // cancelled: not reported
    ],
  })
  assert.deepEqual(f.missingRates, ['SAR'])
  assert.deepEqual(f.months.map((m) => [m.expectedIn, m.expectedOut]), [[0, 0], [0, 0], [0, 0]]) // left out, not guessed
})

test('forecast: with wallets, balance today and every month-end start from the wallets total; without, the starting-balance rule', () => {
  const transactions = [tx({ id: 'later', type: 'income', amount: 1000, status: 'planned', date: '2026-10-28' })]
  const old = run({ transactions })
  assert.equal(old.balanceToday, 10000)
  assert.equal(old.months[0].endBalance, 11000)

  const withWallets = run({ transactions, wallets: { total: 4200, missingRates: ['SAR'] } })
  assert.equal(withWallets.balanceToday, 4200)
  assert.deepEqual(withWallets.months.map((m) => m.endBalance), [5200, 5200, 5200])
  assert.deepEqual(withWallets.missingRates, ['SAR'])
})

const USD_RATE = { USD: 50 } // base EGP; SAR and EUR have no rate
const gtx = (p: Partial<Transaction>): Transaction => tx({ source_type: 'gam3ya', source_id: 'g1', status: 'planned', ...p })
const gam = (p: Partial<Gam3ya>): Pick<Gam3ya, 'id' | 'name' | 'monthly_amount' | 'currency' | 'status'> => ({
  id: 'g1', name: 'Family', monthly_amount: 1000, currency: 'EGP', status: 'active', ...p,
})

test('commitments: bills — monthly/yearly/weekly normalised, paused listed but not counted, cancelled hidden, split by kind', () => {
  const c = commitments({
    base: 'EGP', rates: USD_RATE, gam3yas: [], gam3yaTx: [],
    recurring: [
      rec({ id: 'net', name: 'Internet' }), // 450 / month
      rec({ id: 'icloud', name: 'iCloud', amount: 6000, frequency: 'yearly' }), // 6000 / year = 500 / month
      rec({ id: 'gym', name: 'Gym', amount: 900, status: 'paused' }), // biggest, but paused → last, not counted
      rec({ id: 'old', name: 'Old', status: 'cancelled' }),
      rec({ id: 'exp', name: 'Expired', status: 'expired' }),
      rec({ id: 'host', kind: 'work', name: 'Hosting', amount: 100, frequency: 'weekly' }), // 100 × 52 / 12 = 433.33 / month
      rec({ id: 'figma', kind: 'work', name: 'Figma', amount: 10, currency: 'USD' }), // 10 USD × 50 = 500 / month
      rec({ id: 'tax', kind: 'work', name: 'Quarterly', amount: 1500, interval: 3 }), // every 3 months = 500 / month, ties keep input order
      rec({ id: 'gone', kind: 'work', name: 'Gone', amount: 5, currency: 'EUR', status: 'cancelled' }), // no EUR rate, but hidden so not reported
      rec({ id: 'tv', kind: 'home', name: 'Shahid', amount: 160 }),
    ],
  })
  assert.deepEqual(c.subscriptions, [
    { id: 'icloud', name: 'iCloud', monthly: 500, yearly: 6000, active: true },
    { id: 'net', name: 'Internet', monthly: 450, yearly: 5400, active: true },
    { id: 'gym', name: 'Gym', monthly: 900, yearly: 10800, active: false },
  ])
  assert.deepEqual(c.tools, [
    { id: 'figma', name: 'Figma', monthly: 500, yearly: 6000, active: true },
    { id: 'tax', name: 'Quarterly', monthly: 500, yearly: 6000, active: true },
    { id: 'host', name: 'Hosting', monthly: 433.33, yearly: 5200, active: true },
  ])
  assert.deepEqual(c.home, [{ id: 'tv', name: 'Shahid', monthly: 160, yearly: 1920, active: true }])
  assert.deepEqual([c.subscriptionsMonthly, c.toolsMonthly, c.homeMonthly, c.homeYearly], [950, 1433.33, 160, 1920]) // paused Gym (900) is not counted
  assert.equal(c.billsYearly, 30520) // (950 + 1433.33… + 160) × 12, from unrounded monthlies
  assert.deepEqual([c.gam3yas, c.gam3yaMonthly, c.fixedMonthly, c.missingRates], [[], 0, 2543.33, []])
})

test('commitments: gam3yas — months left, left to pay, payout, fixedMonthly, hidden ones, missing rates', () => {
  const c = commitments({
    base: 'EGP', rates: USD_RATE,
    recurring: [rec({ id: 'net' }), rec({ id: 'tool', kind: 'work', amount: 200 })], // 450 + 200 a month
    gam3yas: [
      gam({ id: 'g1', name: 'Family' }), // 3 contributions of 1000 left + planned payout
      gam({ id: 'g2', name: 'Work', monthly_amount: 10, currency: 'USD' }), // 2 left, payout already received
      gam({ id: 'g3', name: 'All paid', monthly_amount: 800 }), // nothing left to pay → not in gam3yaMonthly
      gam({ id: 'g4', name: 'Finished', monthly_amount: 700, status: 'completed' }), // hidden, even with open rows
    ],
    gam3yaTx: [
      gtx({ id: 'a1', source_id: 'g1', amount: 1000 }),
      gtx({ id: 'a2', source_id: 'g1', amount: 1000, status: 'pending' }),
      gtx({ id: 'a3', source_id: 'g1', amount: 1000 }),
      gtx({ id: 'a4', source_id: 'g1', amount: 12000, type: 'income' }), // the payout
      gtx({ id: 'a5', source_id: 'g1', amount: 1000, status: 'completed' }), // already paid → ignored
      gtx({ id: 'a6', source_id: 'g1', amount: 1000, status: 'cancelled' }), // ignored
      gtx({ id: 'b1', source_id: 'g2', amount: 10, currency: 'USD' }),
      gtx({ id: 'b2', source_id: 'g2', amount: 10, currency: 'USD' }),
      gtx({ id: 'b3', source_id: 'g2', amount: 500, type: 'income', status: 'completed' }), // received → payout null
      gtx({ id: 'd1', source_id: 'g4', amount: 700 }),
    ],
  })
  assert.deepEqual(c.gam3yas, [
    { id: 'g1', name: 'Family', monthly: 1000, monthsLeft: 3, leftToPay: 3000, payout: 12000, payoutCancelled: false },
    { id: 'g2', name: 'Work', monthly: 500, monthsLeft: 2, leftToPay: 1000, payout: null, payoutCancelled: false },
    { id: 'g3', name: 'All paid', monthly: 800, monthsLeft: 0, leftToPay: 0, payout: null, payoutCancelled: false },
  ])
  assert.equal(c.gam3yaMonthly, 1500) // 1000 + 500; g3 has no months left
  assert.deepEqual([c.subscriptionsMonthly, c.toolsMonthly, c.billsYearly], [450, 200, 7800])
  assert.equal(c.fixedMonthly, 2150) // 450 + 200 + 1500
  assert.deepEqual(c.missingRates, [])

  // A currency without a rate is reported once, however many rows use it, and counts as 0.
  const m = commitments({
    base: 'EGP', rates: USD_RATE,
    recurring: [rec({ id: 's1', currency: 'SAR' }), rec({ id: 's2', kind: 'work', currency: 'EUR', status: 'paused' })],
    gam3yas: [gam({ currency: 'SAR' })],
    gam3yaTx: [gtx({ currency: 'SAR' }), gtx({ currency: 'SAR' })],
  })
  assert.deepEqual([...m.missingRates].sort(), ['EUR', 'SAR'])
  assert.deepEqual([m.subscriptionsMonthly, m.gam3yaMonthly, m.fixedMonthly], [0, 0, 0])
})

test('commitments: a gam3ya whose payout row was cancelled by hand is marked cancelled, not received', () => {
  const c = commitments({
    base: 'EGP', rates: USD_RATE, recurring: [],
    gam3yas: [gam({ id: 'g1', name: 'Family' }), gam({ id: 'g2', name: 'Work' })],
    gam3yaTx: [
      gtx({ id: 'a1', source_id: 'g1', amount: 1000 }),
      gtx({ id: 'a2', source_id: 'g1', amount: 1000, status: 'cancelled' }), // a cancelled month is not owed
      gtx({ id: 'a3', source_id: 'g1', type: 'income', amount: 12000, status: 'cancelled' }), // the payout, cancelled
      gtx({ id: 'b1', source_id: 'g2', type: 'income', amount: 12000, status: 'completed' }), // received
    ],
  })
  assert.deepEqual(c.gam3yas, [
    { id: 'g1', name: 'Family', monthly: 1000, monthsLeft: 1, leftToPay: 1000, payout: null, payoutCancelled: true },
    { id: 'g2', name: 'Work', monthly: 1000, monthsLeft: 0, leftToPay: 0, payout: null, payoutCancelled: false },
  ])
})

test('commitments: yearly subtotals come from unrounded monthly amounts (a 1,000-a-year bill stays 1,000)', () => {
  const c = commitments({
    base: 'EGP', rates: USD_RATE, gam3yas: [], gam3yaTx: [],
    recurring: [
      rec({ id: 'dom', name: 'Domain', amount: 1000, frequency: 'yearly' }), // 83.33 / month
      rec({ id: 'host', kind: 'work', name: 'Hosting', amount: 100, frequency: 'weekly' }), // 433.33 / month
    ],
  })
  assert.deepEqual([c.subscriptions[0].monthly, c.subscriptions[0].yearly], [83.33, 1000])
  assert.deepEqual([c.subscriptionsMonthly, c.subscriptionsYearly], [83.33, 1000])
  assert.deepEqual([c.toolsMonthly, c.toolsYearly], [433.33, 5200])
  assert.equal(c.billsYearly, 6200)
})

test('monthReport: the current month\'s pending income also counts late income from earlier months, as the Dashboard "To receive" does', () => {
  const transactions = [
    tx({ id: 'aug-in', type: 'income', amount: 1000, status: 'planned', date: '2026-08-31' }), // a client still owes this
    tx({ id: 'oct-in', type: 'income', amount: 500, status: 'pending', date: '2026-10-20' }),
    tx({ id: 'nov-in', type: 'income', amount: 9999, status: 'planned', date: '2026-11-02' }), // not due yet
  ]
  const base = { categories: [], base: 'EGP' as const, rates: {}, otherLabel: 'Other', transactions, recurring: [] }
  const oct = monthReport({ ...base, month: '2026-10', today: '2026-10-15' })
  assert.equal(oct.pendingIncome, 1500)
  const dashboard = summarize({
    month: '2026-10', today: '2026-10-15', settings: { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-01-01' },
    rates: {}, transactions, recurring: [],
  })
  assert.equal(oct.pendingIncome, dashboard.toReceive)
  // a past month shows only its own
  assert.equal(monthReport({ ...base, month: '2026-08', today: '2026-10-15' }).pendingIncome, 1000)
  assert.equal(monthReport({ ...base, month: '2026-09', today: '2026-10-15' }).pendingIncome, 0)
})

test('forecast: loan moves dated later land in the month they fall in', () => {
  const settings = { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-01-01' } as const
  const f = forecast({
    today: '2026-10-23', months: 2, settings, rates: {}, transactions: [], recurring: [],
    wallets: { total: 1000, missingRates: [], moves: [{ date: '2026-10-25', amount: -200 }, { date: '2026-11-03', amount: 500 }] },
  })
  assert.deepEqual(f.months.map((m) => m.endBalance), [800, 1300])
})

test('commitments: an item of a bill group reads "Group · item"', () => {
  const c = commitments({
    base: 'EGP', rates: USD_RATE, gam3yas: [], gam3yaTx: [],
    recurring: [rec({ id: 'mb', name: 'domain2', group_name: 'SpaceMail' })],
  })
  assert.equal(c.subscriptions[0].name, 'SpaceMail · domain2')
})

test('monthReport: a salary not yet received is income to come, not a bill', () => {
  const r = monthReport({
    month: '2026-10', today: '2026-10-03', categories: [], base: 'EGP', rates: {}, otherLabel: 'Other', transactions: [],
    recurring: [rec({ id: 'sal', type: 'income', amount: 6000, start_date: '2026-01-25', next_due_date: '2026-10-25' })],
  })
  assert.equal(r.pendingIncome, 6000)
  assert.equal(r.pendingExpenses, 0)
  assert.equal(r.recurringMonthly, 0)
})

test('commitments: salaries are not commitments', () => {
  const c = commitments({ base: 'EGP', rates: {}, gam3yas: [], gam3yaTx: [], recurring: [rec({ id: 'sal', type: 'income', amount: 6000 })] })
  assert.deepEqual(c.subscriptions, [])
})

test('commitments: a bill saved before recurring income (no type) is still listed', () => {
  const old = { ...rec({ id: 'net', name: 'Internet' }), type: undefined } as unknown as RecurringItem
  const c = commitments({ base: 'EGP', rates: {}, gam3yas: [], gam3yaTx: [], recurring: [old] })
  assert.deepEqual(c.subscriptions.map((s) => s.id), ['net'])
})

test('forecast: a home bill\'s estimate lands in each month ahead', () => {
  const f = forecast({
    today: '2026-11-06', months: 3, settings, rates: {}, transactions: [], recurring: [],
    homeBills: [tx({ source_type: 'home_bill', bill_kind: 'electricity', bill_month: '2026-10-01', amount: 400 })],
  })
  assert.deepEqual(f.months.map((m) => m.expectedOut), [400, 400, 400])
})

test('monthReport: this month\'s pending expenses hold the estimate, matching To pay; a past month has none', () => {
  const homeBills = [tx({ source_type: 'home_bill', bill_kind: 'electricity', bill_month: '2026-10-01', amount: 400, date: '2026-10-10' })]
  const report = (month: string, extra: Transaction[] = []) => monthReport({
    month, today: '2026-11-07', transactions: [...homeBills, ...extra], recurring: [], categories: [], base: 'EGP', rates: {}, otherLabel: 'Other',
    homeBills: [...homeBills, ...extra],
  })
  assert.equal(report('2026-11').pendingExpenses, 400)
  assert.equal(report('2026-10').pendingExpenses, 0)
  const real = tx({ id: 'n', source_type: 'home_bill', bill_kind: 'electricity', bill_month: '2026-11-01', amount: 450, status: 'planned', date: '2026-11-05' })
  assert.equal(report('2026-11', [real]).pendingExpenses, 450, 'the real bill replaces the estimate')
})

const loanLine = (p: Partial<Transaction>) =>
  tx({ amount: 5000, loan_part: 4166.67, category_id: 'rent', source_type: 'installment_payment', source_id: 'p2', plan_seq: 1, ...p })

test('breakdown: a loan payment shows only its extra cost in its category', () => {
  assert.deepEqual(breakdown([loanLine({})], 'expense', CATS, 'EGP', {}, 'Other').rows, [{ name: 'Rent', amount: 833.33, share: 1 }])
})

test('breakdown: a payment that is all loan adds no row', () => {
  assert.deepEqual(breakdown([loanLine({ amount: 4000 })], 'expense', CATS, 'EGP', {}, 'Other').rows, [])
})

test('yearReport: a loan payment counts only its extra cost in the month and the year', () => {
  const r = yearReport({
    year: 2026, today: '2026-10-20', transactions: [loanLine({})], recurring: [], categories: CATS, base: 'EGP', rates: {}, otherLabel: 'Other',
  })
  assert.equal(r.expenses, 833.33)
  assert.equal(r.months[9]?.expenses, 833.33)
})

const instPlan = (p: Partial<InstallmentPlan>): InstallmentPlan => ({
  id: 'p1', name: 'iPhone 16', kind: 'shop', paid_to: 'valU', monthly_amount: 1250, currency: 'EGP', payments: 12,
  first_date: '2026-03-31', already_paid: 2, down_payment: null, cash_price: null, loan_amount: null, loan_wallet_id: null,
  started_on: '2026-01-15', category_id: null, notes: null, paid_off_on: null, ...p,
})

test('commitments: active installments with their payments left and amount left, in the fixed monthly total', () => {
  const planTx = [
    tx({ id: 'i0', amount: 1250, status: 'completed', source_type: 'installment_payment', source_id: 'p1', plan_seq: 3 }),
    ...[4, 5, 6, 7, 8, 9, 10, 11, 12].map((s) => tx({ id: `i${s}`, amount: 1250, status: 'planned', source_type: 'installment_payment', source_id: 'p1', plan_seq: s })),
    tx({ id: 'j1', amount: 900, status: 'planned', source_type: 'installment_payment', source_id: 'done', plan_seq: 5 }),
  ]
  const c = commitments({
    base: 'EGP', rates: {}, recurring: [rec({ id: 'net' })], gam3yas: [], gam3yaTx: [],
    plans: [instPlan({}), instPlan({ id: 'done', name: 'Paid off', paid_off_on: '2026-05-01' })], planTx,
  })
  assert.deepEqual(c.installments, [{ id: 'p1', name: 'iPhone 16', monthly: 1250, paymentsLeft: 9, left: 11250 }])
  assert.equal(c.installmentsMonthly, 1250)
  assert.equal(c.fixedMonthly, 450 + 1250)
})
