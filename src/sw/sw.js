// Raqib service worker (classic script). vite.config.ts fills in the version and the build's file list.
const VERSION = '__VERSION__'
const FILES = __FILES__
const SHELL = 'raqib-shell-' + VERSION
const DATA = 'raqib-data'
const TIMEOUT_MS = 5000
const OFFLINE = { message: 'RAQIB_OFFLINE', code: 'RAQIB_OFFLINE' }
const SAVED_AT = 'X-Raqib-Saved-At'
const scope = self.registration.scope
const INDEX = new URL('index.html', scope).href
const SHELL_URLS = new Set(FILES.map((f) => new URL(f, scope).href))

self.addEventListener('install', (event) => {
  // No skipWaiting: a new version waits until the page asks (SKIP_WAITING).
  event.waitUntil(precache())
})

/**
 * Files under assets/ are named by their content, so one the last version already saved is copied over instead of
 * downloaded again: an update fetches only what changed. The rest is fetched all or nothing, with 'no-cache': always
 * checked with the server, so GitHub Pages' max-age can't put an old index.html in a new shell, yet an unchanged
 * icon comes back as a short "not modified" instead of the whole file.
 */
async function precache() {
  const cache = await caches.open(SHELL)
  const olds = await Promise.all((await caches.keys())
    .filter((k) => k.startsWith('raqib-shell-') && k !== SHELL).map((k) => caches.open(k)))
  const downloads = []
  for (const f of FILES) {
    const url = new URL(f, scope).href
    let kept
    if (f.startsWith('assets/')) for (const old of olds) if ((kept = await old.match(url))) break
    if (kept) await cache.put(url, kept)
    else downloads.push(new Request(url, { cache: 'no-cache' }))
  }
  await cache.addAll(downloads)
}

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('raqib-shell-') && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()))
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin === self.location.origin) {
    // HashRouter: every page is index.html.
    const page = req.mode === 'navigate' && req.url.startsWith(scope)
    if (!page && !SHELL_URLS.has(req.url)) return
    event.respondWith(caches.open(SHELL).then((c) => c.match(page ? INDEX : req.url)).then((hit) => hit || fetch(req)))
  } else if (url.pathname.startsWith('/rest/v1/') && hasUserToken(req)) {
    // The app's only cross-origin calls are to Supabase, so this is its REST API.
    event.respondWith(fromRest(event, req))
  }
})

/**
 * Signed-in requests only: an anon-key request sees no rows (RLS), and its empty answer must never replace saved data.
 * A backup (X-Raqib-Fresh) is left to the network too: an old saved copy must never pass as a fresh backup.
 */
function hasUserToken(req) {
  const auth = req.headers.get('Authorization')
  return !!auth && auth !== 'Bearer ' + req.headers.get('apikey') && !req.headers.has('X-Raqib-Fresh')
}

/** Network first. A slow or failed network, or an expired sign-in (401), falls back to the saved copy. */
function fromRest(event, req) {
  let saving = Promise.resolve()
  const network = fetch(req).then((res) => {
    // Saved in the background: a slow or full disk never holds up the answer.
    if (res.status === 200) saving = stamp(res.clone()).then((copy) => caches.open(DATA).then((c) => c.put(req, copy))).catch(() => {})
    return res
  })
  // Registered now, inside the fetch event, so an answer after the timeout still refreshes the saved copy.
  event.waitUntil(network.then(() => saving, () => {}))
  return new Promise((resolve) => {
    let settled = false
    const answer = (res) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(res)
    }
    const useSaved = async (orElse) => {
      const hit = await (await caches.open(DATA)).match(req, { ignoreVary: true })
      if (settled) return
      if (hit) {
        await tell(event, hit)
        answer(hit)
      } else if (orElse) {
        answer(orElse())
      } // no copy yet: keep waiting for the network, however slow
    }
    const timer = setTimeout(() => useSaved(null), TIMEOUT_MS)
    network.then((res) => (res.status === 401 ? useSaved(() => res) : answer(res)), () => useSaved(offline))
  })
}

/** A copy that records when it was saved: a cross-origin answer's Date header isn't readable here. */
async function stamp(res) {
  const headers = new Headers(res.headers)
  headers.set(SAVED_AT, new Date().toUTCString())
  return new Response(await res.arrayBuffer(), { status: res.status, statusText: res.statusText, headers })
}

async function tell(event, hit) {
  const client = await self.clients.get(event.clientId || event.resultingClientId)
  client?.postMessage({ type: 'saved-data', savedAt: hit.headers.get(SAVED_AT) ?? hit.headers.get('Date') ?? '' })
}

// 504, not 503: postgrest-js retries 503, which would only delay the "isn't saved" message.
const offline = () => new Response(JSON.stringify(OFFLINE), { status: 504, headers: { 'Content-Type': 'application/json' } })
