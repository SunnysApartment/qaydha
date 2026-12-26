import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ArrowRightLeft, Cake, Check, Gift, Heart, type LucideIcon, Plus, Shirt, Sparkles } from 'lucide-react'
import { Day, Empty, ErrorBox, Field, Loading, Money, MonthNav, PendingMark, str } from '@/components/common'
import { MoveToHomeDialog } from '@/components/MoveToHomeDialog'
import { PurchaseDialog } from '@/components/PurchaseDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { TranslationKey } from '@/i18n/en'
import { countText } from '@/i18n/count'
import { currentMonth, monthlyCost, monthRange, recurringTotals, spentAmount, statusKey, today, toBase, type Rates } from '@/lib/calculations'
import { nextBirthday, PERSON_STYLE, personTotals } from '@/lib/family'
import { db, fetchAll, run, useBasics, useQuery } from '@/lib/data'
import { applyPending } from '@/lib/outbox'
import { billTitle, recurringType } from '@/lib/recurringGroups'
import { usePrefs } from '@/lib/prefs'
import { useOutbox } from '@/lib/sync'
import { shownDescription } from '@/lib/walletRules'
import { cn } from '@/lib/utils'
import type { Category, Currency, Person, RecurringItem, ShoppingItem, Transaction, TxType } from '@/types'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One person's page (or Home's, which has no birthday, sizes or income): birthday, what is spent and received for her, things to get, regular costs, sizes and notes. */
export default function PersonPage() {
  const { id = '' } = useParams()
  const { t, lang } = usePrefs()
  const navigate = useNavigate()
  const basics = useBasics()
  const outbox = useOutbox()
  const [buying, setBuying] = useState<ShoppingItem | null>(null)
  const [moving, setMoving] = useState(false)
  const data = useQuery(async () => {
    // A link that isn't a person id at all reads as "not found", not as a database error.
    if (!UUID.test(id)) return { data: { person: null, transactions: [], shopping: [], recurring: [] }, error: null }
    const p = await db().from('people').select('*').eq('id', id).maybeSingle()
    if (p.error) return { data: null, error: p.error }
    const [txs, shop, rec] = await Promise.all([
      fetchAll(() => db().from('transactions').select('*').eq('person_id', id).neq('status', 'cancelled')
        .order('date', { ascending: false }).order('created_at', { ascending: false })),
      db().from('shopping_items').select('*').eq('person_id', id).order('purchased').order('due_date', { nullsFirst: false }).order('created_at'),
      db().from('recurring_items').select('*').eq('person_id', id).order('status').order('next_due_date'),
    ])
    const error = txs.error ?? shop.error ?? rec.error
    if (error) return { data: null, error }
    return {
      data: {
        person: p.data as Person | null,
        transactions: (txs.data ?? []) as Transaction[],
        shopping: (shop.data ?? []) as ShoppingItem[],
        recurring: (rec.data ?? []) as RecurringItem[],
      },
      error: null,
    }
  }, [id])

  const loadError = basics.error ?? data.error
  if (loadError) return <ErrorBox message={loadError} onRetry={() => { basics.reload(); data.reload() }} />
  if (!basics.data || !data.data) return <Loading />
  const d = data.data
  const p = d.person
  if (!p) return <Empty>{t('family.notFound')}</Empty>

  const { settings, rates, categories } = basics.data
  const base = settings.base_currency
  const style = PERSON_STYLE[p.color]
  const now = today()
  const totals = personTotals({ transactions: d.transactions, personId: p.id, month: currentMonth(), base, rates })
  const next = p.birthday ? nextBirthday(p.birthday, now) : null
  const shopping = applyPending(d.shopping, outbox, 'shopping_items', (r) => r.person_id === p.id)
  const toBuy = shopping.filter((r) => !r.purchased)
  const boughtAll = shopping.filter((r) => r.purchased)
  const bought = [...boughtAll].sort((a, b) => (b.purchased_at ?? '').localeCompare(a.purchased_at ?? '')).slice(0, 10)
  const bills = d.recurring.filter((r) => recurringType(r) === 'expense')  // a salary isn't a regular cost
  const regularMonthly = recurringTotals(bills, 'expense', base, rates)

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <header className={cn('flex flex-col items-center gap-2 rounded-2xl px-4 py-6 text-center', style.header)}>
        <span aria-hidden className="text-6xl leading-none">{p.emoji}</span>
        <h1 className="text-2xl font-semibold">{p.is_home ? t('family.home') : p.name}</h1>
        {p.is_home && <Button variant="outline" size="sm" onClick={() => setMoving(true)}><ArrowRightLeft />{t('move.title')}</Button>}
        {next && (
          <p className={cn('inline-flex flex-wrap items-center justify-center gap-x-2 rounded-full px-3 py-1 text-sm font-medium', style.chip)}>
            <span className="inline-flex items-center gap-1.5">
              <Cake className={cn('size-4', style.icon)} aria-hidden />
              {next.days === 0 ? t('family.birthdayToday') : next.days === 1 ? t('family.birthdayTomorrow')
                : countText(t('family.birthdayIn'), next.days, lang)}
            </span>
            <span className="text-xs opacity-80"><Day date={next.date} /></span>
          </p>
        )}
      </header>

      <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
        <Heading icon={Heart} title={t(p.is_home ? 'family.totalsHome' : 'family.totals')} className={style.icon} />
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: t('family.thisMonth'), spent: totals.monthSpent, received: totals.monthReceived },
            { label: t('family.thisYear'), spent: totals.yearSpent, received: totals.yearReceived },
          ].map((period) => (
            <div key={period.label} className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3">
              <div className="text-xs font-medium text-muted-foreground">{period.label}</div>
              <div className="flex flex-col gap-1.5 text-sm">
                <div className="flex flex-col">
                  <span className="text-muted-foreground">{t('family.spent')}</span>
                  <Money amount={period.spent} currency={base} className="font-semibold" />
                </div>
                {!p.is_home && (
                  <div className="flex flex-col">
                    <span className="text-muted-foreground">{t('family.received')}</span>
                    <Money amount={period.received} currency={base} className="font-semibold" />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <Heading icon={Gift} title={t('family.thingsToGet')} className={style.icon} />
          <Button size="sm" className={style.button} onClick={() => navigate(`/life/shopping?new=1&person=${p.id}`)}>
            <Plus />{t('shop.add')}
          </Button>
        </div>
        {shopping.length > 0 && (
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="shrink-0 tabular-nums">{boughtAll.length}/{shopping.length}</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className={cn('h-full rounded-full', style.bar)} style={{ width: `${(boughtAll.length / shopping.length) * 100}%` }} />
            </div>
          </div>
        )}
        {shopping.length === 0 ? <p className="text-sm text-muted-foreground">{t(p.is_home ? 'family.noThingsHome' : 'family.noThings')}</p> : (
          <ul className="flex flex-col divide-y">
            {toBuy.map((item) => (
              <li key={item.id} className="flex items-center gap-3 py-3">
                <button type="button" aria-label={t('shop.buy')} onClick={() => setBuying(item)}
                  className="relative flex size-5 shrink-0 items-center justify-center rounded-full border before:absolute before:-inset-3 transition-colors hover:border-primary" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <span className="truncate">{item.name}</span>
                    {Number(item.quantity) !== 1 && <span className="text-muted-foreground">× {Number(item.quantity)}</span>}
                    <PendingMark row={item} />
                  </div>
                  {item.due_date && <div className="text-xs text-muted-foreground"><Day date={item.due_date} /></div>}
                </div>
                {item.estimated_price != null && (
                  <Money amount={Number(item.estimated_price) * Number(item.quantity)} currency={item.currency} className="text-sm" />
                )}
              </li>
            ))}
            {bought.map((item) => (
              <li key={item.id} className="flex items-center gap-3 py-2.5 text-muted-foreground">
                <Check className="size-5 shrink-0" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm line-through">{item.name}</div>
                  {item.purchased_at && <div className="text-xs"><Day date={item.purchased_at} /></div>}
                </div>
                {item.actual_price != null && <Money amount={Number(item.actual_price)} currency={item.currency} className="text-sm" />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <MoneyForHer
        type="expense" rows={d.transactions} personId={p.id} base={base} rates={rates} categories={categories}
        icon={Sparkles} title={t(p.is_home ? 'family.spentOnHome' : 'family.spentOnHer')} empty={t(p.is_home ? 'family.noSpentHome' : 'family.noSpent')} addLabel={t('tx.addExpense')}
        accent={style} />
      {!p.is_home && (
        <MoneyForHer
          type="income" rows={d.transactions} personId={p.id} base={base} rates={rates} categories={categories}
          icon={Heart} title={t('family.receivedForHer')} empty={t('family.noReceived')} addLabel={t('tx.addIncome')}
          accent={style} />
      )}

      <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <Heading icon={Cake} title={t('family.regularCosts')} className={style.icon} />
          <Button size="sm" variant="outline" onClick={() => navigate(`/money/recurring?new=1&kind=${p.is_home ? 'home' : 'personal'}&person=${p.id}`)}>
            <Plus />{t('rec.add')}
          </Button>
        </div>
        {bills.length === 0 ? <p className="text-sm text-muted-foreground">{t(p.is_home ? 'family.noRegularHome' : 'family.noRegular')}</p> : (
          <>
            <ul className="flex flex-col divide-y">
              {bills.map((r) => (
                <li key={r.id} className={cn('flex items-center gap-3 py-2.5', r.status !== 'active' && 'opacity-60')}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <span className="truncate">{billTitle(r)}</span>
                      {r.status !== 'active' && <Badge variant="outline">{t(statusKey(r.type, r.status))}</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground">{cycleText(r, t)}</div>
                  </div>
                  <div className="text-end">
                    <Money amount={r.amount} currency={r.currency} className="text-sm font-medium" />
                    {!(r.frequency === 'monthly' && r.interval === 1) && (
                      <div className="text-xs text-muted-foreground"><Money amount={monthlyCost(r)} currency={r.currency} /> {t('rec.perMonth')}</div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className="text-sm text-muted-foreground">
              {t('rec.monthly')}: <Money amount={regularMonthly} currency={base} className="font-medium text-foreground" />
            </div>
          </>
        )}
      </section>

      {!p.is_home && (
        <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
          <Heading icon={Shirt} title={t('family.sizesNotes')} className={style.icon} />
          <SizesNotes key={p.id} person={p} style={style} onSaved={() => data.reload()} />
        </section>
      )}

      {moving && <MoveToHomeDialog homeId={p.id} basics={basics.data} onClose={() => setMoving(false)} />}

      {buying && (
        <PurchaseDialog rpc="purchase_shopping_item" item={buying} wallets={basics.data.wallets} onClose={() => setBuying(null)}
          onDone={() => { setBuying(null); data.reload() }} />
      )}
    </div>
  )
}

/** Expenses or income for her in one month, with month arrows and an Add that opens the form with her preselected. */
function MoneyForHer({ type, rows, personId, base, rates, categories, icon, title, empty, addLabel, accent }: {
  type: TxType
  rows: Transaction[]
  personId: string
  base: Currency
  rates: Rates
  categories: Category[]
  icon: LucideIcon
  title: string
  empty: string
  addLabel: string
  accent: { button: string; icon: string }
}) {
  const { t } = usePrefs()
  const navigate = useNavigate()
  const [month, setMonth] = useState(currentMonth())
  const { start, end } = monthRange(month)
  const list = rows
    .filter((r) => r.type === type && r.date >= start && r.date <= end)
    .sort((a, b) => b.date.localeCompare(a.date))
  const total = list
    .filter((r) => r.status === 'completed')
    .reduce((s, r) => s + (toBase(type === 'expense' ? spentAmount(r) : Number(r.amount), r.currency, base, rates) ?? 0), 0)
  const catName = (id: string | null) => categories.find((c) => c.id === id)?.name

  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading icon={icon} title={title} className={accent.icon} />
        <MonthNav month={month} onChange={setMonth} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">{t('tx.completedTotal')}</span>
        <Money amount={total} currency={base} className="text-sm font-medium" />
      </div>
      {list.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
        <ul className="flex flex-col divide-y">
          {list.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{shownDescription(r, t('wallet.feeWord')) || catName(r.category_id) || '—'}</div>
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span><Day date={r.date} /></span>
                  {r.status !== 'completed' && <Badge variant="outline">{t(`status.${r.status}`)}</Badge>}
                </div>
              </div>
              <Money amount={r.amount} currency={r.currency} className="text-sm" />
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" variant="outline" className="self-start"
        onClick={() => navigate(`/money/${type === 'expense' ? 'expenses' : 'income'}?new=1&person=${personId}&month=${month}`)}>
        <Plus />{addLabel}
      </Button>
    </section>
  )
}

/** Clothes size, shoe size and notes, saved in place. */
function SizesNotes({ person, style, onSaved }: {
  person: Person
  style: { button: string }
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      await run(db().from('people').update({
        clothes_size: str(f, 'clothes_size'),
        shoe_size: str(f, 'shoe_size'),
        notes: str(f, 'notes'),
      }).eq('id', person.id))
      setSaved(true)
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label={t('family.clothesSize')} htmlFor="clothes_size">
        <Input id="clothes_size" name="clothes_size" defaultValue={person.clothes_size ?? ''} />
      </Field>
      <Field label={t('family.shoeSize')} htmlFor="shoe_size">
        <Input id="shoe_size" name="shoe_size" defaultValue={person.shoe_size ?? ''} />
      </Field>
      <Field label={t('common.notes')} htmlFor="notes" className="sm:col-span-2">
        <Textarea id="notes" name="notes" rows={3} defaultValue={person.notes ?? ''} />
      </Field>
      {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={saving} className={style.button}>{t('common.save')}</Button>
        {saved && <span role="status" className="text-sm text-muted-foreground">{t('common.saved')}</span>}
      </div>
    </form>
  )
}

function Heading({ icon: Icon, title, className }: { icon: LucideIcon; title: string; className: string }) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-semibold">
      <Icon className={cn('size-4', className)} aria-hidden />
      {title}
    </h2>
  )
}

/** "Monthly", "Every 3 weeks"… worded as the Recurring page does. */
function cycleText(r: Pick<RecurringItem, 'frequency' | 'interval'>, t: (k: TranslationKey) => string) {
  if (r.interval === 1) return t(`cycle.${r.frequency}`)
  return `${t('rec.every')} ${r.interval} ${t(`unit.${r.frequency}`)}`
}
