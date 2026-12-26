import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js'
import { noteLinkAsked, sessionStore } from '@/lib/authLinks'
import { dropStaleSession, offlineFirst, storageKey, storedSession } from '@/lib/session'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** Storage key of the session supabase-js keeps on this phone. */
export const sessionKey = url ? storageKey(url) : ''

// "Keep me signed in": on unless the sign-in form said otherwise. Off, the session lives only until the browser closes.
const REMEMBER = 'raqib.remember'
export const remembered = () => {
  try {
    return localStorage.getItem(REMEMBER) !== '0'
  } catch {
    return true
  }
}
export const setRemember = (on: boolean) => {
  try {
    localStorage.setItem(REMEMBER, on ? '1' : '0')
  } catch { /* blocked storage: nothing is kept anyway */ }
}
export const authStorage = sessionStore(() => localStorage, () => sessionStorage, remembered)

// Not opened online for 14 days (a lost phone): forget the sign-in before the client reads it.
if (url) dropStaleSession(authStorage, sessionKey)

// null when .env is missing, so the app still runs locally without a backend.
// detectSessionInUrl off: the app reads a sign-in link itself, only at start-up (lib/auth.tsx), so a stray address
// with tokens is never picked up. PKCE: Google's return carries a one-time code that works only in this browser.
export const supabase = url && anonKey
  ? createClient(url, anonKey, { auth: { detectSessionInUrl: false, flowType: 'pkce', storage: authStorage } })
  : null

/** The app's own address (no page, no query): where Google and the emails send people back. */
export const appUrl = () => new URL('.', location.href).toString()

/** Where an email we ask for (new account, password reset, new address) sends people back; notes that this browser
 *  asked, so its link opens here without a question (lib/auth.tsx). */
export const emailReturnUrl = () => {
  noteLinkAsked(() => localStorage)
  return appUrl()
}

/** What the project allows: Google sign-in, new accounts, Face ID sign-in, the demo. null when it can't be asked (offline). */
export async function authOptions(): Promise<{ google: boolean; signUp: boolean; passkeys: boolean; demo: boolean } | null> {
  if (!url || !anonKey) return null
  try {
    const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: anonKey } })
    if (!res.ok) return null
    const s = (await res.json()) as { external?: Record<string, boolean>; disable_signup?: boolean; passkeys_enabled?: boolean }
    return { google: !!s.external?.google, signUp: !s.disable_signup, passkeys: !!s.passkeys_enabled, demo: !!s.external?.anonymous_users }
  } catch {
    return null
  }
}

/** The session kept on this phone, if usable (null when storage is blocked). */
export function readStoredSession() {
  return storedSession(authStorage.getItem(sessionKey))
}

if (supabase) {
  // supabase-js asks for the session before every request; offline, answer from the phone instead of
  // waiting ~25 s on token-refresh retries (the service worker serves saved data whatever the token).
  // Online but the refresh failed on the network, or hangs for 5 s: also the phone's session, or requests would go
  // out as anon (RLS: empty lists) or wait minutes. A real refusal (revoked sign-in) still comes through and signs out.
  const ask = supabase.auth.getSession.bind(supabase.auth)
  supabase.auth.getSession = offlineFirst(() => navigator.onLine, ask, () => {
    const session = readStoredSession()
    return session ? { data: { session }, error: null } : { data: { session: null }, error: null }
  }, (r) => !r.data.session && !!r.error && isAuthRetryableFetchError(r.error) && !!readStoredSession(), 5000)
}
