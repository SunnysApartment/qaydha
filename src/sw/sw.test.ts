import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { fillServiceWorker } from './fill.ts'

// Runs the real worker script in a sandbox with fake caches, fetch, clients and timers.
const SCOPE = 'https://app.test/raqib/'
const REST = 'https://x.supabase.co/rest/v1/tasks?select=*'
const DATE = 'Mon, 19 Oct 2026 08:30:00 GMT'
const FILES = ['index.html', 'assets/a.js']
const template = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')

type Req = { url: string; method: string; mode: string; headers: Headers }
type Listener = (event: Record<string, unknown>) => void

function worker(network: (req: Req) => Promise<Response> = () => Promise.reject(new TypeError('Failed to fetch')), opts: { failPut?: boolean } = {}) {
  const stores = new Map<string, Map<string, Response>>()
  const precached: Request[] = []
  const store = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map())
    return stores.get(name)!
  }
  const key = (r: string | { url: string }) => (typeof r === 'string' ? r : r.url)
  const caches = {
    open: async (name: string) => {
      const m = store(name)
      return {
        addAll: async (reqs: Request[]) => {
          for (const r of reqs) {
            precached.push(r)
            m.set(r.url, new Response(`cached ${r.url}`))
          }
        },
        put: async (r: { url: string }, res: Response) => {
          if (opts.failPut) throw new DOMException('Quota exceeded', 'QuotaExceededError')
          m.set(key(r), res)
        },
        match: async (r: string | { url: string }, opts?: { ignoreVary?: boolean }) => {
          matchOptions.push(opts)
          return m.get(key(r))?.clone()
        },
      }
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  }
  const matchOptions: unknown[] = []
  const listeners: Record<string, Listener> = {}
  const posted: { id: string; message: unknown }[] = []
  const timers: ({ fn: () => void; ms: number } | null)[] = []
  const fetched: Req[] = []
  const state = { skipped: 0, claimed: 0 }
  const self = {
    addEventListener: (type: string, fn: Listener) => { listeners[type] = fn },
    registration: { scope: SCOPE },
    location: { origin: 'https://app.test' },
    clients: {
      // Like the real postMessage, the page gets a structured clone (which also leaves the sandbox's realm).
      get: async (id: string) => ({ postMessage: (message: unknown) => posted.push({ id, message: structuredClone(message) }) }),
      claim: async () => { state.claimed++ },
    },
    skipWaiting: () => { state.skipped++ },
  }
  vm.runInNewContext(fillServiceWorker(template, FILES, 'testver1'), {
    self, caches, Request, Response, Headers, URL, JSON, console,
    fetch: (req: Req) => { fetched.push(req); return network(req) },
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
    clearTimeout: (id: number) => { timers[id - 1] = null },
  })

  const fire = (type: string, extra: Record<string, unknown> = {}) => {
    const waits: Promise<unknown>[] = []
    let response: Promise<Response> | undefined
    listeners[type]({ ...extra, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => { response = Promise.resolve(p) } })
    return { waits, response: () => response }
  }
  const get = (url: string, mode = 'cors', method = 'GET', authorization: string | null = 'Bearer user-jwt') =>
    fire('fetch', {
      request: { url, method, mode, headers: new Headers({ apikey: 'sb_publishable_key', ...(authorization ? { Authorization: authorization } : {}) }) },
      clientId: 'page-1', resultingClientId: '',
    })
  const runTimers = (ms: number) => timers.forEach((t, i) => { if (t && t.ms <= ms) { timers[i] = null; t.fn() } })
  return { stores, store, precached, matchOptions, posted, timers, fetched, state, fire, get, runTimers }
}

const saved = (body: string, date = DATE) => new Response(body, { status: 200, headers: { Date: date } })

test('install: precaches the file list (relative to the scope) into raqib-shell-<version>, without skipWaiting', async () => {
  const w = worker()
  await Promise.all(w.fire('install').waits)
  assert.deepEqual([...w.store('raqib-shell-testver1').keys()], [`${SCOPE}index.html`, `${SCOPE}assets/a.js`])
  assert.ok(w.precached.every((r) => r.cache === 'no-cache'))
  assert.equal(w.state.skipped, 0)
})

test('install after an update: an unchanged assets/ file (named by its content) is copied from the old shell, the rest downloaded', async () => {
  const w = worker()
  w.store('raqib-shell-old1').set(`${SCOPE}assets/a.js`, new Response('old a.js'))
  w.store('raqib-shell-old1').set(`${SCOPE}index.html`, new Response('old index'))
  await Promise.all(w.fire('install').waits)
  assert.deepEqual(w.precached.map((r) => r.url), [`${SCOPE}index.html`])
  assert.equal(await w.store('raqib-shell-testver1').get(`${SCOPE}assets/a.js`)!.text(), 'old a.js')
  assert.equal(await w.store('raqib-shell-testver1').get(`${SCOPE}index.html`)!.text(), `cached ${SCOPE}index.html`)
})

test('activate: deletes the other raqib-shell-* caches, keeps the current shell, raqib-data and other caches, claims clients', async () => {
  const w = worker()
  for (const name of ['raqib-shell-old1', 'raqib-shell-testver1', 'raqib-data', 'something-else']) w.store(name)
  await Promise.all(w.fire('activate').waits)
  assert.deepEqual([...w.stores.keys()].sort(), ['raqib-data', 'raqib-shell-testver1', 'something-else'])
  assert.equal(w.state.claimed, 1)
})

test('REST GET: network first; a 200 answer is returned and saved in raqib-data', async () => {
  const w = worker(async () => saved('[1]'))
  w.store('raqib-data').set(REST, saved('[0]'))
  const ev = w.get(REST)
  const res = await ev.response()!
  assert.equal(await res.text(), '[1]')
  await Promise.all(ev.waits)
  assert.equal(await w.store('raqib-data').get(REST)!.clone().text(), '[1]')
  assert.deepEqual(w.posted, [])
})

test('REST GET: a non-200 answer is returned as-is and does not replace the saved copy', async () => {
  const w = worker(async () => new Response('{"message":"boom"}', { status: 500 }))
  w.store('raqib-data').set(REST, saved('[0]'))
  const ev = w.get(REST)
  assert.equal((await ev.response()!).status, 500)
  await Promise.all(ev.waits)
  assert.equal(await w.store('raqib-data').get(REST)!.clone().text(), '[0]')
})

test('REST GET: network failure serves the saved copy and tells the asking page the saved Date', async () => {
  const w = worker()
  w.store('raqib-data').set(REST, saved('[0]'))
  const res = await w.get(REST).response()!
  assert.equal(await res.text(), '[0]')
  assert.deepEqual(w.posted, [{ id: 'page-1', message: { type: 'saved-data', savedAt: DATE } }])
  assert.ok(w.matchOptions.some((o) => (o as { ignoreVary?: boolean } | undefined)?.ignoreVary === true))
})

test('REST GET: no answer within 5 s serves the saved copy and tells the asking page', async () => {
  const w = worker(() => new Promise(() => {}))
  w.store('raqib-data').set(REST, saved('[0]'))
  const ev = w.get(REST)
  assert.ok(w.timers.some((t) => t?.ms === 5000))
  w.runTimers(5000)
  assert.equal(await (await ev.response()!).text(), '[0]')
  assert.deepEqual(w.posted, [{ id: 'page-1', message: { type: 'saved-data', savedAt: DATE } }])
})

test('REST GET: a network answer that arrives after the timeout still refreshes the saved copy', async () => {
  let answer!: (r: Response) => void
  const w = worker(() => new Promise((resolve) => { answer = resolve }))
  w.store('raqib-data').set(REST, saved('[0]'))
  const ev = w.get(REST)
  w.runTimers(5000)
  assert.equal(await (await ev.response()!).text(), '[0]')
  answer(saved('[2]'))
  await Promise.all(ev.waits)
  assert.equal(await w.store('raqib-data').get(REST)!.clone().text(), '[2]')
})

test('REST GET: no network and no saved copy answers 504 (not retried by postgrest-js) with RAQIB_OFFLINE JSON', async () => {
  const w = worker()
  const res = await w.get(REST).response()!
  assert.equal(res.status, 504)
  assert.deepEqual(await res.json(), { message: 'RAQIB_OFFLINE', code: 'RAQIB_OFFLINE' })
})

test('non-GET requests are not handled and never reach fetch from the worker', () => {
  const w = worker()
  assert.equal(w.get(REST, 'cors', 'POST').response(), undefined)
  assert.equal(w.get(`${SCOPE}index.html`, 'same-origin', 'PATCH').response(), undefined)
  assert.deepEqual(w.fetched, [])
})

test('auth requests and other origins are not handled', () => {
  const w = worker()
  assert.equal(w.get('https://x.supabase.co/auth/v1/token?grant_type=refresh_token').response(), undefined)
  assert.equal(w.get('https://other.test/lib.js').response(), undefined)
  assert.equal(w.get(`${SCOPE}not-in-the-build.txt`).response(), undefined)
  assert.deepEqual(w.fetched, [])
})

test('message SKIP_WAITING calls skipWaiting(); other messages do nothing', () => {
  const w = worker()
  w.fire('message', { data: { type: 'HELLO' } })
  w.fire('message', { data: null })
  assert.equal(w.state.skipped, 0)
  w.fire('message', { data: { type: 'SKIP_WAITING' } })
  assert.equal(w.state.skipped, 1)
})

test('navigation in scope and same-origin shell files come from the cache first', async () => {
  const w = worker(async () => new Response('from network'))
  await Promise.all(w.fire('install').waits)
  assert.equal(await (await w.get(SCOPE, 'navigate').response()!).text(), `cached ${SCOPE}index.html`)
  assert.equal(await (await w.get(`${SCOPE}assets/a.js`).response()!).text(), `cached ${SCOPE}assets/a.js`)
  assert.deepEqual(w.fetched, [])
})

test('REST GET without a user token (anon key as bearer, or none) is not handled: never saved, never served saved data', () => {
  const w = worker(async () => saved('[]'))
  w.store('raqib-data').set(REST, saved('[0]'))
  assert.equal(w.get(REST, 'cors', 'GET', 'Bearer sb_publishable_key').response(), undefined)
  assert.equal(w.get(REST, 'cors', 'GET', null).response(), undefined)
  assert.deepEqual(w.fetched, [])
})

test('REST GET marked X-Raqib-Fresh (a backup) is not handled: the page gets the network or an error, never saved data', () => {
  const w = worker(async () => saved('[]'))
  w.store('raqib-data').set(REST, saved('[0]'))
  const headers = new Headers({ apikey: 'sb_publishable_key', Authorization: 'Bearer user-jwt', 'X-Raqib-Fresh': '1' })
  const ev = w.fire('fetch', { request: { url: REST, method: 'GET', mode: 'cors', headers }, clientId: 'page-1', resultingClientId: '' })
  assert.equal(ev.response(), undefined)
  assert.deepEqual(w.fetched, [])
})

test('REST GET: a 401 (sign-in expired while reconnecting) serves the saved copy and tells the asking page', async () => {
  const w = worker(async () => new Response('{"message":"JWT expired"}', { status: 401 }))
  w.store('raqib-data').set(REST, saved('[0]'))
  assert.equal(await (await w.get(REST).response()!).text(), '[0]')
  assert.deepEqual(w.posted, [{ id: 'page-1', message: { type: 'saved-data', savedAt: DATE } }])
})

test('REST GET: a 200 answer is returned even when saving it fails (full disk)', async () => {
  const w = worker(async () => saved('[1]'), { failPut: true })
  const ev = w.get(REST)
  const res = await ev.response()!
  assert.equal(res.status, 200)
  assert.equal(await res.text(), '[1]')
  await Promise.all(ev.waits)
})

test('REST GET: the saved copy carries the time it was saved, reported even when the answer had no readable Date', async () => {
  let online = true
  const w = worker(async () => (online ? new Response('[1]', { status: 200 }) : Promise.reject(new TypeError('Failed to fetch'))))
  const first = w.get(REST)
  await first.response()
  await Promise.all(first.waits)
  online = false
  assert.equal(await (await w.get(REST).response()!).text(), '[1]')
  const at = Date.parse((w.posted[0]?.message as { savedAt: string }).savedAt)
  assert.ok(Math.abs(Date.now() - at) < 60_000)
})

test('REST GET: with no saved copy, a slow answer is waited for (no 5 s cut-off)', async () => {
  let answer!: (r: Response) => void
  const w = worker(() => new Promise((resolve) => { answer = resolve }))
  const ev = w.get(REST)
  w.runTimers(5000)
  let settled = false
  void ev.response()!.then(() => { settled = true })
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(settled, false)
  answer(saved('[3]'))
  assert.equal(await (await ev.response()!).text(), '[3]')
})
