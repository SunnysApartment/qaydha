import { useState, type FormEvent } from 'react'
import { Field, str } from '@/components/common'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { today } from '@/lib/calculations'
import { COST_TYPES, type CostType } from '@/lib/carCare'
import { deleteCarCost, saveCarCost } from '@/lib/carData'
import { fuelAllowed } from '@/lib/fuel'
import { usePrefs } from '@/lib/prefs'
import { choosableWallets, startWallet, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { readLastWallet, writeLastWallet } from '@/lib/wallets'
import type { Car, CarCost, Wallet } from '@/types'

/**
 * Add or edit another car cost (oil change, wash, parking…): one "Car" expense line from a wallet. A service moves the car's
 * last service forward; a papers or insurance cost can set the new end date. Needs internet, like Expenses.
 */
export function CarCostDialog({ cost, car, wallets, baseCurrency, onClose, onSaved }: {
  cost: CarCost | null
  car: Car
  wallets: Wallet[]
  baseCurrency: string
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [type, setType] = useState<CostType>(cost?.type ?? 'service')
  // one id for this new cost, so a Save tapped again after a lost answer saves it again instead of twice
  const [newId] = useState(() => crypto.randomUUID())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets.filter((w) => w.kind !== 'piggy'), cost?.wallet_id)
  const startWith = cost ? cost.wallet_id : startWallet({ current: null, remembered: readLastWallet('expense'), wallets: offered })
  const newEnd = type === 'papers' ? 'car.licenseEnds' : type === 'insurance' ? 'car.insuranceEnds' : null

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const walletId = str(f, 'wallet_id')
    const problem = walletProblem({ paid: true, walletCount: offered.length, walletId })
    if (problem) return setError(t(WALLET_PROBLEM_KEY[problem]))
    const odometer = str(f, 'odometer')
    setError(null)
    setSaving(true)
    try {
      await saveCarCost({
        id: cost?.id ?? newId, car_id: car.id, type, amount: Number(f.get('amount')), day: String(f.get('date')),
        odometer: odometer === null ? null : Math.round(Number(odometer)), wallet_id: walletId, notes: str(f, 'notes'),
        label: t('carCost.label').replace('{type}', t(`carCost.type.${type}`)),
        new_end: newEnd ? str(f, 'new_end') : null,
      })
      if (walletId) writeLastWallet('expense', walletId)
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!cost || !confirm(t('carCost.confirmDelete'))) return
    setSaving(true)
    try {
      await deleteCarCost(cost.id)
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle>{t(cost ? 'carCost.edit' : 'carCost.add')}: {car.name}</DialogTitle></DialogHeader>
        {!fuelAllowed(baseCurrency) ? <p className="text-sm text-muted-foreground">{t('fuel.needsEgp')}</p> : (
          <form onSubmit={submit} className="grid grid-cols-2 gap-3">
            <Field label={t('carCost.type')} htmlFor="cost-type" className="col-span-2">
              <NativeSelect id="cost-type" value={type} onChange={(e) => setType(e.target.value as CostType)} className="w-full">
                {COST_TYPES.map((k) => <NativeSelectOption key={k} value={k}>{t(`carCost.type.${k}`)}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
            <Field label={t('common.amount')} htmlFor="cost-amount">
              <Input id="cost-amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus={!cost}
                defaultValue={cost?.amount} />
            </Field>
            <Field label={t('common.date')} htmlFor="cost-date">
              <Input id="cost-date" name="date" type="date" required defaultValue={cost?.day ?? today()} />
            </Field>
            {offered.length > 0 && (
              <WalletSelect id="cost-wallet" label={t('wallet.paidFrom')} wallets={offered} defaultValue={startWith ?? null} required
                className="col-span-2" />
            )}
            {newEnd && (
              <Field label={t(newEnd)} htmlFor="cost-new-end" className="col-span-2" hint={t('carCost.newEndHint')}>
                <Input id="cost-new-end" name="new_end" type="date" />
              </Field>
            )}
            <Field label={t('fuel.odometer')} htmlFor="cost-odo" className="col-span-2">
              <Input id="cost-odo" name="odometer" type="number" inputMode="numeric" step="1" min="0" defaultValue={cost?.odometer ?? ''} />
            </Field>
            <Field label={t('common.notes')} htmlFor="cost-notes" className="col-span-2">
              <Textarea id="cost-notes" name="notes" rows={2} defaultValue={cost?.notes ?? ''} />
            </Field>
            {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
            <DialogFooter className="col-span-2">
              {cost && <Button type="button" variant="destructive" className="sm:me-auto" disabled={saving} onClick={() => void remove()}>{t('common.delete')}</Button>}
              <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={saving}>{t('common.save')}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
