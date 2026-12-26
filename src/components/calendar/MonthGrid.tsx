import { dotClass, formatDayLabel, type CalendarItem } from '@/lib/calendar'
import { usePrefs } from '@/lib/prefs'
import { dateLocale } from '@/lib/display'
import { cn } from '@/lib/utils'

/** Saturday-first month grid: up to 3 dots per day, "+" for more, red day number when something is overdue. */
export function MonthGrid({ days, month, today, selected, items, onSelect }: {
  days: string[]
  month: string
  today: string
  selected: string
  items: Map<string, CalendarItem[]>
  onSelect: (day: string) => void
}) {
  const { lang } = usePrefs()
  const weekday = new Intl.DateTimeFormat(dateLocale(lang), { weekday: 'short', timeZone: 'UTC' })
  return (
    <div className="grid grid-cols-7 gap-1">
      {days.slice(0, 7).map((d) => (
        <div key={d} className="pb-1 text-center text-xs text-muted-foreground">{weekday.format(new Date(`${d}T00:00:00Z`))}</div>
      ))}
      {days.map((d) => {
        const list = items.get(d) ?? []
        const overdue = list.some((i) => i.state === 'overdue')
        return (
          <button key={d} type="button" onClick={() => onSelect(d)} aria-pressed={d === selected} aria-label={formatDayLabel(d, lang)}
            className={cn(
              'flex h-14 flex-col items-center gap-1 rounded-md pt-1 text-sm transition-colors hover:bg-muted',
              d.slice(0, 7) !== month && 'text-muted-foreground/50',
              d === selected && 'bg-muted',
              d === today && 'ring-2 ring-primary',
            )}>
            <span className={cn('tabular-nums', overdue && 'font-semibold text-destructive')}>{Number(d.slice(8))}</span>
            <span className="flex items-center gap-0.5">
              {list.slice(0, 3).map((i) => <span key={i.key} className={cn('size-1.5 rounded-full', dotClass(i))} />)}
              {list.length > 3 && <span className="text-[10px] leading-none text-muted-foreground">+</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
