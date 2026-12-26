// Family pages: birthdays, and what is spent and received for a person. Pure: relative imports only so `node --test` can run it.
import { round2, spentAmount, toBase, type Rates } from './calculations.ts'
import type { Currency, PersonColor, Transaction } from '../types.ts'

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

/** The birthday in `year` (ISO date); 29 February is 28 February in years without one. */
export function birthdayIn(birthday: string, year: number): string {
  const mmdd = birthday.slice(5)
  return `${String(year).padStart(4, '0')}-${mmdd === '02-29' && !isLeap(year) ? '02-28' : mmdd}`
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5)

/** The next birthday on or after `today`, and the days until it (0 on the day itself). */
export function nextBirthday(birthday: string, today: string): { date: string; days: number } {
  const year = Number(today.slice(0, 4))
  const thisYear = birthdayIn(birthday, year)
  const date = thisYear >= today ? thisYear : birthdayIn(birthday, year + 1)
  return { date, days: daysBetween(today, date) }
}

/** What a person has cost and brought in: completed rows only, in the base currency. Rows with no rate are left out (as on the Transactions total). Fee rows are expenses too, so they count. */
export function personTotals(input: {
  transactions: Transaction[]
  personId: string
  month: string
  base: Currency
  rates: Rates
}): { monthSpent: number; monthReceived: number; yearSpent: number; yearReceived: number } {
  const { transactions, personId, month, base, rates } = input
  const year = month.slice(0, 4)
  const out = { monthSpent: 0, monthReceived: 0, yearSpent: 0, yearReceived: 0 }
  for (const t of transactions) {
    if (t.person_id !== personId || t.status !== 'completed' || !t.date.startsWith(year)) continue
    const v = toBase(t.type === 'expense' ? spentAmount(t) : Number(t.amount), t.currency, base, rates)
    if (v === null) continue
    const inMonth = t.date.startsWith(month)
    if (t.type === 'expense') {
      out.yearSpent += v
      if (inMonth) out.monthSpent += v
    } else {
      out.yearReceived += v
      if (inMonth) out.monthReceived += v
    }
  }
  return {
    monthSpent: round2(out.monthSpent),
    monthReceived: round2(out.monthReceived),
    yearSpent: round2(out.yearSpent),
    yearReceived: round2(out.yearReceived),
  }
}

export const PERSON_COLORS: PersonColor[] = ['rose', 'lavender', 'peach', 'mint', 'sky']

/** Tailwind classes per person colour. Written out in full so Tailwind builds every one. */
export const PERSON_STYLE: Record<PersonColor, { header: string; button: string; chip: string; bar: string; icon: string }> = {
  rose: {
    header: 'bg-linear-to-b from-rose-100 to-pink-50 dark:from-rose-950 dark:to-background',
    button: 'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-400 dark:text-rose-950 dark:hover:bg-rose-300',
    chip: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-100',
    bar: 'bg-rose-500 dark:bg-rose-400',
    icon: 'text-rose-600 dark:text-rose-400',
  },
  lavender: {
    header: 'bg-linear-to-b from-violet-100 to-purple-50 dark:from-violet-950 dark:to-background',
    button: 'bg-violet-600 text-white hover:bg-violet-700 dark:bg-violet-400 dark:text-violet-950 dark:hover:bg-violet-300',
    chip: 'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-100',
    bar: 'bg-violet-500 dark:bg-violet-400',
    icon: 'text-violet-600 dark:text-violet-400',
  },
  peach: {
    header: 'bg-linear-to-b from-orange-100 to-amber-50 dark:from-orange-950 dark:to-background',
    button: 'bg-orange-700 text-white hover:bg-orange-800 dark:bg-orange-400 dark:text-orange-950 dark:hover:bg-orange-300',
    chip: 'bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-100',
    bar: 'bg-orange-500 dark:bg-orange-400',
    icon: 'text-orange-600 dark:text-orange-400',
  },
  mint: {
    header: 'bg-linear-to-b from-emerald-100 to-teal-50 dark:from-emerald-950 dark:to-background',
    button: 'bg-emerald-700 text-white hover:bg-emerald-800 dark:bg-emerald-400 dark:text-emerald-950 dark:hover:bg-emerald-300',
    chip: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100',
    bar: 'bg-emerald-500 dark:bg-emerald-400',
    icon: 'text-emerald-600 dark:text-emerald-400',
  },
  sky: {
    header: 'bg-linear-to-b from-sky-100 to-cyan-50 dark:from-sky-950 dark:to-background',
    button: 'bg-sky-700 text-white hover:bg-sky-800 dark:bg-sky-400 dark:text-sky-950 dark:hover:bg-sky-300',
    chip: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100',
    bar: 'bg-sky-500 dark:bg-sky-400',
    icon: 'text-sky-600 dark:text-sky-400',
  },
}

/** The person a saved row is for: `selected` is the For field's value, undefined when the field isn't shown (people
 *  not loaded yet, or none), which keeps the row's own person instead of clearing it. '' is "Me". */
export const personForSave = (selected: string | undefined, existing: string | null): string | null =>
  selected === undefined ? existing : selected || null

/** The person a form starts from: an existing row's own, or for a new row the person whose page opened it (?person=). */
export const rowPerson = (row: { person_id: string | null } | null, fromLink: string | null): string | null =>
  row ? row.person_id : fromLink

/** A row's person who isn't in this page's list (added on another device after it loaded): the For field keeps them
 *  as a choice instead of falling back to "Me" and clearing them on save. */
export const unlistedPerson = (people: { id: string }[], current: string | null | undefined): string | null =>
  current && !people.some((p) => p.id === current) ? current : null
