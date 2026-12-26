import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addPending, readPending, sentPending } from './prefsPending.ts'

const fake = () => {
  const m = new Map<string, string>()
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
  return () => s
}

test('pending preferences: kept per account, so one account\'s offline change never reaches another', () => {
  const store = fake()
  addPending(store, 'a', { time_zone: 'Africa/Cairo' })
  assert.equal(readPending(store, 'b'), null)
  assert.deepEqual(readPending(store, 'a'), { time_zone: 'Africa/Cairo' })
})

test('pending preferences: an earlier send landing late doesn\'t clear a later change still on its way', () => {
  const store = fake()
  const first = addPending(store, 'a', { language: 'ar' })
  const second = addPending(store, 'a', { theme: 'dark' })
  assert.deepEqual(second, { language: 'ar', theme: 'dark' }, 'each send carries everything waiting')
  sentPending(store, 'a', first)
  assert.deepEqual(readPending(store, 'a'), second)
  sentPending(store, 'a', second)
  assert.equal(readPending(store, 'a'), null)
})
