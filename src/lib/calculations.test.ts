import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  billEstimatesThrough, comingIn, dashboardRange, earnedFrom, isLaterMonth, isPastJob, recurringTotals,
  addMonths, buildSchedule, clientBalances, defaultPayout, effectiveTurn, formatDay, formatMonth, gam3yaProgress, gam3yaSchedule,
  installmentsByProject, monthlyCost, payOn, pharmacyDue, safePerDay, scheduleDifference, spentAmount, statusKey, summarize, unpaidOccurrences,
} from './calculations.ts'
import type { Project, RecurringItem, Transaction } from '../types.ts'

const item = (p: Partial<RecurringItem>): RecurringItem => ({
  id: 'r1', kind: 'personal', name: 'Rent', provider: null, plan: null, amount: 8000, currency: 'EGP',
  category_id: null, frequency: 'monthly', interval: 1, start_date: '2026-01-31', next_due_date: '2026-01-31',
  end_date: null, status: 'active', account_identifier: null, notes: null, person_id: null, group_name: null, end_reason: null, type: 'expense', ...p,
})
const tx = (p: Partial<Transaction>): Transaction => ({
  id: 't', type: 'expense', amount: 100, currency: 'EGP', category_id: null, date: '2026-09-10',
  description: 'x', payment_method: null, source_type: 'manual', source_id: null, status: 'completed', notes: null, ...p,
})

test('payOn: a salary\'s first payday can bring a part month; every other date the full amount', () => {
  const s = item({ type: 'income', amount: 15000, start_date: '2026-12-31', next_due_date: '2026-12-31', first_amount: 7258.06 })
  assert.equal(payOn(s, '2026-12-31'), 7258.06)
  assert.equal(payOn(s, '2027-01-31'), 15000)
  assert.equal(payOn({ ...s, first_amount: null }, '2026-12-31'), 15000)
  // received: the schedule moved past its start, so the first amount no longer shows anywhere
  const after = { ...s, next_due_date: '2027-01-31' }
  assert.deepEqual(unpaidOccurrences(after, '2027-02-28').map((d) => payOn(after, d)), [15000, 15000])
  // a stopped salary reads Left or Ended; a bill keeps Cancelled and Expired
  assert.equal(statusKey('income', 'cancelled'), 'job.status.cancelled')
  assert.equal(statusKey('income', 'paused'), 'rstatus.paused')
  assert.equal(statusKey('expense', 'expired'), 'rstatus.expired')
})

test('addMonths clamps month-end without drifting', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28')
  assert.equal(addMonths('2026-01-31', 2), '2026-03-31')
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29')
  assert.equal(addMonths('2026-11-15', 3), '2027-02-15')
})

test('monthlyCost normalizes every cycle', () => {
  assert.equal(monthlyCost({ amount: 500, frequency: 'monthly', interval: 1 }), 500)
  assert.equal(monthlyCost({ amount: 1500, frequency: 'monthly', interval: 3 }), 500)
  assert.equal(monthlyCost({ amount: 3000, frequency: 'monthly', interval: 6 }), 500)
  assert.equal(monthlyCost({ amount: 6000, frequency: 'yearly', interval: 1 }), 500)
  assert.equal(monthlyCost({ amount: 100, frequency: 'weekly', interval: 1 }).toFixed(2), '433.33')
})

test('unpaidOccurrences starts at next_due_date and respects end_date/status', () => {
  const r = item({ next_due_date: '2026-02-28' })
  assert.deepEqual(unpaidOccurrences(r, '2026-04-30'), ['2026-02-28', '2026-03-31', '2026-04-30'])
  assert.deepEqual(unpaidOccurrences({ ...r, end_date: '2026-03-31' }, '2026-12-31'), ['2026-02-28', '2026-03-31'])
  assert.deepEqual(unpaidOccurrences({ ...r, status: 'paused' }, '2026-12-31'), [])
  const w = item({ frequency: 'weekly', start_date: '2026-09-01', next_due_date: '2026-09-15' })
  assert.deepEqual(unpaidOccurrences(w, '2026-09-30'), ['2026-09-15', '2026-09-22', '2026-09-29'])
})

test('summarize separates actual from expected and converts currencies', () => {
  const s = summarize({
    month: '2026-09',
    today: '2026-09-23',
    settings: { base_currency: 'EGP', starting_balance: 10000, starting_balance_date: '2026-09-01' },
    rates: { USD: 50 },
    transactions: [
      tx({ id: 'a', type: 'income', amount: 1000, currency: 'USD' }), // 50,000 actual
      tx({ id: 'b', amount: 2000 }), // actual expense
      tx({ id: 'c', amount: 999, date: '2026-08-20' }), // before starting balance date: ignored for balance, other month
      tx({ id: 'd', type: 'income', amount: 7000, status: 'pending', date: '2026-09-28' }), // to receive
      tx({ id: 'e', amount: 300, status: 'planned', date: '2026-08-01' }), // overdue, still to pay
      tx({ id: 'f', amount: 5, status: 'cancelled' }), // ignored
      tx({ id: 'g', amount: 10, currency: 'SAR' }), // no rate → reported, excluded
    ],
    recurring: [
      item({ id: 'r', amount: 8000, start_date: '2026-01-30', next_due_date: '2026-09-30' }), // due this month
      item({ id: 'w', kind: 'work', amount: 120, currency: 'USD', frequency: 'yearly', start_date: '2026-12-01', next_due_date: '2026-12-01' }),
      item({ id: 'h', kind: 'home', name: 'Shahid', amount: 160, start_date: '2026-12-25', next_due_date: '2026-12-25' }),
    ],
  })
  assert.equal(s.actualIncome, 50000)
  assert.equal(s.actualExpenses, 2000)
  assert.equal(s.net, 48000)
  assert.equal(s.toReceive, 7000)
  assert.equal(s.toPay, 300 + 8000)
  assert.equal(s.recurringPersonal, 8000)
  assert.equal(s.recurringWork, 500) // 120 USD/yr = 10 USD/mo × 50
  assert.equal(s.recurringHome, 160) // a Home bill is its own line, not Personal
  assert.equal(s.balance, 10000 + 50000 - 2000)
  assert.equal(s.expectedEndBalance, 58000 + 7000 - 8300)
  assert.deepEqual(s.missingRates, ['SAR'])
  assert.deepEqual(s.upcoming.map((u) => u.key), ['t-e', 't-d', 'r-r-2026-09-30'])
  assert.equal(s.upcoming[0].overdue, true)
})

test('pharmacyDue: never bought or reminder reached; one-off done once bought', () => {
  assert.equal(pharmacyDue({ purchased: false, next_reminder: null }, '2026-09-23'), true)
  assert.equal(pharmacyDue({ purchased: false, next_reminder: '2026-09-23' }, '2026-09-23'), true)
  assert.equal(pharmacyDue({ purchased: false, next_reminder: '2026-10-10' }, '2026-09-23'), false)
  assert.equal(pharmacyDue({ purchased: true, next_reminder: null }, '2026-09-23'), false)
})

test('buildSchedule: each terms option, rounding, default deadline', () => {
  const labels = { deposit: 'Deposit', final: 'Final', full: 'Full payment' }
  assert.deepEqual(
    buildSchedule({ total: 3000, terms: 'deposit', depositPercent: 50, start: '2026-10-01', deadline: '2026-10-20', labels }),
    [{ label: 'Deposit', amount: 1500, due_date: '2026-10-01' }, { label: 'Final', amount: 1500, due_date: '2026-10-20' }],
  )
  assert.deepEqual(
    buildSchedule({ total: 1000, terms: 'deposit', depositPercent: 33, start: '2026-10-01', deadline: null, labels })
      .map((r) => [r.amount, r.due_date]),
    [[330, '2026-10-01'], [670, '2026-10-31']],
  )
  const odd = buildSchedule({ total: 999.99, terms: 'deposit', depositPercent: 50, start: '2026-10-01', deadline: null, labels })
  assert.equal(odd.reduce((s, r) => s + r.amount, 0).toFixed(2), '999.99')
  assert.deepEqual(
    buildSchedule({ total: 500, terms: 'upfront', depositPercent: 50, start: '2026-10-01', deadline: '2026-11-01', labels }),
    [{ label: 'Full payment', amount: 500, due_date: '2026-10-01' }],
  )
  assert.deepEqual(
    buildSchedule({ total: 500, terms: 'delivery', depositPercent: 50, start: '2026-10-01', deadline: '2026-11-01', labels }),
    [{ label: 'Final', amount: 500, due_date: '2026-11-01' }],
  )
  assert.deepEqual(buildSchedule({ total: 0, terms: 'deposit', depositPercent: 50, start: '2026-10-01', deadline: null, labels }), [])
})

test('scheduleDifference: subtracts received money; empty or junk amounts count as 0', () => {
  assert.equal(scheduleDifference(3000, 1500, [{ amount: '750' }, { amount: '750' }]), 0)
  assert.equal(scheduleDifference(3000, 0, [{ amount: '' }, { amount: '1500.5' }]), 1499.5)
  assert.equal(scheduleDifference(100, 0, [{ amount: 'abc' }]), 100)
  assert.equal(scheduleDifference(0.3, 0, [{ amount: '0.1' }, { amount: 0.2 }]), 0)
  assert.equal(scheduleDifference(1000, 1200, []), -200)
})

test('summarize: installments drive expected income; projects are only counted', () => {
  const inst = (p: Partial<Transaction>): Transaction =>
    tx({ type: 'income', source_type: 'freelance', source_id: 'p1', status: 'planned', ...p })
  const s = summarize({
    month: '2026-10',
    today: '2026-10-10',
    settings: { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-10-01' },
    rates: { SAR: 13 },
    transactions: [
      inst({ id: 'd', amount: 100, currency: 'SAR', date: '2026-10-05', status: 'completed' }), // received deposit
      inst({ id: 'f', amount: 100, currency: 'SAR', date: '2026-10-20' }), // final, this month
      inst({ id: 'o', amount: 500, date: '2026-10-01', source_id: 'p2' }), // overdue
      inst({ id: 'n', amount: 700, date: '2026-12-01', source_id: 'p3' }), // later
    ],
    recurring: [],
    projects: [{ status: 'in_progress' }, { status: 'waiting_payment' }, { status: 'in_progress' }, { status: 'lead' }, { status: 'paid' }],
  })
  assert.equal(s.actualIncome, 1300)
  assert.equal(s.toReceive, 1300 + 500)
  assert.equal(s.activeProjects, 3)
  assert.equal(s.pendingPayments, 1300 + 500 + 700)
  assert.equal(s.overduePayments, 1)
  assert.deepEqual(s.upcoming.map((u) => u.key), ['t-o', 't-f'])
})

test('clientBalances + installmentsByProject: per-client totals, no-client and missing-rate cases', () => {
  const inst = (p: Partial<Transaction>): Transaction => tx({ type: 'income', source_type: 'salla', status: 'planned', ...p })
  const txns = [
    inst({ id: 'a', source_id: 'p1', amount: 1000, status: 'completed', date: '2026-09-01' }),
    inst({ id: 'b', source_id: 'p1', amount: 1000, date: '2026-10-01' }), // overdue
    inst({ id: 'c', source_id: 'p2', amount: 10, currency: 'SAR', date: '2026-10-20' }), // 130 EGP
    inst({ id: 'd', source_id: 'p2', amount: 50, status: 'cancelled' }),
    inst({ id: 'e', source_id: 'p3', amount: 5, currency: 'USD', date: '2026-10-20' }), // no USD rate
    inst({ id: 'f', source_id: 'p4', amount: 999 }), // project without client
    tx({ id: 'g', source_id: 'p1', amount: 77 }), // an expense: not an installment
  ]
  const { byClient, missingRates } = clientBalances({
    projects: [{ id: 'p1', client_id: 'c1' }, { id: 'p2', client_id: 'c1' }, { id: 'p3', client_id: 'c2' }, { id: 'p4', client_id: null }],
    transactions: txns,
    base: 'EGP',
    rates: { SAR: 13 },
    today: '2026-10-10',
  })
  assert.deepEqual(byClient.c1, { received: 1000, expected: 1130, overdue: 1000, nextDue: '2026-10-01' })
  assert.equal(byClient.c2, undefined)
  assert.deepEqual(missingRates, ['USD'])

  const grouped = installmentsByProject(txns)
  assert.deepEqual(Object.keys(grouped).sort(), ['p1', 'p2', 'p3', 'p4'])
  assert.deepEqual(grouped.p1.map((t) => t.id), ['a', 'b'])
})

test('gam3yaSchedule: month-end dates, turn skipped when deducted, defaults from today', () => {
  const g = { start_date: '2026-01-31', number_of_months: 4, receiving_month: 2, pays_in_turn: true }
  const s = gam3yaSchedule(g, '2026-03-15')
  assert.deepEqual(s.months.map((m) => m.due_date), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
  assert.deepEqual(s.contributions.map((m) => m.month), [1, 2, 3, 4])
  assert.equal(s.payout_date, '2026-02-28')
  assert.equal(s.dueBefore, 2) // Jan 31 and Feb 28 are before Mar 15
  assert.equal(s.payoutPast, true)

  const d = gam3yaSchedule({ ...g, pays_in_turn: false }, '2026-01-01')
  assert.deepEqual(d.contributions.map((m) => m.month), [1, 3, 4])
  assert.equal(d.dueBefore, 0)
  assert.equal(d.payoutPast, false)
})

test('gam3yaSchedule: half-typed form values give an empty or capped schedule, never bad dates', () => {
  const g = { start_date: '2026-01-15', number_of_months: 4, receiving_month: 2, pays_in_turn: true }
  assert.equal(gam3yaSchedule({ ...g, start_date: '' }, '2026-01-01').months.length, 0)
  assert.equal(gam3yaSchedule({ ...g, number_of_months: NaN }, '2026-01-01').months.length, 0)
  assert.equal(gam3yaSchedule({ ...g, number_of_months: 2.5 }, '2026-01-01').months.length, 0)
  assert.equal(gam3yaSchedule({ ...g, number_of_months: 100 }, '2026-01-01').months.length, 60)
  const far = gam3yaSchedule({ ...g, receiving_month: 9 }, '2026-01-01')
  assert.equal(far.payout_date, null)
  assert.equal(far.payoutPast, false)
})

test('defaultPayout: the full pot, or minus your share when it is deducted', () => {
  assert.equal(defaultPayout(5000, 10, true), 50000)
  assert.equal(defaultPayout(5000, 10, false), 45000)
  assert.equal(defaultPayout(333.33, 3, true), 999.99)
})

test('gam3yaProgress: paid count and amount, earliest unpaid, payout received early at a different amount', () => {
  const g = { id: 'g1', number_of_months: 4, pays_in_turn: true }
  const rows = [
    tx({ id: 'c1', source_type: 'gam3ya', source_id: 'g1', type: 'expense', amount: 1000, date: '2026-01-31', status: 'completed' }),
    tx({ id: 'c3', source_type: 'gam3ya', source_id: 'g1', type: 'expense', amount: 1000, date: '2026-03-31', status: 'planned' }),
    tx({ id: 'c2', source_type: 'gam3ya', source_id: 'g1', type: 'expense', amount: 1000, date: '2026-02-28', status: 'planned' }),
    tx({ id: 'p', source_type: 'gam3ya', source_id: 'g1', type: 'income', amount: 3800, date: '2026-02-10', status: 'completed' }),
    tx({ id: 'other', source_type: 'gam3ya', source_id: 'g2', type: 'expense', amount: 7, status: 'completed' }),
  ]
  const p = gam3yaProgress(g, rows, '2026-03-01')
  assert.equal(p.paid, 1)
  assert.equal(p.total, 4)
  assert.equal(p.paidIn, 1000)
  assert.equal(p.next?.id, 'c2') // earliest unpaid, not the first in the list
  assert.equal(p.overdue, true) // Feb 28 is before Mar 1
  assert.equal(p.received, true) // turn came before the last month
  assert.equal(p.payout?.amount, 3800) // what was actually received, not the expected amount
  assert.equal(gam3yaProgress({ ...g, pays_in_turn: false }, rows, '2026-03-01').total, 3)

  const none = gam3yaProgress(g, [], '2026-03-01')
  assert.equal(none.next, null)
  assert.equal(none.payout, null)
  assert.equal(none.received, false)
  assert.equal(none.overdue, false)
})

test('formatMonth: short month and year in the UI language', () => {
  assert.equal(formatMonth('2027-03-05', 'en'), 'Mar 2027')
  assert.notEqual(formatMonth('2027-03-05', 'ar'), 'Mar 2027')
})

test('formatDay: day and month in today\'s year, the year too otherwise, in the UI language', () => {
  assert.equal(formatDay('2026-10-22', 'en', '2026-10-23'), '22 Oct')
  assert.equal(formatDay('2025-10-22', 'en', '2026-10-23'), '22 Oct 2025')
  assert.equal(formatDay('2026-10-22', 'ar', '2026-10-23'), '٢٢ أكتوبر')
  assert.equal(formatDay('2025-10-22', 'ar', '2026-10-23'), '٢٢ أكتوبر ٢٠٢٥')
})

test('formatDay: the year boundary decides the year; a timestamp counts by its day; junk is empty', () => {
  assert.equal(formatDay('2025-12-31', 'en', '2026-01-02'), '31 Dec 2025')
  assert.equal(formatDay('2027-01-01', 'en', '2026-12-31'), '1 Jan 2027')
  assert.equal(formatDay('2026-01-01', 'en', '2026-12-31'), '1 Jan')
  assert.equal(formatDay('2026-10-22T10:00:00.000Z', 'en', '2026-10-23'), '22 Oct')
  assert.equal(formatDay('', 'en', '2026-10-23'), '')
})

test('half-typed start-date years (Chrome sends 0002, 0202, 20261 while typing) never throw', () => {
  for (const start_date of ['0002-03-05', '0202-03-05', '20261-03-05']) {
    const s = gam3yaSchedule({ start_date, number_of_months: 3, receiving_month: 2, pays_in_turn: true }, '2026-10-03')
    assert.doesNotThrow(() => s.months.map((m) => formatMonth(m.due_date, 'en')))
  }
  assert.equal(addMonths('0202-03-05', 1), '0202-04-05')
  assert.equal(formatMonth('20261-03-05', 'en'), '')
})

test('effectiveTurn: capped at the last month, but kept while the month count is retyped', () => {
  assert.equal(effectiveTurn(8, 1), 1) // "1" on the way to "12"
  assert.equal(effectiveTurn(8, 12), 8) // back to the chosen turn
  assert.equal(effectiveTurn(8, 5), 5)
  assert.equal(effectiveTurn(8, NaN), 8)
  assert.equal(effectiveTurn(8, 100), 8)
})

test('dashboardRange: the fetched range stays the same on every day of the month (saved offline copies keep matching)', () => {
  const first = dashboardRange('2026-10', '2026-10-01', '2026-09-23')
  const last = dashboardRange('2026-10', '2026-10-31', '2026-09-23')
  assert.deepEqual([first.from, first.fetchUntil], [last.from, last.fetchUntil])
})

test('dashboardRange: until covers the next 30 days and the viewed month, and the fetch covers until', () => {
  const oct = dashboardRange('2026-10', '2026-10-31', '2026-09-23')
  assert.equal(oct.until, '2026-11-30')
  assert.equal(oct.from, '2026-09-23')
  assert.ok(oct.fetchUntil >= oct.until)
  const jan = dashboardRange('2027-01', '2027-01-31', '2026-09-23')
  assert.equal(jan.until, '2027-03-02')
  assert.ok(jan.fetchUntil >= jan.until)
  const past = dashboardRange('2026-01', '2026-10-21', '2026-09-23')
  assert.ok(past.fetchUntil >= past.until)
  assert.equal(past.from, '2026-01-01')
})

test('summarize: with wallets, the balance is the wallets total (missing rates included); without, the starting-balance rule', () => {
  const settings = { base_currency: 'EGP', starting_balance: 1000, starting_balance_date: '2026-09-01' } as const
  const transactions = [tx({ id: 'in', type: 'income', amount: 300, date: '2026-09-05' })]
  const args = { month: '2026-10', today: '2026-10-23', settings, rates: {}, transactions, recurring: [] }

  assert.equal(summarize(args).balance, 1300)
  assert.equal(summarize({ ...args, wallets: undefined }).balance, 1300)

  const withWallets = summarize({ ...args, wallets: { total: 777.5, missingRates: ['USD'] } })
  assert.equal(withWallets.balance, 777.5)
  assert.equal(withWallets.expectedEndBalance, 777.5 + withWallets.toReceive - withWallets.toPay)
  assert.deepEqual(withWallets.missingRates, ['USD'])
})

test('summarize: with wallets, a payment marked completed but dated later this month still comes off the month-end balance', () => {
  const settings = { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-01-01' } as const
  const transactions = [
    tx({ id: 'rent', amount: 5000, date: '2026-10-25' }), // completed, dated after today: not in the wallets yet
    tx({ id: 'bonus', type: 'income', amount: 700, date: '2026-10-28' }),
    tx({ id: 'past', amount: 100, date: '2026-10-10' }), // already in the wallets total
    tx({ id: 'nov', amount: 999, date: '2026-11-03' }), // after this month
  ]
  const s = summarize({ month: '2026-10', today: '2026-10-15', settings, rates: {}, transactions, recurring: [], wallets: { total: 10000, missingRates: [] } })
  assert.equal(s.balance, 10000)
  assert.equal(s.expectedEndBalance, 10000 - 5000 + 700)
})

test('summarize: with wallets, loan moves dated later this month come into the month-end balance (earlier ones are in the total)', () => {
  const settings = { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-01-01' } as const
  const moves = [{ date: '2026-10-25', amount: -200 }, { date: '2026-10-20', amount: 50 }, { date: '2026-11-03', amount: -999 }]
  const s = summarize({
    month: '2026-10', today: '2026-10-23', settings, rates: {}, transactions: [], recurring: [],
    wallets: { total: 1000, missingRates: [], moves },
  })
  assert.equal(s.balance, 1000)
  assert.equal(s.expectedEndBalance, 800)
})

test('safePerDay: the month-end balance without late income (still unpaid from before today) or money set aside in goals, over the days left (today included)', () => {
  // 3,000 expected at the end, 1,000 of it late, 500 in goals: 1,500 free over 2–30 Nov (29 days)
  assert.equal(safePerDay({ expectedEnd: 3000, lateIncome: 1000, setAside: 500, today: '2026-11-02', monthEnd: '2026-11-30' }), 51)
  assert.equal(safePerDay({ expectedEnd: 300, lateIncome: 0, setAside: 0, today: '2026-11-30', monthEnd: '2026-11-30' }), 300, 'the last day: all of it')
  assert.equal(safePerDay({ expectedEnd: 900, lateIncome: 1000, setAside: 0, today: '2026-11-02', monthEnd: '2026-11-30' }), null, 'nothing free without the late money')
  assert.equal(safePerDay({ expectedEnd: 10, lateIncome: 0, setAside: 0, today: '2026-11-02', monthEnd: '2026-11-30' }), null, 'less than 1 a day')
})

test('summarize: lateIncome is income still to come that was due before today; income due later this month is not late', () => {
  const s = summarize({
    month: '2026-11', today: '2026-11-02',
    settings: { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-11-01' },
    rates: {}, recurring: [],
    transactions: [
      tx({ id: 'late', type: 'income', amount: 5000, status: 'pending', date: '2026-10-31' }),
      tx({ id: 'salary', type: 'income', amount: 20000, status: 'planned', date: '2026-11-05' }),
      tx({ id: 'today', type: 'income', amount: 100, status: 'pending', date: '2026-11-02' }),
    ],
  })
  assert.equal(s.toReceive, 25100)
  assert.equal(s.lateIncome, 5000)
})

test('summarize: an item of a bill group shows in Upcoming as "Group · item"', () => {
  const s = summarize({
    month: '2026-09',
    today: '2026-09-23',
    settings: { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-09-01' },
    rates: {},
    transactions: [],
    recurring: [item({ id: 'mb', name: 'domain2', group_name: 'SpaceMail', start_date: '2026-01-30', next_due_date: '2026-09-30' })],
  })
  assert.equal(s.upcoming.find((u) => u.sourceId === 'mb')!.name, 'SpaceMail · domain2')
})

const sept = (recurring: RecurringItem[], transactions: Transaction[] = []) => summarize({
  month: '2026-09', today: '2026-09-23',
  settings: { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-09-01' },
  rates: {}, transactions, recurring,
})

test('summarize: a recurring salary is money to come, never a bill', () => {
  const s = sept([item({ id: 'sal', type: 'income', amount: 6000, start_date: '2026-01-25', next_due_date: '2026-09-25' })])
  assert.equal(s.toReceive, 6000)
  assert.equal(s.toPay, 0)
  assert.equal(s.recurringPersonal, 0)
  assert.equal(s.recurringWork, 0)
  const u = s.upcoming.find((x) => x.sourceId === 'sal')!
  assert.deepEqual([u.type, u.amount], ['income', 6000])
})

test('summarize: a late salary counts as late income', () => {
  const s = sept([item({ type: 'income', amount: 6000, start_date: '2026-01-20', next_due_date: '2026-09-20' })])
  assert.equal(s.lateIncome, 6000)
  assert.equal(s.toReceive, 6000, 'still to receive too')
})

test('summarize: a received salary is counted once (the income line), not again as still to come', () => {
  const s = sept([item({ id: 'sal', type: 'income', amount: 6000, start_date: '2026-01-25', next_due_date: '2026-10-25' })],
    [tx({ id: 'got', type: 'income', amount: 6000, date: '2026-09-22', source_type: 'recurring', source_id: 'sal' })])
  assert.equal(s.toReceive, 0)
  assert.equal(s.actualIncome, 6000)
})

test('summarize: a salary advance comes off its payday: only the rest is still to come', () => {
  const acme = item({ id: 'g', type: 'income', amount: 20000, start_date: '2026-01-25', next_due_date: '2026-09-25' })
  const s = summarize({
    month: '2026-09', today: '2026-09-23', settings: { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-09-01' },
    rates: {}, transactions: [], recurring: [acme, item({ id: 'bill', amount: 100, next_due_date: '2026-09-28' })],
    upcomingDays: 40, takeOff: (r, dates) => dates.map((_, i) => (r.id === 'g' && i === 0 ? 5000 : 0)),
  })
  assert.equal(s.toReceive, 15000)
  assert.equal(s.toPay, 100, 'bills are not asked')
  assert.deepEqual(s.upcoming.filter((u) => u.sourceId === 'g').map((u) => u.amount), [15000, 20000], 'the next payday after is in full')
})

test('recurringTotals: bills and income per month, each on its own', () => {
  const items = [item({ amount: 100 }), item({ id: 'sal', type: 'income', amount: 6000 })]
  assert.equal(recurringTotals(items, 'expense', 'EGP', {}), 100)
  assert.equal(recurringTotals(items, 'income', 'EGP', {}), 6000)
})

test('recurringTotals: a copy saved before recurring income (no type) is a bill', () => {
  const old = { ...item({ amount: 100 }), type: undefined } as unknown as RecurringItem
  assert.equal(recurringTotals([old], 'expense', 'EGP', {}), 100)
  assert.equal(recurringTotals([old], 'income', 'EGP', {}), 0)
})

test('comingIn: active income due by the end of the month, by date', () => {
  const a = item({ id: 'a', type: 'income', next_due_date: '2026-11-05' })
  const b = item({ id: 'b', type: 'income', next_due_date: '2026-12-05' })
  const c = item({ id: 'c', type: 'income', next_due_date: '2026-11-01', status: 'paused' })
  const d = item({ id: 'd', next_due_date: '2026-11-02' })
  assert.deepEqual(comingIn([b, a, c, d], '2026-11-30').map((r) => r.id), ['a'])
})

test('isLaterMonth: a date in a month after today\'s (a salary received early), not later this month', () => {
  assert.equal(isLaterMonth('2026-12-03', '2026-11-04'), true)
  assert.equal(isLaterMonth('2027-01-03', '2026-12-31'), true, 'into the next year')
  assert.equal(isLaterMonth('2026-11-30', '2026-11-04'), false, 'later this month is this month\'s')
  assert.equal(isLaterMonth('2026-10-03', '2026-11-04'), false, 'a late one')
})

const bill = (p: Partial<Transaction>): Transaction => tx({
  source_type: 'home_bill', bill_kind: 'electricity', bill_month: '2026-10-01', amount: 400, date: '2026-10-10', ...p,
})
const nov = (transactions: Transaction[], homeBills?: Transaction[], month = '2026-11') => summarize({
  month, today: '2026-11-06', settings: { base_currency: 'EGP', starting_balance: 0, starting_balance_date: '2026-01-01' },
  rates: {}, transactions, recurring: [], homeBills,
})

test('billEstimatesThrough: each month ahead, nothing for an empty range', () => {
  const bills = [{ bill_kind: 'electricity', bill_month: '2026-10-01', amount: 400 }] as Parameters<typeof billEstimatesThrough>[0]
  assert.equal(billEstimatesThrough(bills, '2026-11', '2026-11'), 400)
  assert.equal(billEstimatesThrough(bills, '2026-11', '2027-01'), 1200)
  assert.equal(billEstimatesThrough(bills, '2026-11', '2026-10'), 0)
})

test('summarize: until a home bill comes, its estimate is held back in To pay and Expected at month end', () => {
  const past = bill({})
  const s = nov([past], [past])
  assert.equal(s.toPay, 400)
  assert.equal(s.homeEstimate, 400)
  assert.equal(s.expectedEndBalance, nov([past]).expectedEndBalance - 400)
})

test('summarize: an unpaid bill replaces the estimate, it is not added to it', () => {
  const past = bill({})
  const now = bill({ id: 'n', amount: 450, status: 'planned', bill_month: '2026-11-01', date: '2026-11-04' })
  const s = nov([past, now], [past, now])
  assert.equal(s.toPay, 450)
  assert.equal(s.homeEstimate, 0)
})

test('summarize: a paid bill ends the estimate too', () => {
  const past = bill({})
  const now = bill({ id: 'n', amount: 450, bill_month: '2026-11-01', date: '2026-11-04' })
  const s = nov([past, now], [past, now])
  assert.equal(s.toPay, 0)
  assert.equal(s.homeEstimate, 0)
})

test('summarize: an old unpaid bill still counts, and a past month gets no estimate of its own', () => {
  const old = bill({ amount: 300, status: 'planned', bill_month: '2026-09-01', date: '2026-09-10' })
  assert.equal(nov([old], [old]).toPay, 600, '300 owed plus a 300 estimate for November')
  assert.equal(nov([old], [old], '2026-10').homeEstimate, 0)
})

test('summarize: no home bills, no estimate', () => {
  assert.equal(nov([]).homeEstimate, 0)
  assert.equal(nov([]).toPay, 0)
})

test('summarize: the estimate is not an upcoming entry', () => {
  const past = bill({})
  assert.deepEqual(nov([past], [past]).upcoming, [])
})

test('spentAmount: a loan payment spends only what is above its loan share', () => {
  assert.equal(spentAmount({ amount: 5000, loan_part: 4166.67 }), 833.33)
  assert.equal(spentAmount({ amount: 3000, loan_part: 4166.67 }), 0)
  assert.equal(spentAmount({ amount: 90, loan_part: null }), 90)
  assert.equal(spentAmount({ amount: 90 }), 90)
})

test('summarize: a loan payment counts in full in the balance, only its extra cost in Expenses', () => {
  const s = summarize({
    month: '2026-09', today: '2026-09-23',
    settings: { base_currency: 'EGP', starting_balance: 10000, starting_balance_date: '2026-09-01' }, rates: {},
    transactions: [tx({ amount: 5000, loan_part: 4166.67, source_type: 'installment_payment', source_id: 'p2', plan_seq: 1 })],
    recurring: [],
  })
  assert.equal(s.actualExpenses, 833.33)
  assert.equal(s.balance, 5000)
})

test('summarize: an unpaid loan payment counts in full in To pay', () => {
  const s = summarize({
    month: '2026-09', today: '2026-09-23',
    settings: { base_currency: 'EGP', starting_balance: 10000, starting_balance_date: '2026-09-01' }, rates: {},
    transactions: [tx({ amount: 5000, loan_part: 4166.67, status: 'planned', date: '2026-09-28', source_type: 'installment_payment', source_id: 'p2', plan_seq: 2 })],
    recurring: [],
  })
  assert.equal(s.toPay, 5000)
})

test('a job left: only stopped income is a past job, and its received lines give the total and first payday', () => {
  assert.equal(isPastJob(item({ type: 'income', status: 'cancelled' })), true)
  assert.equal(isPastJob(item({ type: 'income', status: 'expired' })), true)
  assert.equal(isPastJob(item({ type: 'income', status: 'paused' })), false)
  assert.equal(isPastJob(item({ type: 'expense', status: 'cancelled' })), false)
  const lines = [
    tx({ type: 'income', amount: 3000, date: '2026-12-01', source_type: 'recurring', source_id: 'oldjob' }),
    tx({ type: 'income', amount: 6000, date: '2026-11-03', source_type: 'recurring', source_id: 'oldjob' }),
    tx({ type: 'income', amount: 6000, date: '2027-01-03', source_type: 'recurring', source_id: 'oldjob', status: 'planned' }),
    tx({ type: 'income', amount: 500, date: '2026-10-01', source_type: 'manual', source_id: null }),
    tx({ type: 'income', amount: 700, date: '2026-10-01', source_type: 'recurring', source_id: 'other' }),
  ]
  assert.deepEqual(earnedFrom('oldjob', lines), { total: 9000, from: '2026-11-03' })
  assert.equal(earnedFrom('none', lines), null)
})
