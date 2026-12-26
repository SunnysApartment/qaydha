import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js'
import type { TranslationKey } from '@/i18n/en'
import { translate } from '@/i18n/translate'
import { forgetAccount, listAccounts, rememberAccount, type SavedAccount } from '@/lib/accounts'
import { authErrorKey, linkAsked, readAuthLink, withoutAuthLink } from '@/lib/authLinks'
import { notifyDataChanged, offlineMessage } from '@/lib/data'
import { clearActivity, touchActivity } from '@/lib/appLock'
import { clearSavedData } from '@/lib/pwa'
import { authStorage, remembered, sessionKey, supabase } from '@/lib/supabase'
import { clearOutbox, setOwner } from '@/lib/sync'

/** A message for the sign-in page: one of the app's own, or Supabase's text when it has none. */
export type AuthNotice = { key: TranslationKey } | { text: string }

type AuthState = {
  session: Session | null
  loading: boolean
  /** Opened from a "reset your password" email: ask for the new password before anything else. */
  recovery: boolean
  notice: AuthNotice | null
  /** Signed out only to sign in another account: the sign-in page says so and offers a way back. */
  adding: boolean
}

const AuthContext = createContext<AuthState & { endRecovery: () => void }>({
  session: null, loading: true, recovery: false, notice: null, adding: false, endRecovery: () => {},
})

export const noticeOf = (e: { code?: string; message: string }): AuthNotice => {
  const key = authErrorKey(e)
  return key ? { key } : { text: e.message }
}

// Set by signOut() until the next sign-in: any other sign-out (a sign-in revoked or expired on the server) tells the
// user why.
let signingOut = false
// Set by addAccount() until the sign-out it causes is shown.
let addingAccount = false
// Set by switchAccount() while it signs in: a switch isn't a fresh sign-in, so the account's PIN is still asked.
let switching = false
// Set while the lock screen's Face ID runs: a sign-in as any other account is ignored, then undone.
let unlockingAs: string | null = null

/** Reads a sign-in link the page was opened with (Google's return, or one of our emails), then removes it from the
 *  address so a reload or a shared address never uses it again. */
async function takeLink(): Promise<{ recovery: boolean; notice: AuthNotice | null }> {
  const link = supabase && readAuthLink(location.search)
  if (!supabase || !link) return { recovery: false, notice: null }
  history.replaceState(history.state, '', withoutAuthLink(location.href))
  if (link.kind === 'error') return { recovery: false, notice: { text: link.message } }
  if (link.kind === 'code') {
    // A code comes back from Google, or from a reset email still using Supabase's default link (it says which).
    const { data, error } = await supabase.auth.exchangeCodeForSession(link.code)
    // auth-js returns redirectType here but its types leave it out.
    const recovery = (data as { redirectType?: string | null }).redirectType === 'recovery'
    return error ? { recovery: false, notice: noticeOf(error) } : { recovery, notice: null }
  }
  // Not asked for on this browser (perhaps someone else's link): say what it does first.
  if (!linkAsked(() => localStorage) && !confirm(translate('auth.linkConfirm'))) return { recovery: false, notice: null }
  const { error } = await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type })
  return error ? { recovery: false, notice: noticeOf(error) } : { recovery: link.type === 'recovery', notice: null }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, loading: !!supabase, recovery: false, notice: null, adding: false })

  useEffect(() => {
    if (!supabase) return
    // The owner is set before a session is shown, so another user's saved data and changes are cleared first.
    // setOwner also sends anything waiting once a session is known.
    const show = async (session: Session | null, extra: Partial<AuthState> = {}) => {
      // The account in use is never also a saved one (its old sign-in would stay a one-tap way in).
      if (session) forgetAccount(accountStores, session.user.id)
      await setOwner(session?.user.id ?? null)
      setState((s) => ({ ...s, session, loading: false, ...extra }))
    }
    let started = false
    void (async () => {
      const link = await takeLink()
      // Offline or unreachable, getSession answers with the session kept on the phone (lib/supabase.ts): stay signed in.
      const { data } = await supabase.auth.getSession()
      // Not kept ("keep me signed in" off) and the browser was closed: leave no saved data behind either.
      if (!data.session && !remembered()) await clearSavedData()
      started = true
      await show(data.session, link)
    })()
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      // Start-up is handled above; offline this event carries null even though the user is signed in.
      if (event === 'INITIAL_SESSION' || !started) return
      if (unlockingAs && session && session.user.id !== unlockingAs) return
      // A fresh token after a failed refresh: pages that showed saved data load the real data again.
      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') notifyDataChanged()
      if (event === 'PASSWORD_RECOVERY') return show(session, { recovery: true })
      if (event === 'SIGNED_OUT') {
        const adding = addingAccount
        addingAccount = false
        return show(null, { recovery: false, adding, notice: signingOut ? null : { key: 'auth.expired' } })
      }
      if (event === 'SIGNED_IN') {
        signingOut = false
        if (!switching) touchActivity()  // a fresh sign-in doesn't open on the PIN lock
      }
      return show(session, { notice: null, adding: false })
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const endRecovery = () => setState((s) => ({ ...s, recovery: false }))
  return <AuthContext.Provider value={{ ...state, endRecovery }}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)

/** Signs out on this phone even with no internet, and leaves nothing of the account behind. `keepChanges` (the PIN
 *  lock): changes not sent yet stay for this account's return; signing in to another account still deletes them. */
export async function signOut(keepChanges = false): Promise<void> {
  signingOut = true
  if (!keepChanges) clearOutbox()
  await clearSavedData()
  if (!supabase) return
  // This phone only: signing out here leaves the account signed in on its other phones and computers.
  if (navigator.onLine) await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
  // Offline with an expired token, signOut() keeps the session (auth-js returns early on the network
  // error), so remove it here; the local sign-out then makes no request and fires SIGNED_OUT → Login.
  authStorage.removeItem(sessionKey)
  await supabase.auth.signOut({ scope: 'local' })
}

// ───────── several accounts on this phone

const accountStores = { lasting: () => localStorage, tab: () => sessionStorage }
/** Accounts signed in on this phone but not in use. */
export const savedAccounts = () => listAccounts(accountStores)

const saveCurrent = (s: Session, name: string | null) => rememberAccount(accountStores, {
  id: s.user.id, email: s.user.email ?? '', name, session: { access_token: s.access_token, refresh_token: s.refresh_token },
}, remembered())

/** Keeps the account in use (its sign-in saved, not ended) and opens the sign-in page for another one. The caller makes
 *  sure no change is waiting to be sent: its saved data is cleared, as when switching. */
export async function addAccount(name: string | null): Promise<void> {
  if (!supabase) return
  const { data } = await supabase.auth.getSession()
  if (!data.session) return
  saveCurrent(data.session, name)
  addingAccount = true
  signingOut = true
  await clearSavedData()
  // With the session gone from storage, the local sign-out sends nothing, so the saved sign-in stays valid.
  authStorage.removeItem(sessionKey)
  await supabase.auth.signOut({ scope: 'local' })
}

/** Switches to a saved account; the one in use (if any) is saved for switching back. The caller makes sure no change is
 *  waiting to be sent. Returns a message when the switch can't happen. */
export async function switchAccount(target: SavedAccount, currentName: string | null): Promise<AuthNotice | null> {
  if (!supabase) return null
  if (!navigator.onLine) return { text: offlineMessage() }
  const { data } = await supabase.auth.getSession()
  const current = data.session
  if (current) saveCurrent(current, currentName)
  forgetAccount(accountStores, target.id)
  clearActivity()
  switching = true
  const { error } = await supabase.auth.setSession(target.session).finally(() => { switching = false })
  if (!error) return null
  const lostConnection = isAuthRetryableFetchError(error)
  // Only the internet failed: keep that account to try again. Otherwise its sign-in ended (signed out elsewhere).
  if (lostConnection) rememberAccount(accountStores, target, remembered())
  if (current) {
    forgetAccount(accountStores, current.user.id)
    touchActivity()
    await supabase.auth.setSession({ access_token: current.access_token, refresh_token: current.refresh_token })
  }
  return lostConnection ? { text: offlineMessage() } : { key: 'accounts.ended' }
}

/** The lock screen's Face ID: opens only when the passkey picked is this account's. Another account's passkey changes
 *  nothing (its sign-in is never shown, and this account's is put back). */
export async function unlockWithPasskey(userId: string): Promise<{ error?: { name: string; message: string; code?: string }; other?: true }> {
  if (!supabase) return {}
  const { data: before } = await supabase.auth.getSession()
  unlockingAs = userId
  try {
    const { data, error } = await supabase.auth.signInWithPasskey()
    if (error) return { error }
    if (data?.user?.id === userId) return {}
    const s = before.session
    if (s) await supabase.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token })
    return { other: true }
  } finally {
    unlockingAs = null
  }
}

/** Signs out of the account in use and forgets every other account saved on this phone. */
export async function signOutAll(): Promise<void> {
  for (const a of savedAccounts()) forgetAccount(accountStores, a.id)
  await signOut()
}

/** After deleting the account in use: forget it everywhere on this phone. */
export const forgetSaved = (id: string) => forgetAccount(accountStores, id)
