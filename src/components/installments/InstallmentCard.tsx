import { useEffect, useRef } from 'react'
import { Check, Pencil, Undo2 } from 'lucide-react'
import { Day, Money } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatMonth } from '@/lib/calculations'
import { formatWhole } from '@/lib/reports'
import type { PlanStatus } from '@/lib/installments'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import type { InstallmentPlan, Transaction } from '@/types'

/** One installment: how far along it is, what's left, the next payment (Pay), Pay the rest, and every payment. */
export function InstallmentCard({ plan, status: s, lines, open, onPay, onPayRest, onEdit, onEditPayment, onUndo }: {
  plan: InstallmentPlan
  status: PlanStatus
  /** Its payment lines. */
  lines: Transaction[]
  /** Opened from a link: the payments show and the card scrolls into view. */
  open: boolean
  onPay: (tx: Transaction) => void
  onPayRest: () => void
  onEdit: () => void
  onEditPayment: (tx: Transaction) => void
  onUndo: (tx: Transaction) => void
}) {
  const { t, lang } = usePrefs()
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'center' })
  }, [open])
  const payments = lines.filter((l) => l.source_type === 'installment_payment').sort((a, b) => (a.plan_seq ?? 0) - (b.plan_seq ?? 0))
  // once paid off early, only that last payment can be undone (it brings the others back)
  const lastPaid = payments.filter((l) => l.status === 'completed').at(-1)
  const canUndo = (l: Transaction) => l.status === 'completed' && (!plan.paid_off_on || l.id === lastPaid?.id)

  return (
    <li ref={ref} className="flex flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{plan.paid_to ? `${plan.name} · ${plan.paid_to}` : plan.name}</span>
        <Badge variant="outline">{t(`inst.kind.${plan.kind}`)}</Badge>
        {s.finished && <Badge variant="secondary">{t(s.paidOffEarly ? 'inst.paidOffEarly' : 'inst.finished')}</Badge>}
        <Button variant="ghost" size="icon-sm" aria-label={t('inst.edit')} onClick={onEdit}><Pencil /></Button>
      </div>

      <div role="progressbar" aria-label={t('inst.payments')} aria-valuemin={0} aria-valuemax={plan.payments} aria-valuenow={s.made}
        className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary" style={{ width: `${Math.min(100, (s.made / plan.payments) * 100)}%` }} />
      </div>
      <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
        <span>{t('inst.progress').replace('{n}', formatWhole(s.made, lang)).replace('{m}', formatWhole(plan.payments, lang))}</span>
        {!s.finished && <span>· {t('inst.leftLabel')}: <Money amount={s.amountLeft} currency={plan.currency} /></span>}
        <span>· {t('inst.ends').replace('{x}', formatMonth(`${s.endMonth}-01`, lang))}</span>
        {plan.down_payment != null && <span>· {t('inst.down')}: <Money amount={plan.down_payment} currency={plan.currency} /></span>}
        {s.extraCost != null && <span>· {t('inst.extra')}: <Money amount={s.extraCost} currency={plan.currency} /></span>}
      </div>

      {s.next && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {/* late is said in words, never by colour alone */}
          <span className={cn(s.overdue && 'font-medium text-destructive')}>
            {s.overdue && `${t('dashboard.overdue')} · `}{t('inst.nextLabel')}: <Money amount={s.next.amount} currency={s.next.currency} /> · <Day date={s.next.date} />
          </span>
          <div className="flex gap-1">
            {s.left > 1 && <Button variant="ghost" size="sm" onClick={onPayRest}>{t('inst.payRest')}</Button>}
            <Button variant="outline" size="sm" onClick={() => onPay(s.next!)}><Check />{t('pay.action')}</Button>
          </div>
        </div>
      )}

      {payments.length > 0 && (
        <details open={open} className="text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">{t('inst.payments')} ({formatWhole(payments.length, lang)})</summary>
          <ul className="mt-1 divide-y">
            {payments.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="min-w-0 flex-1 text-xs">
                  {formatWhole(l.plan_seq ?? 0, lang)}/{formatWhole(plan.payments, lang)} · <Day date={l.date} /> · <Money amount={l.amount} currency={l.currency} />
                </span>
                <Badge variant={l.status === 'completed' ? 'secondary' : 'outline'}>{t(l.status === 'completed' ? 'inst.paid' : 'inst.notPaid')}</Badge>
                {l.status === 'planned' ? (
                  <Button variant="outline" size="sm" onClick={() => onPay(l)}><Check />{t('pay.action')}</Button>
                ) : (
                  <span className="flex">
                    <Button variant="ghost" size="icon-sm" aria-label={t('inst.editPayment')} onClick={() => onEditPayment(l)}><Pencil /></Button>
                    {canUndo(l) && <Button variant="ghost" size="icon-sm" aria-label={t('inst.undo')} onClick={() => onUndo(l)}><Undo2 /></Button>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}
