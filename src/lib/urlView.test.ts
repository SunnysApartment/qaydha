import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withParam } from './urlView.ts'

test('withParam: sets the view, keeps other params and drops a one-off new=1', () => {
  const next = withParam(new URLSearchParams('kind=work&new=1'), 'view', 'done', 'open')
  assert.equal(next.toString(), 'kind=work&view=done')
})

test('withParam: the default view is removed from the address', () => {
  assert.equal(withParam(new URLSearchParams('view=done'), 'view', 'open', 'open').toString(), '')
})

test('withParam: does not change the params it was given', () => {
  const params = new URLSearchParams('view=done')
  withParam(params, 'view', 'open', 'open')
  assert.equal(params.toString(), 'view=done')
})

test('withParam: the person a one-off form was opened for goes with it', () => {
  const next = withParam(new URLSearchParams('new=1&person=p1&view=bought'), 'new', '', '')
  assert.equal(next.toString(), 'view=bought')
})
