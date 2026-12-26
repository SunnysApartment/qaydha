import { useState } from 'react'
import { Empty, ErrorBox, Loading, MonthNav, PageHeader } from '@/components/common'
import { CalendarRow } from '@/components/calendar/CalendarRow'
import { MonthGrid } from '@/components/calendar/MonthGrid'
import { PayRecurringDialog } from '@/components/PayRecurringDialog'
import { ReceiveDialog } from '@/components/ReceiveDialog'
import { Button } from '@/components/ui/button'
import { addDays, currentMonth, monthRange, today } from '@/lib/calculations'
import {
  byDay, CALENDAR_GROUPS, calendarItems, formatDayLabel, localDate, monthGrid, overdueBefore,
  type CalendarGroup, type CalendarItem,
} from '@/lib/calendar'
import { loadCalendar } from '@/lib/calendarData'
import { useBasics, useQuery } from '@/lib/data'
import { applyPending } from '@/lib/outbox'
import { usePrefs } from '@/lib/prefs'
import { tickChange } from '@/lib/rows'
import { save as saveChange, useOutbox } from '@/lib/sync'
import type { RecurringItem, Transaction } from '@/types'

type View = 'month' | 'list'
const VIEW_KEY = 'raqib.calendar.view'
const GROUPS_KEY = 'raqib.calendar.groups'

// Per-device conveniences: a private window or a bad stored value falls back to the defaults.
function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'month'
  } catch {
    return 'month'
  }
}
function readGroups(): CalendarGroup[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? 'null')
    if (Array.isArray(v)) return CALENDAR_GROUPS.filter((g) => v.includes(g))
  } catch {
    // fall through to the default
  }
  return CALENDAR_GROUPS
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // not remembered on this device
  }
}

export default function Calendar() {
  const { t, lang } = usePrefs()
  const now = today()
  const [month, setMonth] = useState(currentMonth())
  const [selected, setSelected] = useState(now)
  const [view, setView] = useState<View>(readView)
  const [groups, setGroups] = useState<CalendarGroup[]>(readGroups)
  const [paying, setPaying] = useState<Transaction | null>(null)
  const [payingBill, setPayingBill] = useState<RecurringItem | null>(null)
  const basics = useBasics()
  const outbox = useOutbox()
  const days = monthGrid(month)
  const range = { start: days[0], end: days[days.length - 1] }

  const data = useQuery(() => loadCalendar(range), [month])

  const goMonth = (m: string) => {
    setMonth(m)
    setSelected(m === currentMonth() ? now : `${m}-01`)
  }
  const changeView = (v: View) => {
    setView(v)
    save(VIEW_KEY, v)
  }
  const toggleGroup = (g: CalendarGroup) => {
    const next = groups.includes(g) ? groups.filter((x) => x !== g) : CALENDAR_GROUPS.filter((x) => x === g || groups.includes(x))
    setGroups(next)
    save(GROUPS_KEY, JSON.stringify(next))
  }

  const act = async (item: CalendarItem) => {
    const a = item.action
    if (!a) return
    if (a.kind === 'payRecurring') return setPayingBill(a.item)
    if (a.kind !== 'complete') return setPaying(a.tx)
    try {
      await saveChange(tickChange(tasks.find((k) => k.id === a.taskId) ?? { id: a.taskId }))
      data.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const b = basics.data
  const d = data.data
  const error = basics.error ?? data.error
  // Tasks ticked or added offline show here at once (no mark; the offline bar counts what's waiting).
  const tasks = d ? applyPending(d.tasks, outbox, 'tasks', () => true).map((k) => {
    const at = (k as { completed_at?: string | null }).completed_at // a row changed offline brings completed_at
    return at === undefined ? k : { ...k, completed_on: at ? localDate(at) : null }
  }) : []
  const items = b && d ? calendarItems({
    ...d, tasks, categories: b.categories, deadlineLabel: t('cal.deadline'), birthdayLabel: t('cal.birthdayLabel'), feeWord: t('wallet.feeWord'),
    loans: { items: d.loans, payments: d.loanPayments, currency: b.settings.base_currency },
    carLabels: { license: t('car.licenseEnds'), insurance: t('car.insuranceEnds'), service: t('reminder.serviceDue') },
  }, range, now) : []
  const perDay = byDay(items, groups)
  const { start: monthStart, end: monthEnd } = monthRange(month)
  const overdue = month === currentMonth() ? overdueBefore(items, monthStart, groups) : []
  const listDays = [...perDay.keys()].filter((x) => x >= monthStart && x <= monthEnd).sort()
  const dayTitle = (x: string) => (x === now ? t('cal.today') : x === addDays(now, 1) ? t('cal.tomorrow') : formatDayLabel(x, lang))
  const rows = (list: CalendarItem[], showDate?: boolean) => (
    <ul className="divide-y">
      {list.map((i) => <CalendarRow key={i.key} item={i} showDate={showDate} onAction={act} />)}
    </ul>
  )
  const selectedItems = perDay.get(selected) ?? []

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.calendar')}>
        <MonthNav month={month} onChange={goMonth} />
        <Button variant="outline" size="sm" onClick={() => goMonth(currentMonth())}>{t('cal.today')}</Button>
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {(['month', 'list'] as const).map((v) => (
            <Button key={v} size="sm" variant={view === v ? 'default' : 'outline'} onClick={() => changeView(v)}>{t(`cal.${v}`)}</Button>
          ))}
        </div>
        <div className="flex gap-1">
          {CALENDAR_GROUPS.map((g) => (
            <Button key={g} size="sm" variant={groups.includes(g) ? 'secondary' : 'ghost'} aria-pressed={groups.includes(g)}
              onClick={() => toggleGroup(g)}>
              {t(`nav.${g}`)}
            </Button>
          ))}
        </div>
      </div>

      {error && <ErrorBox message={error} onRetry={() => { basics.reload(); data.reload() }} />}
      {!b || !d ? (!error && <Loading />) : view === 'month' ? (
        <>
          <MonthGrid days={days} month={month} today={now} selected={selected} items={perDay} onSelect={setSelected} />
          <section className="rounded-lg border bg-card p-3">
            <h2 className="text-sm font-medium">{dayTitle(selected)}</h2>
            {selectedItems.length === 0
              ? <p className="mt-1 text-sm text-muted-foreground">{t('cal.emptyDay')}</p>
              : rows(selectedItems)}
          </section>
        </>
      ) : (
        <div className="flex flex-col gap-3">
          {overdue.length > 0 && (
            <section className="rounded-lg border border-destructive/30 bg-card p-3">
              <h2 className="text-sm font-medium text-destructive">{t('dashboard.overdue')}</h2>
              {rows(overdue, true)}
            </section>
          )}
          {listDays.length === 0 && overdue.length === 0 ? <Empty>{t('cal.empty')}</Empty> : listDays.map((x) => (
            <section key={x} className="rounded-lg border bg-card p-3">
              <h2 className="text-sm font-medium">{dayTitle(x)}</h2>
              {rows(perDay.get(x)!)}
            </section>
          ))}
        </div>
      )}

      {paying && <ReceiveDialog tx={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); data.reload() }} />}
      {payingBill && (
        <PayRecurringDialog item={payingBill} all={d?.recurring} onClose={() => setPayingBill(null)} onPaid={() => { setPayingBill(null); data.reload() }} />
      )}
    </div>
  )
}
