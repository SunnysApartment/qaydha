import type { NewChange } from './syncCore.ts'
import type { ShoppingItem, Task } from '../types.ts'

// How a row added offline looks in the lists until the server has it (the table defaults the lists show).

export const taskRow = (id: string, values: Partial<Task>): Task => ({
  id, title: '', description: null, category: null, priority: 'medium', frequency: 'once', interval: 1,
  due_date: null, completed: false, completed_at: null, notes: null, client_id: null, project_id: null,
  ...values,
})

export const shoppingRow = (id: string, values: Partial<ShoppingItem>): ShoppingItem => ({
  id, name: '', category: null, quantity: 1, estimated_price: null, actual_price: null, currency: 'EGP',
  priority: 'medium', due_date: null, purchased: false, purchased_at: null, notes: null, person_id: null,
  ...values,
})

/** Marking a shopping item bought: the Bought list shows the day chosen in the dialog (the server stores that date too). */
export const boughtRow = <T extends { id: string }>(item: T, bought_on: string, actual_price: number) =>
  ({ ...item, purchased: true, purchased_at: bought_on, actual_price })

/** Ticking a task off: the same change from the Tasks page, the Calendar and a client's page. */
export const tickChange = <T extends { id: string }>(task: T, at = new Date().toISOString()): NewChange =>
  ({ table: 'tasks', op: 'complete', rowId: task.id, row: { ...task, completed: true, completed_at: at } })
