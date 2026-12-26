import { Ban, Check, Pencil, Trash2 } from 'lucide-react'
import { Day, Money } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { countText } from '@/i18n/count'
import { addMonths, formatMonth, type Gam3yaProgress } from '@/lib/calculations'
import { formatWhole } from '@/lib/reports'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import type { Gam3ya, Transaction } from '@/types'

/** One gam3ya: progress, the next payment (Pay) and the payout (Receive). */
export function Gam3yaCard({ gam3ya: g, progress: p, onPay, onEdit, onCancel, onDelete }: {
  gam3ya: Gam3ya
  progress: Gam3yaProgress
  onPay: (tx: Transaction) => void
  onEdit: () => void
  onCancel: () => void
  onDelete: () => void
}) {
  const { t, lang } = usePrefs()
  const active = g.status === 'active'
  const payoutDate = addMonths(g.start_date, g.receiving_month - 1)

  return (
    <li className={cn('flex flex-col gap-2 p-3', g.status === 'cancelled' && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{g.name}</span>
        {!active && <Badge variant="secondary">{t(`gstatus.${g.status}`)}</Badge>}
        <span className="text-xs text-muted-foreground">
          <Money amount={g.monthly_amount} currency={g.currency} /> × {g.number_of_months}
        </span>
        <div className="flex">
          <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={onEdit}><Pencil /></Button>
          {active && <Button variant="ghost" size="icon-sm" aria-label={t('gam.cancel')} onClick={onCancel}><Ban /></Button>}
          <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={onDelete}><Trash2 /></Button>
        </div>
      </div>

      <div role="progressbar" aria-label={t('gam.progress')} aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.paid}
        className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary" style={{ width: `${p.total ? Math.min(100, (p.paid / p.total) * 100) : 0}%` }} />
      </div>
      <div className="text-xs text-muted-foreground">
        {t('gam.paidOf').replace('{x}', formatWhole(p.paid, lang)).replace('{y}', formatWhole(p.total, lang))} · {t('gam.paidIn')}{' '}
        <Money amount={p.paidIn} currency={g.currency} />
      </div>

      {p.next && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className={cn(p.overdue && 'font-medium text-destructive')}>
            {t('gam.next')}: <Money amount={p.next.amount} currency={p.next.currency} /> · <Day date={p.next.date} />
          </span>
          {active && <Button variant="outline" size="sm" onClick={() => onPay(p.next!)}><Check />{t('pay.action')}</Button>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        {p.received && p.payout ? (
          <span className="text-muted-foreground">
            {t('gam.received')} <Money amount={p.payout.amount} currency={p.payout.currency} /> · <Day date={p.payout.date} />
          </span>
        ) : (
          <span>
            {t('gam.turn')}: {countText(t('gam.monthN'), g.receiving_month, lang)} · {formatMonth(payoutDate, lang)} ·{' '}
            <Money amount={g.expected_payout} currency={g.currency} />
          </span>
        )}
        {active && p.payout && !p.received && (
          <Button variant="outline" size="sm" onClick={() => onPay(p.payout!)}><Check />{t('recv.action')}</Button>
        )}
      </div>
    </li>
  )
}
