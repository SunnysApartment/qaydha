import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropStaleSession, offlineFirst, storageKey, storedSession } from './session.ts'

const NOW = Date.parse('2026-10-26T12:00:00Z')
const session = { access_token: 'a', refresh_token: 'r', expires_at: NOW / 1000 - 3600, user: { id: 'u1' } }

test('storedSession: returns a stored session that has a user and a refresh token', () => {
  assert.deepEqual(storedSession(JSON.stringify(session), NOW), session)
})

test('storedSession: null when nothing is stored', () => {
  assert.equal(storedSession(null), null)
})

test('storedSession: null when the stored value is corrupt', () => {
  assert.equal(storedSession('{"access_token": "a", "refresh_tok'), null)
  assert.equal(storedSession('null'), null)
})

test('storedSession: null without a refresh token', () => {
  assert.equal(storedSession(JSON.stringify({ ...session, refresh_token: '' })), null)
  assert.equal(storedSession(JSON.stringify({ ...session, refresh_token: undefined })), null)
})

test('storedSession: null without a user id', () => {
  assert.equal(storedSession(JSON.stringify({ ...session, user: undefined })), null)
  assert.equal(storedSession(JSON.stringify({ ...session, user: {} })), null)
})

test('storageKey: first hostname label of the Supabase URL', () => {
  assert.equal(storageKey('https://abcdefghijklmnopqrst.supabase.co'), 'sb-abcdefghijklmnopqrst-auth-token')
})

test('offlineFirst: offline it answers from the phone at once, without asking the server', async () => {
  let asked = 0
  const get = offlineFirst(() => false, async () => { asked++; return 'server' }, () => 'phone')
  assert.equal(await get(), 'phone')
  assert.equal(asked, 0)
})

test('offlineFirst: online it asks the server as usual', async () => {
  const get = offlineFirst(() => true, async () => 'server', () => 'phone')
  assert.equal(await get(), 'server')
})

test("offlineFirst: online, an answer marked as a network failure falls back to the phone's copy", async () => {
  const get = offlineFirst(() => true, async () => 'network error', () => 'phone', (r) => r === 'network error')
  assert.equal(await get(), 'phone')
})

test('offlineFirst: online, any other answer from the server is kept (a revoked sign-in still signs out)', async () => {
  const get = offlineFirst(() => true, async () => 'refused', () => 'phone', (r) => r === 'network error')
  assert.equal(await get(), 'refused')
})

test("offlineFirst: online, a sign-in check that hangs falls back to the phone's copy after the wait", async () => {
  const get = offlineFirst(() => true, () => new Promise<string>(() => {}), () => 'phone', () => false, 10)
  assert.equal(await get(), 'phone')
})

test('storedSession: null once the sign-in was last refreshed more than 14 days ago (a lost phone stops showing data offline)', () => {
  const DAY = 86400
  assert.deepEqual(storedSession(JSON.stringify({ ...session, expires_at: NOW / 1000 - 13 * DAY }), NOW)?.user.id, 'u1')
  assert.equal(storedSession(JSON.stringify({ ...session, expires_at: NOW / 1000 - 15 * DAY }), NOW), null)
  assert.equal(storedSession(JSON.stringify({ ...session, expires_at: undefined }), NOW), null)
})

test('dropStaleSession: a sign-in older than 14 days is removed before supabase-js starts, so it asks for the password again', () => {
  const store = new Map<string, string>()
  const storage = { getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => { store.delete(k) } }
  store.set('key', JSON.stringify({ ...session, expires_at: NOW / 1000 - 15 * 86400 }))
  dropStaleSession(storage, 'key', NOW)
  assert.equal(store.has('key'), false)
  store.set('key', JSON.stringify(session))
  dropStaleSession(storage, 'key', NOW)
  assert.equal(store.has('key'), true, 'a recent sign-in stays')
  store.delete('key')
  dropStaleSession(storage, 'key', NOW) // nothing stored: nothing to do
  assert.equal(store.has('key'), false)
})
