import { addDays } from '@/lib/calculations'
import { localDate, type CalendarInput } from '@/lib/calendar'
import { db, fetchAll } from '@/lib/data'
import type { Loan, LoanPayment, RecurringItem, Task, Transaction } from '@/types'

/** What the calendar shows, before the page's own labels and categories are added. */
export type CalendarData = Omit<CalendarInput, 'categories' | 'deadlineLabel' | 'birthdayLabel' | 'loans' | 'carLabels'> & { loans: Loan[]; loanPayments: LoanPayment[] }

/** Everything due or done in a range of days (and money still open from before it): for the Calendar and the bell. */
export async function loadCalendar(range: { start: string; end: string }) {
  // Whole rows: a task ticked here offline shows on the Tasks page from this row until it is sent.
  const taskCols = '*'
  const [tx, open, rec, openTasks, doneTasks, proj, shop, pharm, notes, family, ln, lp, car] = await Promise.all([
    fetchAll(() => db().from('transactions').select('*').gte('date', range.start).lte('date', range.end).neq('status', 'cancelled')),
    fetchAll(() => db().from('transactions').select('*').in('status', ['planned', 'pending']).lt('date', range.start)),
    db().from('recurring_items').select('*'),
    db().from('tasks').select(taskCols).eq('completed', false).lte('due_date', range.end),
    // Padded a day each side; calendarItems keeps the ones whose local day is in range.
    db().from('tasks').select(taskCols).eq('completed', true)
      .gte('completed_at', `${addDays(range.start, -1)}T00:00:00Z`).lt('completed_at', `${addDays(range.end, 2)}T00:00:00Z`),
    db().from('projects').select('id, type, title, client_id, status, due_date')
      .in('status', ['in_progress', 'waiting_payment']).lte('due_date', range.end),
    db().from('shopping_items').select('id, name, due_date, purchased').eq('purchased', false).lte('due_date', range.end),
    db().from('pharmacy_items').select('id, name, next_reminder, purchased').lte('next_reminder', range.end),
    db().from('notes').select('id, title, reminder_date').gte('reminder_date', range.start).lte('reminder_date', range.end),
    db().from('people').select('id, name, birthday'),
    // Open loans due by the month's end (earlier ones show as overdue), salary advances (they come off a salary's amount),
    // and repayments to work out what is left.
    fetchAll(() => db().from('loans').select('*').is('forgiven_on', null).or(`due_date.lte.${range.end},recurring_item_id.not.is.null`)),
    fetchAll(() => db().from('loan_payments').select('*')),
    db().from('cars').select('id, name, license_ends, insurance_ends, service_every_months, last_service_date'),
  ])
  const error = tx.error ?? open.error ?? rec.error ?? openTasks.error ?? doneTasks.error ?? proj.error ?? shop.error
    ?? pharm.error ?? notes.error ?? family.error ?? ln.error ?? lp.error
  if (error) return { data: null, error }
  const tasks = [...(openTasks.data ?? []), ...(doneTasks.data ?? [])] as Pick<Task, 'id' | 'title' | 'due_date' | 'completed' | 'completed_at'>[]
  const loaded: CalendarData = {
    transactions: [...(tx.data ?? []), ...(open.data ?? [])] as Transaction[],
    recurring: (rec.data ?? []) as RecurringItem[],
    tasks: tasks.map((k) => ({ ...k, completed_on: k.completed_at ? localDate(k.completed_at) : null })),
    projects: (proj.data ?? []) as CalendarData['projects'],
    shopping: (shop.data ?? []) as CalendarData['shopping'],
    pharmacy: (pharm.data ?? []) as CalendarData['pharmacy'],
    notes: (notes.data ?? []) as CalendarData['notes'],
    people: (family.data ?? []) as CalendarData['people'],
    loans: (ln.data ?? []) as Loan[],
    loanPayments: (lp.data ?? []) as LoanPayment[],
    // car dates are a bonus: if cars can't be read, the rest of the calendar still shows
    cars: (car.error ? [] : car.data ?? []) as CalendarData['cars'],
  }
  return { data: loaded, error: null }
}
