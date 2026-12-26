import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authErrorKey, linkAsked, noteLinkAsked, readAuthLink, sessionStore, withoutAuthLink } from './authLinks.ts'

test('readAuthLink: a Google return (?code=) and an email link (?token_hash=&type=) are read; anything else is not', () => {
  assert.deepEqual(readAuthLink('?code=abc'), { kind: 'code', code: 'abc' })
  assert.deepEqual(readAuthLink('?token_hash=t1&type=recovery'), { kind: 'token', tokenHash: 't1', type: 'recovery' })
  assert.deepEqual(readAuthLink('?token_hash=t2&type=email'), { kind: 'token', tokenHash: 't2', type: 'email' })
  assert.deepEqual(readAuthLink('?token_hash=t3&type=email_change'), { kind: 'token', tokenHash: 't3', type: 'email_change' })
  assert.equal(readAuthLink('?token_hash=t4&type=magiclink'), null, 'only the three emails the app sends')
  assert.equal(readAuthLink('?token_hash=&type=recovery'), null)
  assert.equal(readAuthLink('?kind=personal'), null)
  assert.equal(readAuthLink(''), null)
  // A failed Google sign-in comes back with an error instead of a code.
  assert.deepEqual(readAuthLink('?error=access_denied&error_description=User+cancelled'), { kind: 'error', message: 'User cancelled' })
})

test('withoutAuthLink: drops only the sign-in parts of the address, keeping the page (#/…) and other parts', () => {
  assert.equal(withoutAuthLink('https://x.io/raqib/?code=abc#/'), 'https://x.io/raqib/#/')
  assert.equal(withoutAuthLink('https://x.io/raqib/?token_hash=t&type=recovery&keep=1#/money'), 'https://x.io/raqib/?keep=1#/money')
  assert.equal(withoutAuthLink('https://x.io/raqib/?error=a&error_code=b&error_description=c'), 'https://x.io/raqib/')
})

test('authErrorKey: Supabase error codes become the app\'s messages; unknown ones keep Supabase\'s text', () => {
  assert.equal(authErrorKey({ code: 'invalid_credentials', message: 'Invalid login credentials' }), 'auth.err.invalid')
  assert.equal(authErrorKey({ code: 'email_not_confirmed', message: '' }), 'auth.err.notConfirmed')
  assert.equal(authErrorKey({ code: 'over_request_rate_limit', message: '' }), 'auth.err.tooMany')
  assert.equal(authErrorKey({ code: 'over_email_send_rate_limit', message: '' }), 'auth.err.tooMany')
  assert.equal(authErrorKey({ code: 'weak_password', message: '' }), 'auth.err.weak')
  assert.equal(authErrorKey({ code: 'same_password', message: '' }), 'auth.err.same')
  assert.equal(authErrorKey({ code: 'otp_expired', message: '' }), 'auth.err.linkExpired')
  assert.equal(authErrorKey({ code: 'flow_state_not_found', message: '' }), 'auth.err.linkExpired')
  assert.equal(authErrorKey({ code: 'signup_disabled', message: '' }), 'auth.err.signupDisabled')
  assert.equal(authErrorKey({ code: 'passkey_disabled', message: '' }), 'auth.err.passkeyOff')
  assert.equal(authErrorKey({ code: 'webauthn_credential_not_found', message: '' }), 'auth.err.passkeyUnknown')
  assert.equal(authErrorKey({ code: 'webauthn_credential_exists', message: '' }), 'auth.err.passkeyExists')
  assert.equal(authErrorKey({ code: 'too_many_passkeys', message: '' }), 'auth.err.passkeyTooMany')
  assert.equal(authErrorKey({ code: 'webauthn_verification_failed', message: '' }), 'auth.err.passkeyFailed')
  assert.equal(authErrorKey({ code: 'webauthn_challenge_expired', message: '' }), 'auth.err.passkeyFailed')
  assert.equal(authErrorKey({ code: 'something_new', message: 'Odd' }), null)
  assert.equal(authErrorKey({ message: 'Odd' }), null)
})

const fakeStorage = () => {
  const m = new Map<string, string>()
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

test('sessionStore: "keep me signed in" writes to the lasting store, otherwise to the one closed with the browser', () => {
  const local = fakeStorage()
  const tab = fakeStorage()
  let remember = true
  const store = sessionStore(() => local, () => tab, () => remember)
  store.setItem('k', 'v1')
  assert.deepEqual([local.m.get('k'), tab.m.get('k')], ['v1', undefined])
  remember = false
  store.setItem('k', 'v2')
  assert.deepEqual([local.m.get('k'), tab.m.get('k')], [undefined, 'v2'], 'moved, never in both')
  assert.equal(store.getItem('k'), 'v2')
  store.removeItem('k')
  assert.deepEqual([local.m.has('k'), tab.m.has('k')], [false, false])
})

test('sessionStore: blocked storage (private mode) reads as empty and writes nothing, without throwing', () => {
  const blocked = () => { throw new DOMException('denied', 'SecurityError') }
  const store = sessionStore(blocked, blocked, () => true)
  assert.equal(store.getItem('k'), null)
  store.setItem('k', 'v')
  store.removeItem('k')
})

test('linkAsked: an email link is trusted only when this browser asked for it within a day, and only once', () => {
  const m = new Map<string, string>()
  const kept = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
  const store = () => kept
  assert.equal(linkAsked(store, 1000), false, 'never asked here: someone else\'s link')
  noteLinkAsked(store, 1000)
  assert.equal(linkAsked(store, 2000), true)
  assert.equal(linkAsked(store, 3000), false, 'used up')
  noteLinkAsked(store, 0)
  assert.equal(linkAsked(store, 86_400_001), false, 'asked too long ago')
  const blocked = () => { throw new DOMException('denied', 'SecurityError') }
  noteLinkAsked(blocked)
  assert.equal(linkAsked(blocked), false)
})
