// Several accounts on one phone, and the profile form's checks. Relative imports only so `node --test` runs it.
import type { TranslationKey } from '../i18n/en.ts'
import { OFFLINE_DAYS } from './session.ts'

/**
 * An account signed in on this phone but not the one in use: enough to show it, and its sign-in to switch back.
 * Only accounts not in use are saved, so a saved refresh token is never also being refreshed (Supabase revokes a
 * session whose old refresh token is used again).
 */
export type SavedAccount = {
  id: string
  email: string
  name: string | null
  session: { access_token: string; refresh_token: string }
  /** When it was saved: after OFFLINE_DAYS it is dropped, as the account in use is (a lost phone). */
  savedAt: number
}

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
type Stores = { lasting: () => Store; tab: () => Store }
const KEY = 'raqib.accounts'

function read(store: () => Store, now = Date.now()): SavedAccount[] {
  try {
    const list = JSON.parse(store().getItem(KEY) ?? '[]') as SavedAccount[]
    const fresh = (a: SavedAccount) => a.savedAt > now - OFFLINE_DAYS * 86_400_000
    return Array.isArray(list) ? list.filter((a) => a?.id && a.session?.refresh_token && a.session.access_token && fresh(a)) : []
  } catch {
    return []
  }
}
function write(store: () => Store, list: SavedAccount[]) {
  try {
    if (list.length) store().setItem(KEY, JSON.stringify(list))
    else store().removeItem(KEY)
  } catch { /* blocked storage: nothing is kept */ }
}

/** The saved accounts: those kept ("keep me signed in") first, then those that end when the browser closes. */
export const listAccounts = (s: Stores, now = Date.now()): SavedAccount[] => [...read(s.lasting, now), ...read(s.tab, now)]

/** Saves an account where its sign-in belongs (lasting or this browser session), replacing an older copy. */
export function rememberAccount(s: Stores, account: Omit<SavedAccount, 'savedAt'>, keep: boolean, now = Date.now()) {
  forgetAccount(s, account.id)
  const store = keep ? s.lasting : s.tab
  write(store, [...read(store, now), { ...account, savedAt: now }])
}

export function forgetAccount(s: Stores, id: string) {
  for (const store of [s.lasting, s.tab]) write(store, read(store).filter((a) => a.id !== id))
}

/** A username as stored (lower case, trimmed), or why it can't be one. Empty means no username. */
export function usernameOf(raw: string): { value: string | null } | { problem: TranslationKey } {
  const value = raw.trim().toLowerCase()
  if (!value) return { value: null }
  return /^[a-z0-9_.]{3,30}$/.test(value) ? { value } : { problem: 'profile.err.username' }
}

/** A phone number the database takes (digits, an optional +, spaces, dashes, brackets), or why not. Empty is fine. */
export const phoneProblem = (raw: string): TranslationKey | null => {
  const v = raw.trim()
  if (!v) return null
  return /^\+?[0-9 ()-]{6,20}$/.test(v) && v.replace(/\D/g, '').length >= 6 ? null : 'profile.err.phone'
}
