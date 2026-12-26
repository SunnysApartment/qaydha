import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchAll } from './paging.ts'

/** A fake query over `rows` that serves the requested range and logs each call, failing on page `failAt` if set. */
function fakeQuery(rows: number[], failAt?: number) {
  const calls: string[] = []
  let pages = 0
  const query = () => ({
    order(column: string) {
      calls.push(`order ${column}`)
      return {
        range(from: number, to: number) {
          calls.push(`range ${from}-${to}`)
          if (pages++ === failAt) return Promise.resolve({ data: null, error: { message: 'boom' } })
          return Promise.resolve({ data: rows.slice(from, to + 1), error: null })
        },
      }
    },
  })
  return { query, calls }
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

test('fetchAll: reads past the 1,000-row cap, a page at a time in id order, until a short page', async () => {
  const { query, calls } = fakeQuery(ids(2500))
  const r = await fetchAll(query)
  assert.equal(r.error, null)
  assert.deepEqual(r.data, ids(2500))
  assert.deepEqual(calls, ['order id', 'range 0-999', 'order id', 'range 1000-1999', 'order id', 'range 2000-2999'])
})

test('fetchAll: exactly 1,000 rows asks once more to be sure, then stops', async () => {
  const { query, calls } = fakeQuery(ids(1000))
  assert.deepEqual((await fetchAll(query)).data, ids(1000))
  assert.deepEqual(calls.filter((c) => c.startsWith('range')), ['range 0-999', 'range 1000-1999'])
})

test('fetchAll: an error on any page returns the error, never a partial list', async () => {
  const { query } = fakeQuery(ids(2500), 1)
  assert.deepEqual(await fetchAll(query), { data: null, error: { message: 'boom' } })
})

test('fetchAll: pages by another key column when the table has no id', async () => {
  const { query, calls } = fakeQuery(ids(3))
  assert.deepEqual((await fetchAll(query, 'user_id')).data, ids(3))
  assert.deepEqual(calls, ['order user_id', 'range 0-999'])
})
