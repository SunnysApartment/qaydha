import { useState, type FormEvent } from 'react'
import { Field, str } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { STOP_REASONS, type Project } from '@/types'

/** "Mark as lost" on a project: why it ended. What was received stays; the database removes what wasn't, in the same step. */
export function StopProjectDialog({ project, onClose, onDone }: { project: Project; onClose: () => void; onDone: () => void }) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const lost = project.status === 'cancelled'

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setSaving(true)
    try {
      await run(db().rpc('stop_project', { p_id: project.id, p_reason: f.get('stop_reason'), p_notes: str(f, 'notes') }))
      onDone()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('proj.stopTitle').replace('{x}', project.title)}</DialogTitle>
          <DialogDescription>{t('proj.stopHint')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label={t('job.reason')} htmlFor="stop_reason">
            <NativeSelect id="stop_reason" name="stop_reason" required defaultValue={(lost && project.stop_reason) || ''} className="w-full">
              <NativeSelectOption value="" disabled>—</NativeSelectOption>
              {STOP_REASONS.map((r) => <NativeSelectOption key={r} value={r}>{t(`proj.reason.${r}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('common.notes')} htmlFor="stop_notes">
            <Textarea id="stop_notes" name="notes" rows={2} defaultValue={project.notes ?? ''} />
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t(lost ? 'common.save' : 'proj.stop')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
