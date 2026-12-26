import { test } from 'node:test'
import assert from 'node:assert/strict'
import { en } from '../i18n/en.ts'
import { ar } from '../i18n/ar.ts'
import { TOURS } from './tours.ts'

test('every tour and step has its words in English and Arabic', () => {
  for (const [id, tour] of Object.entries(TOURS)) {
    for (const key of [tour.name, ...tour.steps.flatMap((s) => [s.title, s.body])]) {
      assert.ok((en as Record<string, string>)[key], `${id}: ${key} in English`)
      assert.ok((ar as Record<string, string>)[key], `${id}: ${key} in Arabic`)
    }
  }
})

test('the guides offer exactly the tours there are', async () => {
  const { TOUR_IDS } = await import('../help/guides.ts')
  assert.deepEqual([...TOUR_IDS].sort(), Object.keys(TOURS).sort())
})
