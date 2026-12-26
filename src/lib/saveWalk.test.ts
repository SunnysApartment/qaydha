import { test } from 'node:test'
import assert from 'node:assert/strict'
import { walkPages, type WalkStep } from './saveWalk.ts'

// Fake router and loads: each navigate sets how many loads failed and whether the page went idle.
function fakeApp(opts: {
  idle?: (path: string) => boolean
  failures?: (path: string) => number
  staleFailures?: number
  navigateThrows?: string
  cancelAfter?: number
} = {}) {
  const visits: string[] = []
  const names: string[] = []
  let current = ''
  let failed = opts.staleFailures ?? 0
  return {
    visits,
    names,
    deps: {
      navigate: (path: string) => {
        if (path === opts.navigateThrows) throw new Error('navigate failed')
        visits.push(path)
        current = path
        failed = opts.failures?.(path) ?? 0
      },
      waitForIdle: async () => opts.idle?.(current) ?? true,
      takeFailures: () => {
        const n = failed
        failed = 0
        return n
      },
      onStep: (_index: number, step: WalkStep) => { names.push(step.name) },
      cancelled: () => opts.cancelAfter !== undefined && visits.length >= opts.cancelAfter,
    },
  }
}

const step = (path: string, name = path): WalkStep => ({ path, name })

test("walkPages: visits each step in order and is 'ok' when every page went idle without a failure", async () => {
  const app = fakeApp()
  const ok = await walkPages([step('/'), step('/money/expenses', 'Expenses')], app.deps)
  assert.equal(ok, 'ok')
  assert.deepEqual(app.visits, ['/', '/money/expenses'])
  assert.deepEqual(app.names, ['/', 'Expenses'])
})

test("walkPages: a load that failed on a page makes the result 'failed', and the walk goes on", async () => {
  const app = fakeApp({ failures: (p) => (p === '/a' ? 1 : 0) })
  const ok = await walkPages([step('/a'), step('/b')], app.deps)
  assert.equal(ok, 'failed')
  assert.deepEqual(app.visits, ['/a', '/b'])
})

test('walkPages: a page whose loads never settle stops the walk (the connection is stalled; every later page would wait too)', async () => {
  const app = fakeApp({ idle: (p) => p !== '/stuck' })
  const ok = await walkPages([step('/a'), step('/stuck'), step('/next')], app.deps)
  assert.equal(ok, 'failed')
  assert.deepEqual(app.visits, ['/a', '/stuck'])
})

test('walkPages: a navigation that throws is a failure, and the walk goes on', async () => {
  const app = fakeApp({ navigateThrows: '/broken' })
  const ok = await walkPages([step('/broken'), step('/fine')], app.deps)
  assert.equal(ok, 'failed')
  assert.deepEqual(app.visits, ['/fine'])
})

test('walkPages: failures left over from before a step do not count against it', async () => {
  const app = fakeApp({ staleFailures: 2 })
  assert.equal(await walkPages([step('/a')], app.deps), 'ok')
})

test('walkPages: goes straight to each step, even the same page with another view (pages follow the URL)', async () => {
  const app = fakeApp()
  await walkPages([step('/life/tasks'), step('/life/tasks?view=done'), step('/reports'), step('/reports?tab=year')], app.deps)
  assert.deepEqual(app.visits, ['/life/tasks', '/life/tasks?view=done', '/reports', '/reports?tab=year'])
})

test("walkPages: cancelling stops before the next step and gives 'cancelled'", async () => {
  const app = fakeApp({ cancelAfter: 1 })
  const result = await walkPages([step('/a'), step('/b'), step('/c')], app.deps)
  assert.equal(result, 'cancelled')
  assert.deepEqual(app.visits, ['/a'])
})

test('walkPages: a preload finishes before the page is opened', async () => {
  const app = fakeApp()
  const log: string[] = []
  app.deps.navigate = ((base) => (path: string) => { log.push(path); base(path) })(app.deps.navigate)
  await walkPages([{ path: '/reports', name: 'Reports', preload: async () => { log.push('preload') } }], app.deps)
  assert.deepEqual(log, ['preload', '/reports'])
})
