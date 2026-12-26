import { useState, type FormEvent } from 'react'
import { Pencil } from 'lucide-react'
import { Field, str } from '@/components/common'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatDay, formatMoney, today } from '@/lib/calculations'
import { deleteFillUp, saveFillUp } from '@/lib/carData'
import {
  fillWalletDefaults, formatNumber, FUEL_TYPES, fromLiters, fromMoney, fuelAllowed, odometerProblem, priceOn, type FuelType, type PriceRow,
} from '@/lib/fuel'
import { usePrefs } from '@/lib/prefs'
import { choosableWallets, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { readLastWallet, writeLastWallet } from '@/lib/wallets'
import { cn } from '@/lib/utils'
import type { Car, FillUp, Wallet } from '@/types'

/** "2026-11-02T21:41" in this phone's time, what a datetime-local input shows. */
const localNow = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const localOf = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const amount = (v: string) => (v.trim() === '' ? 0 : Number(v))

/**
 * Add or edit a fill-up ("عبي بنزين"): money or liters (the other is worked out from the price), two tips, a wallet for
 * the fuel and one for the tips. A new fill-up starts like the car's last one, so most are: fuel, amount, Save.
 */
export function FillUpSheet({ fill, cars, carId, fills, prices, wallets, baseCurrency, onClose, onSaved }: {
  fill: FillUp | null
  cars: Car[]
  /** The car shown on the page: a new fill-up starts on it. */
  carId: string
  fills: FillUp[]
  prices: PriceRow[]
  wallets: Wallet[]
  baseCurrency: string
  onClose: () => void
  onSaved: () => void
}) {
  const { t, lang } = usePrefs()
  const [car, setCar] = useState(fill?.car_id ?? carId)
  const last = fills.filter((f) => f.car_id === car).sort((a, b) => b.filled_at.localeCompare(a.filled_at))[0]
  const start = fill ?? last
  const [fuelType, setFuelType] = useState<FuelType>(fill?.fuel_type ?? last?.fuel_type ?? cars.find((c) => c.id === car)?.fuel_type ?? '92')
  const [mode, setMode] = useState<'money' | 'liters'>('money')
  const [value, setValue] = useState(fill ? String(fill.fuel_cost) : '')
  const [when, setWhen] = useState(fill ? localOf(fill.filled_at) : localNow())
  const [ownPrice, setOwnPrice] = useState<string | null>(fill ? String(fill.price_per_liter) : null)
  const [odometer, setOdometer] = useState(fill?.odometer?.toString() ?? '')
  const [attendant, setAttendant] = useState(String(start?.attendant_tip ?? 0))
  const [windshield, setWindshield] = useState(String(start?.windshield_tip ?? 0))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const day = when.slice(0, 10)
  const listed = priceOn(prices, fuelType, day || today())
  const price = ownPrice !== null && amount(ownPrice) > 0 ? amount(ownPrice) : listed.price
  const calc = mode === 'money' ? fromMoney(amount(value), price) : fromLiters(amount(value), price)
  const tips = amount(attendant) + amount(windshield)
  const filledAt = when ? new Date(when).toISOString() : ''
  const odo = odometer.trim() === '' ? null : Math.round(Number(odometer))
  const problem = filledAt ? odometerProblem(fills, { id: fill?.id ?? '', car_id: car, filled_at: filledAt, odometer: odo }) : null
  const lastKm = Math.max(0, ...fills.filter((f) => f.car_id === car && f.id !== fill?.id).map((f) => f.odometer ?? 0))
  const offered = choosableWallets(wallets.filter((w) => w.kind !== 'piggy'), fill?.fuel_wallet_id, fill?.tips_wallet_id)
  const startWallets = fillWalletDefaults({ fill, last, remembered: readLastWallet('expense'), wallets: offered })
  const money = (n: number) => formatMoney(n, 'EGP', lang)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (problem) return
    const f = new FormData(e.currentTarget)
    const fuelWalletId = str(f, 'fuel_wallet_id')
    const tipsWalletId = tips > 0 ? str(f, 'tips_wallet_id') : fuelWalletId
    // as in Expenses: once there are wallets, the money says where it came from, so the balances stay right
    const walletIssue = walletProblem({ paid: true, walletCount: offered.length, walletId: fuelWalletId })
      ?? walletProblem({ paid: true, walletCount: offered.length, walletId: tipsWalletId })
    if (walletIssue) return setError(t(WALLET_PROBLEM_KEY[walletIssue]))
    const row = {
      id: fill?.id ?? crypto.randomUUID(), car_id: car, filled_at: filledAt, day, fuel_type: fuelType,
      liters: calc.liters, price_per_liter: price, fuel_cost: calc.cost, full_tank: f.get('full_tank') === 'on',
      odometer: odo, attendant_tip: amount(attendant), windshield_tip: amount(windshield),
      fuel_wallet_id: fuelWalletId, tips_wallet_id: tipsWalletId,
      notes: str(f, 'notes'),
      fuel_label: t('fuel.lineLabel').replace('{type}', fuelType).replace('{liters}', String(calc.liters)),
      tips_label: t('fuel.tipsLabel'),
    }
    setError(null)
    setSaving(true)
    try {
      await saveFillUp(row, !fill)
      if (fuelWalletId) writeLastWallet('expense', fuelWalletId)
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!fill || !confirm(t('fuel.confirmDelete'))) return
    setSaving(true)
    try {
      await deleteFillUp(fill.id)
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle>{t(fill ? 'fuel.edit' : 'add.fillUp')}</DialogTitle></DialogHeader>
        {!fuelAllowed(baseCurrency) ? <p className="text-sm text-muted-foreground">{t('fuel.needsEgp')}</p> : (
          <form onSubmit={submit} className="grid grid-cols-2 gap-3">
            {cars.length > 1 && (
              <div role="radiogroup" aria-label={t('nav.car')} className="col-span-2 flex flex-wrap gap-2">
                {cars.map((c) => (
                  <Button key={c.id} type="button" size="sm" role="radio" aria-checked={car === c.id}
                    variant={car === c.id ? 'default' : 'outline'} onClick={() => setCar(c.id)}>{c.name}</Button>
                ))}
              </div>
            )}
            <div className="col-span-2 flex flex-col gap-1">
              <div role="radiogroup" aria-label={t('fuel.type')} className="grid grid-cols-3 gap-2">
                {FUEL_TYPES.map((ft) => (
                  <Button key={ft} type="button" role="radio" aria-checked={fuelType === ft}
                    variant={fuelType === ft ? 'default' : 'outline'} onClick={() => setFuelType(ft)}>{ft}</Button>
                ))}
              </div>
              {ownPrice === null ? (
                <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  {t('fuel.priceLine').replace('{x}', formatNumber(price, lang)).replace('{d}', formatDay(listed.from, lang, today()))}
                  <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setOwnPrice(String(price))}>
                    <Pencil className="size-3" />{t('fuel.changePrice')}
                  </Button>
                </p>
              ) : (
                <Field label={t('fuel.pricePerLiter')} htmlFor="fill-price">
                  <Input id="fill-price" type="number" inputMode="decimal" step="0.01" min="0.01" required
                    value={ownPrice} onChange={(e) => setOwnPrice(e.target.value)} />
                </Field>
              )}
            </div>
            <div className="col-span-2 flex flex-col gap-1">
              <div role="radiogroup" aria-label={t('fuel.paid')} className="flex gap-1">
                {(['money', 'liters'] as const).map((m) => (
                  <Button key={m} type="button" size="sm" role="radio" aria-checked={mode === m}
                    variant={mode === m ? 'secondary' : 'ghost'} className={cn(mode === m && 'font-semibold')}
                    onClick={() => { setMode(m); setValue(m === 'money' ? String(calc.cost || '') : String(calc.liters || '')) }}>
                    {t(m === 'money' ? 'fuel.paid' : 'fuel.got')}
                  </Button>
                ))}
              </div>
              <Input type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus={!fill} className="text-xl"
                aria-label={t(mode === 'money' ? 'fuel.paid' : 'fuel.got')} value={value} onChange={(e) => setValue(e.target.value)} />
              <p className="text-sm text-muted-foreground" aria-live="polite">
                = {mode === 'money' ? t('fuel.litersShort').replace('{x}', formatNumber(calc.liters, lang)) : money(calc.cost)}
              </p>
            </div>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" name="full_tank" defaultChecked={fill?.full_tank ?? false} className="size-4 accent-primary" />
              {t('fuel.full')}
            </label>
            <Field label={t('fuel.attendantTip')} htmlFor="fill-att">
              <Input id="fill-att" type="number" inputMode="decimal" step="0.01" min="0" value={attendant} onChange={(e) => setAttendant(e.target.value)} />
            </Field>
            <Field label={t('fuel.windshieldTip')} htmlFor="fill-wind">
              <Input id="fill-wind" type="number" inputMode="decimal" step="0.01" min="0" value={windshield} onChange={(e) => setWindshield(e.target.value)} />
            </Field>
            {offered.length > 0 && (
              <WalletSelect id="fill-wallet" name="fuel_wallet_id" label={t('fuel.fuelFrom')} wallets={offered}
                defaultValue={startWallets.fuel} required className={tips > 0 ? '' : 'col-span-2'} />
            )}
            {offered.length > 0 && tips > 0 && (
              <WalletSelect id="fill-tips-wallet" name="tips_wallet_id" label={t('fuel.tipsFrom')} wallets={offered}
                defaultValue={startWallets.tips} required />
            )}
            <Field label={t('fuel.odometer')} htmlFor="fill-odo" className="col-span-2"
              hint={problem ? undefined : lastKm > 0 ? t('fuel.lastKm').replace('{x}', formatNumber(lastKm, lang, 0)) : undefined}>
              <Input id="fill-odo" type="number" inputMode="numeric" step="1" min="0" value={odometer}
                aria-invalid={!!problem} onChange={(e) => setOdometer(e.target.value)} />
            </Field>
            {problem && <p role="alert" className="col-span-2 -mt-2 text-sm text-destructive">{t(problem === 'lower' ? 'fuel.odometerLower' : 'fuel.odometerHigher')}</p>}
            <Field label={t('fuel.when')} htmlFor="fill-when" className="col-span-2">
              <Input id="fill-when" name="date" type="datetime-local" required value={when} onChange={(e) => setWhen(e.target.value)} />
            </Field>
            <Field label={t('common.notes')} htmlFor="fill-notes" className="col-span-2">
              <Input id="fill-notes" name="notes" defaultValue={fill?.notes ?? ''} />
            </Field>
            <div className="col-span-2 flex items-center justify-between border-t pt-3 text-sm">
              <span className="text-muted-foreground">{t('fuel.breakdown').replace('{x}', money(calc.cost)).replace('{y}', money(tips))}</span>
              <strong>{t('fuel.total')} {money(calc.cost + tips)}</strong>
            </div>
            {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
            <DialogFooter className="col-span-2">
              {fill && <Button type="button" variant="destructive" className="sm:me-auto" disabled={saving} onClick={() => void remove()}>{t('common.delete')}</Button>}
              <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={saving || !!problem}>{t('common.save')}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
