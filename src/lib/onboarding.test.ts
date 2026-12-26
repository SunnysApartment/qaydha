import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newTours, resumeAt, tourDone, tourAt, welcomedWith } from './onboarding.ts'

const ALL = ['menu', 'dashboard', 'loans']

test('a tour resumes where it stopped, and starts over once done or never begun', () => {
  assert.equal(resumeAt({}, 'menu'), 0)
  assert.equal(resumeAt(tourAt({}, 'menu', 3), 'menu'), 3)
  assert.equal(resumeAt(tourDone(tourAt({}, 'menu', 3), 'menu'), 'menu'), 0)
})

test('finishing a tour marks it done and seen; other progress stays', () => {
  const o = tourDone(tourAt({ tours: { dashboard: 1 } }, 'menu', 2), 'menu')
  assert.deepEqual(o.tours, { dashboard: 1, menu: 'done' })
  assert.deepEqual(o.seen, ['menu'])
})

test('the welcome counts every tour of today as seen; a tour added later is offered once, as new', () => {
  assert.deepEqual(newTours({}, ALL), [], 'nothing is "new" before the welcome')
  const o = welcomedWith({}, ALL)
  assert.equal(o.welcomed, true)
  assert.deepEqual(newTours(o, ALL), [])
  assert.deepEqual(newTours(o, [...ALL, 'reports']), ['reports'])
  assert.deepEqual(newTours(tourDone(o, 'reports'), [...ALL, 'reports']), [])
})
