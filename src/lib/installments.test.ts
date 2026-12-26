import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMonths } from './calculations.ts'
import {
  installmentMoves, installmentProblem, installmentsCategoryId, isPlanLine, planFinished, planLink, planStatus, planTotals,
} from './installments.ts'
import type { InstallmentPlan, Transaction } from '../types.ts'

// the phone: 1250 EGP × 12, the next payment on 2026-03-31 after 2 paid before the app
const plan = (p: Partial<InstallmentPlan>): InstallmentPlan => ({
  id: 'p1', name: 'iPhone 16', kind: 'shop', paid_to: 'valU', monthly_amount: 1250, currency: 'EGP', payments: 12,
  first_date: '2026-03-31', already_paid: 2, down_payment: null, cash_price: null, loan_amount: null, loan_wallet_id: null,
  started_on: '2026-01-15', category_id: null, notes: null, paid_off_on: null, ...p,
})
let n = 0
const line = (p: Partial<Transaction>): Transaction => ({
  id: `t${++n}`, type: 'expense', amount: 1250, currency: 'EGP', category_id: null, date: '2026-03-31', description: null,
  payment_method: null, source_type: 'installment_payment', source_id: 'p1', status: 'planned', notes: null, wallet_id: null,
  person_id: null, fee: 0, plan_seq: 3, loan_part: null, ...p,
})
// payments 3..12 of the phone, the first one paid
const phoneLines = () => [
  line({ plan_seq: 3, status: 'completed' }),
  ...[4, 5, 6, 7, 8, 9, 10, 11, 12].map((s) => line({ plan_seq: s, date: addMonths('2026-03-31', s - 3) })),
]
const twelve = () => Array.from({ length: 12 }, (_, i) => line({ plan_seq: i + 1, date: addMonths('2026-01-31', i) }))
const loanPlan = plan({
  id: 'p2', name: 'Car loan', kind: 'bank', paid_to: 'CIB', monthly_amount: 5000, payments: 24, first_date: '2026-02-10',
  already_paid: 0, loan_amount: 100000, loan_wallet_id: 'w1', started_on: '2026-01-20',
})
const twentyFour = () => Array.from({ length: 24 }, (_, i) => line({ source_id: 'p2', amount: 5000, plan_seq: i + 1 }))

test('planStatus: payments made count the ones already paid', () => {
  const s = planStatus(plan({}), phoneLines(), '2026-04-15')
  assert.deepEqual([s.made, s.left, s.amountLeft, s.endMonth, s.finished, s.paidOffEarly], [3, 9, 11250, '2026-12', false, false])
  assert.equal(s.next?.plan_seq, 4)
  assert.equal(s.overdue, false)
})

test('planStatus: only its own lines count', () => {
  const s = planStatus(plan({}), [...phoneLines(), line({ source_id: 'other', plan_seq: 3, status: 'completed' })], '2026-04-15')
  assert.equal(s.made, 3)
})

test('planStatus: the next payment is overdue once its date has passed', () => {
  const s = planStatus(plan({}), phoneLines(), '2026-05-02')
  assert.equal(s.next?.date, '2026-04-30')
  assert.equal(s.overdue, true)
})

test('planStatus: finished when nothing is left unpaid', () => {
  const s = planStatus(plan({ already_paid: 0 }), twelve().map((t) => ({ ...t, status: 'completed' as const })), '2027-02-01')
  assert.deepEqual([s.finished, s.paidOffEarly, s.next, s.left, s.made], [true, false, null, 0, 12])
})

test('planStatus: paid off early ends in the month it was paid off', () => {
  const lines = [line({ plan_seq: 3, status: 'completed' }), line({ plan_seq: 4, status: 'completed', amount: 9000, date: '2026-06-03' })]
  const s = planStatus(plan({ paid_off_on: '2026-06-03' }), lines, '2026-06-10')
  assert.deepEqual([s.finished, s.paidOffEarly, s.endMonth, s.next], [true, true, '2026-06', null])
})

test('planStatus: the extra cost is what is paid above the price', () => {
  assert.equal(planStatus(plan({ already_paid: 0, down_payment: 2000, cash_price: 15500 }), twelve(), '2026-01-01').extraCost, 1500)
  assert.equal(planStatus(loanPlan, twentyFour(), '2026-01-01').extraCost, 20000)
  assert.equal(planStatus(plan({ already_paid: 0 }), twelve(), '2026-01-01').extraCost, null)
  // 2 paid before the app count at the monthly amount: 2 × 1250 + 10 × 1250 = 15000, below a 16000 price → no extra cost
  assert.equal(planStatus(plan({ cash_price: 16000 }), phoneLines().slice(0, 10), '2026-04-15').extraCost, null)
})

test('planFinished: paid off, or no unpaid payment left', () => {
  assert.equal(planFinished(plan({}), phoneLines()), false)
  assert.equal(planFinished(plan({ paid_off_on: '2026-06-03' }), phoneLines()), true)
  assert.equal(planFinished(plan({}), [line({ status: 'completed' })]), true)
})

test('planTotals: active installments only, in the base currency', () => {
  const usd = plan({ id: 'p3', currency: 'USD', monthly_amount: 100 })
  const done = plan({ id: 'p4', paid_off_on: '2026-02-01' })
  const lines = [...phoneLines(), line({ source_id: 'p3', currency: 'USD', amount: 100 }), line({ source_id: 'p4' })]
  assert.deepEqual(planTotals([plan({}), usd, done], lines, 'EGP', { USD: 50 }), { monthly: 6250, left: 16250, missingRates: [] })
  assert.deepEqual(planTotals([usd], lines, 'EGP', {}).missingRates, ['USD'])
})

test('installmentProblem: what the form refuses', () => {
  const ok = { name: 'iPhone 16', kind: 'shop' as const, monthly: 1250, payments: 12, alreadyPaid: 0, paidLines: 0, down: null, price: null }
  assert.equal(installmentProblem(ok), null)
  assert.equal(installmentProblem({ ...ok, name: '  ' }), 'name')
  assert.equal(installmentProblem({ ...ok, monthly: 0 }), 'amount')
  assert.equal(installmentProblem({ ...ok, monthly: Number.NaN }), 'amount')
  assert.equal(installmentProblem({ ...ok, payments: 2.5 }), 'payments')
  assert.equal(installmentProblem({ ...ok, payments: 601 }), 'payments')
  assert.equal(installmentProblem({ ...ok, payments: 0 }), 'payments')
  assert.equal(installmentProblem({ ...ok, alreadyPaid: 12 }), 'alreadyPaid')
  assert.equal(installmentProblem({ ...ok, alreadyPaid: -1 }), 'alreadyPaid')
  assert.equal(installmentProblem({ ...ok, alreadyPaid: 11, paidLines: 2 }), 'belowPaid')
  assert.equal(installmentProblem({ ...ok, alreadyPaid: 11, paidLines: 1 }), null)
  assert.equal(installmentProblem({ ...ok, kind: 'bank' }), 'loanRequired')
  assert.equal(installmentProblem({ ...ok, kind: 'bank', price: 100000 }), null)
  assert.equal(installmentProblem({ ...ok, down: -5 }), 'money')
  assert.equal(installmentProblem({ ...ok, price: 0 }), 'money')
})

test('installmentMoves: loan money put into a wallet raises it, as borrowing does', () => {
  assert.deepEqual(installmentMoves([loanPlan]), [{
    key: 'inst-p2', walletId: 'w1', date: '2026-01-20', amount: 100000, loanId: 'p2', what: 'installmentLoan', person: 'Car loan',
  }])
  assert.deepEqual(installmentMoves([{ ...loanPlan, loan_wallet_id: null }, plan({})]), [])
})

test('installmentsCategoryId: Installments in any case or in Arabic, expenses only', () => {
  assert.equal(installmentsCategoryId([{ id: 'c1', name: ' installments ', type: 'expense' }]), 'c1')
  assert.equal(installmentsCategoryId([{ id: 'c2', name: 'الأقساط', type: 'expense' }]), 'c2')
  assert.equal(installmentsCategoryId([{ id: 'c3', name: 'أقساط', type: 'expense' }]), 'c3')
  assert.equal(installmentsCategoryId([{ id: 'c4', name: 'Installments', type: 'income' }]), null)
  assert.equal(installmentsCategoryId([{ id: 'c5', name: 'Monthly plans', app_name: 'Installments', type: 'expense' }]), 'c5', 'renamed')
})

test('isPlanLine and planLink', () => {
  assert.equal(isPlanLine({ source_type: 'installment_payment' }), true)
  assert.equal(isPlanLine({ source_type: 'installment_down' }), true)
  assert.equal(isPlanLine({ source_type: 'freelance' }), false)
  assert.equal(planLink('p1'), '/money/installments?plan=p1')
})
