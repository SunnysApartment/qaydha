import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Check, Droplets, Flame, Paperclip, Pencil, Plus, Trash2, Wifi, Zap, type LucideIcon } from 'lucide-react'
import { Empty, ErrorBox, Loading, Money } from '@/components/common'
import { ReceiptsDialog } from '@/components/Receipts'
import { ReceiveDialog } from '@/components/ReceiveDialog'
import { HomeBillDialog } from '@/components/recurring/HomeBillDialog'
import { Button } from '@/components/ui/button'
import { countText } from '@/i18n/count'
import { currentMonth, formatDay, formatMoney, formatMonth, toBase, today } from '@/lib/calculations'
import { db, fetchAll, run, useBasics, useQuery } from '@/lib/data'
import { formatNumber } from '@/lib/fuel'
import { billEstimate, billsOf, isHomeBill, pastBills, readingChange, unpaidBills, type HomeBill } from '@/lib/homeBills'
import { usePrefs } from '@/lib/prefs'
import { deleteWithReceipts } from '@/lib/receiptFiles'
import { receiptCounts } from '@/lib/receipts'
import { useWallets } from '@/lib/walletData'
import { HOME_BILL_KINDS, type HomeBillKind, type Transaction } from '@/types'

const ICONS: Record<HomeBillKind, LucideIcon> = { electricity: Zap, water: Droplets, gas: Flame, internet: Wifi }
const FIRST_SHOWN = 12

/** The last good copy: a failed reload empties a query's data, and that mustn't close a form being filled in. */
function useLastGood<T>(value: T | null): T | null {
  const [last, setLast] = useState(value)
  if (value !== null && value !== last) setLast(value)
  return value ?? last
}

/** Recurring's Home Bills tab: this month's bills, what's still owed, and every bill so far. ?new=1 and ?bill=<id> open the form. */
export function HomeBills() {
  const { t, lang } = usePrefs()
  const [params, setParams] = useSearchParams()
  const basics = useBasics()
  const wallets = useWallets()
  const list = useQuery(() => fetchAll(() => db().from('transactions').select('*').eq('source_type', 'home_bill')), [])
  const receiptRows = useQuery(() => fetchAll(() => db().from('attachments').select('transaction_id')), [])
  const [adding, setAdding] = useState<HomeBillKind | null>(null)
  const [editing, setEditing] = useState<HomeBill | null>(null)
  const [paying, setPaying] = useState<HomeBill | null>(null)
  const [receiptsOf, setReceiptsOf] = useState<string | null>(null)
  const [only, setOnly] = useState<HomeBillKind | null>(null)
  const [showAll, setShowAll] = useState(false)

  const b = useLastGood(basics.data)
  const rows = useLastGood(list.data)
  const walletRows = useLastGood(wallets.data)
  const bills = ((rows ?? []) as Transaction[]).filter(isHomeBill)
  const counts = receiptCounts((receiptRows.data ?? []) as { transaction_id: string }[])
  const now = today()
  const month = currentMonth()
  const walletName = (id: string | null) => walletRows?.find((w) => w.id === id)?.name

  const shownBill = editing ?? bills.find((x) => x.id === params.get('bill')) ?? null
  const newKind = adding ?? (params.get('new') ? HOME_BILL_KINDS[0] : null)
  const close = () => {
    setAdding(null)
    setEditing(null)
    if (params.get('new') || params.get('bill')) setParams({ type: 'home' }, { replace: true })
  }

  const remove = async (bill: HomeBill) => {
    if (!confirm(t('common.confirmDelete'))) return
    try {
      await deleteWithReceipts(bill.id, () => run(db().from('transactions').delete().eq('id', bill.id)))
      close()
      list.reload()
      receiptRows.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const error = list.error ?? basics.error ?? wallets.error
  const retry = () => { list.reload(); basics.reload(); wallets.reload() }
  if (!b || !rows) return error ? <ErrorBox message={error} onRetry={retry} /> : <Loading />
  const base = b.settings.base_currency
  const money = (n: number) => formatMoney(n, base, lang)
  const title = (bill: HomeBill) => `${t(`home.${bill.bill_kind}`)} · ${formatMonth(bill.bill_month, lang)}`
  const inBase = (bill: HomeBill) => toBase(Number(bill.amount), bill.currency, base, b.rates) ?? 0

  const state = (kind: HomeBillKind) => {
    const mine = billsOf(bills, kind, month)
    const [bill] = mine
    if (mine.length > 1) return countText(t('home.payments'), mine.length, lang).replace('{x}', money(mine.reduce((n, x) => n + inBase(x), 0)))
    if (bill) {
      return bill.status === 'completed'
        ? t('home.paidOn').replace('{x}', money(inBase(bill))).replace('{d}', formatDay(bill.date, lang, now))
        : t('home.notPaidAmount').replace('{x}', money(inBase(bill)))
    }
    const estimate = billEstimate(bills.map((x) => ({ ...x, amount: inBase(x) })), kind, month)
    return estimate === null ? t('home.noBill') : t('home.expected').replace('{x}', money(estimate))
  }

  const unpaid = unpaidBills(bills)
  const past = pastBills(bills, only)
  const listed = showAll ? past : past.slice(0, FIRST_SHOWN)

  return (
    <div className="flex flex-col gap-5">
      {error && <ErrorBox message={error} onRetry={retry} />}
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">{t('home.thisMonth')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {HOME_BILL_KINDS.map((kind) => {
            const Icon = ICONS[kind]
            return (
              <div key={kind} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
                <div className="flex items-center gap-2 text-sm font-medium"><Icon className="size-4 text-muted-foreground" />{t(`home.${kind}`)}</div>
                <p className="flex-1 text-sm text-muted-foreground">{state(kind)}</p>
                {/* internet is topped up as often as it runs out */}
                {(kind === 'internet' || billsOf(bills, kind, month).length === 0) && (
                  <Button variant="outline" size="sm" className="self-start" onClick={() => setAdding(kind)}><Plus />{t('home.add')}</Button>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {unpaid.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-medium">{t('home.unpaid')}</h2>
            <div className="text-sm text-muted-foreground">
              {t('home.owed')}: <Money amount={unpaid.reduce((n, x) => n + inBase(x), 0)} currency={base} className="font-medium text-foreground" />
            </div>
          </div>
          <ul className="divide-y rounded-lg border bg-card">
            {unpaid.map((bill) => (
              <li key={bill.id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{title(bill)}</div>
                  <div className="text-xs text-muted-foreground">{t('home.cameDate').replace('{d}', formatDay(bill.date, lang, now))}</div>
                </div>
                <Money amount={bill.amount} currency={bill.currency} className="text-sm font-medium" />
                <Button variant="outline" size="sm" onClick={() => setPaying(bill)}><Check />{t('rec.pay')}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{t('home.past')}</h2>
          <div className="flex flex-wrap gap-1">
            {([null, ...HOME_BILL_KINDS] as const).map((k) => (
              <Button key={k ?? 'all'} size="sm" variant={only === k ? 'default' : 'outline'} onClick={() => setOnly(k)}>
                {t(k ? `home.${k}` : 'rec.all')}
              </Button>
            ))}
          </div>
        </div>
        {past.length === 0 ? <Empty>{t('home.none')}</Empty> : (
          <ul className="divide-y rounded-lg border bg-card">
            {listed.map((bill) => {
              const change = readingChange(bill, bills)
              const photos = counts.get(bill.id) ?? 0
              return (
                <li key={bill.id} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{title(bill)}</div>
                    <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                      {bill.status === 'completed' ? (
                        <span>{t('home.paidDate').replace('{d}', formatDay(bill.date, lang, now))}{walletName(bill.wallet_id) && <> · {walletName(bill.wallet_id)}</>}
                          {Number(bill.fee) > 0 && <> · {t('tx.inclFee')} <Money amount={Number(bill.fee)} currency={bill.currency} /></>}</span>
                      ) : <span className="font-medium text-destructive">{t('home.notPaid')}</span>}
                      {bill.meter_reading !== null && bill.meter_reading !== undefined && (
                        <span>
                          · {t('home.readingValue').replace('{x}', formatNumber(Number(bill.meter_reading), lang, 0))}
                          {change !== null && <> ({t('home.readingChange').replace('{x}', `${change >= 0 ? '+' : ''}${formatNumber(change, lang, 0)}`)})</>}
                        </span>
                      )}
                    </div>
                    {bill.notes && <div className="line-clamp-2 break-words text-xs text-muted-foreground">{bill.notes}</div>}
                  </div>
                  <Money amount={bill.amount} currency={bill.currency} className="text-sm font-medium" />
                  <div className="flex">
                    {photos > 0 && (
                      <Button variant="ghost" size="icon-sm" aria-label={t('receipts.title')} onClick={() => setReceiptsOf(bill.id)}><Paperclip /></Button>
                    )}
                    <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(bill)}><Pencil /></Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={() => void remove(bill)}><Trash2 /></Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        {!showAll && past.length > FIRST_SHOWN && (
          <Button variant="ghost" size="sm" className="self-center" onClick={() => setShowAll(true)}>{t('home.showAll')}</Button>
        )}
      </section>

      {walletRows && (newKind || shownBill) && (
        <HomeBillDialog
          key={shownBill?.id ?? 'new'}
          bill={shownBill}
          kind={newKind ?? HOME_BILL_KINDS[0]}
          wallets={walletRows}
          onClose={close}
          onSaved={(stillOpen) => { if (stillOpen) close(); list.reload(); receiptRows.reload() }}
          onDelete={shownBill ? () => void remove(shownBill) : undefined}
          onReceiptsChange={receiptRows.reload}
        />
      )}
      {paying && <ReceiveDialog tx={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); list.reload() }} />}
      {receiptsOf && <ReceiptsDialog txId={receiptsOf} onClose={() => setReceiptsOf(null)} onChange={receiptRows.reload} />}
    </div>
  )
}
