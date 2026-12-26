import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Bell, Plus, Trash2 } from 'lucide-react'
import { Day, Empty, ErrorBox, Field, Loading, PageHeader, str } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { today } from '@/lib/calculations'
import { db, run, useQuery } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import type { Note } from '@/types'

export default function Notes() {
  const { t } = usePrefs()
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState<Note | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [search, setSearch] = useState('')
  const list = useQuery(() => db().from('notes').select('*').order('updated_at', { ascending: false }))

  const close = () => {
    setEditing(null)
    if (params.get('new')) setParams({}, { replace: true })
  }

  const all = (list.data ?? []) as Note[]
  const q = search.trim().toLowerCase()
  // ponytail: client-side filter over all notes; move to a Postgres full-text query if notes grow into the thousands.
  const rows = q ? all.filter((n) => `${n.title} ${n.content ?? ''} ${n.category ?? ''}`.toLowerCase().includes(q)) : all
  const categories = [...new Set(all.map((n) => n.category).filter(Boolean))] as string[]
  const now = today()

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.notes')}>
        <Button onClick={() => setEditing('new')}><Plus />{t('note.add')}</Button>
      </PageHeader>

      {all.length > 0 && (
        <Input type="search" placeholder={t('note.search')} aria-label={t('note.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      )}

      {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data ? <Loading /> : rows.length === 0 ? (
        list.error ? null : <Empty>{t(q ? 'note.noMatch' : 'note.empty')}</Empty>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => setEditing(n)}
                className="flex h-full w-full flex-col gap-1.5 rounded-lg border bg-card p-3 text-start transition-colors hover:border-primary/50">
                <span className="text-sm font-medium">{n.title}</span>
                {n.content && <span className="line-clamp-4 whitespace-pre-line text-sm text-muted-foreground">{n.content}</span>}
                <span className="mt-auto flex flex-wrap items-center gap-x-2 pt-1 text-xs text-muted-foreground">
                  {n.category && <span>{n.category}</span>}
                  {n.reminder_date && (
                    <span className={cn('inline-flex items-center gap-1', n.reminder_date <= now && 'font-medium text-destructive')}>
                      <Bell className="size-3" /><Day date={n.reminder_date} />
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {shown && (
        <NoteForm
          note={shown === 'new' ? null : shown}
          categories={categories}
          onClose={close}
          onSaved={() => { close(); list.reload() }}
        />
      )}
    </div>
  )
}

function NoteForm({ note, categories, onClose, onSaved }: {
  note: Note | null
  categories: string[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const payload = {
      title: String(f.get('title')).trim(),
      content: str(f, 'content'),
      category: str(f, 'category'),
      reminder_date: str(f, 'reminder_date'),
    }
    setSaving(true)
    try {
      await run(note ? db().from('notes').update(payload).eq('id', note.id) : db().from('notes').insert(payload))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!note || !confirm(t('common.confirmDelete'))) return
    try {
      await run(db().from('notes').delete().eq('id', note.id))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{note ? t('note.edit') : t('note.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('task.title')} htmlFor="title" className="col-span-2">
            <Input id="title" name="title" required autoFocus defaultValue={note?.title} />
          </Field>
          <Field label={t('note.content')} htmlFor="content" className="col-span-2">
            <Textarea id="content" name="content" rows={8} defaultValue={note?.content ?? ''} />
          </Field>
          <Field label={t('common.category')} htmlFor="category">
            <Input id="category" name="category" list="note-categories" defaultValue={note?.category ?? ''} />
            <datalist id="note-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label={t('note.reminder')} htmlFor="reminder_date">
            <Input id="reminder_date" name="reminder_date" type="date" defaultValue={note?.reminder_date ?? ''} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2 sm:justify-between">
            {note ? (
              <Button type="button" variant="ghost" className="text-destructive" onClick={remove}><Trash2 />{t('common.delete')}</Button>
            ) : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={saving}>{t('common.save')}</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
