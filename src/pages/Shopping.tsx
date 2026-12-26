import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Check, Pencil, Plus, Trash2 } from 'lucide-react'
import { CurrencySelect, Day, Empty, ErrorBox, Field, Loading, Money, PageHeader, PendingMark, str } from '@/components/common'
import { PersonChip, PersonSelect } from '@/components/PersonSelect'
import { PurchaseDialog } from '@/components/PurchaseDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { today, toBase } from '@/lib/calculations'
import { db, useBasics, useQuery } from '@/lib/data'
import { applyPending } from '@/lib/outbox'
import { personForSave, rowPerson } from '@/lib/family'
import { usePeople } from '@/lib/people'
import { usePrefs } from '@/lib/prefs'
import { shoppingRow } from '@/lib/rows'
import { groupByCategory, uniqueNames } from '@/lib/shopping'
import { save, useOutbox } from '@/lib/sync'
import { cn } from '@/lib/utils'
import { useUrlView, withParam } from '@/lib/urlView'
import { PRIORITIES, type Currency, type Person, type Priority, type ShoppingItem } from '@/types'

export default function Shopping() {
  const { t } = usePrefs()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useUrlView(['toBuy', 'bought'] as const, 'toBuy')
  const [editing, setEditing] = useState<ShoppingItem | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [buying, setBuying] = useState<ShoppingItem | null>(null)
  const [quick, setQuick] = useState('')
  const basics = useBasics()
  const { people } = usePeople()
  const list = useQuery(() => {
    const q = db().from('shopping_items').select('*').eq('purchased', view === 'bought')
    return view === 'toBuy'
      ? q.order('due_date', { nullsFirst: false }).order('created_at')
      : q.order('purchased_at', { ascending: false }).limit(50)
  }, [view])

  const close = () => {
    setEditing(null)
    if (params.get('new')) setParams((p) => withParam(p, 'new', '', ''), { replace: true })
  }

  const remove = async (item: ShoppingItem) => {
    if (!confirm(t('common.confirmDelete'))) return
    try {
      await save({ table: 'shopping_items', op: 'delete', rowId: item.id })
      list.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  // Type a name and press Enter: added with the defaults (1, no price), works offline like the form.
  const quickAdd = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const name = quick.trim()
    if (!name || !basics.data) return
    setQuick('')
    const id = crypto.randomUUID()
    const values = { name, currency: basics.data.settings.base_currency }
    try {
      await save({ table: 'shopping_items', op: 'insert', rowId: id, values, row: shoppingRow(id, values) })
      list.reload()
    } catch (err) {
      setQuick((q) => q || name) // not saved: give the typed name back, unless a new one is already being typed
      alert((err as Error).message)
    }
  }

  const outbox = useOutbox()
  const rows = applyPending((list.data ?? []) as ShoppingItem[], outbox, 'shopping_items', (r) => r.purchased === (view === 'bought'))
  const b = basics.data
  const now = today()
  const estTotal = b && view === 'toBuy'
    ? rows.reduce((s, r) => s + (r.estimated_price == null ? 0
        : toBase(Number(r.estimated_price) * Number(r.quantity), r.currency, b.settings.base_currency, b.rates) ?? 0), 0)
    : null
  // Suggested categories: the expense ones first (buying files the expense under a match), then ones typed before.
  const categories = uniqueNames([
    ...(b?.categories ?? []).filter((c) => c.type === 'expense').map((c) => c.name),
    ...rows.map((r) => r.category),
  ])
  const sections = view === 'toBuy' ? groupByCategory(rows) : [{ category: null, items: rows }]
  const grouped = sections.length > 1

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.shopping')}>
        <Button onClick={() => setEditing('new')} disabled={!b}><Plus />{t('shop.add')}</Button>
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1">
          {(['toBuy', 'bought'] as const).map((v) => (
            <Button key={v} size="sm" variant={view === v ? 'default' : 'outline'} onClick={() => setView(v)}>
              {t(v === 'toBuy' ? 'shop.toBuy' : 'shop.bought')}
            </Button>
          ))}
        </div>
        {b && estTotal !== null && estTotal > 0 && (
          <div className="text-sm text-muted-foreground">
            {t('shop.estimatedTotal')}: <Money amount={estTotal} currency={b.settings.base_currency} className="font-medium text-foreground" />
          </div>
        )}
      </div>

      {view === 'toBuy' && (
        <form onSubmit={quickAdd}>
          <Input value={quick} onChange={(e) => setQuick(e.target.value)} placeholder={t('shop.quickAdd')} aria-label={t('shop.quickAdd')}
            enterKeyHint="enter" disabled={!b} />
        </form>
      )}

      {(list.error || basics.error) && <ErrorBox message={(list.error ?? basics.error)!} onRetry={() => { list.reload(); basics.reload() }} />}
      {list.loading && !list.data ? <Loading /> : rows.length === 0 ? (
        list.error ? null : <Empty>{t(view === 'toBuy' ? 'shop.empty' : 'shop.boughtEmpty')}</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {sections.map((section) => (
            <section key={section.category ?? ''} className="flex flex-col gap-1.5">
              {grouped && <h2 className="px-1 text-xs font-medium text-muted-foreground">{section.category ?? t('shop.noCategory')}</h2>}
              <ul className="divide-y rounded-lg border bg-card">
                {section.items.map((item) => {
                  const overdue = !item.purchased && !!item.due_date && item.due_date < now
                  const price = item.purchased ? item.actual_price : item.estimated_price
                  return (
                    <li key={item.id} className="flex items-center gap-3 p-3">
                      {!item.purchased && (
                        <button type="button" aria-label={t('shop.buy')} onClick={() => setBuying(item)}
                          className="relative flex size-5 shrink-0 items-center justify-center rounded-full border before:absolute before:-inset-3 transition-colors hover:border-primary" />
                      )}
                      {item.purchased && <Check className="size-5 shrink-0 text-muted-foreground" />}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <span className="truncate">{item.name}</span>
                          <PendingMark row={item} />
                          <PersonChip people={people} personId={item.person_id} />
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          {item.priority === 'high' && !item.purchased && <Badge variant="destructive">{t('priority.high')}</Badge>}
                          {Number(item.quantity) !== 1 && <span>× {Number(item.quantity)}</span>}
                          {item.category && !grouped && <span>{Number(item.quantity) !== 1 && '· '}{item.category}</span>}
                          {item.purchased && item.purchased_at && <span>· <Day date={item.purchased_at} /></span>}
                          {!item.purchased && item.due_date && (
                            <span className={cn(overdue && 'font-medium text-destructive')}>· <Day date={item.due_date} /></span>
                          )}
                        </div>
                      </div>
                      {price != null && <Money amount={Number(price) * (item.purchased ? 1 : Number(item.quantity))} currency={item.currency} className="text-sm" />}
                      <div className="flex">
                        {!item.purchased && (
                          <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(item)}><Pencil /></Button>
                        )}
                        <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={() => remove(item)}><Trash2 /></Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {b && shown && (
        <ShoppingForm
          item={shown === 'new' ? null : shown}
          categories={categories}
          baseCurrency={b.settings.base_currency}
          people={people}
          personId={params.get('person')}
          onClose={close}
          onSaved={() => { close(); list.reload() }}
        />
      )}
      {buying && (
        <PurchaseDialog rpc="purchase_shopping_item" item={buying} wallets={basics.data?.wallets} onClose={() => setBuying(null)}
          onDone={() => { setBuying(null); list.reload() }} />
      )}
    </div>
  )
}

function ShoppingForm({ item, categories, baseCurrency, people, personId, onClose, onSaved }: {
  item: ShoppingItem | null
  categories: string[]
  baseCurrency: Currency
  people: Person[]
  personId: string | null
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
    const picked = (f.get('person_id') as string | null) ?? undefined // undefined when the For field isn't shown
    const payload = {
      name: String(f.get('name')).trim(),
      quantity: Number(f.get('quantity')),
      category: str(f, 'category'),
      estimated_price: est === null ? null : Number(est),
      currency: f.get('currency') as Currency,
      priority: f.get('priority') as Priority,
      due_date: str(f, 'due_date'),
      notes: str(f, 'notes'),
      // Only when the field was shown: a form opened before the people loaded must not clear who it is for.
      // Shown: what was picked. Hidden (people not loaded yet): a new row keeps the person whose page opened it, and an
      // edit leaves the column alone.
      ...(picked !== undefined || !item ? { person_id: personForSave(picked, rowPerson(item, personId)) } : {}),
    }
    setSaving(true)
    try {
      const id = item?.id ?? crypto.randomUUID()
      await save(item
        ? { table: 'shopping_items', op: 'update', rowId: id, values: payload, row: { ...item, ...payload } }
        : { table: 'shopping_items', op: 'insert', rowId: id, values: payload, row: shoppingRow(id, payload) })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{item ? t('shop.edit') : t('shop.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.name')} htmlFor="name">
            <Input id="name" name="name" required autoFocus defaultValue={item?.name} />
          </Field>
          <Field label={t('shop.quantity')} htmlFor="quantity">
            <Input id="quantity" name="quantity" type="number" inputMode="decimal" step="0.01" min="0.01" required defaultValue={item?.quantity ?? 1} />
          </Field>
          <Field label={t('shop.estimated')} htmlFor="estimated_price">
            <Input id="estimated_price" name="estimated_price" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={item?.estimated_price ?? ''} />
          </Field>
          <Field label={t('common.currency')} htmlFor="currency">
            <CurrencySelect id="currency" name="currency" defaultValue={item?.currency ?? baseCurrency} />
          </Field>
          <Field label={t('common.category')} htmlFor="category">
            <Input id="category" name="category" list="shopping-categories" defaultValue={item?.category ?? ''} />
            <datalist id="shopping-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label={t('common.priority')} htmlFor="priority">
            <NativeSelect id="priority" name="priority" defaultValue={item?.priority ?? 'medium'} className="w-full">
              {PRIORITIES.map((p) => <NativeSelectOption key={p} value={p}>{t(`priority.${p}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('common.date')} htmlFor="due_date">
            <Input id="due_date" name="due_date" type="date" defaultValue={item?.due_date ?? ''} />
          </Field>
          {people.length > 0 && (
            <Field label={t('family.for')} htmlFor="person_id">
              <PersonSelect id="person_id" name="person_id" people={people} defaultValue={item ? item.person_id : personId} />
            </Field>
          )}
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
