import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deferred } from './deferred.ts'

test('deferred: the request starts only when awaited, so a check before the await can still stop it', async () => {
  let started = 0
  const call = deferred(() => { started++; return Promise.resolve('done') })
  assert.equal(started, 0)
  assert.equal(await call, 'done')
  assert.equal(started, 1)
})

test('deferred: a failure reaches the awaiting code', async () => {
  await assert.rejects(Promise.resolve(deferred(() => Promise.reject(new Error('refused')))), /refused/)
})
