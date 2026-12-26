import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkPin, makePin, pinProblem, PIN_TRIES, shouldLock, shouldRemind, wrongTry } from './pinLock.ts'

test('pinProblem: 4 to 6 digits only', () => {
  assert.equal(pinProblem('1234'), null)
  assert.equal(pinProblem('123456'), null)
  assert.equal(pinProblem('123'), 'lock.err.pinFormat')
  assert.equal(pinProblem('1234567'), 'lock.err.pinFormat')
  assert.equal(pinProblem('12a4'), 'lock.err.pinFormat')
  assert.equal(pinProblem('١٢٣٤'), 'lock.err.pinFormat', 'Western digits, as the number pad types')
})

test('makePin / checkPin: the PIN is kept only as a salted hash; the right PIN opens, a wrong one doesn\'t', async () => {
  const cfg = await makePin('2468', 5)
  assert.ok(!JSON.stringify(cfg).includes('2468'), 'the PIN itself is never stored')
  assert.equal(cfg.lockAfterMin, 5)
  assert.equal(cfg.tries, 0)
  assert.equal(await checkPin(cfg, '2468'), true)
  assert.equal(await checkPin(cfg, '2469'), false)
  const again = await makePin('2468', 5)
  assert.notEqual(again.hash, cfg.hash, 'a new salt each time')
})

test('shouldLock: only with a PIN, and only after being away at least the chosen minutes', () => {
  const cfg = { salt: 's', hash: 'h', lockAfterMin: 5, tries: 0 }
  const now = 1_000_000_000
  assert.equal(shouldLock(null, now - 3_600_000, now), false, 'no PIN, no lock')
  assert.equal(shouldLock(cfg, now - 4 * 60_000, now), false)
  assert.equal(shouldLock(cfg, now - 5 * 60_000, now), true)
  assert.equal(shouldLock(cfg, null, now), true, 'never seen active on this phone: locked')
  assert.equal(shouldLock({ ...cfg, lockAfterMin: 0 }, now - 15_000, now), true, '0: every time the app is opened again')
  assert.equal(shouldLock({ ...cfg, lockAfterMin: 0 }, now - 1000, now), false, '…but not straight after a sign-in')
})

test('shouldRemind: the account uses the lock, with no PIN here and not skipped', () => {
  const cfg = { salt: 's', hash: 'h', lockAfterMin: 5, tries: 0 }
  assert.equal(shouldRemind(true, null, false), true, 'a new phone, or the icon added again')
  assert.equal(shouldRemind(true, cfg, false), false, 'a PIN is set here')
  assert.equal(shouldRemind(true, null, true), false, 'not on this phone')
  assert.equal(shouldRemind(false, null, false), false, 'never used the lock')
})

test('wrongTry: counts wrong tries; the last one says to sign out', () => {
  let cfg = { salt: 's', hash: 'h', lockAfterMin: 5, tries: 0 }
  for (let i = 1; i < PIN_TRIES; i++) {
    const r = wrongTry(cfg)
    assert.equal(r.signOut, false)
    assert.equal(r.left, PIN_TRIES - i)
    cfg = r.cfg
  }
  assert.equal(wrongTry(cfg).signOut, true)
})
