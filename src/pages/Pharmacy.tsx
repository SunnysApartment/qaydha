import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Pencil, Plus, Repeat, ShoppingCart, Trash2 } from 'lucide-react'
import { CurrencySelect, Day, Empty, ErrorBox, Field, Loading, Money, PageHeader, str } from '@/components/common'
import { PurchaseDialog } from '@/components/PurchaseDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { countText } from '@/i18n/count'
import { pharmacyDue, today } from '@/lib/calculations'
import { db, run, useBasics, useQuery } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import type { Currency, PharmacyItem } from '@/types'

export default function Pharmacy() {
  const { t, lang } = usePrefs()
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState<PharmacyItem | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [buying, setBuying] = useState<PharmacyItem | null>(null)
  const basics = useBasics()
  const list = useQuery(() => db().from('pharmacy_items').select('*').order('name'))

  const close = () => {
    setEditing(null)
    if (params.get('new')) setParams({}, { replace: true })
  }

  const remove = async (item: PharmacyItem) => {
    if (!confirm(t('common.confirmDelete'))) return
    try {
      await run(db().from('pharmacy_items').delete().eq('id', item.id))
      list.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const now = today()
  // Due first, then upcoming reminders, then finished one-offs.
  const rank = (i: PharmacyItem) => (pharmacyDue(i, now) ? 0 : i.purchased ? 2 : 1)
  const rows = ((list.data ?? []) as PharmacyItem[]).slice()
    .sort((a, b) => rank(a) - rank(b) || (a.next_reminder ?? '').localeCompare(b.next_reminder ?? ''))

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.pharmacy')}>
        <Button onClick={() => setEditing('new')} disabled={!basics.data}><Plus />{t('pharm.add')}</Button>
      </PageHeader>

      {(list.error || basics.error) && <ErrorBox message={(list.error ?? basics.error)!} onRetry={() => { list.reload(); basics.reload() }} />}
      {list.loading && !list.data ? <Loading /> : rows.length === 0 ? (
        list.error ? null : <Empty>{t('pharm.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {rows.map((item) => {
            const due = pharmacyDue(item, now)
            return (
              <li key={item.id} className={cn('flex flex-wrap items-center gap-3 p-3', item.purchased && 'opacity-60')}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <span className="truncate">{item.name}</span>
                    {Number(item.quantity) !== 1 && <span className="text-muted-foreground">× {Number(item.quantity)}</span>}
                    {due && <Badge variant="destructive">{t('pharm.due')}</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    {item.repeat_interval_days && (
                      <span className="inline-flex items-center gap-1">
                        <Repeat className="size-3" />{countText(t('pharm.every'), item.repeat_interval_days, lang)}
                      </span>
                    )}
                    {item.next_reminder && !due && <span>· {t('pharm.nextReminder')} <Day date={item.next_reminder} /></span>}
                    {item.purchase_date && <span>· {t('pharm.lastBought')} <Day date={item.purchase_date} /></span>}
                  </div>
                </div>
                {(item.actual_price ?? item.estimated_price) != null && (
                  <Money amount={Number(item.actual_price ?? item.estimated_price)} currency={item.currency} className="text-sm" />
                )}
                <div className={cn('flex', !item.purchased && 'basis-full justify-end sm:basis-auto')}>
                  {!item.purchased && (
                    <Button variant={due ? 'default' : 'outline'} size="sm" onClick={() => setBuying(item)}>
                      <ShoppingCart />{t('shop.buy')}
                    </Button>
                  )}
                  <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(item)}><Pencil /></Button>
                  <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={() => remove(item)}><Trash2 /></Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {basics.data && shown && (
        <PharmacyForm
          item={shown === 'new' ? null : shown}
          baseCurrency={basics.data.settings.base_currency}
          onClose={close}
          onSaved={() => { close(); list.reload() }}
        />
      )}
      {buying && (
        <PurchaseDialog rpc="purchase_pharmacy_item" item={buying} wallets={basics.data?.wallets} onClose={() => setBuying(null)}
          onDone={() => { setBuying(null); list.reload() }} />
      )}
    </div>
  )
}

function PharmacyForm({ item, baseCurrency, onClose, onSaved }: {
  item: PharmacyItem | null
  baseCurrency: Currency
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const est = str(f, 'estimated_price')
    const repeat = str(f, 'repeat_interval_days')
    const payload = {
      name: String(f.get('name')).trim(),
      quantity: Number(f.get('quantity')),
      estimated_price: est === null ? null : Number(est),
      currency: f.get('currency') as Currency,
      repeat_interval_days: repeat === null ? null : Number(repeat),
      next_reminder: str(f, 'next_reminder'),
      notes: str(f, 'notes'),
    }
    setSaving(true)
    try {
      await run(item ? db().from('pharmacy_items').update(payload).eq('id', item.id) : db().from('pharmacy_items').insert(payload))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{item ? t('pharm.edit') : t('pharm.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.name')} htmlFor="name">
            <Input id="name" name="name" required autoFocus defaultValue={item?.name} />
          </Field>
          <Field label={t('shop.quantity')} htmlFor="quantity">
            <Input id="quantity" name="quantity" type="number" inputMode="decimal" step="0.01" min="0.01" required defaultValue={item?.quantity ?? 1} />
          </Field>
          <Field label={t('pharm.repeatDays')} htmlFor="repeat_interval_days">
            <Input id="repeat_interval_days" name="repeat_interval_days" type="number" min="1" max="365" step="1"
              placeholder={t('pharm.repeatHint')} defaultValue={item?.repeat_interval_days ?? ''} />
          </Field>
          <Field label={t('pharm.nextReminder')} htmlFor="next_reminder">
            <Input id="next_reminder" name="next_reminder" type="date" defaultValue={item?.next_reminder ?? ''} />
          </Field>
          <Field label={t('shop.estimated')} htmlFor="estimated_price">
            <Input id="estimated_price" name="estimated_price" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={item?.estimated_price ?? ''} />
          </Field>
          <Field label={t('common.currency')} htmlFor="currency">
            <CurrencySelect id="currency" name="currency" defaultValue={item?.currency ?? baseCurrency} />
          </Field>
          <Field label={t('common.notes')} htmlFor="notes" className="col-span-2">
            <Textarea id="notes" name="notes" rows={2} defaultValue={item?.notes ?? ''} />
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
