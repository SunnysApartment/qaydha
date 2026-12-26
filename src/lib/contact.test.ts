import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whatsappLink } from './contact.ts'

test('whatsappLink: international digits only; nothing for empty or too-short numbers', () => {
  assert.equal(whatsappLink('+966 50 123 4567'), 'https://wa.me/966501234567')
  assert.equal(whatsappLink('00966501234567'), 'https://wa.me/966501234567')
  assert.equal(whatsappLink('(+20) 100-123-4567'), 'https://wa.me/201001234567')
  assert.equal(whatsappLink(''), null)
  assert.equal(whatsappLink(null), null)
  assert.equal(whatsappLink('123'), null)
  // Local formats (leading 0) can't be dialled by wa.me; show no button rather than a broken one.
  assert.equal(whatsappLink('0501234567'), null)
  assert.equal(whatsappLink('01001234567'), null)
})
