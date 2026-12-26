import { Link } from 'react-router'
import { Check } from 'lucide-react'
import { Day, Money } from '@/components/common'
import { Button } from '@/components/ui/button'
import type { TranslationKey } from '@/i18n/en'
import { dotClass, type CalendarItem, type CalendarSource } from '@/lib/calendar'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

const SOURCE_LABEL: Record<CalendarSource, TranslationKey> = {
  expense: 'nav.expenses', income: 'nav.income', gam3ya: 'nav.gam3ya', installment: 'cal.installment', plan: 'nav.installments',
  subscription: 'rec.kind.personal', tool: 'rec.kind.work', household: 'rec.kind.home', task: 'nav.tasks', shopping: 'nav.shopping',
  pharmacy: 'nav.pharmacy', note: 'nav.notes', deadline: 'cal.deadline', birthday: 'cal.birthday', loan: 'nav.loans', car: 'nav.car',
}

/** One calendar item: colour mark (or task checkbox), title linking to its page, amount, quick action. */
export function CalendarRow({ item, showDate, onAction }: { item: CalendarItem; showDate?: boolean; onAction: (item: CalendarItem) => void }) {
  const { t } = usePrefs()
  const done = item.state === 'done'
  const a = item.action
  return (
    <li className="flex items-center gap-3 py-2">
      {a?.kind === 'complete' ? (
        <button type="button" aria-label={t('task.complete')} onClick={() => onAction(item)}
          className="size-5 shrink-0 rounded-full border transition-colors hover:border-primary" />
      ) : (
        <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', dotClass(item), done && 'opacity-40')} />
      )}
      <Link to={item.link} className="min-w-0 flex-1 hover:underline">
        <div className={cn('line-clamp-2 break-words text-sm', done && 'text-muted-foreground', item.state === 'overdue' && 'font-medium text-destructive')}>
          {item.title}
        </div>
        <div className="text-xs text-muted-foreground">
          {t(SOURCE_LABEL[item.source])}{showDate && <> · <Day date={item.date} /></>}
        </div>
      </Link>
      {item.amount !== undefined && item.currency && (
        // A plain span (not <bdi>) so it inherits the page direction and the sign stays next to the digits in Arabic.
        <span className={cn('shrink-0 text-sm tabular-nums', done ? 'text-muted-foreground'
          : item.direction === 'in' && 'text-emerald-600 dark:text-emerald-400')}>
          {item.direction === 'in' ? '+' : '−'}<Money amount={item.amount} currency={item.currency} />
        </span>
      )}
      {done && <Check className="size-4 shrink-0 text-muted-foreground" aria-label={t('status.completed')} />}
      {a && a.kind !== 'complete' && (
        <Button variant="outline" size="sm" onClick={() => onAction(item)}>
          {t(a.kind === 'receive' || (a.kind === 'payRecurring' && a.item.type === 'income') ? 'recv.action' : 'pay.action')}
        </Button>
      )}
    </li>
  )
}
