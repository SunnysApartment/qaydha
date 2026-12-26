// Sign-in links, sign-in errors and where the session is kept. Relative imports only so `node --test` runs it.
import type { TranslationKey } from '../i18n/en.ts'

/** The emails the app sends: confirm a new account, reset a password, confirm a new address. */
export type EmailLinkType = 'email' | 'recovery' | 'email_change'
const EMAIL_TYPES: readonly string[] = ['email', 'recovery', 'email_change'] satisfies EmailLinkType[]

export type AuthLink =
  | { kind: 'code'; code: string }                                   // back from Google
  | { kind: 'token'; tokenHash: string; type: EmailLinkType }      // a link from one of our emails
  | { kind: 'error'; message: string }                             // a sign-in that failed or was cancelled

const LINK_PARAMS = ['code', 'token_hash', 'type', 'error', 'error_code', 'error_description']

/** The sign-in a page address carries, if any. Read only on purpose at start-up (supabase-js doesn't look at links). */
export function readAuthLink(search: string): AuthLink | null {
  const p = new URLSearchParams(search)
  const code = p.get('code')
  if (code) return { kind: 'code', code }
  const tokenHash = p.get('token_hash')
  const type = p.get('type')
  if (tokenHash && type && EMAIL_TYPES.includes(type)) return { kind: 'token', tokenHash, type: type as EmailLinkType }
  const error = p.get('error_description') ?? p.get('error')
  return error ? { kind: 'error', message: error } : null
}

/** The address without the sign-in parts, so a reload or a shared address never reuses them. */
export function withoutAuthLink(href: string): string {
  const url = new URL(href)
  for (const k of LINK_PARAMS) url.searchParams.delete(k)
  return url.toString()
}

const ERROR_KEYS: Record<string, TranslationKey> = {
  invalid_credentials: 'auth.err.invalid',
  email_not_confirmed: 'auth.err.notConfirmed',
  over_request_rate_limit: 'auth.err.tooMany',
  over_email_send_rate_limit: 'auth.err.tooMany',
  weak_password: 'auth.err.weak',
  same_password: 'auth.err.same',
  otp_expired: 'auth.err.linkExpired',
  flow_state_not_found: 'auth.err.linkExpired',
  flow_state_expired: 'auth.err.linkExpired',
  bad_code_verifier: 'auth.err.linkExpired',
  signup_disabled: 'auth.err.signupDisabled',
  passkey_disabled: 'auth.err.passkeyOff',
  webauthn_credential_not_found: 'auth.err.passkeyUnknown',
  webauthn_credential_exists: 'auth.err.passkeyExists',
  too_many_passkeys: 'auth.err.passkeyTooMany',
  webauthn_verification_failed: 'auth.err.passkeyFailed',
  webauthn_challenge_not_found: 'auth.err.passkeyFailed',
  webauthn_challenge_expired: 'auth.err.passkeyFailed',
}

/** The app's message for a Supabase sign-in error, or null to show Supabase's own text. */
export const authErrorKey = (e: { code?: string; message: string }): TranslationKey | null => (e.code && ERROR_KEYS[e.code]) || null

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const quiet = <T>(f: () => T, fallback: T): T => {
  try {
    return f()
  } catch {
    return fallback
  }
}

/**
 * Where supabase-js keeps the session (and its sign-in helpers): the lasting store when "keep me signed in" is on,
 * otherwise the one the browser empties when it closes. A value lives in only one of them. Blocked storage (private
 * mode) just remembers nothing.
 */
export function sessionStore(lasting: () => Store, tab: () => Store, remember: () => boolean): Store {
  return {
    getItem: (k) => quiet(() => lasting().getItem(k), null) ?? quiet(() => tab().getItem(k), null),
    setItem: (k, v) => {
      const [keep, other] = remember() ? [lasting, tab] : [tab, lasting]
      quiet(() => keep().setItem(k, v), undefined)
      quiet(() => other().removeItem(k), undefined)
    },
    removeItem: (k) => {
      quiet(() => lasting().removeItem(k), undefined)
      quiet(() => tab().removeItem(k), undefined)
    },
  }
}

// An email link opened here signs this browser in to whichever account it was sent for. Trusted at once only when this
// browser asked for that email (otherwise someone could send their own link and have the person type into their account).
const ASKED = 'raqib.linkAsked'
const ASKED_MS = 86_400_000  // the links last an hour; a day is plenty and still ends

/** Notes that this browser just asked for an email with a link (new account, password reset, new address). */
export const noteLinkAsked = (store: () => Store, now = Date.now()) => quiet(() => store().setItem(ASKED, String(now)), undefined)

/** Whether this browser asked for the email link it was opened with; used up either way (one link, one pass). */
export function linkAsked(store: () => Store, now = Date.now()): boolean {
  const at = Number(quiet(() => store().getItem(ASKED), null))
  quiet(() => store().removeItem(ASKED), undefined)
  return at > 0 && now - at < ASKED_MS
}
