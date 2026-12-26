import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Link } from 'react-router'
import { Logo } from '@/components/Logo'
import { PasswordInput } from '@/components/PasswordInput'
import { Button } from '@/components/ui/button'
import { countText } from '@/i18n/count'
import { browserPasskeys, lastActive, onPinChange, pinSkipped, readPin, removePin, savePin, skipPin, touchActivity } from '@/lib/appLock'
import { noticeOf, signOut, unlockWithPasskey, useAuth } from '@/lib/auth'
import { checkPin, shouldLock, shouldRemind, wrongTry } from '@/lib/pinLock'
import { usePrefs } from '@/lib/prefs'
import { authOptions } from '@/lib/supabase'

// While the app is on screen it counts as in use: noted this often, so a phone that kills it still knows when.
const KEEP_ALIVE_MS = 30_000

/** The PIN lock (Profile → Security): nothing of the app shows until the PIN (or Face ID) opens it, when it was away
 *  longer than the chosen time. Only for an account with a PIN on this phone. */
export function AppLock({ userId, children }: { userId: string; children: ReactNode }) {
  const [locked, setLocked] = useState(() => shouldLock(readPin(userId), lastActive(), Date.now()))

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'hidden') return touchActivity()
      if (shouldLock(readPin(userId), lastActive(), Date.now())) setLocked(true)
      else touchActivity()
    }
    document.addEventListener('visibilitychange', check)
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && !locked) touchActivity() }, KEEP_ALIVE_MS)
    return () => {
      document.removeEventListener('visibilitychange', check)
      clearInterval(timer)
    }
  }, [userId, locked])

  if (!locked) return children
  return <LockScreen userId={userId} onOpen={() => { touchActivity(); setLocked(false) }} />
}

/** On every page, when the account uses the PIN lock but this copy of the app has no PIN (a new phone, or the icon was
 *  removed and added again). Goes by itself once a PIN is set. */
export function PinReminder() {
  const { t, pinLock } = usePrefs()
  const { session } = useAuth()
  const userId = session && !session.user.is_anonymous ? session.user.id : null
  const [hidden, setHidden] = useState(false)
  const remind = useSyncExternalStore(onPinChange, () => !!userId && shouldRemind(pinLock, readPin(userId), pinSkipped(userId)))
  if (!userId || !remind || hidden) return null
  return (
    <div role="status" className="mb-4 flex items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 p-3 text-sm">
      <span className="flex-1">{t('lock.remind')}</span>
      <Button size="sm" asChild><Link to="/profile?pin=1">{t('lock.setPin')}</Link></Button>
      <Button size="icon-sm" variant="ghost" aria-label={t('lock.notHere')} title={t('lock.notHere')} onClick={() => { skipPin(userId); setHidden(true) }}><X /></Button>
    </div>
  )
}

function LockScreen({ userId, onOpen }: { userId: string; onOpen: () => void }) {
  const { t, lang } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [face, setFace] = useState(false)
  useEffect(() => { if (browserPasskeys()) void authOptions().then((o) => setFace(!!o?.passkeys)) }, [])

  // Changes not sent yet stay on the phone for this account's return.
  const forget = async (message?: string) => {
    removePin(userId)
    await signOut(true)
    if (message) alert(message)
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const cfg = readPin(userId)
    if (!cfg) return onOpen()
    setBusy(true)
    const pin = String(new FormData(form).get('pin'))
    if (await checkPin(cfg, pin)) {
      savePin(userId, { ...cfg, tries: 0 })
      return onOpen()
    }
    setBusy(false)
    form.reset()
    const r = wrongTry(cfg)
    if (r.signOut) return void forget(t('lock.tooMany'))
    savePin(userId, r.cfg)
    setError(countText(t('lock.wrong'), r.left, lang))
  }

  // Face ID opens the lock when it signs in as this same account.
  const openWithFace = async () => {
    setError(null)
    setBusy(true)
    const { error, other } = await unlockWithPasskey(userId)
    setBusy(false)
    if (error) {
      // cancelled by the person: nothing to say
      if (!/NotAllowed|abort|cancel/i.test(`${error.name} ${error.message}`)) {
        const n = noticeOf(error)
        setError('key' in n ? t(n.key) : n.text)
      }
      return
    }
    if (other) return setError(t('lock.otherAccount'))
    const cfg = readPin(userId)
    if (cfg) savePin(userId, { ...cfg, tries: 0 })
    onOpen()
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-brand p-4">
      <h1><Logo stacked /></h1>
      <form onSubmit={submit} className="flex w-full max-w-xs flex-col gap-3 rounded-lg border bg-card p-6">
        <h2 className="text-lg font-semibold">{t('lock.title')}</h2>
        <label htmlFor="pin" className="text-sm">{t('lock.enterPin')}</label>
        <PasswordInput id="pin" name="pin" inputMode="numeric" autoComplete="off" pattern="[0-9]*" maxLength={6} required autoFocus />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy}>{t('lock.unlock')}</Button>
        {face && <Button type="button" variant="outline" disabled={busy} onClick={() => void openWithFace()}>{t('lock.useFace')}</Button>}
        <button type="button" className="text-sm text-muted-foreground underline-offset-4 hover:underline" onClick={() => { if (confirm(t('lock.forgotConfirm'))) void forget() }}>
          {t('lock.forgot')}
        </button>
      </form>
    </div>
  )
}
