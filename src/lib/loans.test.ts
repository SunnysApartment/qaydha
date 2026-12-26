import { test } from 'node:test'
import assert from 'node:assert/strict'
import { byPerson, countedMoves, loanHistory, loanMoves, loanProblem, loanStatus, loanTotals, paymentProblem, splitPayment, takeOffs } from './loans.ts'
import type { Loan, LoanPayment } from '../types.ts'

const loan = (p: Partial<Loan> & { id: string }): Loan => ({
  direction: 'lent', person: 'Ahmed', amount: 1000, date: '2026-10-25', due_date: null, wallet_id: 'w1', note: null,
  forgiven_on: null, ...p,
})
const pay = (p: Partial<LoanPayment> & { id: string; loan_id: string }): LoanPayment => ({
  amount: 100, date: '2026-10-28', wallet_id: 'w1', note: null, ...p,
})
const brief = (m: { walletId: string; amount: number; what: string }) => `${m.walletId} ${m.amount} ${m.what}`

test('loanMoves: one payment split over a person\'s loans (saved together) is one wallet move; separate saves stay apart', () => {
  const loans = [loan({ id: 'l1', amount: 500 }), loan({ id: 'l2', amount: 300 }), loan({ id: 'l3', person: 'Sara', amount: 300 })]
  const t1 = '2026-10-28T10:00:00.123+00:00'
  const moves = loanMoves(loans, [
    pay({ id: 'p1', loan_id: 'l1', amount: 500, created_at: t1 }),
    pay({ id: 'p2', loan_id: 'l2', amount: 100, created_at: t1 }),
    pay({ id: 'p3', loan_id: 'l2', amount: 50, created_at: '2026-10-28T11:00:00+00:00' }),
    pay({ id: 'p4', loan_id: 'l3', amount: 20, created_at: t1 }),
  ]).filter((m) => m.what === 'repaidToMe')
  assert.deepEqual(moves.map((m) => `${m.person} ${m.amount}`), ['Ahmed 600', 'Ahmed 50', 'Sara 20'])
})

test('loanMoves signs lent and borrowed money and their repayments', () => {
  const moves = loanMoves(
    [loan({ id: 'l1' }), loan({ id: 'l2', direction: 'borrowed', person: 'Sara', amount: 500 })],
    [pay({ id: 'p1', loan_id: 'l1', amount: 300, wallet_id: 'w2' }), pay({ id: 'p2', loan_id: 'l2', amount: 200 })],
  )
  assert.deepEqual(moves.map(brief).sort(), ['w1 -1000 lent', 'w1 -200 repaidByMe', 'w1 500 borrowed', 'w2 300 repaidToMe'])
  const p1 = moves.find((m) => m.what === 'repaidToMe')!
  assert.equal(p1.loanId, 'l1')
  assert.equal(p1.person, 'Ahmed')
  assert.equal(p1.date, '2026-10-28')
})

test('a loan or repayment with no wallet moves nothing; a repayment of an unknown loan is skipped', () => {
  const moves = loanMoves(
    [loan({ id: 'l1', wallet_id: null })],
    [pay({ id: 'p1', loan_id: 'l1', wallet_id: null }), pay({ id: 'p2', loan_id: 'gone' })],
  )
  assert.deepEqual(moves, [])
})

const today = '2026-10-31'

test('loanStatus: paid, left, closed when fully repaid or forgiven, late when the date passed with money left', () => {
  const l = loan({ id: 'l1', due_date: '2026-10-01' })
  const ps = [pay({ id: 'p1', loan_id: 'l1', amount: 300 }), pay({ id: 'p2', loan_id: 'l1', amount: 200 }), pay({ id: 'x', loan_id: 'other', amount: 999 })]
  assert.deepEqual(loanStatus(l, ps, today), { paid: 500, left: 500, closed: false, forgiven: false, late: true })
  assert.deepEqual(loanStatus({ ...l, forgiven_on: '2026-10-30' }, ps, today), { paid: 500, left: 500, closed: true, forgiven: true, late: false })
  assert.deepEqual(loanStatus(l, [pay({ id: 'p3', loan_id: 'l1', amount: 1000 })], today), { paid: 1000, left: 0, closed: true, forgiven: false, late: false })
  assert.equal(loanStatus(loan({ id: 'l2', due_date: '2026-10-31' }), [], today).late, false)
})

test('loanProblem: the amount must be more than 0 and not below what is already repaid', () => {
  assert.equal(loanProblem({ amount: 0, paidSoFar: 0 }), 'amount')
  assert.equal(loanProblem({ amount: Number.NaN, paidSoFar: 0 }), 'amount')
  assert.equal(loanProblem({ amount: 400, paidSoFar: 500 }), 'belowPaid')
  assert.equal(loanProblem({ amount: 600, paidSoFar: 500 }), null)
})

test('paymentProblem: a repayment is more than 0 and not more than what is left', () => {
  assert.equal(paymentProblem({ amount: 0, left: 500 }), 'amount')
  assert.equal(paymentProblem({ amount: 501, left: 500 }), 'tooMuch')
  assert.equal(paymentProblem({ amount: 500, left: 500 }), null)
})

const people = () => {
  const loans = [
    loan({ id: 'a1', person: 'Ahmed', amount: 1000 }),
    loan({ id: 'a2', person: ' ahmed ', amount: 500 }),
    loan({ id: 's1', person: 'Sara', amount: 200, due_date: '2026-10-10' }),
    loan({ id: 'b1', person: 'Ahmed', amount: 300, direction: 'borrowed' }),
    loan({ id: 'c1', person: 'Omar', amount: 100 }),
  ]
  return { loans, payments: [pay({ id: 'p', loan_id: 'c1', amount: 100 })] }
}

test('byPerson: open loans grouped by direction and name (any case, spaces trimmed), biggest first', () => {
  const { loans, payments } = people()
  const g = byPerson(loans, payments, today)
  assert.deepEqual(g.map((x) => [x.direction, x.person, x.left, x.late, x.loans.length]),
    [['lent', 'Ahmed', 1500, false, 2], ['borrowed', 'Ahmed', 300, false, 1], ['lent', 'Sara', 200, true, 1]])
})

test('byPerson: a person\'s loans oldest first, whatever order they were saved in', () => {
  const loans = ['2026-12-13', '2026-07-16', '2026-12-16', '2026-10-08'].map((date, i) => loan({ id: `l${i}`, date }))
  assert.deepEqual(byPerson(loans, [], today)[0].loans.map((l) => l.date), ['2026-07-16', '2026-10-08', '2026-12-13', '2026-12-16'])
})

test('loanHistory: loans and repayments in one list, oldest first, with what was taken and paid back', () => {
  const loans = [loan({ id: 'b', amount: 8500, date: '2026-12-01' }), loan({ id: 'a', amount: 2700, date: '2026-11-08' })]
  const payments = [
    pay({ id: 'p3', loan_id: 'a', amount: 120, date: '2026-12-05' }),
    pay({ id: 'p1', loan_id: 'a', amount: 800, date: '2026-11-26' }),
    pay({ id: 'p0', loan_id: 'b', amount: 100, date: '2026-12-01' }),
    pay({ id: 'x', loan_id: 'other', amount: 999 }),
  ]
  const h = loanHistory(loans, payments)
  assert.deepEqual(h.rows.map((r) => r.key), ['a', 'p1', 'b', 'p0', 'p3'], 'a loan comes before a repayment on its day')
  assert.deepEqual([h.took, h.paid], [11200, 1020])
})

test('loanTotals: what people owe you, what you owe, and how many are late (open loans only, salary advances left out)', () => {
  const { loans, payments } = people()
  const advance = loan({ id: 'adv', person: 'Acme', amount: 3000, direction: 'borrowed', recurring_item_id: 'acme' })
  assert.deepEqual(loanTotals([...loans, advance], payments, today), { owedToMe: 1700, iOwe: 300, late: 1 })
})

test('loanProblem: the pay-back-by date is not before the loan, and the loan is not dated after its first repayment', () => {
  const ok = { amount: 100, paidSoFar: 0, date: '2026-10-10' }
  assert.equal(loanProblem({ ...ok, dueDate: '2026-10-05' }), 'dueBeforeDate')
  assert.equal(loanProblem({ ...ok, dueDate: '2026-10-10' }), null)
  assert.equal(loanProblem({ ...ok, dueDate: null }), null)
  assert.equal(loanProblem({ ...ok, firstRepayment: '2026-10-09' }), 'afterRepayment')
  assert.equal(loanProblem({ ...ok, firstRepayment: '2026-10-10' }), null)
})

test('paymentProblem: a repayment is not dated before its loan', () => {
  assert.equal(paymentProblem({ amount: 10, left: 100, date: '2026-10-04', loanDate: '2026-10-05' }), 'beforeLoan')
  assert.equal(paymentProblem({ amount: 10, left: 100, date: '2026-10-05', loanDate: '2026-10-05' }), null)
})

test('countedMoves: only moves on a known wallet dated on or after its start (the rest are in its starting amount)', () => {
  const m = (walletId: string, date: string) => ({ key: date, walletId, date, amount: -10, loanId: 'l', what: 'lent' as const, person: 'A' })
  const wallets = [{ id: 'w', opening_date: '2026-10-20' }]
  assert.deepEqual(countedMoves([m('w', '2026-10-19'), m('w', '2026-10-20'), m('gone', '2026-10-25')], wallets).map((x) => x.date), ['2026-10-20'])
})

test('splitPayment: one payment to a person goes to their oldest open loans first', () => {
  const loans = [
    loan({ id: 'a', person: 'Ahmed', direction: 'borrowed', amount: 500, date: '2026-10-05' }),
    loan({ id: 'b', person: 'Ahmed', direction: 'borrowed', amount: 300, date: '2026-11-01' }),
    loan({ id: 'f', person: 'Ahmed', direction: 'borrowed', amount: 50, date: '2026-09-01', forgiven_on: '2026-09-10' }),
  ]
  const at = (amount: number, date = '2026-11-02', payments: LoanPayment[] = []) => splitPayment({ loans, payments, amount, date })
  assert.deepEqual(at(600), { problem: null, portions: [{ loanId: 'a', amount: 500 }, { loanId: 'b', amount: 100 }] })
  assert.deepEqual(at(800).portions, [{ loanId: 'a', amount: 500 }, { loanId: 'b', amount: 300 }])
  assert.deepEqual(at(400, '2026-11-02', [pay({ id: 'p', loan_id: 'a', amount: 200 })]).portions, [{ loanId: 'a', amount: 300 }, { loanId: 'b', amount: 100 }])
  assert.equal(at(801).problem, 'tooMuch')
  assert.equal(at(0).problem, 'amount')
  assert.equal(at(100, '2026-10-01').problem, 'beforeLoan')
  // Dated before the second loan: only the first can take it.
  assert.equal(at(600, '2026-10-20').problem, 'tooMuch')
  assert.deepEqual(at(500, '2026-10-20').portions, [{ loanId: 'a', amount: 500 }])
})

test('takeOffs: what comes off each payday for a salary\'s advances, as pay_recurring splits it', () => {
  const salary = { id: 'acme', amount: 20000 }
  const adv = (p: Partial<Loan> & { id: string }) => loan({ direction: 'borrowed', recurring_item_id: 'acme', ...p })
  // Part of one salary early: all of it at the next payday, nothing after.
  assert.deepEqual(takeOffs(salary, ['2026-12-05', '2027-01-05'], [adv({ id: 'a', amount: 5000, date: '2026-12-01' })], []), [5000, 0])
  // Work lent 9000, 3000 each payday, 1000 of it paid back already: 3000, 3000, then the last 2000.
  const work = adv({ id: 'w', amount: 9000, date: '2026-12-01', take_off: 3000 })
  assert.deepEqual(takeOffs(salary, ['2026-12-05', '2027-01-05', '2027-02-05', '2027-03-05'], [work], [pay({ id: 'p', loan_id: 'w', amount: 1000 })]),
    [3000, 3000, 2000, 0])
  // Each advance gives its share, oldest first; one taken after a payday waits for the next; never more than the salary.
  const early = adv({ id: 'e', amount: 4000, date: '2026-12-10' })
  assert.deepEqual(takeOffs(salary, ['2026-12-05', '2027-01-05'], [early, work], []), [3000, 7000])
  assert.deepEqual(takeOffs({ id: 'acme', amount: 5000 }, ['2027-01-05', '2027-02-05'], [early, work], []), [5000, 5000])
  // A late payday (due 5 Dec, still not in on the 16th): an advance taken on the 10th comes off it when it's received.
  assert.deepEqual(takeOffs(salary, ['2026-12-05'], [early], []), [0], 'received on its own date: taken before the advance')
  assert.deepEqual(takeOffs(salary, ['2026-12-05', '2027-01-05'], [early], [], '2026-12-16'), [4000, 0])
  // A first payday of a part month: never more comes off it than it brings.
  assert.deepEqual(takeOffs({ ...salary, start_date: '2026-12-05', first_amount: 2000 }, ['2026-12-05', '2027-01-05'], [early, work], [], '2026-12-16'),
    [2000, 7000])
  // Forgiven, another salary's, or nothing at all: nothing comes off.
  assert.deepEqual(takeOffs(salary, ['2026-12-05'], [adv({ id: 'f', forgiven_on: '2026-12-02' }), adv({ id: 'o', recurring_item_id: 'other' })], []), [0])
})
