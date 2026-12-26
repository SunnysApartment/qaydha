import { useRef, useState, type ChangeEvent } from 'react'
import { Paperclip, Trash2 } from 'lucide-react'
import { ErrorBox } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/lib/auth'
import { db, useQuery } from '@/lib/data'
import { addReceipts, openReceipt, removeReceipt } from '@/lib/receiptFiles'
import { checkReceipt } from '@/lib/receipts'
import { usePrefs } from '@/lib/prefs'
import type { Attachment } from '@/types'

/**
 * Photos and PDFs of an expense or income. For a saved row (transactionId) files upload as they are picked.
 * For a new expense (null) the picked files wait in `pending`; the form uploads them once the row is saved.
 */
export function Receipts({ transactionId, pending = [], onPendingChange, onChange }: {
  transactionId: string | null
  pending?: File[]
  onPendingChange?: (files: File[]) => void
  onChange?: () => void
}) {
  const { t } = usePrefs()
  const { session } = useAuth()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useQuery(
    () => transactionId
      ? db().from('attachments').select('*').eq('transaction_id', transactionId).order('created_at')
      : Promise.resolve({ data: [], error: null }),
    [transactionId],
  )
  const saved = transactionId ? ((list.data ?? []) as Attachment[]) : []

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = '' // so picking the same file again still fires
    const good = files.filter((f) => !checkReceipt(f))
    const refused = files.map((f) => checkReceipt(f)).find((why) => why)
    setError(refused ? t(refused === 'tooBig' ? 'receipts.tooBig' : 'receipts.wrongType') : null)
    if (!good.length || !session) return
    if (!transactionId) return onPendingChange?.([...pending, ...good])
    setBusy(true)
    const failure = await addReceipts(session.user.id, transactionId, good)
    setBusy(false)
    if (failure) setError(failure)
    list.reload()
    onChange?.()
  }

  // Opens straight from the tap (no await before it): see openReceipt.
  const open = (a: Attachment) => {
    setError(null)
    openReceipt(a.path).catch((e: Error) => setError(e.message))
  }

  const remove = async (a: Attachment) => {
    if (!confirm(t('common.confirmDelete'))) return
    setError(null)
    try {
      await removeReceipt(a)
      list.reload()
      onChange?.()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const items = transactionId ? saved : pending

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{t('receipts.title')}</span>
        {/* demo accounts don't upload files (the database refuses them): nothing is left behind when a demo is deleted */}
        <Button type="button" variant="outline" size="sm" disabled={busy || !!session?.user.is_anonymous} onClick={() => input.current?.click()}>
          <Paperclip />{busy ? t('receipts.uploading') : t('receipts.add')}
        </Button>
        <input ref={input} type="file" accept="image/*,.heic,.heif,application/pdf" multiple className="hidden" onChange={pick} />
      </div>
      <p className="text-xs text-muted-foreground">
        {transactionId ? t('receipts.limit') : `${t('receipts.limit')} ${t('receipts.afterSave')}`}
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {transactionId && list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
      {items.length > 0 && (
        <ul className="flex flex-col gap-1">
          {transactionId ? saved.map((a) => (
            <li key={a.id} className="flex items-center gap-2 rounded-md border p-2">
              <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <button type="button" className="min-w-0 flex-1 truncate text-start text-sm underline-offset-2 hover:underline" onClick={() => open(a)}>
                {a.name}
              </button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`${t('common.delete')} ${a.name}`} onClick={() => remove(a)}><Trash2 /></Button>
            </li>
          )) : pending.map((f, i) => (
            <li key={`${i}-${f.name}`} className="flex items-center gap-2 rounded-md border p-2">
              <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm">{f.name}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`${t('common.delete')} ${f.name}`}
                onClick={() => onPendingChange?.(pending.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {items.length === 0 && !list.loading && !list.error && <p className="text-xs text-muted-foreground">{t('receipts.empty')}</p>}
    </div>
  )
}

/** The receipts of one saved expense or income, opened from its paperclip on the list. */
export function ReceiptsDialog({ txId, onClose, onChange }: { txId: string; onClose: () => void; onChange: () => void }) {
  const { t } = usePrefs()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t('receipts.title')}</DialogTitle></DialogHeader>
        <Receipts transactionId={txId} onChange={onChange} />
      </DialogContent>
    </Dialog>
  )
}
