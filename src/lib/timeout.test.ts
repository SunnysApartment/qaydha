import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withTimeout } from './timeout.ts'

test('withTimeout: an answer in time wins', async () => {
  assert.equal(await withTimeout(Promise.resolve('answer'), 50, () => 'late'), 'answer')
})

test('withTimeout: no answer in time gives the fallback', async () => {
  assert.equal(await withTimeout(new Promise<string>(() => {}), 10, () => 'late'), 'late')
})
