import { useEffect, useState, type FormEvent } from 'react'
import type { AuthError } from '@supabase/supabase-js'
import { AppVersion } from '@/components/AppVersion'
import { Field } from '@/components/common'
import { Logo } from '@/components/Logo'
import { PasswordInput } from '@/components/PasswordInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Fingerprint } from 'lucide-react'
import { Avatar } from '@/components/account/AccountMenu'
import { startDemo } from '@/components/account/DemoBanner'
import { browserPasskeys } from '@/lib/appLock'
import { noticeOf, savedAccounts, signOut, switchAccount, useAuth, type AuthNotice } from '@/lib/auth'
import { offlineMessage } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { appUrl, authOptions, emailReturnUrl, setRemember, supabase } from '@/lib/supabase'
import { useOutbox } from '@/lib/sync'

type Mode = 'signIn' | 'signUp' | 'forgot'

/** Supabase's answer as a message: no network reads as "needs internet", not "Failed to fetch". */
const problem = (e: { name: string; code?: string; message: string }): AuthNotice =>
  (e.name === 'AuthRetryableFetchError' ? { text: offlineMessage() } : noticeOf(e))

/** The sign-in page and its two neighbours: create an account, and forgot password. */
export default function Login() {
  const { t, lang, setLang } = usePrefs()
  const { notice, adding } = useAuth()
  // Kept after a PIN-lock sign-out, for that account's return.
  const unsent = useOutbox().length
  const [mode, setMode] = useState<Mode>('signIn')
  // Accounts still signed in on this phone (switched away from, or kept while adding one): back in without a password.
  const [others, setOthers] = useState(savedAccounts)
  const [email, setEmail] = useState('')
  const [remember, setRememberBox] = useState(true)
  const [sent, setSent] = useState<'signUp' | 'forgot' | null>(null)
  const [resent, setResent] = useState(false)
  const [error, setError] = useState<AuthNotice | null>(null)
  const [busy, setBusy] = useState(false)
  // What the project allows; unknown (offline) hides Google and "create an account" rather than offering a dead end.
  const [options, setOptions] = useState<{ google: boolean; signUp: boolean; passkeys: boolean; demo: boolean } | null>(null)
  useEffect(() => { void authOptions().then(setOptions) }, [])

  const say = (n: AuthNotice) => ('key' in n ? t(n.key) : n.text)
  const shown = error ?? (mode === 'signIn' && !sent ? notice : null)
  const go = (m: Mode) => {
    setMode(m)
    setError(null)
    setSent(null)
    setResent(false)
  }

  const run = async (send: () => Promise<{ error: AuthError | null }>, then?: () => void) => {
    setBusy(true)
    setError(null)
    const { error } = await send()
    setBusy(false)
    if (error) setError(problem(error))
    else then?.()
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!supabase) return
    const f = new FormData(e.currentTarget)
    const password = String(f.get('password') ?? '')
    const address = email.trim()
    if (mode === 'signIn') {
      setRemember(remember)
      return void run(() => supabase!.auth.signInWithPassword({ email: address, password }))
    }
    if (mode === 'signUp') {
      setRemember(true)
      return void run(async () => {
        const r = await supabase!.auth.signUp({
          email: address, password, options: { data: { full_name: String(f.get('name') ?? '').trim() }, emailRedirectTo: emailReturnUrl() },
        })
        // No session means the email must be confirmed first (the project's setting).
        if (!r.error && !r.data.session) setSent('signUp')
        return r
      })
    }
    return void run(() => supabase!.auth.resetPasswordForEmail(address, { redirectTo: emailReturnUrl() }), () => setSent('forgot'))
  }

  const resend = () => supabase && run(
    () => supabase!.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: emailReturnUrl() } }),
    () => setResent(true),
  )

  const use = async (a: (typeof others)[number]) => {
    setBusy(true)
    setError(null)
    const problem = await switchAccount(a, null)
    setBusy(false)
    if (problem) {
      setError(problem)
      setOthers(savedAccounts())
    }
  }

  // Face ID / fingerprint: the phone picks the account, no email needed. Cancelling says nothing.
  const face = async () => {
    if (!supabase) return
    setRemember(remember)
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPasskey()
    setBusy(false)
    if (error && !/NotAllowed|abort|cancel/i.test(`${error.name} ${error.message}`)) setError(problem(error))
  }

  const demo = async () => {
    setBusy(true)
    setError(null)
    const problemAt = await startDemo()
    setBusy(false)
    if (problemAt) setError(problem(problemAt))
  }

  const google = () => {
    if (!supabase) return
    setRemember(remember)
    void run(() => supabase!.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: appUrl() } }))
  }

  const notConfirmed = error && 'key' in error && error.key === 'auth.err.notConfirmed'
  const link = 'text-sm font-medium text-primary underline-offset-4 hover:underline'

  return (
    <div className="bg-brand flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <div className="flex flex-col items-center gap-4">
        <h1><Logo stacked /></h1>
        <p className="text-center text-base text-white/80">{t('auth.tagline')}</p>
      </div>
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-2xl bg-card p-6 shadow-[0_24px_60px_-20px_rgb(1_20_90/0.7)] sm:p-8">
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}>{t('toggle.language')}</Button>
        </div>

        {!supabase ? (
          <p className="text-sm text-muted-foreground">{t('auth.notSetUp')}</p>
        ) : sent ? (
          <div className="flex flex-col gap-3">
            <p role="status" className="text-sm">{t('auth.checkEmail').replace('{x}', email.trim())}</p>
            {sent === 'signUp' && (
              resent ? <p className="text-sm text-muted-foreground">{t('auth.resent')}</p>
                : <Button variant="outline" disabled={busy} onClick={resend}>{t('auth.resend')}</Button>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{say(error)}</p>}
            <button type="button" className={link} onClick={() => go('signIn')}>{t('auth.backToSignIn')}</button>
          </div>
        ) : (
          <>
            {mode === 'signIn' && adding && <p className="text-sm">{t('accounts.adding')}</p>}
            {mode === 'signIn' && unsent > 0 && <p role="status" className="text-sm text-destructive">{t('auth.unsentWaiting')}</p>}
            {mode === 'signIn' && others.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="text-xs font-medium text-muted-foreground">{t('accounts.onThisPhone')}</p>
                {others.map((a) => (
                  <Button key={a.id} variant="outline" className="h-auto justify-start py-2" disabled={busy} onClick={() => void use(a)}>
                    <Avatar path={null} name={a.name} email={a.email} className="size-7 text-[10px]" />
                    <span className="min-w-0 truncate">{a.name ?? a.email}</span>
                  </Button>
                ))}
              </div>
            )}
            {mode !== 'signIn' && (
              <div className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold">{t(mode === 'signUp' ? 'auth.createAccount' : 'auth.resetTitle')}</h2>
                {mode === 'forgot' && <p className="text-sm text-muted-foreground">{t('auth.resetHint')}</p>}
              </div>
            )}

            {mode === 'signIn' && options?.passkeys && browserPasskeys() && (
              <Button variant="outline" disabled={busy} onClick={() => void face()}><Fingerprint />{t('auth.passkey')}</Button>
            )}
            {mode !== 'forgot' && options?.google && (
              <>
                <Button variant="outline" disabled={busy} onClick={google}>{t('auth.google')}</Button>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="h-px flex-1 bg-border" />{t('auth.or')}<span className="h-px flex-1 bg-border" />
                </div>
              </>
            )}

            <form onSubmit={submit} className="flex flex-col gap-3">
              {mode === 'signUp' && (
                <Field label={t('auth.name')} htmlFor="name">
                  <Input id="name" name="name" autoComplete="name" required />
                </Field>
              )}
              <Field label={t('auth.email')} htmlFor="email">
                <Input id="email" name="email" type="email" autoComplete="email" required dir="ltr"
                  value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              {mode !== 'forgot' && (
                <Field label={t('auth.password')} htmlFor="password" hint={mode === 'signUp' ? t('auth.passwordRule') : undefined}>
                  <PasswordInput id="password" name="password" required minLength={mode === 'signUp' ? 8 : undefined}
                    autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'} />
                </Field>
              )}
              {mode === 'signIn' && (
                <div className="flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={remember} onChange={(e) => setRememberBox(e.target.checked)} className="size-4 accent-primary" />
                    {t('auth.remember')}
                  </label>
                  <button type="button" className={link} onClick={() => go('forgot')}>{t('auth.forgot')}</button>
                </div>
              )}
              {shown && <p role="alert" className="text-sm text-destructive">{say(shown)}</p>}
              {notConfirmed && <Button type="button" variant="outline" disabled={busy} onClick={resend}>{t('auth.resend')}</Button>}
              <Button type="submit" disabled={busy}>
                {t(mode === 'signIn' ? 'auth.signIn' : mode === 'signUp' ? 'auth.signUp' : 'auth.sendLink')}
              </Button>
            </form>

            {mode === 'signIn' && options?.demo && (
              <div className="flex flex-col gap-1 border-t pt-4">
                <Button variant="secondary" disabled={busy} onClick={() => void demo()}>{t('demo.try')}</Button>
                <p className="text-center text-xs text-muted-foreground">{t('demo.tryHint')}</p>
              </div>
            )}
            <p className="flex flex-wrap items-center justify-center gap-1 text-sm text-muted-foreground">
              {mode === 'signIn' ? (
                options?.signUp && <>{t('auth.noAccount')} <button type="button" className={link} onClick={() => go('signUp')}>{t('auth.createAccount')}</button></>
              ) : mode === 'signUp' ? (
                <>{t('auth.haveAccount')} <button type="button" className={link} onClick={() => go('signIn')}>{t('auth.signIn')}</button></>
              ) : (
                <button type="button" className={link} onClick={() => go('signIn')}>{t('auth.backToSignIn')}</button>
              )}
            </p>
          </>
        )}
      </div>
      <AppVersion className="text-white/80" />
    </div>
  )
}

/** Opened from a "reset your password" email (already signed in by its link): set the new password first. */
export function SetPassword() {
  const { t } = usePrefs()
  const { endRecovery } = useAuth()
  const [error, setError] = useState<AuthNotice | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!supabase) return
    const f = new FormData(e.currentTarget)
    const password = String(f.get('password'))
    if (password !== String(f.get('again'))) return setError({ key: 'auth.passwordsDiffer' })
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) setError(problem(error))
    else endRecovery()
  }

  return (
    <div className="bg-brand flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <h1><Logo stacked /></h1>
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-3 rounded-2xl bg-card p-6 shadow-[0_24px_60px_-20px_rgb(1_20_90/0.7)] sm:p-8">
        <h2 className="text-lg font-semibold">{t('auth.newPasswordTitle')}</h2>
        <Field label={t('auth.newPassword')} htmlFor="password" hint={t('auth.passwordRule')}>
          <PasswordInput id="password" name="password" required minLength={8} autoComplete="new-password" />
        </Field>
        <Field label={t('auth.confirmPassword')} htmlFor="again">
          <PasswordInput id="again" name="again" required minLength={8} autoComplete="new-password" />
        </Field>
        {error && <p role="alert" className="text-sm text-destructive">{'key' in error ? t(error.key) : error.text}</p>}
        <Button type="submit" disabled={busy}>{t('auth.savePassword')}</Button>
        <Button type="button" variant="ghost" onClick={() => void signOut()}>{t('auth.backToSignIn')}</Button>
      </form>
    </div>
  )
}
