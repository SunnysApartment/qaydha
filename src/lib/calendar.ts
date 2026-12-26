// Calendar items from every dated source. Relative imports only so `node --test` can run it directly.
import { addDays, addMonths, isInstallment, monthRange, payOn, pharmacyDue, round2, unpaidOccurrences } from './calculations.ts'
import { dateLocale } from './display.ts'
import { birthdayIn } from './family.ts'
import { isPlanLine, planLink } from './installments.ts'
import { loanStatus, takeOffs } from './loans.ts'
import { billTitle } from './recurringGroups.ts'
import { shownDescription } from './walletRules.ts'
import { OPEN_PROJECT_STATUSES } from '../types.ts'
import type {
  Car, Category, Currency, Loan, LoanPayment, Note, Person, PharmacyItem, Project, RecurringItem, ShoppingItem, Task, Transaction,
} from '../types.ts'

export type CalendarGroup = 'money' | 'life' | 'work'
export const CALENDAR_GROUPS: CalendarGroup[] = ['money', 'life', 'work']
export type CalendarState = 'done' | 'open' | 'overdue'
export type CalendarSource =
  | 'expense' | 'income' | 'gam3ya' | 'installment' | 'plan' | 'subscription' | 'tool' | 'household'
  | 'task' | 'shopping' | 'pharmacy' | 'note' | 'deadline' | 'birthday' | 'loan' | 'car'
export type CalendarAction =
  | { kind: 'pay' | 'receive'; tx: Transaction }
  | { kind: 'payRecurring'; item: RecurringItem }
  | { kind: 'complete'; taskId: string }
export type CalendarItem = {
  key: string
  date: string
  group: CalendarGroup
  source: CalendarSource
  title: string
  amount?: number
  currency?: Currency
  direction?: 'in' | 'out'
  state: CalendarState
  action?: CalendarAction
  link: string
}
export type CalendarTask = Pick<Task, 'id' | 'title' | 'due_date' | 'completed'> & { completed_on: string | null }
export type CalendarInput = {
  transactions: Transaction[]
  recurring: RecurringItem[]
  tasks: CalendarTask[]
  projects: Pick<Project, 'id' | 'type' | 'title' | 'client_id' | 'status' | 'due_date'>[]
  shopping: Pick<ShoppingItem, 'id' | 'name' | 'due_date' | 'purchased'>[]
  pharmacy: Pick<PharmacyItem, 'id' | 'name' | 'next_reminder' | 'purchased'>[]
  notes: Pick<Note, 'id' | 'title' | 'reminder_date'>[]
  categories: Pick<Category, 'id' | 'name'>[]
  deadlineLabel: string
  people: Pick<Person, 'id' | 'name' | 'birthday'>[]
  /** Title template; `{name}` is the person's name. */
  birthdayLabel: string
  /** The page's word for "Fee" (fee rows are stored in English). */
  feeWord?: string
  /** Loans (base currency) with their repayments: open ones with a pay-back date show on it; salary advances come off their salary. */
  loans?: { items: Loan[]; payments: LoanPayment[]; currency: Currency }
  /** Cars with their papers and service schedule (car stage 2): end dates and the next service date show. */
  cars?: Pick<Car, 'id' | 'name' | 'license_ends' | 'insurance_ends' | 'service_every_months' | 'last_service_date'>[]
  carLabels?: { license: string; insurance: string; service: string }
}

const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() // 0 Sun … 6 Sat

/** Visible days of a month: whole weeks from the Saturday on/before the 1st to the Friday on/after the last day. */
export function monthGrid(month: string): string[] {
  const { start, end } = monthRange(month)
  const last = addDays(end, (5 - dow(end) + 7) % 7)
  const days: string[] = []
  for (let d = addDays(start, -((dow(start) + 1) % 7)); d <= last; d = addDays(d, 1)) days.push(d)
  return days
}

/** Every dated thing up to `range.end`; items before `range.start` are only the still-open ones (for the Overdue group). */
export function calendarItems(input: CalendarInput, range: { start: string; end: string }, today: string): CalendarItem[] {
  const out: CalendarItem[] = []
  const state = (date: string, done: boolean): CalendarState => (done ? 'done' : date < today ? 'overdue' : 'open')
  const catName = (id: string | null) => input.categories.find((c) => c.id === id)?.name

  for (const t of input.transactions) {
    const done = t.status === 'completed'
    if (t.status === 'cancelled' || t.date > range.end || (done && t.date < range.start)) continue
    // 'installment' is a freelance project's payment; 'plan' a payment of something bought in installments
    const source: CalendarSource = t.source_type === 'gam3ya' ? 'gam3ya' : isInstallment(t) ? 'installment' : isPlanLine(t) ? 'plan' : t.type
    out.push({
      key: `t-${t.id}`, date: t.date, group: 'money', source,
      title: shownDescription(t, input.feeWord ?? 'Fee') || catName(t.category_id) || '—',
      amount: Number(t.amount), currency: t.currency, direction: t.type === 'income' ? 'in' : 'out',
      state: state(t.date, done),
      action: done ? undefined : { kind: t.type === 'income' ? 'receive' : 'pay', tx: t },
      link: source === 'gam3ya' ? '/money/gam3ya'
        : source === 'installment' ? '/work/freelance'
        : source === 'plan' ? planLink(t.source_id!)
        : `/money/${t.type === 'expense' ? 'expenses' : 'income'}?month=${t.date.slice(0, 7)}`,
    })
  }

  for (const r of input.recurring) {
    const dates = unpaidOccurrences(r, range.end)
    // a salary shows what reaches you, after its advances come off (as under Coming in on Income)
    const offs = r.type === 'income' && input.loans ? takeOffs(r, dates, input.loans.items, input.loans.payments, today) : []
    for (const [i, d] of dates.entries()) {
      out.push({
        key: `r-${r.id}-${d}`, date: d, group: 'money', source: r.kind === 'work' ? 'tool' : r.kind === 'home' ? 'household' : 'subscription', title: billTitle(r),
        amount: round2(payOn(r, d) - (offs[i] ?? 0)), currency: r.currency, direction: r.type === 'income' ? 'in' : 'out', state: state(d, false),
        // Paying always settles next_due_date, so only that occurrence can be paid from here.
        action: d === r.next_due_date ? { kind: 'payRecurring', item: r } : undefined,
        link: r.type === 'income' ? '/money/recurring?type=income' : `/money/recurring?kind=${r.kind}`,
      })
    }
  }

  for (const k of input.tasks) {
    if (!k.completed && k.due_date && k.due_date <= range.end) {
      out.push({
        key: `k-${k.id}`, date: k.due_date, group: 'life', source: 'task', title: k.title,
        state: state(k.due_date, false), action: { kind: 'complete', taskId: k.id }, link: '/life/tasks',
      })
    } else if (k.completed && k.completed_on && k.completed_on >= range.start && k.completed_on <= range.end) {
      out.push({ key: `k-${k.id}`, date: k.completed_on, group: 'life', source: 'task', title: k.title, state: 'done', link: '/life/tasks' })
    }
  }

  for (const p of input.projects) {
    if (!p.due_date || p.due_date > range.end || !OPEN_PROJECT_STATUSES.includes(p.status)) continue
    out.push({
      key: `p-${p.id}`, date: p.due_date, group: 'work', source: 'deadline', title: `${input.deadlineLabel} · ${p.title}`,
      state: state(p.due_date, false), link: p.client_id ? `/work/clients/${p.client_id}` : '/work/freelance',
    })
  }

  for (const s of input.shopping) {
    if (s.purchased || !s.due_date || s.due_date > range.end) continue
    out.push({ key: `s-${s.id}`, date: s.due_date, group: 'life', source: 'shopping', title: s.name, state: state(s.due_date, false), link: '/life/shopping' })
  }

  for (const m of input.pharmacy) {
    // Purchased = a one-off already bought (repeating items stay unpurchased with their next reminder).
    if (m.purchased || !m.next_reminder || m.next_reminder > range.end) continue
    out.push({
      key: `m-${m.id}`, date: m.next_reminder, group: 'life', source: 'pharmacy', title: m.name,
      state: pharmacyDue(m, today) && m.next_reminder < today ? 'overdue' : 'open', link: '/life/pharmacy',
    })
  }

  for (const n of input.notes) {
    if (!n.reminder_date || n.reminder_date < range.start || n.reminder_date > range.end) continue
    out.push({ key: `n-${n.id}`, date: n.reminder_date, group: 'life', source: 'note', title: n.title, state: 'open', link: '/life/notes' })
  }

  // What is left on an open loan, on its pay-back date: money to get back (lent) or to pay back (borrowed).
  for (const l of input.loans?.items ?? []) {
    if (!l.due_date || l.due_date > range.end) continue
    const s = loanStatus(l, input.loans!.payments, today)
    if (s.closed) continue
    out.push({
      key: `loan-${l.id}`, date: l.due_date, group: 'money', source: 'loan', title: l.person, amount: s.left,
      currency: input.loans!.currency, direction: l.direction === 'lent' ? 'in' : 'out', state: state(l.due_date, false), link: '/money/loans',
    })
  }

  // A car's papers end dates and its next service by months; the bell shows these from carReminders instead.
  for (const c of input.cars ?? []) {
    const labels = input.carLabels ?? { license: 'License', insurance: 'Insurance', service: 'Service' }
    const service = c.last_service_date && c.service_every_months ? addMonths(c.last_service_date, c.service_every_months) : null
    for (const [kind, date] of [['license', c.license_ends], ['insurance', c.insurance_ends], ['service', service]] as const) {
      if (!date || date < range.start || date > range.end) continue
      out.push({
        key: `car-${c.id}-${kind}`, date, group: 'life', source: 'car', title: `${c.name}: ${labels[kind]}`,
        state: state(date, false), link: `/life/car/${c.id}`,
      })
    }
  }

  // Birthdays repeat every year, so any year the range touches can hold one. Never overdue, like notes.
  for (const p of input.people) {
    if (!p.birthday) continue
    for (let y = Number(range.start.slice(0, 4)); y <= Number(range.end.slice(0, 4)); y++) {
      const date = birthdayIn(p.birthday, y)
      if (date < range.start || date > range.end) continue
      out.push({
        key: `b-${p.id}-${date}`, date, group: 'life', source: 'birthday',
        title: input.birthdayLabel.replace('{name}', () => p.name), state: 'open', link: `/family/${p.id}`,
      })
    }
  }
  return out
}

const STATE_RANK: Record<CalendarState, number> = { overdue: 0, open: 1, done: 2 }
const GROUP_RANK: Record<CalendarGroup, number> = { money: 0, work: 1, life: 2 }
const order = (a: CalendarItem, b: CalendarItem) =>
  STATE_RANK[a.state] - STATE_RANK[b.state] || GROUP_RANK[a.group] - GROUP_RANK[b.group] || a.title.localeCompare(b.title)

/** Items of the chosen groups by day, each day in display order. */
export function byDay(items: CalendarItem[], groups: CalendarGroup[]): Map<string, CalendarItem[]> {
  const days = new Map<string, CalendarItem[]>()
  for (const i of items) if (groups.includes(i.group)) days.set(i.date, [...(days.get(i.date) ?? []), i])
  for (const list of days.values()) list.sort(order)
  return days
}

/** The List view's Overdue group: overdue items dated before the month, oldest first. */
export function overdueBefore(items: CalendarItem[], monthStart: string, groups: CalendarGroup[]): CalendarItem[] {
  return items
    .filter((i) => i.date < monthStart && i.state === 'overdue' && groups.includes(i.group))
    .sort((a, b) => a.date.localeCompare(b.date) || order(a, b))
}

/** "Sat, Oct 3" / "السبت، ٣ أكتوبر"; '' for a date that isn't one. */
export function formatDayLabel(date: string, lang: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat(dateLocale(lang), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d)
}

/** The local calendar day of a timestamp (e.g. when a task was completed). */
export function localDate(ts: string): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Dot colour: money in / money out / life / work. */
export const dotClass = (i: CalendarItem) =>
  i.group === 'money' ? (i.direction === 'in' ? 'bg-emerald-500' : 'bg-red-500') : i.group === 'life' ? 'bg-sky-500' : 'bg-amber-500'
