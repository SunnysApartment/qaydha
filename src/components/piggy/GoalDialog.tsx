import { useState, type FormEvent } from 'react'
import { Field, str } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import type { Wallet } from '@/types'

const OUTSIDE = 'outside'

/**
 * Add or edit a savings goal (a wallet of kind 'piggy'). A new goal starts today. Money already saved for it either
 * comes out of a wallet (recorded as a Put in today) or, when it is in no wallet, becomes the goal's starting amount.
 */
export function GoalDialog({ goal, wallets, sortOrder, onClose, onSaved }: {
  goal: Wallet | null
  /** Where already-saved money can come from: the live, spendable wallets. */
  wallets: Wallet[]
  sortOrder: number
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [saved, setSaved] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Set once the goal is saved: if putting the money in then fails, Save again retries only that, not the goal.
  const [createdId, setCreatedId] = useState<string | null>(null)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const name = str(f, 'name')
    const target = Number(f.get('target'))
    if (!name) return setError(t('wallets.nameRequired'))
    if (!Number.isFinite(target) || target <= 0) return setError(t('piggy.targetRequired'))
    const values = { name, target_amount: target, target_date: str(f, 'target_date') }
    const amount = Number(saved) || 0
    const from = str(f, 'from')
    if (!goal && amount > 0 && !from) return setError(t('piggy.whereRequired'))
    setError(null)
    setBusy(true)
    try {
      if (goal) {
        await run(db().from('wallets').update(values).eq('id', goal.id))
      } else {
        const outside = from === OUTSIDE
        let id = createdId
        if (!id) {
          const created = await run(db().from('wallets').insert({
            ...values, kind: 'piggy', opening_date: today(), opening_balance: outside ? amount : 0, sort_order: sortOrder,
          }).select('id').single())
          id = (created as { id: string } | null)?.id ?? null
          setCreatedId(id)
        }
        if (amount > 0 && !outside && id) {
          await run(db().rpc('save_transfer', {
            p_id: null, p_from: from, p_to: id, p_amount: amount, p_fee: 0, p_date: today(), p_note: null,
          }))
        }
      }
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  // A goal already saved by a half-finished Save must still show on the page.
  const leave = () => (createdId ? onSaved() : onClose())

  return (
    <Dialog open onOpenChange={(o) => !o && leave()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t(goal ? 'piggy.edit' : 'piggy.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.name')} htmlFor="goal-name" className="col-span-2">
            <Input id="goal-name" name="name" required autoFocus={!goal} defaultValue={goal?.name} />
          </Field>
          <Field label={t('piggy.target')} htmlFor="goal-target">
            <Input id="goal-target" name="target" type="number" inputMode="decimal" step="0.01" min="0.01" required
              defaultValue={goal?.target_amount ?? undefined} />
          </Field>
          <Field label={t('piggy.targetDate')} htmlFor="goal-date">
            <Input id="goal-date" name="target_date" type="date" defaultValue={goal?.target_date ?? ''} />
          </Field>
          {!goal && (
            <>
              <Field label={t('piggy.alreadySaved')} htmlFor="goal-saved">
                <Input id="goal-saved" type="number" inputMode="decimal" step="0.01" min="0" value={saved}
                  onChange={(e) => setSaved(e.target.value)} />
              </Field>
              {Number(saved) > 0 && (
                <Field label={t('piggy.whereNow')} htmlFor="goal-from">
                  <NativeSelect id="goal-from" name="from" required defaultValue="" className="w-full">
                    <NativeSelectOption value="" disabled>{t('wallet.choose')}</NativeSelectOption>
                    {wallets.map((w) => <NativeSelectOption key={w.id} value={w.id}>{w.name}</NativeSelectOption>)}
                    <NativeSelectOption value={OUTSIDE}>{t('piggy.outside')}</NativeSelectOption>
                  </NativeSelect>
                </Field>
              )}
            </>
          )}
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={leave}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={busy}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
