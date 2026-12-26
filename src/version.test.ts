import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { NEWS, newer, newsSince } from './help/whatsNew.ts'

test('CHANGELOG.md and What\'s new both start with the version the app shows', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
  assert.equal(readFileSync('CHANGELOG.md', 'utf8').match(/^## (\d+\.\d+\.\d+)/m)?.[1], version)
  assert.equal(NEWS[0].version, version)
  for (const n of NEWS) assert.ok(n.en.length > 0 && n.en.length === n.ar.length, `${n.version}: English and Arabic differ`)
})

test('What\'s new shows every version since the last one seen, once a new feature is among them', () => {
  const all = ['1.10.0', '1.9.1', '1.9.0', '1.0.1', '1.0.0'].map((version) => ({ version, date: '2026-12-26', en: ['x'], ar: ['x'] }))
  const since = (seen?: string, list = all) => newsSince(seen, list).map((n) => n.version)
  assert.deepEqual(since('1.10.0'), [], 'nothing newer')
  assert.ok(newer('1.0.0', '') && !newer('1.9.0', '1.10.0') && !newer('1.9.0', '1.9.0'))
  assert.deepEqual(since('1.9.0'), ['1.10.0', '1.9.1'], '1.10 is newer than 1.9')
  assert.deepEqual(since(), ['1.10.0', '1.9.1', '1.9.0', '1.0.1'], 'an account from before this window')
  assert.deepEqual(since('1.9.0', all.slice(1)), [], 'a fix alone does not open it')
})
