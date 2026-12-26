import { test } from 'node:test'
import assert from 'node:assert/strict'
import { birthdayIn, nextBirthday, personForSave, personTotals, rowPerson, unlistedPerson } from './family.ts'
import type { Transaction } from '../types.ts'

const tx = (p: Partial<Transaction>): Transaction => ({
  id: 't', type: 'expense', amount: 100, currency: 'EGP', category_id: null, date: '2026-10-03',
  description: 'x', payment_method: null, source_type: 'manual', source_id: null, status: 'completed', notes: null,
  wallet_id: null, person_id: 'layla', ...p,
})

test('nextBirthday: today is 0 days; tomorrow is 1', () => {
  assert.deepEqual(nextBirthday('1990-10-23', '2026-10-23'), { date: '2026-10-23', days: 0 })
  assert.deepEqual(nextBirthday('1990-10-24', '2026-10-23'), { date: '2026-10-24', days: 1 })
})

test('nextBirthday: a birthday already passed this year is next year', () => {
  assert.deepEqual(nextBirthday('1990-03-05', '2026-10-23'), { date: '2027-03-05', days: 133 })
  assert.deepEqual(nextBirthday('1990-12-31', '2026-10-23'), { date: '2026-12-31', days: 69 })
})

test('nextBirthday: 29 February falls on 28 February in non-leap years, 29 in leap years', () => {
  assert.equal(birthdayIn('2000-02-29', 2027), '2027-02-28')
  assert.equal(birthdayIn('2000-02-29', 2028), '2028-02-29')
  assert.deepEqual(nextBirthday('2000-02-29', '2026-10-23'), { date: '2027-02-28', days: 128 })
  assert.deepEqual(nextBirthday('2000-02-29', '2027-02-28'), { date: '2027-02-28', days: 0 })
  assert.deepEqual(nextBirthday('2000-02-29', '2027-12-01'), { date: '2028-02-29', days: 90 })
})

test('personTotals: completed only, this person only, converted, fees count, month and year', () => {
  const totals = personTotals({
    month: '2026-10', personId: 'layla', base: 'EGP', rates: { USD: 50 },
    transactions: [
      tx({ id: 'dress', amount: 1000, date: '2026-10-03' }), // 1000 EGP spent this month
      tx({ id: 'usd', amount: 20, currency: 'USD', date: '2026-10-10' }), // 1000 EGP at 50
      tx({ id: 'fee', amount: 15, date: '2026-10-03', source_type: 'fee', source_id: 'dress' }), // fees count
      tx({ id: 'planned', amount: 500, date: '2026-10-12', status: 'planned' }), // not yet spent
      tx({ id: 'gone', amount: 700, date: '2026-10-13', status: 'cancelled' }),
      tx({ id: 'other', amount: 900, date: '2026-10-04', person_id: 'someone' }),
      tx({ id: 'nobody', amount: 90, date: '2026-10-05', person_id: null }),
      tx({ id: 'march', amount: 200, date: '2026-03-01' }), // this year, not this month
      tx({ id: 'last-year', amount: 999, date: '2025-12-31' }), // not this year
      tx({ id: 'gift', type: 'income', amount: 300, date: '2026-10-05' }), // received this month
      tx({ id: 'jan', type: 'income', amount: 100, date: '2026-01-15' }), // received this year
      tx({ id: 'usd-gift', type: 'income', amount: 10, currency: 'USD', date: '2026-10-06', status: 'pending' }),
      tx({ id: 'no-rate', amount: 5, currency: 'EUR', date: '2026-10-07' }), // no rate: left out
    ],
  })
  assert.deepEqual(totals, { monthSpent: 2015, monthReceived: 300, yearSpent: 2215, yearReceived: 400 })
})

test('personTotals: the loan part of an installment isn\'t spending', () => {
  const totals = personTotals({ month: '2026-10', personId: 'layla', base: 'EGP', rates: {}, transactions: [tx({ amount: 1000, loan_part: 800 })] })
  assert.equal(totals.monthSpent, 200)
})

test('personForSave: no select shown keeps the row\'s person', () => {
  assert.equal(personForSave(undefined, 'p1'), 'p1')
  assert.equal(personForSave(undefined, null), null)
})

test('personForSave: "Me" clears it, a person sets it', () => {
  assert.equal(personForSave('', 'p1'), null)
  assert.equal(personForSave('p2', null), 'p2')
})

test('rowPerson: a new row opened from a person\'s page is for them even before the people list loads', () => {
  assert.equal(personForSave(undefined, rowPerson(null, 'layla')), 'layla')
  assert.equal(rowPerson(null, null), null)
  assert.equal(rowPerson({ person_id: 'p1' }, 'layla'), 'p1') // an existing row keeps its own
})

test('unlistedPerson: a row for someone missing from this page\'s people list keeps them as a choice', () => {
  const people = [{ id: 'p1' }, { id: 'p2' }]
  assert.equal(unlistedPerson(people, 'p9'), 'p9') // added on another device after this page loaded
  assert.equal(unlistedPerson(people, 'p1'), null)
  assert.equal(unlistedPerson(people, null), null)
  assert.equal(unlistedPerson(people, undefined), null)
})
