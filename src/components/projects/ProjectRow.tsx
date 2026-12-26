import { Link } from 'react-router'
import { Check, CircleSlash, Pencil, Trash2 } from 'lucide-react'
import { Day, Money } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { today } from '@/lib/calculations'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import { OPEN_PROJECT_STATUSES, type Project, type Transaction } from '@/types'

/** One project with its installments line, e.g. "Deposit ✓ 1,500 · Final 1,500 · 2026-10-12". */
export function ProjectRow({ project, installments, clientName, onReceive, onEdit, onStop, onDelete }: {
  project: Project
  installments: Transaction[]
  clientName?: string
  onReceive: (tx: Transaction) => void
  onEdit: () => void
  /** "Mark as lost", or on a lost project, why it ended. */
  onStop: () => void
  onDelete: () => void
}) {
  const { t } = usePrefs()
  const now = today()
  const list = installments.filter((i) => i.status !== 'cancelled')
  const lost = project.status === 'cancelled'
  const received = list.reduce((n, i) => n + (i.status === 'completed' ? Number(i.amount) : 0), 0)
  const stopLabel = t(lost ? 'proj.changeReason' : 'proj.stop')
  const next = list.find((i) => i.status === 'planned' || i.status === 'pending')

  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm font-medium">
          <span className="line-clamp-2 min-w-0 break-words">{project.title}</span>
          <Badge variant={project.status === 'paid' ? 'secondary' : 'outline'}>{t(`pstatus.${project.status}`)}</Badge>
        </div>
        <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          {project.client_id && clientName && (
            <Link to={`/work/clients/${project.client_id}`} className="hover:underline">{clientName}</Link>
          )}
          {project.store && <span>{project.store}</span>}
          {lost && project.stop_reason && <span>{t(`proj.reason.${project.stop_reason}`)}</span>}
          {project.due_date && OPEN_PROJECT_STATUSES.includes(project.status) && (
            <span>{t('proj.dueDate')} <Day date={project.due_date} /></span>
          )}
        </div>
        {list.length > 0 && (
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
            {list.map((i) => {
              const done = i.status === 'completed'
              const overdue = !done && i.date < now
              return (
                <span key={i.id} className={cn(done ? 'text-muted-foreground' : overdue ? 'font-medium text-destructive' : 'text-foreground')}>
                  {i.description?.split(' · ')[0]} {done && <Check className="inline size-3" />}{' '}
                  <Money amount={i.amount} currency={i.currency} />
                  {!done && <> · <Day date={i.date} /></>}
                </span>
              )
            })}
          </div>
        )}
      </div>
      {lost ? (
        <div className="text-end">
          <Money amount={received} currency={project.currency} className="text-sm font-medium" />
          <div className="text-xs text-muted-foreground">{t('proj.receivedOf')} <Money amount={project.amount} currency={project.currency} /></div>
        </div>
      ) : <Money amount={project.amount} currency={project.currency} className="text-sm font-medium" />}
      <div className="flex basis-full justify-end sm:basis-auto">
        {next && <Button variant="outline" size="sm" onClick={() => onReceive(next)}><Check />{t('recv.action')}</Button>}
        <Button variant="ghost" size="sm" onClick={onStop}><CircleSlash />{stopLabel}</Button>
        <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={onEdit}><Pencil /></Button>
        <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={onDelete}><Trash2 /></Button>
      </div>
    </li>
  )
}
