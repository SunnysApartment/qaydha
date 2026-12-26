import type { Session } from '@supabase/supabase-js'
import { withTimeout } from './timeout.ts'

/** Where supabase-js keeps the session: sb-<project ref>-auth-token. */
export const storageKey = (supabaseUrl: string) => `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`

// A sign-in not refreshed online for this long no longer works offline: a lost phone stops showing the data.
export const OFFLINE_DAYS = 14

/** The stored session, if it is usable to stay signed in (has a user and a refresh token, refreshed within OFFLINE_DAYS). */
export function storedSession(raw: string | null, now = Date.now()): Session | null {
  try {
    const s = JSON.parse(raw ?? 'null') as Session | null
    const fresh = (s?.expires_at ?? 0) * 1000 > now - OFFLINE_DAYS * 86_400_000
    return s?.user?.id && s.refresh_token && fresh ? s : null
  } catch {
    return null
  }
}

/**
 * Removes a stored sign-in that can't be used (older than OFFLINE_DAYS, or broken) before supabase-js starts:
 * otherwise its refresh token would sign the phone back in as soon as it is online. Raqib then asks for the password.
 */
export function dropStaleSession(storage: { getItem(k: string): string | null; removeItem(k: string): void }, key: string, now = Date.now()) {
  const raw = storage.getItem(key)
  if (raw !== null && !storedSession(raw, now)) storage.removeItem(key)
}

/** Offline, answer from the phone at once instead of waiting on server retries; online, ask, and fall back to
 *  the phone's copy when the answer is a network failure (`failed`) or takes longer than `waitMs`. */
export const offlineFirst = <T>(online: () => boolean, ask: () => Promise<T>, offline: () => T, failed: (r: T) => boolean = () => false, waitMs?: number) =>
  async (): Promise<T> => {
    if (!online()) return offline()
    const timedOut = Symbol('timed out')
    const r = waitMs === undefined ? await ask() : await withTimeout<T | typeof timedOut>(ask(), waitMs, () => timedOut)
    return r === timedOut || failed(r) ? offline() : r
  }
