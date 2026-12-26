import type { PinConfig } from '@/lib/pinLock'

// The PIN lock's state on this phone, per account: its PIN (hashed) and when the app was last in use.
const pinKey = (userId: string) => `raqib.pin.${userId}`
const skipKey = (userId: string) => `raqib.pinSkip.${userId}`
const ACTIVE = 'raqib.lastActive'

const listeners = new Set<() => void>()
const changed = () => listeners.forEach((on) => on())
/** Calls `on` after a PIN is set, removed or skipped on this phone. */
export const onPinChange = (on: () => void) => {
  listeners.add(on)
  return () => { listeners.delete(on) }
}

export function readPin(userId: string): PinConfig | null {
  try {
    const cfg = JSON.parse(localStorage.getItem(pinKey(userId)) ?? 'null') as PinConfig | null
    return cfg?.hash && cfg.salt ? cfg : null
  } catch {
    return null
  }
}
export function savePin(userId: string, cfg: PinConfig) {
  try {
    localStorage.setItem(pinKey(userId), JSON.stringify(cfg))
    localStorage.removeItem(skipKey(userId)) // a PIN is used here again: if it is forgotten later, remind
  } catch { /* blocked storage: no lock can be kept */ }
  changed()
}
export function removePin(userId: string) {
  try {
    localStorage.removeItem(pinKey(userId))
  } catch { /* nothing kept */ }
  changed()
}

/** "Not on this phone": the reminder to set a PIN stays away here. A new copy of the app starts without it, so it asks. */
export function skipPin(userId: string) {
  try {
    localStorage.setItem(skipKey(userId), '1')
  } catch { /* blocked storage: hidden until the app reloads */ }
  changed()
}
export function pinSkipped(userId: string): boolean {
  try {
    return localStorage.getItem(skipKey(userId)) === '1'
  } catch {
    return false
  }
}

/** When the app was last in use on this phone (null: never noted). */
export function lastActive(): number | null {
  try {
    const v = Number(localStorage.getItem(ACTIVE))
    return v > 0 ? v : null
  } catch {
    return null
  }
}
/** Notes the app in use now: while it is on screen, when it is put away, and at every fresh sign-in. */
export function touchActivity() {
  try {
    localStorage.setItem(ACTIVE, String(Date.now()))
  } catch { /* blocked storage */ }
}

/** Forgets when the app was last in use: the next account to open asks for its PIN, if it has one (a switch). */
export function clearActivity() {
  try {
    localStorage.removeItem(ACTIVE)
  } catch { /* blocked storage */ }
}

/** Whether this browser can do Face ID / fingerprint sign-in (WebAuthn). */
export const browserPasskeys = () => typeof window !== 'undefined' && 'PublicKeyCredential' in window
