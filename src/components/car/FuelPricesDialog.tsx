import { useState, type FormEvent } from 'react'
import { Field } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatDay, today } from '@/lib/calculations'
import { addFuelPrices } from '@/lib/carData'
import { notifyDataChanged } from '@/lib/data'
import { changedPrices, formatNumber, FUEL_TYPES, priceOn, PRICES_SEEN, pricesKey, type OfficialPrice, type PriceRow } from '@/lib/fuel'
import { usePrefs } from '@/lib/prefs'

/**
 * The account's fuel prices (new ones from a date, the history kept) and, when the Ministry of Petroleum site shows
 * different ones, an offer to use them. Nothing changes until the user saves or taps "Use these prices".
 */
export function FuelPricesDialog({ prices, official, onClose, onSaved }: {
  prices: PriceRow[]
  official: OfficialPrice[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t, lang } = usePrefs()
  const now = today()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const changed = changedPrices(prices, official, now)
  const checked = official.map((o) => o.fetched_at).sort().at(-1)
  const day = (d: string) => formatDay(d, lang, now)

  const store = async (rows: PriceRow[]) => {
    if (rows.length === 0) return onClose()
    setError(null)
    setSaving(true)
    try {
      await addFuelPrices(rows)
      notifyDataChanged() // the bell's fuel notice too
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const from = String(f.get('from'))
    void store(FUEL_TYPES
      .map((type) => ({ fuel_type: type, price: Number(f.get(`price-${type}`)), effective_from: from }))
      .filter((r) => r.price > 0 && r.price !== priceOn(prices, r.fuel_type, from).price))
  }
  const useOfficial = () => void store(official
    .filter((o) => changed.includes(o.fuel_type))
    .map((o) => ({ fuel_type: o.fuel_type, price: o.price, effective_from: now })))
  const keepMine = () => {
    try {
      localStorage.setItem(PRICES_SEEN, pricesKey(official))
    } catch { /* blocked storage: offered again next time */ }
    notifyDataChanged()
    onClose()
  }
  const history = [...prices].sort((a, b) => b.effective_from.localeCompare(a.effective_from) || a.fuel_type.localeCompare(b.fuel_type))

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle>{t('fuel.prices')}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">{t('fuel.pricesHint')}</p>

        {changed.length > 0 && (
          <section className="flex flex-col gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
            <p>{t('fuel.officialNow')}</p>
            <ul className="flex flex-col gap-0.5">
              {changed.map((type) => (
                <li key={type} className="tabular-nums">
                  {type}: {formatNumber(priceOn(prices, type, now).price, lang)} → <strong>{formatNumber(official.find((o) => o.fuel_type === type)!.price, lang)}</strong>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={saving} onClick={useOfficial}>{t('fuel.useOfficial')}</Button>
              <Button size="sm" variant="outline" onClick={keepMine}>{t('fuel.keepMine')}</Button>
            </div>
          </section>
        )}

        <form onSubmit={submit} className="grid grid-cols-3 gap-3">
          {FUEL_TYPES.map((type) => {
            const p = priceOn(prices, type, now)
            return (
              <Field key={type} label={type} htmlFor={`price-${type}`} hint={t('fuel.since').replace('{d}', day(p.from))}>
                <Input id={`price-${type}`} name={`price-${type}`} type="number" inputMode="decimal" step="0.01" min="0.01" required
                  defaultValue={p.price.toFixed(2)} />
              </Field>
            )
          })}
          <Field label={t('fuel.effectiveFrom')} htmlFor="price-from" className="col-span-3">
            <Input id="price-from" name="from" type="date" required defaultValue={now} />
          </Field>
          {checked && <p className="col-span-3 text-xs text-muted-foreground">{t('fuel.ministry').replace('{d}', day(checked.slice(0, 10)))}</p>}
          {error && <p role="alert" className="col-span-3 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-3">
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>

        {history.length > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="text-sm font-medium">{t('fuel.priceHistory')}</h3>
            <ul className="divide-y rounded-lg border text-sm">
              {history.map((r) => (
                <li key={`${r.fuel_type}-${r.effective_from}`} className="flex justify-between gap-2 px-3 py-1.5 tabular-nums">
                  <span>{r.fuel_type} · {day(r.effective_from)}</span><span>{formatNumber(r.price, lang)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </DialogContent>
    </Dialog>
  )
}
