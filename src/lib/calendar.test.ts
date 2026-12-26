import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  byDay, calendarItems, formatDayLabel, localDate, monthGrid, overdueBefore, type CalendarInput, type CalendarItem,
} from './calendar.ts'
import type { Loan, LoanPayment, RecurringItem, Transaction } from '../types.ts'

const TODAY = '2026-10-15'
const RANGE = { start: '2026-09-26', end: '2026-11-06' } // monthGrid('2026-10')
const tx = (p: Partial<Transaction>): Transaction => ({
  id: 't', type: 'expense', amount: 100, currency: 'EGP', category_id: null, date: '2026-10-03',
  description: 'x', payment_method: null, source_type: 'manual', source_id: null, status: 'completed', notes: null, ...p,
})
const rec = (p: Partial<RecurringItem>): RecurringItem => ({
  id: 'r', kind: 'personal', name: 'Internet', provider: null, plan: null, amount: 450, currency: 'EGP',
  category_id: null, frequency: 'monthly', interval: 1, start_date: '2026-01-05', next_due_date: '2026-10-05',
  end_date: null, status: 'active', account_identifier: null, notes: null, person_id: null, group_name: null, end_reason: null, type: 'expense', ...p,
})
const input = (p: Partial<CalendarInput>): CalendarInput => ({
  transactions: [], recurring: [], tasks: [], projects: [], shopping: [], pharmacy: [], notes: [],
  categories: [], deadlineLabel: 'Deadline', people: [], birthdayLabel: "{name}'s birthday 🎂", ...p,
})
const get = (items: CalendarItem[], key: string) => items.find((i) => i.key === key)

test('monthGrid: whole weeks from Saturday to Friday', () => {
  const oct = monthGrid('2026-10') // Oct 1 is a Thursday
  assert.equal(oct[0], '2026-09-26')
  assert.equal(oct.at(-1), '2026-11-06')
  assert.equal(oct.length, 42)
  const aug = monthGrid('2026-08') // starts on a Saturday
  assert.equal(aug[0], '2026-08-01')
  assert.equal(aug.at(-1), '2026-09-04')
  assert.equal(aug.length, 35)
  const feb = monthGrid('2028-02') // leap year
  assert.equal(feb[0], '2028-01-29')
  assert.ok(feb.includes('2028-02-29'))
  assert.equal(feb.at(-1), '2028-03-03')
  for (const g of [oct, aug, feb]) {
    assert.equal(new Date(`${g[0]}T00:00:00Z`).getUTCDay(), 6)
    assert.equal(new Date(`${g.at(-1)}T00:00:00Z`).getUTCDay(), 5)
  }
})

test('calendarItems: transactions — done, open/overdue with Pay or Receive, kinds and links; cancelled hidden', () => {
  const items = calendarItems(input({
    categories: [{ id: 'c1', name: 'Rent' }],
    transactions: [
      tx({ id: 'done', date: '2026-10-03', description: null, category_id: 'c1' }),
      tx({ id: 'late', date: '2026-10-10', status: 'planned' }),
      tx({ id: 'in', type: 'income', date: '2026-10-20', status: 'pending' }),
      tx({ id: 'gone', date: '2026-10-11', status: 'cancelled' }),
      tx({ id: 'g', date: '2026-10-20', status: 'planned', source_type: 'gam3ya', source_id: 'g1' }),
      tx({ id: 'inst', type: 'income', date: '2026-10-22', status: 'planned', source_type: 'freelance', source_id: 'p1' }),
      tx({ id: 'old', date: '2026-09-01', status: 'planned' }),
      tx({ id: 'nameless', date: '2026-10-04', description: null, category_id: 'deleted' }),
    ],
  }), RANGE, TODAY)
  const done = get(items, 't-done')!
  assert.deepEqual([done.state, done.title, done.action, done.link, done.direction, done.amount],
    ['done', 'Rent', undefined, '/money/expenses?month=2026-10', 'out', 100])
  assert.deepEqual([get(items, 't-late')!.state, get(items, 't-late')!.action?.kind], ['overdue', 'pay'])
  const inc = get(items, 't-in')!
  assert.deepEqual([inc.state, inc.action?.kind, inc.direction, inc.link], ['open', 'receive', 'in', '/money/income?month=2026-10'])
  assert.equal(get(items, 't-gone'), undefined)
  assert.deepEqual([get(items, 't-g')!.source, get(items, 't-g')!.link], ['gam3ya', '/money/gam3ya'])
  assert.deepEqual([get(items, 't-inst')!.source, get(items, 't-inst')!.link], ['installment', '/work/freelance'])
  assert.equal(get(items, 't-old')!.state, 'overdue')
  assert.equal(get(items, 't-nameless')!.title, '—')
})

test('calendarItems: recurring bills — every unpaid occurrence, but only the next due one can be paid', () => {
  const items = calendarItems(input({
    recurring: [
      rec({ id: 'net' }), // due Oct 5 and Nov 5
      rec({ id: 'tool', kind: 'work', name: 'Figma', start_date: '2026-03-20', next_due_date: '2026-09-20' }), // unpaid since Sep 20
      rec({ id: 'off', status: 'paused' }),
      rec({ id: 'tv', kind: 'home', name: 'Shahid', start_date: '2026-10-25', next_due_date: '2026-10-25' }),
    ],
  }), RANGE, TODAY)
  assert.deepEqual(items.filter((i) => i.key.startsWith('r-net-')).map((i) => [i.date, i.state, i.source, i.link, i.action?.kind]), [
    ['2026-10-05', 'overdue', 'subscription', '/money/recurring?kind=personal', 'payRecurring'],
    ['2026-11-05', 'open', 'subscription', '/money/recurring?kind=personal', undefined],
  ])
  assert.deepEqual(items.filter((i) => i.key.startsWith('r-tool-')).map((i) => [i.date, i.source, i.link, i.action?.kind]), [
    ['2026-09-20', 'tool', '/money/recurring?kind=work', 'payRecurring'],
    ['2026-10-20', 'tool', '/money/recurring?kind=work', undefined],
  ])
  assert.equal(items.some((i) => i.key.startsWith('r-off-')), false)
  assert.deepEqual(items.filter((i) => i.key.startsWith('r-tv-')).map((i) => [i.source, i.link]),
    [['household', '/money/recurring?kind=home']]) // labelled Home, not Personal
})

test('calendarItems: tasks, project deadlines, shopping, pharmacy and notes', () => {
  const items = calendarItems(input({
    tasks: [
      { id: 'open', title: 'Call bank', due_date: '2026-10-12', completed: false, completed_on: null },
      { id: 'undated', title: 'Someday', due_date: null, completed: false, completed_on: null },
      { id: 'did', title: 'Pay rent', due_date: '2026-10-01', completed: true, completed_on: '2026-10-14' },
      { id: 'long', title: 'Old', due_date: '2026-07-01', completed: true, completed_on: '2026-08-01' },
    ],
    projects: [
      { id: 'p1', type: 'freelance', title: 'Site', client_id: 'c1', status: 'in_progress', due_date: '2026-10-20' },
      { id: 'p2', type: 'salla', title: 'Store', client_id: null, status: 'waiting_payment', due_date: '2026-10-25' },
      { id: 'p3', type: 'salla', title: 'Done', client_id: null, status: 'paid', due_date: '2026-10-21' },
      { id: 'p4', type: 'salla', title: 'Maybe', client_id: null, status: 'lead', due_date: '2026-10-21' },
    ],
    shopping: [
      { id: 'milk', name: 'Milk', due_date: '2026-10-02', purchased: false },
      { id: 'bought', name: 'Bread', due_date: '2026-10-02', purchased: true },
    ],
    pharmacy: [
      { id: 'due', name: 'Panadol', next_reminder: '2026-10-01', purchased: false },
      { id: 'later', name: 'Vitamin D', next_reminder: '2026-10-30', purchased: false }, // repeating: bought, due again later
      { id: 'finished', name: 'Antibiotic', next_reminder: '2026-10-20', purchased: true }, // one-off, already bought
    ],
    notes: [{ id: 'n', title: 'Renew passport', reminder_date: '2026-10-01' }],
  }), RANGE, TODAY)
  assert.deepEqual([get(items, 'k-open')!.state, get(items, 'k-open')!.action], ['overdue', { kind: 'complete', taskId: 'open' }])
  assert.equal(get(items, 'k-undated'), undefined)
  assert.deepEqual([get(items, 'k-did')!.date, get(items, 'k-did')!.state, get(items, 'k-did')!.action], ['2026-10-14', 'done', undefined])
  assert.equal(get(items, 'k-long'), undefined)
  const p1 = get(items, 'p-p1')!
  assert.deepEqual([p1.title, p1.link, p1.group, p1.state, p1.amount], ['Deadline · Site', '/work/clients/c1', 'work', 'open', undefined])
  assert.equal(get(items, 'p-p2')!.link, '/work/freelance')
  assert.equal(get(items, 'p-p3'), undefined)
  assert.equal(get(items, 'p-p4'), undefined)
  assert.deepEqual([get(items, 's-milk')!.state, get(items, 's-milk')!.link], ['overdue', '/life/shopping'])
  assert.equal(get(items, 's-bought'), undefined)
  assert.equal(get(items, 'm-due')!.state, 'overdue')
  assert.equal(get(items, 'm-later')!.state, 'open')
  assert.equal(get(items, 'm-finished'), undefined) // purchased items are done, like bought shopping
  assert.deepEqual([get(items, 'n-n')!.state, get(items, 'n-n')!.link], ['open', '/life/notes']) // past reminders are never overdue
})

test('byDay orders overdue → open → done, then money → work → life; overdueBefore feeds the Overdue group', () => {
  const items = calendarItems(input({
    transactions: [
      tx({ id: 'paid', date: '2026-10-10' }),
      tx({ id: 'bill', date: '2026-10-10', status: 'planned', description: 'Bill' }),
      tx({ id: 'sep', date: '2026-09-02', status: 'planned', description: 'September bill' }),
      tx({ id: 'pad', date: '2026-09-28', status: 'planned', description: 'Padding-day bill' }),
    ],
    tasks: [{ id: 'chore', title: 'Chore', due_date: '2026-10-10', completed: false, completed_on: null }],
    projects: [{ id: 'p', type: 'freelance', title: 'Site', client_id: null, status: 'in_progress', due_date: '2026-10-10' }],
    notes: [
      { id: 'n10', title: 'Note', reminder_date: '2026-10-10' },
      { id: 'nsep', title: 'Old note', reminder_date: '2026-09-28' },
    ],
  }), RANGE, TODAY)
  const all = ['money', 'life', 'work'] as const
  assert.deepEqual(byDay(items, [...all]).get('2026-10-10')!.map((i) => i.key), ['t-bill', 'p-p', 'k-chore', 'n-n10', 't-paid'])
  assert.deepEqual(byDay(items, ['life']).get('2026-10-10')!.map((i) => i.key), ['k-chore', 'n-n10'])
  assert.equal(byDay(items, ['work']).has('2026-09-02'), false)
  // padding-day item: in its grid cell, and once (not twice) in the Overdue group; the old note never is
  assert.deepEqual(byDay(items, [...all]).get('2026-09-28')!.map((i) => i.key), ['t-pad', 'n-nsep'])
  assert.deepEqual(overdueBefore(items, '2026-10-01', [...all]).map((i) => i.key), ['t-sep', 't-pad'])
  assert.deepEqual(overdueBefore(items, '2026-10-01', ['life']), [])
})

test('calendarItems: birthdays every year in the Life group; 29 February is 28 February in other years', () => {
  const people = [
    { id: 'l', name: 'Layla', birthday: '1990-10-20' },
    { id: 'leap', name: 'Nour', birthday: '2000-02-29' },
    { id: 'none', name: 'Sara', birthday: null },
    { id: 'new', name: 'Hana', birthday: '1990-01-02' },
  ]
  const items = calendarItems(input({ people }), RANGE, TODAY)
  assert.deepEqual(
    [get(items, 'b-l-2026-10-20')!.date, get(items, 'b-l-2026-10-20')!.group, get(items, 'b-l-2026-10-20')!.source,
      get(items, 'b-l-2026-10-20')!.title, get(items, 'b-l-2026-10-20')!.state, get(items, 'b-l-2026-10-20')!.link,
      get(items, 'b-l-2026-10-20')!.action],
    ['2026-10-20', 'life', 'birthday', "Layla's birthday 🎂", 'open', '/family/l', undefined])
  assert.ok(items.every((i) => !i.key.startsWith('b-none')))
  const feb = calendarItems(input({ people }), { start: '2027-02-14', end: '2027-03-13' }, TODAY)
  assert.equal(get(feb, 'b-leap-2027-02-28')!.title, "Nour's birthday 🎂")
  assert.equal(feb.some((i) => i.key.startsWith('b-l-')), false)
  // a range that crosses New Year reaches next year's January birthday
  const newYear = calendarItems(input({ people }), { start: '2026-12-20', end: '2027-01-25' }, TODAY)
  assert.equal(get(newYear, 'b-new-2027-01-02')!.date, '2027-01-02')
})

test('formatDayLabel and localDate', () => {
  assert.equal(formatDayLabel('2026-10-03', 'en'), 'Sat 3 Oct') // day first, like every other date in the app
  assert.notEqual(formatDayLabel('2026-10-03', 'ar'), 'Sat 3 Oct')
  assert.equal(formatDayLabel('20261-10-03', 'en'), '')
  assert.equal(localDate('2026-10-03T00:30:00'), '2026-10-03') // no zone → read as local time
})

test('calendarItems: a fee reads in the page\'s language', () => {
  const items = calendarItems(input({
    transactions: [tx({ id: 'f', source_type: 'fee', description: 'Fee: Groceries' })], feeWord: 'رسوم',
  }), RANGE, TODAY)
  assert.equal(get(items, 't-f')!.title, 'رسوم: Groceries')
})

test('calendarItems: open loans with a pay-back date are money items on that date, with what is left', () => {
  const loan = (p: Partial<Loan> & { id: string }): Loan => ({
    direction: 'lent', person: 'Ahmed', amount: 1000, date: '2026-09-01', due_date: '2026-11-05', wallet_id: 'w', note: null,
    forgiven_on: null, ...p,
  })
  const payments: LoanPayment[] = [
    { id: 'p1', loan_id: 'l1', amount: 300, date: '2026-10-01', wallet_id: 'w', note: null },
    { id: 'p2', loan_id: 'l5', amount: 200, date: '2026-10-01', wallet_id: 'w', note: null },
  ]
  const items = calendarItems(input({
    loans: {
      currency: 'EGP', payments,
      items: [
        loan({ id: 'l1' }),
        loan({ id: 'l2', direction: 'borrowed', person: 'Sara', amount: 500, due_date: '2026-10-20' }),
        loan({ id: 'l3', due_date: '2026-10-10' }),
        loan({ id: 'l4', forgiven_on: '2026-10-02' }),
        loan({ id: 'l5', amount: 200 }),
        loan({ id: 'l6', due_date: null }),
        loan({ id: 'l7', due_date: '2026-12-01' }),
      ],
    },
  }), RANGE, TODAY)
  assert.deepEqual(get(items, 'loan-l1'), {
    key: 'loan-l1', date: '2026-11-05', group: 'money', source: 'loan', title: 'Ahmed', amount: 700, currency: 'EGP',
    direction: 'in', state: 'open', link: '/money/loans',
  })
  assert.equal(get(items, 'loan-l2')?.direction, 'out')
  assert.equal(get(items, 'loan-l3')?.state, 'overdue')
  assert.deepEqual(items.filter((i) => i.source === 'loan').map((i) => i.key).sort(), ['loan-l1', 'loan-l2', 'loan-l3'])
})

test('calendarItems: an item of a bill group reads "Group · item"', () => {
  const items = calendarItems(input({ recurring: [rec({ id: 'mb', name: 'domain2', group_name: 'SpaceMail' })] }), RANGE, TODAY)
  assert.equal(items.find((i) => i.key.startsWith('r-mb-'))!.title, 'SpaceMail · domain2')
})

test('calendarItems: a car\'s license and insurance end dates and its next service date', () => {
  const kia = {
    id: 'c1', name: 'Kia', license_ends: '2026-10-20', insurance_ends: '2026-12-31',
    service_every_months: 6, last_service_date: '2026-04-20',
  }
  const items = calendarItems(input({
    cars: [kia], carLabels: { license: 'License ends', insurance: 'Insurance ends', service: 'Service due' },
  }), RANGE, TODAY).filter((i) => i.source === 'car')
  assert.deepEqual(items.map((i) => [i.date, i.group, i.title, i.state, i.link]), [
    ['2026-10-20', 'life', 'Kia: License ends', 'open', '/life/car/c1'],
    ['2026-10-20', 'life', 'Kia: Service due', 'open', '/life/car/c1'],
  ])
})

test('calendarItems: a recurring salary is money in, received from its next date', () => {
  const items = calendarItems(input({ recurring: [rec({ id: 'sal', type: 'income', amount: 6000, start_date: '2026-01-25', next_due_date: '2026-10-25' })] }), RANGE, TODAY)
  const i = items.find((x) => x.key.startsWith('r-sal-'))!
  assert.deepEqual([i.direction, i.link, i.action?.kind], ['in', '/money/recurring?type=income', 'payRecurring'])
})

test('calendarItems: a salary with an advance shows what reaches you; the advance itself is no Calendar item', () => {
  const sal = rec({ id: 'sal', type: 'income', amount: 6000, start_date: '2026-01-25', next_due_date: '2026-10-25' })
  const advance: Loan = {
    id: 'a', direction: 'borrowed', person: 'Work', amount: 1500, date: '2026-10-10', due_date: null, wallet_id: null, note: null,
    forgiven_on: null, recurring_item_id: 'sal', take_off: null,
  }
  const items = calendarItems(input({ recurring: [sal], loans: { currency: 'EGP', payments: [], items: [advance] } }), RANGE, TODAY)
  assert.equal(items.find((x) => x.key === 'r-sal-2026-10-25')!.amount, 4500)
  assert.equal(items.filter((x) => x.source === 'loan').length, 0)
})

test('calendarItems: an installment payment is an Installments item that opens its installment', () => {
  const pay = tx({ id: 'ip', status: 'planned', date: '2026-10-20', source_type: 'installment_payment', source_id: 'p1', plan_seq: 5 })
  const [item] = calendarItems(input({ transactions: [pay] }), RANGE, TODAY)
  assert.equal(item.source, 'plan')
  assert.equal(item.link, '/money/installments?plan=p1')
  assert.deepEqual(item.action, { kind: 'pay', tx: pay })
})
