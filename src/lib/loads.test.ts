import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLoads } from './loads.ts'

// A clock the test moves by hand.
function fakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map<number, { at: number; fn: () => void }>()
  const clock = {
    setTimeout: (fn: () => void, ms: number) => {
      const id = nextId++
      timers.set(id, { at: now + ms, fn })
      return id
    },
    clearTimeout: (id: unknown) => {
      timers.delete(id as number)
    },
  }
  const advance = (ms: number) => {
    const end = now + ms
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      timers.delete(due[0])
      now = due[1].at
      due[1].fn()
    }
    now = end
  }
  return { clock, advance, pending: () => timers.size }
}

// Lets resolved promises run their callbacks.
const tick = () => new Promise((resolve) => setImmediate(resolve))

// A load the test settles by hand.
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const p = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { p, resolve, reject }
}

test('waitForIdle: nothing loading resolves after 400 ms of quiet', async () => {
  const f = fakeClock()
  const loads = createLoads(f.clock)
  let done: boolean | undefined
  void loads.waitForIdle(15_000).then((v) => { done = v })
  f.advance(399)
  await tick()
  assert.equal(done, undefined)
  f.advance(1)
  await tick()
  assert.equal(done, true)
})

test('waitForIdle: a load that starts during the quiet time restarts it', async () => {
  const f = fakeClock()
  const loads = createLoads(f.clock)
  const load = deferred<number>()
  let done: boolean | undefined
  void loads.waitForIdle(15_000).then((v) => { done = v })
  f.advance(300)
  void loads.track(load.p)
  f.advance(1000)
  await tick()
  assert.equal(done, undefined)
  load.resolve(1)
  await tick()
  f.advance(399)
  await tick()
  assert.equal(done, undefined)
  f.advance(1)
  await tick()
  assert.equal(done, true)
})

test('waitForIdle: waits until every overlapping load has settled', async () => {
  const f = fakeClock()
  const loads = createLoads(f.clock)
  const a = deferred<void>()
  const b = deferred<void>()
  void loads.track(a.p)
  void loads.track(b.p)
  let done: boolean | undefined
  void loads.waitForIdle(15_000).then((v) => { done = v })
  a.resolve()
  await tick()
  f.advance(1000)
  await tick()
  assert.equal(done, undefined)
  b.resolve()
  await tick()
  f.advance(400)
  await tick()
  assert.equal(done, true)
})

test('waitForIdle: a failed load also counts as settled', async () => {
  const f = fakeClock()
  const loads = createLoads(f.clock)
  const bad = deferred<void>()
  const tracked = loads.track(bad.p)
  tracked.catch(() => {})
  let done: boolean | undefined
  void loads.waitForIdle(15_000).then((v) => { done = v })
  bad.reject(new Error('Failed to fetch'))
  await tick()
  assert.equal(loads.count(), 0)
  f.advance(400)
  await tick()
  assert.equal(done, true)
})

test('waitForIdle: after an old load, still waits the full quiet time (a page may not have started yet)', async () => {
  const f = fakeClock()
  const loads = createLoads(f.clock)
  const old = deferred<void>()
  void loads.track(old.p)
  old.resolve()
  await tick()
  f.advance(60_000)
  let done: boolean | undefined
  void loads.waitForIdle(15_000).then((v) => { done = v })
  f.advance(399)
  await tick()
  assert.equal(done, undefined)
  f.advance(1)
  await tick()
  assert.equal(done, true)
})

test('waitForIdle: a load that never settles gives false at the max wait', async () => {
  const f = fakeClock()
  const loads = createLoads(f.clock)
  void loads.track(new Promise<void>(() => {}))
  const waiting = loads.waitForIdle(15_000)
  f.advance(14_999)
  await tick()
  f.advance(1)
  assert.equal(await waiting, false)
  assert.equal(f.pending(), 0, 'the max-wait timer has run and nothing is left behind')
})

test('waitForIdle: every waiter gets the answer when the loads go quiet', async () => {
  const f = fakeClock()
  const loads = createLoads(f.clock)
  const first = loads.waitForIdle(15_000)
  const second = loads.waitForIdle(15_000)
  f.advance(400)
  assert.deepEqual(await Promise.all([first, second]), [true, true])
})

test('track passes the load answer through and counts it while in flight', async () => {
  const f = fakeClock()
  const loads = createLoads(f.clock)
  const load = deferred<string>()
  const out = loads.track(load.p)
  assert.equal(loads.count(), 1)
  load.resolve('rows')
  assert.equal(await out, 'rows')
  await tick()
  assert.equal(loads.count(), 0)
})

test('takeFailures counts failed loads since the last take', () => {
  const loads = createLoads(fakeClock().clock)
  loads.fail()
  loads.fail()
  assert.equal(loads.takeFailures(), 2)
  assert.equal(loads.takeFailures(), 0)
})
