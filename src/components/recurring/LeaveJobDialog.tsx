import { useState, type FormEvent } from 'react'
import { Field, str } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { END_REASONS, type EndReason, type RecurringItem } from '@/types'

/** Delete on a salary: keep it under Past jobs with its last day and why it ended, or delete it for good. */
export function LeaveJobDialog({ item, onClose, onDone }: { item: RecurringItem; onClose: () => void; onDone: () => void }) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const send = async (q: Parameters<typeof run>[0]) => {
    setSaving(true)
    try {
      await run(q)
      onDone()
    } catch (e) {
      setError((e as Error).message)
      setSaving(false)
    }
  }
  const keep = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const lastDay = String(f.get('end_date'))
    void send(db().from('recurring_items').update({
      status: 'cancelled', end_date: lastDay, end_reason: f.get('end_reason') as EndReason, notes: str(f, 'notes'),
      // the schedule's anchor can't come after the last day
      ...(item.start_date > lastDay ? { start_date: lastDay } : {}),
    }).eq('id', item.id))
  }
  const removeForGood = () => {
    if (confirm(t('common.confirmDelete'))) void send(db().from('recurring_items').delete().eq('id', item.id))
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('job.leaveTitle').replace('{x}', item.name)}</DialogTitle>
          <DialogDescription>{t('job.leaveHint')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={keep} className="grid grid-cols-2 gap-3">
          <Field label={t('job.lastDay')} htmlFor="end_date" className="col-span-2 min-[360px]:col-span-1">
            <Input id="end_date" name="end_date" type="date" required defaultValue={today()} />
          </Field>
          <Field label={t('job.reason')} htmlFor="end_reason" className="col-span-2 min-[360px]:col-span-1">
            <NativeSelect id="end_reason" name="end_reason" required defaultValue="" className="w-full">
              <NativeSelectOption value="" disabled>—</NativeSelectOption>
              {END_REASONS.map((r) => <NativeSelectOption key={r} value={r}>{t(`job.reason.${r}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('common.notes')} htmlFor="notes" className="col-span-2">
            <Textarea id="notes" name="notes" rows={2} defaultValue={item.notes ?? ''} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2 flex-wrap">
            <Button type="button" variant="ghost" className="text-destructive" disabled={saving} onClick={removeForGood}>{t('job.deleteForGood')}</Button>
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('job.keep')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
