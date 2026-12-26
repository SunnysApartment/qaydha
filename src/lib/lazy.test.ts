import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withFallback } from './lazy.ts'

test('withFallback: a page file that fails to load resolves to the fallback instead of rejecting', async () => {
  const page = () => 'page'
  const fallback = () => 'fallback'
  assert.equal((await withFallback(() => Promise.resolve({ default: page }), fallback)()).default, page)
  const missing = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
  assert.equal((await withFallback(missing, fallback)()).default, fallback)
})
