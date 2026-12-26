import { useState, type FormEvent } from 'react'
import { Field, str } from '@/components/common'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { choosableWallets, TRANSFER_PROBLEM_KEY, transferProblem } from '@/lib/walletRules'
import type { Transfer, Wallet } from '@/types'

/**
 * Move money between two wallets. The fee (if any) is an expense taken from the From wallet, written by save_transfer.
 * Editing an existing transfer can also delete it (its fee row goes with it).
 */
export function TransferDialog({ wallets, transfer, fee, defaultFrom = null, defaultTo = null, onClose, onDone }: {
  wallets: Wallet[]
  transfer: Transfer | null
  /** The transfer's current fee (0 when none or new). */
  fee: number
  defaultFrom?: string | null
  defaultTo?: string | null
  onClose: () => void
  onDone: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets, transfer?.from_wallet_id, transfer?.to_wallet_id, defaultFrom, defaultTo)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const from = str(f, 'from')
    const to = str(f, 'to')
    const amount = Number(f.get('amount'))
    const feeAmount = Number(f.get('fee') || 0)
    const date = String(f.get('date'))
    const goalStarts = wallets.filter((w) => w.kind === 'piggy' && (w.id === from || w.id === to)).map((w) => w.opening_date)
    const problem = transferProblem({ from, to, amount, fee: feeAmount, date, goalStarts })
    if (problem) return setError(t(TRANSFER_PROBLEM_KEY[problem]))
    setSaving(true)
    try {
      await run(db().rpc('save_transfer', {
        p_id: transfer?.id ?? null, p_from: from, p_to: to, p_amount: amount, p_fee: feeAmount,
        p_date: date, p_note: str(f, 'note'),
      }))
      onDone()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!transfer || !confirm(t('common.confirmDelete'))) return
    setSaving(true)
    try {
      await run(db().from('transfers').delete().eq('id', transfer.id))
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
          <DialogTitle>{transfer ? t('transfer.edit') : t('wallets.moveMoney')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <WalletSelect id="transfer-from" name="from" label={t('transfer.from')} wallets={offered}
            defaultValue={transfer?.from_wallet_id ?? defaultFrom} required className="col-span-2" />
          <WalletSelect id="transfer-to" name="to" label={t('transfer.to')} wallets={offered}
            defaultValue={transfer?.to_wallet_id ?? defaultTo} required className="col-span-2" />
          <Field label={t('common.amount')} htmlFor="transfer-amount">
            <Input id="transfer-amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus
              defaultValue={transfer ? Number(transfer.amount) : undefined} />
          </Field>
          <Field label={t('common.date')} htmlFor="transfer-date">
            <Input id="transfer-date" name="date" type="date" required defaultValue={transfer?.date ?? today()} />
          </Field>
          <Field label={t('wallet.fee')} htmlFor="transfer-fee" className="col-span-2" hint={t('wallet.feeHint')}>
            <Input id="transfer-fee" name="fee" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={fee > 0 ? fee : ''} />
          </Field>
          <Field label={t('transfer.note')} htmlFor="transfer-note" className="col-span-2">
            <Input id="transfer-note" name="note" defaultValue={transfer?.note ?? ''} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            {transfer && (
              <Button type="button" variant="destructive" onClick={remove} disabled={saving} className="sm:me-auto">
                {t('transfer.delete')}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
