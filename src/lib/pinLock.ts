// The PIN lock on this phone (Stage 5): a lock, not a password. The PIN is kept only as a salted PBKDF2 hash.
// Relative imports only so `node --test` runs it.
import type { TranslationKey } from '../i18n/en.ts'

export type PinConfig = { salt: string; hash: string; lockAfterMin: number; tries: number }
/** Wrong PINs allowed before the app signs out of this phone. */
export const PIN_TRIES = 5
const ITERATIONS = 150_000

export const pinProblem = (pin: string): TranslationKey | null => (/^[0-9]{4,6}$/.test(pin) ? null : 'lock.err.pinFormat')

const b64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)))

async function hashPin(pin: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: ITERATIONS }, key, 256)
  return b64(bits)
}

export async function makePin(pin: string, lockAfterMin: number): Promise<PinConfig> {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)))
  return { salt, hash: await hashPin(pin, salt), lockAfterMin, tries: 0 }
}

export async function checkPin(cfg: PinConfig, pin: string): Promise<boolean> {
  const hash = await hashPin(pin, cfg.salt)
  // the same work whatever the first wrong character
  let diff = hash.length ^ cfg.hash.length
  for (let i = 0; i < Math.min(hash.length, cfg.hash.length); i++) diff |= hash.charCodeAt(i) ^ cfg.hash.charCodeAt(i)
  return diff === 0
}

// "Every time the app is opened" (0 minutes) still allows a moment, so a fresh sign-in or a quick glance away doesn't lock.
const GRACE_MS = 10_000

/** Locked when a PIN is set and the app was away at least the chosen minutes (or was never seen active here). */
export const shouldLock = (cfg: PinConfig | null, lastActive: number | null, now: number) =>
  !!cfg && (lastActive === null || now - lastActive >= Math.max(cfg.lockAfterMin * 60_000, GRACE_MS))

/** Remind to set a PIN: the account uses the lock, but this copy of the app has no PIN and wasn't told to skip it. */
export const shouldRemind = (usesLock: boolean, cfg: PinConfig | null, skipped: boolean) => usesLock && !cfg && !skipped

/** A wrong PIN: one more try counted; at PIN_TRIES the app signs out of this phone. */
export function wrongTry(cfg: PinConfig): { cfg: PinConfig; left: number; signOut: boolean } {
  const tries = cfg.tries + 1
  return { cfg: { ...cfg, tries }, left: PIN_TRIES - tries, signOut: tries >= PIN_TRIES }
}
