import { test } from 'node:test'
import assert from 'node:assert/strict'
import { forgetAccount, listAccounts, phoneProblem, rememberAccount, usernameOf, type SavedAccount } from './accounts.ts'

const fakeStorage = () => {
  const m = new Map<string, string>()
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
const acct = (id: string, email = `${id}@x.test`): Omit<SavedAccount, 'savedAt'> => ({
  id, email, name: null, session: { access_token: `a-${id}`, refresh_token: `r-${id}` },
})

test('saved accounts: a kept account goes to the lasting store, a not-kept one to the tab\'s; listed together, one entry each', () => {
  const lasting = fakeStorage()
  const tab = fakeStorage()
  const stores = { lasting: () => lasting, tab: () => tab }
  rememberAccount(stores, acct('a'), true)
  rememberAccount(stores, acct('b'), false)
  assert.deepEqual(listAccounts(stores).map((a) => a.id), ['a', 'b'])
  // saved again (newer sign-in), now not kept: moves, never in both
  rememberAccount(stores, { ...acct('a'), session: { access_token: 'a2', refresh_token: 'r2' } }, false)
  assert.deepEqual(listAccounts(stores).map((a) => `${a.id}:${a.session.refresh_token}`), ['b:r-b', 'a:r2'])
  assert.equal(JSON.parse(lasting.m.get('raqib.accounts') ?? '[]').length, 0)
  forgetAccount(stores, 'a')
  assert.deepEqual(listAccounts(stores).map((a) => a.id), ['b'])
})

test('saved accounts: broken or blocked storage reads as no accounts and never throws', () => {
  const broken = fakeStorage()
  broken.setItem('raqib.accounts', '{not json')
  const blocked = () => { throw new DOMException('denied', 'SecurityError') }
  assert.deepEqual(listAccounts({ lasting: () => broken, tab: blocked }), [])
  rememberAccount({ lasting: blocked, tab: blocked }, acct('a'), true)
  forgetAccount({ lasting: blocked, tab: blocked }, 'a')
})

test('saved accounts: an entry without a refresh token is dropped when read', () => {
  const lasting = fakeStorage()
  lasting.setItem('raqib.accounts', JSON.stringify([{ ...acct('a'), savedAt: Date.now() }, { id: 'b', email: 'b', name: null, session: {}, savedAt: Date.now() }]))
  assert.deepEqual(listAccounts({ lasting: () => lasting, tab: () => fakeStorage() }).map((a) => a.id), ['a'])
})

test('saved accounts: one saved more than 14 days ago (a lost phone) is no longer listed, like the account in use', () => {
  const lasting = fakeStorage()
  const stores = { lasting: () => lasting, tab: () => fakeStorage() }
  const day = 86_400_000
  rememberAccount(stores, acct('old'), true, 0)
  rememberAccount(stores, acct('new'), true, 13 * day)
  assert.deepEqual(listAccounts(stores, 14 * day + 1).map((a) => a.id), ['new'])
  // saved before saving dates were kept: treated as old
  lasting.setItem('raqib.accounts', JSON.stringify([acct('legacy')]))
  assert.deepEqual(listAccounts(stores), [])
})

test('usernameOf: lower-cased and trimmed; 3–30 letters, digits, dot or underscore; empty means none', () => {
  assert.deepEqual(usernameOf('  Mona.A '), { value: 'mona.a' })
  assert.deepEqual(usernameOf(''), { value: null })
  assert.deepEqual(usernameOf('ab'), { problem: 'profile.err.username' })
  assert.deepEqual(usernameOf('has space'), { problem: 'profile.err.username' })
  assert.deepEqual(usernameOf('حمدون'), { problem: 'profile.err.username' })
  assert.deepEqual(usernameOf('a'.repeat(31)), { problem: 'profile.err.username' })
})

test('phoneProblem: digits with an optional + and spaces, dashes or brackets; empty is fine', () => {
  assert.equal(phoneProblem('+20 100 123 4567'), null)
  assert.equal(phoneProblem('(02) 2345-6789'), null)
  assert.equal(phoneProblem(''), null)
  assert.equal(phoneProblem('call me'), 'profile.err.phone')
  assert.equal(phoneProblem('12345'), 'profile.err.phone')
})
