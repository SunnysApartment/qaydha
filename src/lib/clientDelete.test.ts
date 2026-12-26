import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canDeleteClient, unsentTasksFor } from './clientDelete.ts'

test('canDeleteClient: only a client with no projects and no to-dos (open or done) can be deleted', () => {
  assert.equal(canDeleteClient({ projects: 0, tasks: 0 }), true)
  assert.equal(canDeleteClient({ projects: 1, tasks: 0 }), false)
  assert.equal(canDeleteClient({ projects: 0, tasks: 3 }), false)
  assert.equal(canDeleteClient({ projects: 2, tasks: 5 }), false)
})

test('canDeleteClient: a to-do for the client still waiting to send (offline) keeps it too', () => {
  assert.equal(canDeleteClient({ projects: 0, tasks: 0, unsentTasks: 1 }), false)
  assert.equal(canDeleteClient({ projects: 0, tasks: 0, unsentTasks: 0 }), true)
})

test('unsentTasksFor: counts outbox to-do changes that point at the client', () => {
  const outbox = [
    { table: 'tasks', values: { title: 'Call', client_id: 'c1' } },
    { table: 'tasks', values: { title: 'Other', client_id: 'c2' } },
    { table: 'shopping_items', values: { client_id: 'c1' } },
    { table: 'tasks', values: { completed: true } },
  ]
  assert.equal(unsentTasksFor(outbox, 'c1'), 1)
})
