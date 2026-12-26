import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { PasskeyListItem, User } from '@supabase/supabase-js'
import { useLocation } from 'react-router'
import { Avatar } from '@/components/account/AccountMenu'
import { BackupSection } from '@/components/BackupSection'
import { ErrorBox, Field, Loading } from '@/components/common'
import { PasswordInput } from '@/components/PasswordInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { phoneProblem, usernameOf } from '@/lib/accounts'
import { browserPasskeys, readPin, removePin, savePin, skipPin, touchActivity } from '@/lib/appLock'
import { countText } from '@/i18n/count'
import { makePin, pinProblem } from '@/lib/pinLock'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { forgetSaved, noticeOf, signOut, useAuth, type AuthNotice } from '@/lib/auth'
import { formatDay, today } from '@/lib/calculations'
import { db, offlineMessage, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { removeAvatar, setAvatar, useProfile, type Profile } from '@/lib/profile'
import { authOptions, emailReturnUrl, supabase } from '@/lib/supabase'

const section = 'flex flex-col gap-3 rounded-lg border bg-card p-4'
const title = 'text-sm font-medium'

/** A message under a form: an error, or a quiet "saved". */
function Note({ note }: { note: { ok: string } | { error: AuthNotice } | null }) {
  const { t } = usePrefs()
  if (!note) return null
  if ('ok' in note) return <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{note.ok}</p>
  return <p role="alert" className="text-sm text-destructive">{'key' in note.error ? t(note.error.key) : note.error.text}</p>
}
type NoteState = { ok: string } | { error: AuthNotice } | null

/** The signed-in account: picture, details, email, password, account facts, data, and deleting it. */
export default function ProfilePage() {
  const { t } = usePrefs()
  const { session } = useAuth()
  const profile = useProfile()
  if (profile.error) return <ErrorBox message={profile.error} onRetry={profile.reload} />
  if (profile.loading && !profile.data || !session) return <Loading />
  const user = session.user
  const p: Profile = profile.data ?? { user_id: user.id, full_name: null, username: null, phone: null, about: null, avatar_path: null }
  const withPassword = (user.app_metadata.providers as string[] | undefined ?? ['email']).includes('email')

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <h1 className="text-xl font-semibold">{t('nav.profile')}</h1>
      {!user.is_anonymous && <PictureSection profile={p} email={user.email ?? ''} onChanged={profile.reload} />}
      <DetailsSection profile={p} onSaved={profile.reload} />
      <EmailSection user={user} />
      {withPassword && !user.is_anonymous && <PasswordSection />}
      <section className={section}>
        <h2 className={title}>{t('profile.security')}</h2>
        <PasskeysPart />
        <PinPart userId={user.id} />
      </section>
      <FactsSection user={user} />
      <section className="flex flex-col gap-3">
        <h2 className={title}>{t('profile.data')}</h2>
        <BackupSection />
      </section>
      {!user.is_anonymous && <DeleteSection user={user} />}
    </div>
  )
}

function PictureSection({ profile, email, onChanged }: { profile: Profile; email: string; onChanged: () => void }) {
  const { t } = usePrefs()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<NoteState>(null)

  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    setNote(null)
    try {
      await work()
      onChanged()
    } catch (e) {
      setNote({ error: { text: (e as Error).message } })
    }
    setBusy(false)
  }
  const choose = (file: File | undefined) => {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return setNote({ error: { key: 'profile.err.picture' } })
    void act(() => setAvatar(profile, file))
  }

  return (
    <section className={section}>
      <h2 className={title}>{t('profile.picture')}</h2>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar path={profile.avatar_path} name={profile.full_name} email={email} className="size-16 text-lg" />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
            {t(profile.avatar_path ? 'profile.change' : 'profile.upload')}
          </Button>
          {profile.avatar_path && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(() => removeAvatar(profile))}>{t('profile.remove')}</Button>
          )}
        </div>
      </div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden
        onChange={(e) => { choose(e.target.files?.[0]); e.target.value = '' }} />
      <p className="text-xs text-muted-foreground">{t('profile.pictureHint')}</p>
      <Note note={note} />
    </section>
  )
}

function DetailsSection({ profile, onSaved }: { profile: Profile; onSaved: () => void }) {
  const { t } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<NoteState>(null)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const username = usernameOf(String(f.get('username')))
    if ('problem' in username) return setNote({ error: { key: username.problem } })
    const phone = String(f.get('phone')).trim()
    const phoneIssue = phoneProblem(phone)
    if (phoneIssue) return setNote({ error: { key: phoneIssue } })
    const clean = (k: string) => String(f.get(k)).trim() || null
    setBusy(true)
    setNote(null)
    try {
      await run(db().from('profiles').upsert({
        user_id: profile.user_id, full_name: clean('full_name'), username: username.value, phone: phone || null, about: clean('about'),
      }))
      setNote({ ok: t('profile.saved') })
      onSaved()
    } catch (err) {
      const message = (err as Error).message
      setNote({ error: message.includes('profiles_username_key') ? { key: 'profile.err.usernameTaken' } : { text: message } })
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className={section}>
      <h2 className={title}>{t('profile.details')}</h2>
      <Field label={t('auth.name')} htmlFor="full_name">
        <Input id="full_name" name="full_name" autoComplete="name" maxLength={80} defaultValue={profile.full_name ?? ''} />
      </Field>
      <Field label={t('profile.username')} htmlFor="username" hint={t('profile.usernameHint')}>
        <Input id="username" name="username" autoComplete="username" dir="ltr" maxLength={30} defaultValue={profile.username ?? ''} />
      </Field>
      <Field label={t('profile.phone')} htmlFor="phone">
        <Input id="phone" name="phone" type="tel" autoComplete="tel" dir="ltr" maxLength={20} defaultValue={profile.phone ?? ''} />
      </Field>
      <Field label={t('profile.about')} htmlFor="about">
        <Textarea id="about" name="about" maxLength={300} rows={3} defaultValue={profile.about ?? ''} />
      </Field>
      <Note note={note} />
      <Button type="submit" className="self-start" disabled={busy}>{t('common.save')}</Button>
    </form>
  )
}

function EmailSection({ user }: { user: User }) {
  const { t } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<NoteState>(null)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!supabase) return
    const email = String(new FormData(e.currentTarget).get('email')).trim()
    setBusy(true)
    setNote(null)
    const { error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: emailReturnUrl() })
    setBusy(false)
    setNote(error ? { error: noticeOf(error) } : { ok: t('profile.emailSent') })
  }

  return (
    <form onSubmit={submit} className={section}>
      <h2 className={title}>{t('auth.email')}</h2>
      <p className="text-sm" dir="ltr">{user.email}</p>
      <Field label={t('profile.newEmail')} htmlFor="new_email">
        <Input id="new_email" name="email" type="email" autoComplete="email" dir="ltr" required />
      </Field>
      <Note note={note} />
      <Button type="submit" variant="outline" className="self-start" disabled={busy}>{t('profile.changeEmail')}</Button>
    </form>
  )
}

function PasswordSection() {
  const { t } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<NoteState>(null)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!supabase) return
    const form = e.currentTarget
    const f = new FormData(form)
    const password = String(f.get('password'))
    if (password !== String(f.get('again'))) return setNote({ error: { key: 'auth.passwordsDiffer' } })
    setBusy(true)
    setNote(null)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) return setNote({ error: noticeOf(error) })
    form.reset()
    setNote({ ok: t('profile.passwordSaved') })
  }

  return (
    <form onSubmit={submit} className={section}>
      <h2 className={title}>{t('auth.password')}</h2>
      <Field label={t('auth.newPassword')} htmlFor="new_password" hint={t('auth.passwordRule')}>
        <PasswordInput id="new_password" name="password" required minLength={8} autoComplete="new-password" />
      </Field>
      <Field label={t('auth.confirmPassword')} htmlFor="new_password_again">
        <PasswordInput id="new_password_again" name="again" required minLength={8} autoComplete="new-password" />
      </Field>
      <Note note={note} />
      <Button type="submit" variant="outline" className="self-start" disabled={busy}>{t('profile.changePassword')}</Button>
    </form>
  )
}

function FactsSection({ user }: { user: User }) {
  const { t, lang } = usePrefs()
  const providers = (user.app_metadata.providers as string[] | undefined) ?? ['email']
  const row = 'flex justify-between gap-4'
  return (
    <section className={section}>
      <h2 className={title}>{t('profile.account')}</h2>
      <dl className="flex flex-col gap-1.5 text-sm">
        <div className={row}><dt className="text-muted-foreground">{t('profile.created')}</dt><dd>{formatDay(user.created_at.slice(0, 10), lang, today())}</dd></div>
        <div className={row}>
          <dt className="text-muted-foreground">{t('profile.status')}</dt>
          <dd>{t(user.email_confirmed_at ? 'profile.confirmed' : 'profile.unconfirmed')}</dd>
        </div>
        <div className={row}>
          <dt className="text-muted-foreground">{t('profile.methods')}</dt>
          <dd>{providers.map((p) => (p === 'google' ? t('profile.method.google') : p === 'email' ? t('profile.method.email') : p)).join(' · ')}</dd>
        </div>
      </dl>
    </section>
  )
}

function DeleteSection({ user }: { user: User }) {
  const { t } = usePrefs()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<NoteState>(null)
  const matches = !!user.email && typed.trim().toLowerCase() === user.email.toLowerCase()

  const remove = async () => {
    if (!supabase || !matches) return
    if (navigator.onLine === false) return setNote({ error: { text: offlineMessage() } })
    setBusy(true)
    setNote(null)
    const { error } = await supabase.functions.invoke('delete-account', { body: { email: typed.trim() } })
    if (error) {
      setBusy(false)
      return setNote({ error: { key: 'profile.err.deleteFailed' } })
    }
    // The account is gone on the server: forget it on this phone too.
    forgetSaved(user.id)
    await signOut()
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-card p-4">
      <h2 className="text-sm font-medium text-destructive">{t('profile.delete')}</h2>
      <p className="text-sm text-muted-foreground">{t('profile.deleteHint')}</p>
      <Field label={t('profile.deleteConfirm')} htmlFor="delete_email">
        <Input id="delete_email" type="email" dir="ltr" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </Field>
      <Note note={note} />
      <Button variant="destructive" className="self-start" disabled={!matches || busy} onClick={() => void remove()}>
        {t('profile.deleteButton')}
      </Button>
    </section>
  )
}

const cancelled = (e: { name: string; message: string }) => /NotAllowed|abort|cancel/i.test(`${e.name} ${e.message}`)

/** Face ID / fingerprint sign-in: this account's devices, add this one, remove one. Shown once the project allows it. */
function PasskeysPart() {
  const { t, lang } = usePrefs()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [list, setList] = useState<PasskeyListItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<NoteState>(null)
  const load = async () => {
    if (!supabase) return
    const { data } = await supabase.auth.passkey.list()
    setList(data ?? [])
  }
  useEffect(() => {
    void authOptions().then((o) => {
      setEnabled(!!o?.passkeys)
      if (o?.passkeys) void load()
    })
  }, [])

  const add = async () => {
    if (!supabase) return
    setBusy(true)
    setNote(null)
    const { error } = await supabase.auth.registerPasskey()
    setBusy(false)
    if (error) return cancelled(error) ? undefined : setNote({ error: noticeOf(error) })
    setNote({ ok: t('profile.passkeyAdded') })
    void load()
  }
  const remove = async (id: string) => {
    if (!supabase || !confirm(t('common.confirmDelete'))) return
    const { error } = await supabase.auth.passkey.delete({ passkeyId: id })
    if (error) return setNote({ error: noticeOf(error) })
    void load()
  }

  if (enabled === null) return null
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{t('profile.passkeys')}</h3>
      <p className="text-xs text-muted-foreground">{t('profile.passkeysHint')}</p>
      {!enabled ? (
        <p className="text-sm text-muted-foreground">{t('profile.passkeyOff')}</p>
      ) : !browserPasskeys() ? (
        <p className="text-sm text-muted-foreground">{t('profile.passkeyUnsupported')}</p>
      ) : (
        <>
          {list && list.length === 0 && <p className="text-sm text-muted-foreground">{t('profile.passkeyNone')}</p>}
          {list && list.length > 0 && (
            <ul className="divide-y rounded-md border text-sm">
              {list.map((k) => (
                <li key={k.id} className="flex items-center justify-between gap-2 p-2">
                  <span className="min-w-0">
                    <span className="block truncate">{k.friendly_name ?? t('profile.passkeyFallback')}</span>
                    <span className="block text-xs text-muted-foreground">
                      {formatDay(k.created_at, lang, today())}
                      {k.last_used_at && <> · {t('profile.passkeyUsed').replace('{x}', formatDay(k.last_used_at, lang, today()))}</>}
                    </span>
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => void remove(k.id)}>{t('profile.passkeyRemove')}</Button>
                </li>
              ))}
            </ul>
          )}
          <Button variant="outline" size="sm" className="self-start" disabled={busy} onClick={() => void add()}>{t('profile.passkeyAdd')}</Button>
        </>
      )}
      <Note note={note} />
    </div>
  )
}

const LOCK_AFTER = [0, 1, 5, 15, 60]

/** The PIN lock on this phone: turn on (PIN twice), change it, when it locks, turn off. Kept only on this phone. */
function PinPart({ userId }: { userId: string }) {
  const { t, lang, setPinLock } = usePrefs()
  const [cfg, setCfg] = useState(() => readPin(userId))
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState<NoteState>(null)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const pin = String(f.get('pin'))
    const problem = pinProblem(pin)
    if (problem) return setNote({ error: { key: problem } })
    if (pin !== String(f.get('pin_again'))) return setNote({ error: { key: 'lock.err.pinsDiffer' } })
    const next = await makePin(pin, cfg?.lockAfterMin ?? 5)
    savePin(userId, next)
    touchActivity()
    setPinLock(true)
    setCfg(next)
    setEditing(false)
    setNote({ ok: t('profile.pinSaved') })
  }
  const setAfter = (min: number) => {
    if (!cfg) return
    const next = { ...cfg, lockAfterMin: min }
    savePin(userId, next)
    setCfg(next)
  }
  const off = () => {
    removePin(userId)
    skipPin(userId) // turned off on purpose: no reminder here, even if another phone still uses the lock
    setPinLock(false)
    setCfg(null)
    setNote({ ok: t('profile.pinRemoved') })
  }
  // Opened from the reminder: show this part, which is far down the page.
  const box = useRef<HTMLDivElement>(null)
  const { search, key } = useLocation()
  useEffect(() => { if (search === '?pin=1') box.current?.scrollIntoView({ block: 'center' }) }, [search, key])
  const label = (min: number) => (min === 0 ? t('profile.lockEveryTime') : countText(t('profile.minutes'), min, lang))

  return (
    <div ref={box} className="flex flex-col gap-2 border-t pt-3">
      <h3 className="text-sm font-medium">{t('profile.pin')}</h3>
      <p className="text-xs text-muted-foreground">{t('profile.pinHint')}</p>
      {cfg && !editing ? (
        <>
          <p className="text-sm">{t('profile.pinOn')}</p>
          <Field label={t('profile.lockAfter')} htmlFor="lock_after">
            <NativeSelect id="lock_after" className="w-full" value={cfg.lockAfterMin} onChange={(e) => setAfter(Number(e.target.value))}>
              {LOCK_AFTER.map((m) => <NativeSelectOption key={m} value={m}>{label(m)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => { setNote(null); setEditing(true) }}>{t('profile.pinChange')}</Button>
            <Button variant="ghost" size="sm" onClick={off}>{t('profile.pinOff')}</Button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label={t('profile.pinNew')} htmlFor="pin">
            <PasswordInput id="pin" name="pin" inputMode="numeric" pattern="[0-9]*" maxLength={6} autoComplete="off" required />
          </Field>
          <Field label={t('profile.pinAgain')} htmlFor="pin_again">
            <PasswordInput id="pin_again" name="pin_again" inputMode="numeric" pattern="[0-9]*" maxLength={6} autoComplete="off" required />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="outline" size="sm">{t(cfg ? 'profile.pinChange' : 'profile.pinTurnOn')}</Button>
            {editing && <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>}
          </div>
        </form>
      )}
      <Note note={note} />
    </div>
  )
}
