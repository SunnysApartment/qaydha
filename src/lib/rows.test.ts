import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boughtRow, shoppingRow, taskRow } from './rows.ts'

test('taskRow: fills the defaults the lists show', () => {
  assert.deepEqual(taskRow('id1', { title: 'T' }), {
    id: 'id1', title: 'T', description: null, category: null, priority: 'medium', frequency: 'once', interval: 1,
    due_date: null, completed: false, completed_at: null, notes: null, client_id: null, project_id: null,
  })
})

test('taskRow: given values win over the defaults', () => {
  const row = taskRow('id1', { title: 'T', priority: 'high', client_id: 'c1', due_date: '2026-10-22' })
  assert.equal(row.priority, 'high')
  assert.equal(row.client_id, 'c1')
  assert.equal(row.due_date, '2026-10-22')
  assert.equal(row.id, 'id1')
})

test('shoppingRow: fills the defaults the lists show', () => {
  assert.deepEqual(shoppingRow('id2', { name: 'Milk' }), {
    id: 'id2', name: 'Milk', category: null, quantity: 1, estimated_price: null, actual_price: null, currency: 'EGP',
    priority: 'medium', due_date: null, purchased: false, purchased_at: null, notes: null, person_id: null,
  })
})

test('boughtRow: the bought date is the day chosen in the dialog, not a timestamp', () => {
  const row = boughtRow({ id: 'id2', name: 'Milk', currency: 'EGP', estimated_price: null, quantity: 1 }, '2026-10-21', 35)
  assert.equal(row.purchased, true)
  assert.equal(row.purchased_at, '2026-10-21')
  assert.equal(row.actual_price, 35)
  assert.equal(row.name, 'Milk')
})
