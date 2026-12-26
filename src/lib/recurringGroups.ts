// Bill groups: a bill can hold items (SpaceMail with a mailbox per domain). The items name their group in `group_name`;
// each is still a full bill, so reminders, payments and totals see items only. Relative imports so `node --test` runs it.
import type { RecurringItem } from '../types.ts'

export type BillRow =
  | { kind: 'bill'; item: RecurringItem }
  | { kind: 'group'; name: string; items: RecurringItem[]; next: RecurringItem | null }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** "SpaceMail · domain2"; just the name when it has no group or is named like its group (the first item). */
export const billTitle = (r: Pick<RecurringItem, 'name' | 'group_name'>) =>
  r.group_name && !same(r.group_name, r.name) ? `${r.group_name} · ${r.name}` : r.name

/** The list's rows in the order given: a group stands where its first item was; `next` is its earliest active item. */
export function groupRows(items: RecurringItem[]): BillRow[] {
  const rows: BillRow[] = []
  const groups = new Map<string, Extract<BillRow, { kind: 'group' }>>()
  for (const item of items) {
    if (!item.group_name) {
      rows.push({ kind: 'bill', item })
      continue
    }
    let g = groups.get(item.group_name)
    if (!g) {
      g = { kind: 'group', name: item.group_name, items: [], next: null }
      groups.set(item.group_name, g)
      rows.push(g)
    }
    g.items.push(item)
    if (item.status === 'active' && (!g.next || item.next_due_date < g.next.next_due_date)) g.next = item
  }
  return rows
}

/** What "Mark paid" settles for a bill: the bill it's charged to when there is one, with everything charged to that one.
 *  Only while both are active: a service of a paused phone bill is paid on its own. */
export function payTogether(item: RecurringItem, all: RecurringItem[]): { bill: RecurringItem; charges: RecurringItem[] } {
  const bill = (item.status === 'active' && item.charged_to
    && all.find((r) => r.id === item.charged_to && r.status === 'active')) || item
  return { bill, charges: bill.status === 'active' ? all.filter((r) => r.charged_to === bill.id && r.status === 'active') : [] }
}

/** What a group's items share: changing one of these on the group changes it on every item. */
export const SHARED_FIELDS = ['group_name', 'kind', 'provider', 'category_id', 'currency', 'person_id'] as const
export type Shared = Pick<RecurringItem, (typeof SHARED_FIELDS)[number]>

export const sharedOf = (r: RecurringItem): Shared =>
  ({ group_name: r.group_name, kind: r.kind, provider: r.provider, category_id: r.category_id, currency: r.currency, person_id: r.person_id })

/** A recurring item's kind: bill or income. A copy saved offline before recurring income has no type, and was a bill. */
export const recurringType = (r: Pick<RecurringItem, 'type'>): RecurringItem['type'] => r.type ?? 'expense'

/** The group names in use for one kind (bills or income), for "Make a group" to offer: a group holds one kind. */
export const groupNames = (items: RecurringItem[], type: RecurringItem['type']) =>
  [...new Set(items.flatMap((r) => (r.group_name && recurringType(r) === type ? [r.group_name] : [])))].sort()

/** What an item saves to belong to a group: the group's name and the shared fields of one of its items. */
export const groupPayload = (group: string, from: RecurringItem): Shared => ({ ...sharedOf(from), group_name: group })

/** Joining an existing group by typing its name: the group's currency when the form picked another one, else null. */
export function joinCurrencyProblem(typed: string | null, currency: string, all: RecurringItem[]): string | null {
  const group = typed ? all.find((r) => r.group_name === typed) : undefined
  return group && group.currency !== currency ? group.currency : null
}

/** Joining an existing group by typing its name: true when that group holds the other kind (bills vs income). */
export function joinKindProblem(typed: string | null, type: RecurringItem['type'], all: RecurringItem[]): boolean {
  const group = typed ? all.find((r) => r.group_name === typed) : undefined
  return !!group && recurringType(group) !== type
}
