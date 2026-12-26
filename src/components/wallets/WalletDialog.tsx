import { useState, type FormEvent } from 'react'
import { Field, str } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { WALLET_KINDS, type Wallet, type WalletKind } from '@/types'

/** Add a wallet, or edit one: its name, kind, and what it held on the opening date. */
export function WalletDialog({ wallet, sortOrder, onClose, onSaved }: {
  wallet: Wallet | null
  sortOrder: number
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const name = str(f, 'name')
    if (!name) return setError(t('wallets.nameRequired'))
    const values = {
      name,
      kind: f.get('kind') as WalletKind,
      opening_balance: Number(f.get('opening_balance')),
      opening_date: String(f.get('opening_date')),
    }
    setSaving(true)
    try {
      await run(wallet
        ? db().from('wallets').update(values).eq('id', wallet.id)
        : db().from('wallets').insert({ ...values, sort_order: sortOrder }))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{wallet ? t('wallets.editTitle') : t('wallets.add')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.name')} htmlFor="wallet-name" className="col-span-2">
            <Input id="wallet-name" name="name" required autoFocus defaultValue={wallet?.name ?? ''} />
          </Field>
          <Field label={t('wallets.kind')} htmlFor="wallet-kind" className="col-span-2">
            <NativeSelect id="wallet-kind" name="kind" defaultValue={wallet?.kind ?? 'cash'} className="w-full">
              {WALLET_KINDS.map((k) => <NativeSelectOption key={k} value={k}>{t(`wallets.kind.${k}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('wallets.openingAmount')} htmlFor="wallet-opening">
            <Input id="wallet-opening" name="opening_balance" type="number" inputMode="decimal" step="0.01" required
              defaultValue={wallet ? Number(wallet.opening_balance) : 0} />
          </Field>
          <Field label={t('wallets.openingDate')} htmlFor="wallet-date" hint={t('wallets.openingHint')}>
            <Input id="wallet-date" name="opening_date" type="date" required defaultValue={wallet?.opening_date ?? today()} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
