import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GUIDES, HELP_SECTIONS, TOUR_IDS } from './guides.ts'

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_PARAGRAPH = 400

test('guide ids are unique and kebab-case', () => {
  const ids = GUIDES.map((g) => g.id)
  assert.equal(new Set(ids).size, ids.length, 'duplicate guide id')
  for (const id of ids) assert.match(id, KEBAB, `not kebab-case: ${id}`)
})

test('every guide has a title and a body in both languages, with the same number of paragraphs', () => {
  for (const g of GUIDES) {
    assert.ok(g.title.en.trim(), `${g.id}: empty English title`)
    assert.ok(g.title.ar.trim(), `${g.id}: empty Arabic title`)
    assert.ok(g.body.en.length > 0, `${g.id}: no English paragraphs`)
    assert.ok(g.body.ar.length > 0, `${g.id}: no Arabic paragraphs`)
    assert.equal(g.body.ar.length, g.body.en.length, `${g.id}: English and Arabic paragraph counts differ`)
    for (const lang of ['en', 'ar'] as const) {
      g.body[lang].forEach((p, i) => {
        assert.ok(p.trim(), `${g.id} ${lang}[${i}]: empty paragraph`)
        assert.ok(p.length <= MAX_PARAGRAPH, `${g.id} ${lang}[${i}]: ${p.length} characters, over ${MAX_PARAGRAPH}`)
      })
    }
  }
})

test('every guide uses a known section, and every section has at least one guide', () => {
  const sectionIds = new Set(HELP_SECTIONS.map((s) => s.id))
  for (const g of GUIDES) assert.ok(sectionIds.has(g.section), `${g.id}: unknown section ${g.section}`)
  for (const s of HELP_SECTIONS) {
    assert.ok(GUIDES.some((g) => g.section === s.id), `section ${s.id} has no guide`)
    assert.ok(s.title.en.trim() && s.title.ar.trim(), `section ${s.id}: empty title`)
  }
})

test('every tour is a known tour id', () => {
  for (const g of GUIDES) {
    if (g.tour !== undefined) assert.ok(TOUR_IDS.includes(g.tour), `${g.id}: unknown tour ${g.tour}`)
  }
})
