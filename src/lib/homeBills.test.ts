import { test } from 'node:test'
import assert from 'node:assert/strict'
import { billDate, billEstimate, billLink, billMonths, billsOf, dateForPaid, isHomeBill, pastBills, readingChange, unpaidBills, type HomeBill } from './homeBills.ts'
import type { Transaction } from '../types.ts'

let n = 0
const bill = (p: Partial<HomeBill>): HomeBill => ({
  id: `b${++n}`, type: 'expense', amount: 100, currency: 'EGP', category_id: null, date: '2026-10-10', description: null,
  payment_method: null, source_type: 'home_bill', source_id: null, status: 'completed', notes: null, wallet_id: null,
  person_id: null, fee: 0, bill_kind: 'electricity', bill_month: '2026-10-01', meter_reading: null, ...p,
})

test('isHomeBill: only a home bill line', () => {
  assert.equal(isHomeBill(bill({})), true)
  assert.equal(isHomeBill({ ...bill({}), source_type: 'manual' } as Transaction), false)
})

test('billLink: opens the bill on the Home Bills tab', () => {
  assert.equal(billLink('abc'), '/money/recurring?type=home&bill=abc')
})

test('billsOf: the bills of a kind in a month, oldest first', () => {
  const a = bill({ bill_month: '2026-10-01' })
  assert.deepEqual(billsOf([a], 'electricity', '2026-10'), [a])
  assert.deepEqual(billsOf([a], 'water', '2026-10'), [])
  assert.deepEqual(billsOf([a], 'electricity', '2026-11'), [])
  const late = bill({ bill_kind: 'internet', date: '2026-10-24' })
  const early = bill({ bill_kind: 'internet', date: '2026-10-04' })
  assert.deepEqual(billsOf([late, a, early], 'internet', '2026-10'), [early, late])
})

test('billEstimate: a month\'s internet payments add up before averaging', () => {
  const net = (amount: number, bill_month: string) => bill({ bill_kind: 'internet', amount, bill_month })
  assert.equal(billEstimate([net(200, '2026-10-01'), net(600, '2026-10-01'), net(400, '2026-10-01'), net(600, '2026-09-01')], 'internet', '2026-11'), 900)
})

test('billEstimate: the average of the 3 newest bills of that kind; the oldest is left out', () => {
  const bills = [
    bill({ amount: 900, bill_month: '2026-07-01' }), bill({ amount: 300, bill_month: '2026-08-01' }),
    bill({ amount: 400, bill_month: '2026-09-01' }), bill({ amount: 500, bill_month: '2026-10-01' }),
  ]
  assert.equal(billEstimate(bills, 'electricity', '2026-11'), 400)
})

test('billEstimate: fewer bills average what there is, rounded to a whole amount', () => {
  const bills = [bill({ amount: 300, bill_month: '2026-09-01' }), bill({ amount: 401, bill_month: '2026-10-01' })]
  assert.equal(billEstimate(bills, 'electricity', '2026-11'), 351)
})

test('billEstimate: no bills, or only another kind, give none', () => {
  assert.equal(billEstimate([], 'electricity', '2026-11'), null)
  assert.equal(billEstimate([bill({ bill_kind: 'water' })], 'electricity', '2026-11'), null)
})

test('billEstimate: none once the month has its bill', () => {
  assert.equal(billEstimate([bill({ bill_month: '2026-10-01' }), bill({ bill_month: '2026-11-01' })], 'electricity', '2026-11'), null)
})

test('billEstimate: amounts arriving as strings still average', () => {
  const bills = [bill({ amount: '500.00' as unknown as number }), bill({ amount: '300.00' as unknown as number, bill_month: '2026-09-01' })]
  assert.equal(billEstimate(bills, 'electricity', '2026-11'), 400)
})

test('unpaidBills: not paid, oldest date first', () => {
  const later = bill({ status: 'planned', date: '2026-10-10' })
  const older = bill({ status: 'planned', date: '2026-09-10' })
  assert.deepEqual(unpaidBills([later, bill({ status: 'completed' }), older]), [older, later])
})

test('pastBills: newest month first, electricity before water in a month, and one kind on its own', () => {
  const gas = bill({ bill_kind: 'gas', bill_month: '2026-09-01' })
  const water = bill({ bill_kind: 'water', bill_month: '2026-10-01' })
  const power = bill({ bill_kind: 'electricity', bill_month: '2026-10-01' })
  assert.deepEqual(pastBills([gas, water, power], null), [power, water, gas])
  assert.deepEqual(pastBills([gas, water, power], 'gas'), [gas])
  const early = bill({ bill_kind: 'internet', date: '2026-10-04' })
  const late = bill({ bill_kind: 'internet', date: '2026-10-24' })
  assert.deepEqual(pastBills([early, late], null), [late, early], 'newest payment first in a month')
})

test('readingChange: since that kind\'s previous reading, skipping bills with none', () => {
  const aug = bill({ bill_month: '2026-08-01', meter_reading: 1000 })
  const sep = bill({ bill_month: '2026-09-01' })
  const oct = bill({ bill_month: '2026-10-01', meter_reading: '1200.00' as unknown as number })
  const water = bill({ bill_kind: 'water', bill_month: '2026-09-01', meter_reading: 5 })
  const all = [aug, sep, oct, water]
  assert.equal(readingChange(oct, all), 200)
  assert.equal(readingChange(aug, all), null, 'no earlier reading')
  assert.equal(readingChange(sep, all), null, 'no reading of its own')
})

test('billDate: today for this month, so a bill just in lands today', () => {
  assert.equal(billDate('2026-11', '2026-11-07'), '2026-11-07')
})

test('billDate: an older month\'s last day, so an old bill never lands today', () => {
  assert.equal(billDate('2026-08', '2026-11-07'), '2026-08-31')
  assert.equal(billDate('2026-02', '2026-11-07'), '2026-02-28')
  assert.equal(billDate('2024-02', '2026-11-07'), '2024-02-29', 'a leap year')
})

test('billMonths: this month first, going back, never a later month', () => {
  assert.deepEqual(billMonths('2026-11', 3), ['2026-11', '2026-10', '2026-09'])
})

test('billMonths: across a year end', () => {
  assert.deepEqual(billMonths('2027-01', 3), ['2027-01', '2026-12', '2026-11'])
})

test('billMonths: a bill older than the list keeps its own month', () => {
  assert.deepEqual(billMonths('2026-11', 2, '2020-05'), ['2026-11', '2026-10', '2020-05'])
  assert.deepEqual(billMonths('2026-11', 2, '2026-10'), ['2026-11', '2026-10'])
})

test('dateForPaid: a waiting bill marked paid in the form is paid today, and switched back keeps the day it came', () => {
  const waiting = { status: 'planned' as const, date: '2026-10-03' }
  assert.equal(dateForPaid(waiting, true, '2026-10-03', '2026-11-07'), '2026-11-07')
  assert.equal(dateForPaid(waiting, false, '2026-11-07', '2026-11-07'), '2026-10-03')
})

test('dateForPaid: a date already typed stays, and a new or paid bill is left alone', () => {
  const waiting = { status: 'planned' as const, date: '2026-10-03' }
  assert.equal(dateForPaid(waiting, true, '2026-11-01', '2026-11-07'), '2026-11-01')
  assert.equal(dateForPaid(null, true, '2026-11-07', '2026-11-07'), '2026-11-07')
  assert.equal(dateForPaid({ status: 'completed', date: '2026-10-03' }, false, '2026-10-03', '2026-11-07'), '2026-10-03')
})
