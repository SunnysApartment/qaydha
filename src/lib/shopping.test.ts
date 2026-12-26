import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupByCategory, uniqueNames } from './shopping.ts'

const item = (name: string, category: string | null) => ({ name, category })

test('groupByCategory: groups keep the list order of their first item; items with no category come last', () => {
  const groups = groupByCategory([item('Milk', 'Groceries'), item('Tea', null), item('Socks', 'Clothes'), item('Eggs', 'groceries '), item('Lamp', '')])
  assert.deepEqual(groups.map((g) => [g.category, g.items.map((i) => i.name)]), [
    ['Groceries', ['Milk', 'Eggs']],
    ['Clothes', ['Socks']],
    [null, ['Tea', 'Lamp']],
  ])
})

test('groupByCategory: an empty list gives no groups', () => {
  assert.deepEqual(groupByCategory([]), [])
})

test('uniqueNames: one suggestion per name, ignoring case and spaces; the first spelling stays', () => {
  assert.deepEqual(uniqueNames(['Groceries', 'Bills', ' groceries', 'GROCERIES', '', null, 'Fun stuff', 'bills ']), ['Groceries', 'Bills', 'Fun stuff'])
})
