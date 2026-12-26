import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Plus } from 'lucide-react'
import { Empty, ErrorBox, Loading, Money, PageHeader } from '@/components/common'
import { InstallmentCard } from '@/components/installments/InstallmentCard'
import { InstallmentForm } from '@/components/installments/InstallmentForm'
import { RatesWarning } from '@/components/reports/parts'
import { ReceiveDialog } from '@/components/ReceiveDialog'
import { Button } from '@/components/ui/button'
import { today } from '@/lib/calculations'
import { db, fetchAll, run, useBasics, useQuery } from '@/lib/data'
import { planStatus, planTotals } from '@/lib/installments'
import { formatWhole } from '@/lib/reports'
import { usePrefs } from '@/lib/prefs'
import { withParam } from '@/lib/urlView'
import type { InstallmentPlan, Transaction } from '@/types'

type Paying = { tx: Transaction; plan: InstallmentPlan; mode: 'pay' | 'rest' | 'edit' }

export default function InstallmentsPage() {
  const { t, lang } = usePrefs()
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState<InstallmentPlan | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [paying, setPaying] = useState<Paying | null>(null)
  const basics = useBasics()
  const list = useQuery(async () => {
    const [p, l] = await Promise.all([
      fetchAll(() => db().from('installments').select('*').order('created_at')),
      fetchAll(() => db().from('transactions').select('*').in('source_type', ['installment_payment', 'installment_down'])),
    ])
    const error = p.error ?? l.error
    if (error) return { data: null, error }
    return { data: { plans: (p.data ?? []) as InstallmentPlan[], lines: (l.data ?? []) as Transaction[] }, error: null }
  })

  const close = () => {
    setEditing(null)
    if (params.get('new')) setParams((x) => withParam(x, 'new', '', ''), { replace: true })
  }
  const undo = async (tx: Transaction) => {
    if (!confirm(t('inst.undoConfirm'))) return
    try {
      await run(db().rpc('undo_installment_payment', { tx_id: tx.id }))
      list.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const d = list.data
  const b = basics.data
  const now = today()
  const linesOf = (id: string) => (d?.lines ?? []).filter((l) => l.source_id === id)
  const cards = (d?.plans ?? []).map((p) => ({ p, s: planStatus(p, d!.lines, now) }))
  const active = cards.filter((c) => !c.s.finished).sort((x, y) => (x.s.next?.date ?? '9999').localeCompare(y.s.next?.date ?? '9999'))
  const finished = cards.filter((c) => c.s.finished).reverse()
  const totals = b && d ? planTotals(d.plans, d.lines, b.settings.base_currency, b.rates) : null
  const opened = params.get('plan')
  const card = ({ p, s }: (typeof cards)[number]) => (
    <InstallmentCard key={p.id} plan={p} status={s} lines={linesOf(p.id)} open={opened === p.id}
      onPay={(tx) => setPaying({ tx, plan: p, mode: 'pay' })}
      onPayRest={() => s.next && setPaying({ tx: s.next, plan: p, mode: 'rest' })}
      onEdit={() => setEditing(p)}
      onEditPayment={(tx) => setPaying({ tx, plan: p, mode: 'edit' })}
      onUndo={undo} />
  )

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.installments')}>
        <Button onClick={() => setEditing('new')} disabled={!b || !d}><Plus />{t('inst.add')}</Button>
      </PageHeader>

      {(list.error || basics.error) && (
        <ErrorBox message={(list.error ?? basics.error)!} onRetry={() => { list.reload(); basics.reload() }} />
      )}
      {!d || !b ? (!(list.error || basics.error) && <Loading />) : cards.length === 0 ? (
        <Empty>{t('inst.empty')}</Empty>
      ) : (
        <>
          {totals && active.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border bg-card p-3">
                <div className="text-xs text-muted-foreground">{t('inst.monthlyTotal')}</div>
                <Money amount={totals.monthly} currency={b.settings.base_currency} className="text-lg font-semibold" />
              </div>
              <div className="rounded-lg border bg-card p-3">
                <div className="text-xs text-muted-foreground">{t('inst.leftTotal')}</div>
                <Money amount={totals.left} currency={b.settings.base_currency} className="text-lg font-semibold" />
              </div>
            </div>
          )}
          {totals && <RatesWarning missing={totals.missingRates} />}
          {active.length > 0 && <ul className="divide-y rounded-lg border bg-card">{active.map(card)}</ul>}
          {finished.length > 0 && (
            <details open={finished.some((c) => c.p.id === opened)} className="flex flex-col gap-2">
              <summary className="cursor-pointer text-sm font-medium">{t('inst.finishedCount').replace('{n}', formatWhole(finished.length, lang))}</summary>
              <ul className="mt-2 divide-y rounded-lg border bg-card">{finished.map(card)}</ul>
            </details>
          )}
        </>
      )}

      {b && d && shown && (
        <InstallmentForm
          plan={shown === 'new' ? null : shown}
          lines={shown === 'new' ? [] : linesOf(shown.id)}
          categories={b.categories}
          wallets={b.wallets}
          base={b.settings.base_currency}
          rates={b.rates}
          onClose={close}
          onSaved={() => { close(); list.reload(); basics.reload() }} // a first save can make the Installments category
        />
      )}
      {paying && (
        <ReceiveDialog
          tx={paying.tx}
          onClose={() => setPaying(null)}
          onDone={() => { setPaying(null); list.reload() }}
          {...(paying.mode === 'rest' ? {
            title: `${t('inst.payRest')}: ${paying.plan.name}`,
            amount: planStatus(paying.plan, d?.lines ?? [], now).amountLeft,
            save: (v: { amount: number; date: string; walletId: string | null; walletAmount: number | null }) => run(db().rpc('pay_installment_rest', {
              p_id: paying.plan.id, p_amount: v.amount, p_date: v.date, p_wallet_id: v.walletId, p_wallet_amount: v.walletAmount,
            })),
          } : paying.mode === 'edit' ? {
            title: `${t('inst.editPayment')}: ${paying.tx.description}`,
            action: t('common.save'),
            date: paying.tx.date,
            save: (v: { amount: number; date: string; walletId: string | null; walletAmount: number | null }) => run(db().from('transactions')
              .update({ amount: v.amount, date: v.date, wallet_id: v.walletId, wallet_amount: v.walletAmount }).eq('id', paying.tx.id)),
          } : {})}
        />
      )}
    </div>
  )
}
