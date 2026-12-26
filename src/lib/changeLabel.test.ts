import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeLabel } from './changeLabel.ts'

test('changeLabel: task insert, edit and tick-off are labelled with the title', () => {
  assert.deepEqual(changeLabel({ table: 'tasks', op: 'insert', row: { title: 'Call the bank' } }), { key: 'offline.addTask', name: 'Call the bank' })
  assert.deepEqual(changeLabel({ table: 'tasks', op: 'update', row: { title: 'Call' } }), { key: 'offline.editTask', name: 'Call' })
  assert.deepEqual(changeLabel({ table: 'tasks', op: 'complete', row: { title: 'Call' } }), { key: 'offline.completeTask', name: 'Call' })
})

test('changeLabel: shopping insert, edit and buy are labelled with the name', () => {
  assert.deepEqual(changeLabel({ table: 'shopping_items', op: 'insert', row: { name: 'Milk' } }), { key: 'offline.addItem', name: 'Milk' })
  assert.deepEqual(changeLabel({ table: 'shopping_items', op: 'update', row: { name: 'Milk' } }), { key: 'offline.editItem', name: 'Milk' })
  assert.deepEqual(changeLabel({ table: 'shopping_items', op: 'purchase', row: { name: 'Milk' } }), { key: 'offline.buyItem', name: 'Milk' })
})

test('changeLabel: a delete has no row, so the name is empty', () => {
  assert.deepEqual(changeLabel({ table: 'tasks', op: 'delete' }), { key: 'offline.deleteTask', name: '' })
  assert.deepEqual(changeLabel({ table: 'shopping_items', op: 'delete' }), { key: 'offline.deleteItem', name: '' })
})

test('changeLabel: a missing title or name becomes an empty string, never "undefined"', () => {
  assert.deepEqual(changeLabel({ table: 'tasks', op: 'insert', row: {} }), { key: 'offline.addTask', name: '' })
  assert.deepEqual(changeLabel({ table: 'shopping_items', op: 'insert', row: { name: 42 } }), { key: 'offline.addItem', name: '' })
})

test('changeLabel: a waiting fill-up is labelled with its fuel and day', () => {
  assert.deepEqual(changeLabel({ table: 'fill_ups', op: 'fillup', row: { fuel_type: '92', day: '2026-11-02' } }),
    { key: 'offline.addFillUp', name: '92 · 2026-11-02' })
})
