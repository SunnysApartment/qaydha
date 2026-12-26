import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyPending, classify, isNetworkError, mergeAfterRun, readOutbox, refusalText, runQueue, writeOutbox,
  type Change, type ErrorLike,
} from './outbox.ts'

const change = (over: Partial<Change> = {}): Change => ({
  id: '1', owner: 'me', table: 'tasks', op: 'update', rowId: 'a', at: '2026-10-21T08:00:00.000Z', ...over,
})
const all = () => true
const memory = (value: string | null = null) => {
  let v = value
  return { getItem: () => v, setItem: (_k: string, next: string) => { v = next } }
}
const NETWORK: ErrorLike = { message: 'TypeError: Failed to fetch', code: '', status: 0 }

// ── applyPending ──

test('applyPending: an insert shows first, marked pending', () => {
  const out = applyPending([{ id: 'a', title: 'A' }], [change({ op: 'insert', rowId: 'n', row: { id: 'n', title: 'N' } })], 'tasks', all)
  assert.deepEqual(out, [{ id: 'n', title: 'N', pending: true }, { id: 'a', title: 'A' }])
})

test('applyPending: new rows go first, in the order they were made', () => {
  const changes = [
    change({ id: '1', op: 'insert', rowId: 'n1', row: { id: 'n1' } }),
    change({ id: '2', op: 'insert', rowId: 'n2', row: { id: 'n2' } }),
  ]
  const out = applyPending([{ id: 'a' }], changes, 'tasks', all)
  assert.deepEqual(out.map((r) => r.id), ['n1', 'n2', 'a'])
  const after = applyPending([{ id: 'a' }], [...changes, change({ id: '3', op: 'delete', rowId: 'n1' })], 'tasks', all)
  assert.deepEqual(after.map((r) => r.id), ['n2', 'a'])
})

test('applyPending: an update replaces the row where it is', () => {
  const rows = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }]
  const out = applyPending(rows, [change({ rowId: 'b', row: { id: 'b', title: 'B2' } })], 'tasks', all)
  assert.deepEqual(out, [{ id: 'a', title: 'A' }, { id: 'b', title: 'B2', pending: true }, { id: 'c', title: 'C' }])
})

test('applyPending: a delete removes the row; deleting a row not in the list changes nothing', () => {
  const rows = [{ id: 'a' }, { id: 'b' }]
  assert.deepEqual(applyPending(rows, [change({ op: 'delete', rowId: 'a' })], 'tasks', all), [{ id: 'b' }])
  assert.deepEqual(applyPending(rows, [change({ op: 'delete', rowId: 'zz' })], 'tasks', all), [{ id: 'a' }, { id: 'b' }])
})

test('applyPending: complete moves the task between views through keep()', () => {
  const open = [{ id: 'a', completed: false }, { id: 'b', completed: false }]
  const tick = change({ op: 'complete', rowId: 'a', row: { id: 'a', completed: true } })
  assert.deepEqual(applyPending(open, [tick], 'tasks', (r) => r.completed === false), [{ id: 'b', completed: false }])
  assert.deepEqual(applyPending([] as { id: string; completed: boolean }[], [tick], 'tasks', (r) => r.completed === true),
    [{ id: 'a', completed: true, pending: true }])
})

test('applyPending: changes for other tables are ignored', () => {
  const out = applyPending([{ id: 'a' }], [change({ table: 'shopping_items', rowId: 'a', row: { id: 'a', name: 'x' } })], 'tasks', all)
  assert.deepEqual(out, [{ id: 'a' }])
  assert.equal('pending' in out[0], false)
})

test('applyPending: several changes on one row apply in order', () => {
  const out = applyPending([], [
    change({ id: '1', op: 'insert', rowId: 'n', row: { id: 'n', title: 'first' } }),
    change({ id: '2', op: 'update', rowId: 'n', row: { id: 'n', title: 'second' } }),
  ], 'tasks', all)
  assert.deepEqual(out, [{ id: 'n', title: 'second', pending: true }])
})

test('applyPending: a refused change marks the row with the server message', () => {
  const out = applyPending([{ id: 'a', title: 'A' }], [change({ rowId: 'a', row: { id: 'a', title: 'A2' }, failed: 'Title is required' })], 'tasks', all)
  assert.deepEqual(out, [{ id: 'a', title: 'A2', pending: true, failed: 'Title is required' }])
})

test('applyPending: rows without changes come back as the same objects', () => {
  const rows = [{ id: 'a' }]
  assert.equal(applyPending(rows, [], 'tasks', all)[0], rows[0])
})

// ── storage ──

test('readOutbox and writeOutbox: a round trip keeps the changes, refusal messages included', () => {
  const s = memory()
  const list = [change({ id: '1' }), change({ id: '2', failed: 'Title is required' })]
  assert.equal(writeOutbox(list, s), true)
  assert.deepEqual(readOutbox(s), list)
  writeOutbox([], s)
  assert.deepEqual(readOutbox(s), [])
})

test('readOutbox: missing, corrupt, non-array or unreadable storage gives an empty outbox', () => {
  assert.deepEqual(readOutbox({ getItem: () => null }), [])
  assert.deepEqual(readOutbox(memory('{not json')), [])
  assert.deepEqual(readOutbox(memory('{"id":"1"}')), [])
  assert.deepEqual(readOutbox({ getItem: () => { throw new Error('blocked') } }), [])
  assert.deepEqual(readOutbox(null), [])
})

test('readOutbox: entries that are not changes are dropped', () => {
  assert.deepEqual(readOutbox(memory(JSON.stringify([null, 5, { id: 'x' }, change({ id: 'ok' })]))), [change({ id: 'ok' })])
})

test('writeOutbox: returns true when stored, false (without throwing) when the storage refuses the write', () => {
  assert.equal(writeOutbox([change()], memory()), true)
  assert.equal(writeOutbox([change()], { setItem: () => { throw new Error('QuotaExceededError') } }), false)
  assert.equal(writeOutbox([change()], null), false)
})

// ── isNetworkError ──

test('isNetworkError: fetch failures in each browser, the PostgREST wrapper and RAQIB_OFFLINE', () => {
  assert.equal(isNetworkError(new TypeError('Failed to fetch')), true)
  assert.equal(isNetworkError(new TypeError('NetworkError when attempting to fetch resource.')), true)
  assert.equal(isNetworkError(new TypeError('Load failed')), true)
  assert.equal(isNetworkError(new TypeError('The network connection was lost.')), true)
  assert.equal(isNetworkError(NETWORK), true)
  assert.equal(isNetworkError({ message: 'RAQIB_OFFLINE', code: 'RAQIB_OFFLINE' }), true)
})

test('isNetworkError: a timed-out or aborted request is a network error', () => {
  assert.equal(isNetworkError({ message: 'TimeoutError: signal timed out', status: 0 }), true)
  assert.equal(isNetworkError({ message: 'AbortError: The operation was aborted.', status: 0 }), true)
  assert.equal(isNetworkError(new DOMException('signal timed out', 'TimeoutError')), true)
})

test('isNetworkError: a TypeError that is not about the network is not a network error', () => {
  assert.equal(isNetworkError(new TypeError("Cannot read properties of undefined (reading 'id')")), false)
})

test('isNetworkError: a database refusal is not a network error', () => {
  assert.equal(isNetworkError({ message: 'duplicate key value violates unique constraint', code: '23505', status: 409 }), false)
  assert.equal(isNetworkError(null), false)
})

// ── classify ──

test('classify: no error is done', () => {
  assert.equal(classify('update', null), 'done')
})

test('classify: insert with 23505 is done, the row already arrived', () => {
  assert.equal(classify('insert', { code: '23505', status: 409, message: 'duplicate key' }), 'done')
})

test('classify: 23505 on any other op is a refusal', () => {
  assert.equal(classify('update', { code: '23505', status: 409, message: 'duplicate key' }), 'failed')
})

test('classify: complete with task not found is done; on other ops it is a refusal', () => {
  assert.equal(classify('complete', { message: 'task not found', code: 'P0001', status: 400 }), 'done')
  assert.equal(classify('update', { message: 'task not found', code: 'P0001', status: 400 }), 'failed')
})

test('classify: purchase with item already purchased is done', () => {
  assert.equal(classify('purchase', { message: 'item already purchased', code: 'P0001', status: 400 }), 'done')
})

test('classify: network failures and RAQIB_OFFLINE are retried', () => {
  assert.equal(classify('insert', NETWORK), 'retry')
  assert.equal(classify('purchase', { message: 'RAQIB_OFFLINE', code: 'RAQIB_OFFLINE', status: 503 }), 'retry')
})

test('classify: status 5xx is retried', () => {
  assert.equal(classify('update', { message: 'upstream timeout', status: 504 }), 'retry')
  assert.equal(classify('update', { message: 'boom', status: 500 }), 'retry')
})

test('classify: status 401 is retried', () => {
  assert.equal(classify('update', { message: 'permission denied', status: 401 }), 'retry')
})

test('classify: code PGRST301 is retried', () => {
  assert.equal(classify('update', { message: 'permission denied', code: 'PGRST301', status: 403 }), 'retry')
})

test('classify: a message containing "JWT expired" is retried', () => {
  assert.equal(classify('update', { message: 'JWT expired', status: 400 }), 'retry')
})

test('classify: other refusals are failed', () => {
  assert.equal(classify('insert', { message: 'Title is required', code: '23514', status: 400 }), 'failed')
  assert.equal(classify('update', { message: 'new row violates row-level security policy', code: '42501', status: 403 }), 'failed')
})

// ── runQueue ──

const queue = () => [change({ id: '1' }), change({ id: '2' }), change({ id: '3' })]

test('runQueue: sent changes are removed, counted, and sent oldest first', async () => {
  const sent: string[] = []
  const out = await runQueue(queue(), 'me', async (c) => { sent.push(c.id); return null })
  assert.deepEqual(sent, ['1', '2', '3'])
  assert.deepEqual(out, { remaining: [], sent: 3 })
})

test('runQueue: a network failure stops the run and keeps that change and everything after it', async () => {
  const q = queue()
  const sent: string[] = []
  const out = await runQueue(q, 'me', async (c) => { sent.push(c.id); return c.id === '2' ? NETWORK : null })
  assert.deepEqual(sent, ['1', '2'])
  assert.deepEqual(out, { remaining: [q[1], q[2]], sent: 1 })
})

test('runQueue: a 5xx or 401 stops the run too', async () => {
  for (const status of [500, 401]) {
    const q = queue()
    const sent: string[] = []
    const out = await runQueue(q, 'me', async (c) => { sent.push(c.id); return { message: 'nope', status } })
    assert.deepEqual(sent, ['1'])
    assert.deepEqual(out, { remaining: q, sent: 0 })
  }
})

test('runQueue: a refusal is kept with its message and the run goes on', async () => {
  const q = queue()
  const out = await runQueue(q, 'me', async (c) => (c.id === '2' ? { message: 'Title is required', code: '23514', status: 400 } : null))
  assert.deepEqual(out, { remaining: [{ ...q[1], failed: 'Title is required' }], sent: 2 })
})

test('runQueue: a refusal with no message is kept with the fallback message', async () => {
  const out = await runQueue([change({ id: '1' })], 'me', async () => ({ status: 400 }))
  assert.deepEqual(out, { remaining: [change({ id: '1', failed: refusalText({ status: 400 }) })], sent: 0 })
  assert.equal(refusalText({ status: 400 }), 'Refused by the server')
})

test('runQueue: changes already marked failed are skipped and kept as they are', async () => {
  const failed = change({ id: '1', failed: 'Title is required' })
  const calls: string[] = []
  const out = await runQueue([failed, change({ id: '2' })], 'me', async (c) => { calls.push(c.id); return null })
  assert.deepEqual(calls, ['2'])
  assert.deepEqual(out, { remaining: [failed], sent: 1 })
})

test('runQueue: changes of another owner are skipped and kept, and the run goes on', async () => {
  const other = change({ id: '1', owner: 'someone-else' })
  const calls: string[] = []
  const out = await runQueue([other, change({ id: '2' })], 'me', async (c) => { calls.push(c.id); return null })
  assert.deepEqual(calls, ['2'])
  assert.deepEqual(out, { remaining: [other], sent: 1 })
})

test('runQueue: 23505, task not found and item already purchased count as sent', async () => {
  const q = [
    change({ id: '1', op: 'insert' }),
    change({ id: '2', op: 'complete' }),
    change({ id: '3', op: 'purchase', table: 'shopping_items' }),
  ]
  const answers: Record<string, ErrorLike> = {
    1: { code: '23505', status: 409, message: 'duplicate key' },
    2: { message: 'task not found', status: 400 },
    3: { message: 'item already purchased', status: 400 },
  }
  const out = await runQueue(q, 'me', async (c) => answers[c.id])
  assert.deepEqual(out, { remaining: [], sent: 3 })
})

test('runQueue: an empty queue sends nothing', async () => {
  const out = await runQueue([], 'me', async () => { throw new Error('should not send') })
  assert.deepEqual(out, { remaining: [], sent: 0 })
})

test('runQueue: does not change the list it was given', async () => {
  const q = queue()
  const copy = structuredClone(q)
  await runQueue(q, 'me', async (c) => (c.id === '2' ? { message: 'Title is required', status: 400 } : null))
  assert.deepEqual(q, copy)
})

// ── mergeAfterRun ──

test('mergeAfterRun: sent changes are removed', () => {
  const snapshot = queue()
  assert.deepEqual(mergeAfterRun(snapshot, snapshot, [snapshot[2]]), [snapshot[2]])
})

test('mergeAfterRun: changes queued during the run are kept, after the others', () => {
  const snapshot = queue()
  const added = change({ id: '4' })
  assert.deepEqual(mergeAfterRun([...snapshot, added], snapshot, [snapshot[1]]), [snapshot[1], added])
})

test('mergeAfterRun: a change refused in this run gets its message on the current copy', () => {
  const snapshot = queue()
  const out = mergeAfterRun(snapshot, snapshot, [{ ...snapshot[0], failed: 'Title is required' }])
  assert.deepEqual(out, [{ ...snapshot[0], failed: 'Title is required' }])
})

test('mergeAfterRun: a change discarded during the run stays gone', () => {
  const snapshot = queue()
  const current = [snapshot[0], snapshot[2]] // '2' discarded while the run was sending
  assert.deepEqual(mergeAfterRun(current, snapshot, [snapshot[1], snapshot[2]]), [snapshot[2]])
})

test('mergeAfterRun: an outbox cleared during the run stays empty', () => {
  const snapshot = queue()
  assert.deepEqual(mergeAfterRun([], snapshot, [snapshot[1]]), [])
})

test("applyPending: a change merges into the row it changes, keeping fields the change didn't carry", () => {
  const rows = [{ id: 'a', title: 'A', priority: 'high', frequency: 'weekly' }]
  const out = applyPending(rows, [change({ op: 'complete', rowId: 'a', row: { id: 'a', title: 'A', completed: true } })], 'tasks', all)
  assert.deepEqual(out, [{ id: 'a', title: 'A', priority: 'high', frequency: 'weekly', completed: true, pending: true }])
})

test('applyPending: a later change that went through clears an earlier refusal mark on the same row', () => {
  const out = applyPending([{ id: 'a', title: 'A' }], [
    change({ id: '1', rowId: 'a', row: { id: 'a', title: '' }, failed: 'Title is required' }),
    change({ id: '2', rowId: 'a', row: { id: 'a', title: 'A2' } }),
  ], 'tasks', all)
  assert.deepEqual(out, [{ id: 'a', title: 'A2', pending: true }])
})

test('runQueue: an item for a person removed on another device lands for "Me" instead of failing for good', async () => {
  const sentValues: unknown[] = []
  const send = async (c: Change) => {
    sentValues.push(c.values?.person_id)
    return c.values?.person_id ? { message: 'person not found', code: 'P0001' } : null
  }
  const item = change({ id: 'c1', table: 'shopping_items', op: 'insert', values: { name: 'Dress', person_id: 'layla' }, row: { name: 'Dress', person_id: 'layla' } })
  const { remaining, sent } = await runQueue([item], 'me', send)
  assert.deepEqual(sentValues, ['layla', null])
  assert.equal(sent, 1)
  assert.deepEqual(remaining, [])
})

test('runQueue: other refusals are not retried without the person', async () => {
  let calls = 0
  const send = async () => { calls++; return { message: 'violates check constraint', code: '23514' } }
  const { remaining } = await runQueue([change({ id: 'c1', values: { person_id: 'layla' } })], 'me', send)
  assert.equal(calls, 1)
  assert.equal(remaining[0].failed !== undefined, true)
})

// ── fill-ups (car stage 1): a new fill-up can wait offline like a shopping purchase ──
test('classify fillup: a refusal (km out of order) is final, a lost connection is retried', () => {
  assert.equal(classify('fillup', { message: 'odometer lower than an earlier fill-up' }), 'failed')
  assert.equal(classify('fillup', { message: 'Failed to fetch' }), 'retry')
})

test('applyPending: a waiting fill-up shows in the list, marked pending', () => {
  const row = { id: 'f1', car_id: 'c1', day: '2026-11-02' }
  const out = applyPending([], [change({ table: 'fill_ups', op: 'fillup', rowId: 'f1', row })], 'fill_ups', all)
  assert.deepEqual(out, [{ ...row, pending: true }])
})
