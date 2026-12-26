import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSync } from './syncCore.ts'
import { readOutbox, type Change, type ErrorLike } from './outbox.ts'

const NETWORK: ErrorLike = { message: 'TypeError: Failed to fetch', code: '', status: 0 }
const REFUSED: ErrorLike = { message: 'Title is required', code: '23514', status: 400 }
const TASK = { table: 'tasks' as const, op: 'update' as const, rowId: 'a', values: { title: 'A' }, row: { id: 'a', title: 'A' } }

function memory() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, map: m }
}

/** A sync with fake deps; `env.answer` decides what each send returns. */
async function setup(owner: string | null = 'me') {
  const storage = memory()
  const env = {
    online: true,
    user: owner as string | null,
    answer: (async () => null) as (c: Change) => Promise<ErrorLike>,
    sends: [] as string[],
    cleared: 0,
    changed: 0,
  }
  let n = 0
  const sync = createSync({
    send: (c) => { env.sends.push(c.id); return env.answer(c) },
    sessionUser: async () => env.user,
    online: () => env.online,
    storage,
    clearSavedData: async () => { env.cleared++ },
    dataChanged: () => { env.changed++ },
    uuid: () => `c${++n}`,
    now: () => '2026-10-21T08:00:00.000Z',
  })
  if (owner) await sync.setOwner(owner)
  return { sync, env, storage }
}

/** A send that waits until the test releases it. */
function held() {
  let release!: (e: ErrorLike) => void
  const promise = new Promise<ErrorLike>((r) => { release = r })
  return { promise, release }
}

const ids = (list: Change[]) => list.map((c) => c.id)

test("save: online with an empty outbox sends at once and returns 'sent'", async () => {
  const { sync, env } = await setup()
  assert.equal(await sync.save(TASK), 'sent')
  assert.deepEqual(env.sends, ['c1'])
  assert.deepEqual(sync.getOutbox(), [])
})

test('save: a network failure while sending directly queues the change instead of throwing', async () => {
  const { sync, env } = await setup()
  env.answer = async () => NETWORK
  assert.equal(await sync.save(TASK), 'queued')
  await sync.flush()
  assert.deepEqual(ids(sync.getOutbox()), ['c1'])
})

test('save: a send that times out is queued and sent once later', async () => {
  const { sync, env } = await setup()
  env.answer = async () => ({ message: 'TimeoutError: signal timed out', status: 0 })
  assert.equal(await sync.save(TASK), 'queued')
  await sync.flush()
  // Each retry while the line still times out is one more attempt; once one gets through, it is never sent again.
  const tries = env.sends.length
  env.answer = async () => null
  await sync.flush()
  await sync.flush()
  assert.deepEqual(sync.getOutbox(), [])
  assert.deepEqual(env.sends.slice(tries), ['c1'])
})

test('save: a refusal while sending directly throws the message and queues nothing', async () => {
  const { sync, env } = await setup()
  env.answer = async () => REFUSED
  await assert.rejects(sync.save(TASK), /Title is required/)
  assert.deepEqual(sync.getOutbox(), [])
})

test('save: offline queues; the next flush once online sends it once', async () => {
  const { sync, env } = await setup()
  env.online = false
  assert.equal(await sync.save(TASK), 'queued')
  assert.deepEqual(env.sends, [])
  env.online = true
  await sync.flush()
  await sync.flush()
  assert.deepEqual(env.sends, ['c1'])
  assert.deepEqual(sync.getOutbox(), [])
})

test('save: offline when storage refuses the write throws RAQIB_CANT_STORE and keeps nothing', async () => {
  const { sync, env, storage } = await setup()
  env.online = false
  storage.setItem = () => { throw new Error('QuotaExceededError') }
  await assert.rejects(sync.save(TASK), /RAQIB_CANT_STORE/)
  assert.deepEqual(sync.getOutbox(), [])
})

test('save: a save during an in-flight direct send queues and keeps the order', async () => {
  const { sync, env } = await setup()
  const first = held()
  env.answer = (c) => (c.id === 'c1' ? first.promise : Promise.resolve(null))
  const a = sync.save(TASK)
  assert.equal(await sync.save({ ...TASK, rowId: 'b' }), 'queued')
  first.release(null)
  assert.equal(await a, 'sent')
  await sync.flush()
  assert.deepEqual(env.sends, ['c1', 'c2'])
  assert.deepEqual(sync.getOutbox(), [])
})

test('save: throws when no one is signed in', async () => {
  const { sync } = await setup(null)
  await assert.rejects(sync.save(TASK), /Not signed in/)
})

test('flush: a change queued during a run is sent in the same flush', async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  env.online = true
  const first = held()
  env.answer = (c) => (c.id === 'c1' ? first.promise : Promise.resolve(null))
  const run = sync.flush()
  await Promise.resolve()
  assert.equal(await sync.save({ ...TASK, rowId: 'b' }), 'queued')
  first.release(null)
  await run
  assert.deepEqual(env.sends, ['c1', 'c2'])
  assert.deepEqual(sync.getOutbox(), [])
})

test('flush: a refused change is kept with its message; retryChange sends it; the run goes on past it', async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  await sync.save({ ...TASK, rowId: 'b' })
  env.online = true
  env.answer = async (c) => (c.id === 'c1' ? REFUSED : null)
  await sync.flush()
  assert.deepEqual(env.sends, ['c1', 'c2'])
  assert.deepEqual(sync.getOutbox().map((c) => [c.id, c.failed]), [['c1', 'Title is required']])
  env.answer = async () => null
  sync.retryChange('c1')
  await sync.flush()
  assert.deepEqual(env.sends, ['c1', 'c2', 'c1'])
  assert.deepEqual(sync.getOutbox(), [])
})

test('discardChange: a discarded change is never sent', async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  sync.discardChange('c1')
  env.online = true
  await sync.flush()
  assert.deepEqual(env.sends, [])
  assert.deepEqual(sync.getOutbox(), [])
})

test('flush: with no session nothing is sent and the outbox is kept', async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  env.user = null
  env.online = true
  await sync.flush()
  assert.deepEqual(env.sends, [])
  assert.deepEqual(ids(sync.getOutbox()), ['c1'])
})

test('flush: clearOutbox during a run is not undone when the run ends', async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  await sync.save({ ...TASK, rowId: 'b' })
  env.online = true
  const first = held()
  env.answer = (c) => (c.id === 'c1' ? first.promise : Promise.resolve(null))
  const run = sync.flush()
  await Promise.resolve()
  sync.clearOutbox()
  first.release(NETWORK)
  await run
  assert.deepEqual(sync.getOutbox(), [])
  assert.deepEqual(env.sends, ['c1'])
})

test("flush: an owner switch during a run stops the old owner's changes", async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  await sync.save({ ...TASK, rowId: 'b' })
  env.online = true
  const first = held()
  env.answer = (c) => (c.id === 'c1' ? first.promise : Promise.resolve(null))
  const run = sync.flush()
  await Promise.resolve()
  env.user = 'other'
  await sync.setOwner('other')
  first.release(null)
  await run
  assert.deepEqual(env.sends, ['c1'])
  assert.deepEqual(sync.getOutbox(), [])
  assert.equal(env.cleared, 1)
})

test('flush: dataChanged is called once after a run that sent something, never after a run that sent nothing', async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  env.online = true
  await sync.flush()
  assert.equal(env.changed, 1)
  await sync.flush()
  assert.equal(env.changed, 1)
})

test('setOwner: a different user clears the outbox and saved data before anything is sent', async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  env.user = 'other'
  await sync.setOwner('other')
  assert.deepEqual(sync.getOutbox(), [])
  assert.equal(env.cleared, 1)
  env.online = true
  await sync.flush()
  assert.deepEqual(env.sends, [])
})

test('setOwner: the same user signing back in sends the kept outbox', async () => {
  const { sync, env } = await setup()
  env.online = false
  await sync.save(TASK)
  await sync.setOwner(null)
  env.online = true
  await sync.flush()
  assert.deepEqual(env.sends, [])
  await sync.setOwner('me')
  await sync.flush()
  assert.deepEqual(env.sends, ['c1'])
  assert.equal(env.cleared, 1, 'only the sign-out cleared; signing back in as the same user does not')
})

test('setOwner: null (signed out, also by the server) keeps the outbox and the stored owner but deletes the saved data', async () => {
  const { sync, env, storage } = await setup()
  env.online = false
  await sync.save(TASK)
  await sync.setOwner(null)
  assert.deepEqual(ids(sync.getOutbox()), ['c1'])
  assert.equal(storage.getItem('raqib.owner'), 'me')
  assert.equal(env.cleared, 1)
})

test('storage: the stored outbox matches getOutbox() after every change', async () => {
  const { sync, env, storage } = await setup()
  env.online = false
  await sync.save(TASK)
  await sync.save({ ...TASK, rowId: 'b' })
  assert.deepEqual(readOutbox(storage), sync.getOutbox())
  sync.discardChange('c1')
  assert.deepEqual(readOutbox(storage), sync.getOutbox())
  env.online = true
  await sync.flush()
  assert.deepEqual(readOutbox(storage), [])
  assert.deepEqual(sync.getOutbox(), [])
})

test('subscribe: listeners hear every outbox change until they unsubscribe', async () => {
  const { sync, env } = await setup()
  let heard = 0
  const stop = sync.subscribe(() => { heard++ })
  env.online = false
  await sync.save(TASK)
  assert.equal(heard, 1)
  stop()
  sync.clearOutbox()
  assert.equal(heard, 1)
})

test("two tabs sharing storage keep each other's changes", async () => {
  const storage = memory()
  const make = (tab: string) => {
    let n = 0
    return createSync({
      send: async () => null, sessionUser: async () => 'me', online: () => false, storage,
      clearSavedData: async () => {}, dataChanged: () => {}, uuid: () => `${tab}${++n}`, now: () => '2026-10-21T08:00:00.000Z',
    })
  }
  const a = make('a')
  const b = make('b')
  await a.setOwner('me')
  await b.setOwner('me')
  await a.save(TASK)
  await b.save({ ...TASK, rowId: 'b' })
  assert.deepEqual(ids(readOutbox(storage)), ['a1', 'b1'])
  a.discardChange('a1')
  assert.deepEqual(ids(readOutbox(storage)), ['b1'])
  a.refresh()
  assert.deepEqual(ids(a.getOutbox()), ['b1'])
})
