import { test } from 'node:test'
import assert from 'node:assert/strict'
import { billTitle, groupNames, groupPayload, groupRows, joinCurrencyProblem, joinKindProblem, payTogether, sharedOf } from './recurringGroups.ts'
import type { RecurringItem } from '../types.ts'

let n = 0
const bill = (over: Partial<RecurringItem>): RecurringItem => ({
  id: `r${++n}`, kind: 'work', name: 'Bill', provider: null, plan: null, amount: 1, currency: 'USD', category_id: null,
  frequency: 'monthly', interval: 1, start_date: '2026-10-01', next_due_date: '2026-11-30', end_date: null,
  status: 'active', account_identifier: null, notes: null, person_id: null, group_name: null, end_reason: null, type: 'expense', ...over,
})

test('billTitle: "Group · item", just the name when it is the group\'s own name or there is no group', () => {
  assert.equal(billTitle({ name: 'domain2', group_name: 'SpaceMail' }), 'SpaceMail · domain2')
  assert.equal(billTitle({ name: 'SpaceMail', group_name: 'SpaceMail' }), 'SpaceMail')
  assert.equal(billTitle({ name: 'SpaceMail', group_name: 'spacemail ' }), 'SpaceMail')
  assert.equal(billTitle({ name: 'Gym', group_name: null }), 'Gym')
})

test('groupRows: a group is one row where its first item was, next = the earliest active due date', () => {
  const gym = bill({ name: 'Gym' })
  const a = bill({ name: 'Mail-A', group_name: 'SpaceMail', next_due_date: '2026-11-19' })
  const b = bill({ name: 'Mail-B', group_name: 'SpaceMail', next_due_date: '2026-11-05' })
  const vps = bill({ name: 'VPS' })
  const rows = groupRows([gym, a, b, vps])
  assert.deepEqual(rows.map((r) => r.kind), ['bill', 'group', 'bill'])
  const g = rows[1]
  assert.ok(g.kind === 'group')
  assert.equal(g.items.length, 2)
  assert.equal(g.next, b)
})

test('groupRows: a group with no active item has no next', () => {
  const rows = groupRows([bill({ group_name: 'G', status: 'paused' }), bill({ group_name: 'G', status: 'cancelled' })])
  assert.ok(rows[0].kind === 'group')
  assert.equal(rows[0].next, null)
})

test('groupRows: groups are by their exact name ("Spacemail" and "SpaceMail" stay two)', () => {
  assert.equal(groupRows([bill({ group_name: 'Spacemail' }), bill({ group_name: 'SpaceMail' })]).length, 2)
})

test('groupRows: after a Personal/Work filter, a group keeps all the items it was given', () => {
  const rows = groupRows([bill({ group_name: 'G' }), bill({ group_name: 'G' }), bill({ group_name: 'G' })])
  assert.equal(rows.length, 1)
  assert.ok(rows[0].kind === 'group')
  assert.equal(rows[0].items.length, 3)
})

test('sharedOf: exactly the six fields a group\'s items share', () => {
  const r = bill({ group_name: 'G', kind: 'personal', provider: 'P', category_id: 'c', currency: 'EUR', person_id: 'p' })
  assert.deepEqual(sharedOf(r), { group_name: 'G', kind: 'personal', provider: 'P', category_id: 'c', currency: 'EUR', person_id: 'p' })
})

test('groupNames: the distinct group names, sorted', () => {
  assert.deepEqual(groupNames([bill({ group_name: 'Zoho' }), bill({}), bill({ group_name: 'SpaceMail' }), bill({ group_name: 'Zoho' })], 'expense'),
    ['SpaceMail', 'Zoho'])
})

test('groupNames: only groups of the given kind, so a salary form offers only salary groups', () => {
  const items = [bill({ group_name: 'Zoho' }), bill({ type: 'income', group_name: 'Acme' })]
  assert.deepEqual(groupNames(items, 'income'), ['Acme'])
  assert.deepEqual(groupNames(items, 'expense'), ['Zoho'])
})

test('groupPayload: a new or moved item takes the group\'s shared fields from one of its items, under the group\'s name', () => {
  const first = bill({ group_name: 'SpaceMail', kind: 'work', provider: 'SpaceShip', currency: 'USD', category_id: 'c', person_id: null })
  assert.deepEqual(groupPayload('SpaceMail', first),
    { group_name: 'SpaceMail', kind: 'work', provider: 'SpaceShip', category_id: 'c', currency: 'USD', person_id: null })
  assert.equal(groupPayload('Mail', bill({})).group_name, 'Mail', 'making a group from a bill on its own')
})

test('joinCurrencyProblem: typing an existing group\'s name with another currency is stopped (EGP 45 must not become USD 45)', () => {
  const all = [bill({ group_name: 'SpaceMail', currency: 'USD' })]
  assert.equal(joinCurrencyProblem('SpaceMail', 'EGP', all), 'USD')
  assert.equal(joinCurrencyProblem('SpaceMail', 'USD', all), null)
  assert.equal(joinCurrencyProblem('New group', 'EGP', all), null, 'a new group takes the bill\'s own currency')
  assert.equal(joinCurrencyProblem(null, 'EGP', all), null)
})

test('joinKindProblem: a bill can\'t join a group of income (or income a group of bills)', () => {
  const all = [bill({ group_name: 'Acme', type: 'income' })]
  assert.equal(joinKindProblem('Acme', 'expense', all), true)
  assert.equal(joinKindProblem('Acme', 'income', all), false)
  assert.equal(joinKindProblem('New', 'expense', all), false)
  assert.equal(joinKindProblem(null, 'expense', all), false)
})

test('payTogether: a bill and what is charged to it are paid as one, only while both are active', () => {
  const phone = bill({ name: 'Phone' })
  const netflix = bill({ name: 'Netflix', charged_to: phone.id })
  const old = bill({ name: 'Old', charged_to: phone.id, status: 'cancelled' })
  const gym = bill({ name: 'Gym' })
  const all = [phone, netflix, old, gym]
  assert.deepEqual(payTogether(netflix, all), { bill: phone, charges: [netflix] })
  assert.deepEqual(payTogether(phone, all), { bill: phone, charges: [netflix] })
  assert.deepEqual(payTogether(gym, all), { bill: gym, charges: [] })
  assert.deepEqual(payTogether(old, all), { bill: old, charges: [] })
  const paused = { ...phone, status: 'paused' as const }
  assert.deepEqual(payTogether(netflix, [paused, netflix]), { bill: netflix, charges: [] })
})
