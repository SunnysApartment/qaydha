import { test } from 'node:test'
import assert from 'node:assert/strict'
import { heardAfter, unheard } from './chime.ts'

test('heardAfter: keeps what was heard, adds the new, newest 300 only', () => {
  assert.deepEqual(heardAfter(['b', 'c'], ['a', 'b']), ['a', 'b', 'c'], 'a stays heard after it leaves the bell')
  assert.deepEqual(heardAfter(['a'], null), ['a'])
  const many = Array.from({ length: 300 }, (_, i) => `k${i}`)
  assert.deepEqual(heardAfter(['new'], many).slice(-2), ['k299', 'new'])
  assert.equal(heardAfter(['new'], many).length, 300)
})

test('unheard: only bell items not rung for before; nothing the first time on a phone', () => {
  assert.deepEqual(unheard(['a', 'b', 'c'], ['a', 'x']), ['b', 'c'])
  assert.deepEqual(unheard(['a'], ['a', 'b']), [])
  assert.deepEqual(unheard(['a', 'b'], null), [], 'the first time, everything already there is taken as heard')
  assert.deepEqual(unheard(['a'], []), ['a'], 'after an empty bell, a new item rings')
})
