import { test } from 'node:test'
import assert from 'node:assert/strict'
import { doneProblem, goalProgress, monthlyToSave, setAside, spendableWallets } from './piggy.ts'
import type { Wallet } from '../types.ts'

test('goalProgress: whole percent, capped at 100; reached at or over the target; no target is 0', () => {
  assert.deepEqual(goalProgress(1200, 5000), { pct: 24, reached: false })
  assert.deepEqual(goalProgress(5000, 5000), { pct: 100, reached: true })
  assert.deepEqual(goalProgress(6000, 5000), { pct: 100, reached: true })
  assert.deepEqual(goalProgress(100, null), { pct: 0, reached: false })
})

test('monthlyToSave: what is left over the months to the target month (this month counts), rounded up', () => {
  const t = { saved: 1200, target: 5000, today: '2026-10-31' }
  assert.equal(monthlyToSave({ ...t, targetDate: '2027-01-15' }), 950)
  assert.equal(monthlyToSave({ ...t, targetDate: '2026-10-31' }), 3800)
  assert.equal(monthlyToSave({ ...t, targetDate: '2026-09-30' }), null)
  assert.equal(monthlyToSave({ ...t, saved: 5000, targetDate: '2027-01-15' }), null)
  assert.equal(monthlyToSave({ ...t, targetDate: null }), null)
})

test('setAside: the money in piggy goals, archived ones included', () => {
  const w = (id: string, kind: Wallet['kind'], archived = false): Wallet => ({
    id, name: id, kind, opening_balance: 0, opening_date: '2026-10-01', archived, sort_order: 0, target_amount: null, target_date: null,
  })
  assert.equal(setAside([w('g1', 'piggy'), w('g2', 'piggy', true), w('c', 'cash')], { g1: 300, g2: 700, c: 1000 }), 1000)
})

test('doneProblem: a goal is done only when empty; money left is taken out, money missing is put in', () => {
  assert.equal(doneProblem(0), null)
  assert.equal(doneProblem(0.004), null)
  assert.deepEqual(doneProblem(250), { action: 'takeOut', amount: 250 })
  assert.deepEqual(doneProblem(-200), { action: 'putIn', amount: 200 })
})

test('spendableWallets: live wallets that are not goals (what a goal can be filled from)', () => {
  const w = (id: string, kind: Wallet['kind'], archived = false): Wallet => ({
    id, name: id, kind, opening_balance: 0, opening_date: '2026-10-01', archived, sort_order: 0, target_amount: null, target_date: null,
  })
  assert.deepEqual(spendableWallets([w('c', 'cash'), w('g', 'piggy'), w('old', 'bank', true)]).map((x) => x.id), ['c'])
  assert.deepEqual(spendableWallets([w('g', 'piggy')]), [])
})
