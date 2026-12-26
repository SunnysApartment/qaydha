import type { Op, Table } from './outbox.ts'

export type ChangeLabelKey =
  | 'offline.addTask' | 'offline.editTask' | 'offline.completeTask' | 'offline.deleteTask'
  | 'offline.addItem' | 'offline.editItem' | 'offline.buyItem' | 'offline.deleteItem' | 'offline.addFillUp'

// Shopping has no 'complete', tasks no 'purchase', and a fill-up waits only as a new one ('fillup');
// the extra entries only complete the table.
const KEYS: Record<Table, Record<Op, ChangeLabelKey>> = {
  tasks: { insert: 'offline.addTask', update: 'offline.editTask', complete: 'offline.completeTask', purchase: 'offline.editTask', delete: 'offline.deleteTask', fillup: 'offline.addTask' },
  shopping_items: { insert: 'offline.addItem', update: 'offline.editItem', complete: 'offline.editItem', purchase: 'offline.buyItem', delete: 'offline.deleteItem', fillup: 'offline.addItem' },
  fill_ups: { insert: 'offline.addFillUp', update: 'offline.addFillUp', complete: 'offline.addFillUp', purchase: 'offline.addFillUp', delete: 'offline.addFillUp', fillup: 'offline.addFillUp' },
}

/** "Add task: Call the bank" — what a waiting change was, for the "couldn't be sent" list. */
export function changeLabel(c: { table: Table; op: Op; row?: Record<string, unknown> }): { key: ChangeLabelKey; name: string } {
  const name = c.table === 'tasks' ? c.row?.title
    : c.table === 'fill_ups' ? (c.row ? `${c.row.fuel_type} · ${c.row.day}` : '') : c.row?.name
  return { key: KEYS[c.table][c.op], name: typeof name === 'string' ? name : '' }
}
