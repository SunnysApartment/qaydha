import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { noticeOf, signOut, useAuth } from '@/lib/auth'
import { db, notifyDataChanged, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { emailReturnUrl, supabase } from '@/lib/supabase'

/** Starts the demo: a private throwaway account (Supabase anonymous sign-in), filled with sample data. */
export async function startDemo(): Promise<{ code?: string; name: string; message: string } | null> {
  if (!supabase) return null
  const { error } = await supabase.auth.signInAnonymously()
  if (error) return error
  // The app opens at once; its pages load again when the sample data is in.
  await run(db().rpc('fill_demo')).catch(() => {})
  notifyDataChanged()
  return null
}

/** On every page of a demo account: what it is, refill it, keep it (add an email), or leave. */
export function DemoBanner() {
  const { t } = usePrefs()
  const { session } = useAuth()
  const [busy, setBusy] = useState(false)
  const [keep, setKeep] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  if (!session?.user.is_anonymous) return null

  const reset = async () => {
    if (!confirm(t('demo.resetConfirm'))) return
    setBusy(true)
    setNote(t('demo.loading'))
    try {
      await run(db().rpc('fill_demo'))
      setNote(null)
      notifyDataChanged()
    } catch (e) {
      setNote((e as Error).message)
    }
    setBusy(false)
  }
  const makeReal = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!supabase) return
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ email: String(new FormData(e.currentTarget).get('email')).trim() }, { emailRedirectTo: emailReturnUrl() })
    setBusy(false)
    if (error) {
      const n = noticeOf(error)
      return setNote('key' in n ? t(n.key) : n.text)
    }
    setKeep(false)
    setNote(t('demo.sent'))
  }

  return (
    <div role="status" className="mb-4 flex flex-col gap-2 rounded-lg border border-primary/50 bg-primary/10 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded bg-primary px-1.5 py-0.5 text-xs font-bold text-primary-foreground">{t('demo.badge')}</span>
        <span className="flex-1">{t('demo.banner')}</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void reset()}>{t('demo.reset')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => { setNote(null); setKeep(!keep) }}>{t('demo.makeReal')}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm(t('demo.leaveConfirm'))) void signOut() }}>{t('demo.leave')}</Button>
      </div>
      {keep && (
        <form onSubmit={makeReal} className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">{t('demo.makeRealHint')}</p>
          <div className="flex gap-2">
            <Input name="email" type="email" required dir="ltr" autoComplete="email" aria-label={t('auth.email')} className="max-w-xs" />
            <Button type="submit" size="sm" disabled={busy}>{t('demo.makeReal')}</Button>
          </div>
        </form>
      )}
      {note && <p className="text-xs">{note}</p>}
    </div>
  )
}
