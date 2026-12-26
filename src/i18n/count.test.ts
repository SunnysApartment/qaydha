import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countText } from './count.ts'

const AR_DAYS = 'لا أيام|يوم واحد|يومان|{n} أيام|{n} يومًا|{n} يوم'

test('countText: Arabic picks zero, one, two, few (3–10), many (11–99) or other, with Arabic digits', () => {
  assert.equal(countText(AR_DAYS, 0, 'ar'), 'لا أيام')
  assert.equal(countText(AR_DAYS, 1, 'ar'), 'يوم واحد')
  assert.equal(countText(AR_DAYS, 2, 'ar'), 'يومان')
  assert.equal(countText(AR_DAYS, 3, 'ar'), '٣ أيام')
  assert.equal(countText(AR_DAYS, 10, 'ar'), '١٠ أيام')
  assert.equal(countText(AR_DAYS, 11, 'ar'), '١١ يومًا')
  assert.equal(countText(AR_DAYS, 100, 'ar'), '١٠٠ يوم')
})

test('countText: English picks one or other', () => {
  assert.equal(countText('{n} receipt|{n} receipts', 1, 'en'), '1 receipt')
  assert.equal(countText('{n} receipt|{n} receipts', 2, 'en'), '2 receipts')
  assert.equal(countText('{n} receipt|{n} receipts', 0, 'en'), '0 receipts')
})

test('countText: a text with one form just gets the number', () => {
  assert.equal(countText('Payments with no wallet: {n}.', 4, 'en'), 'Payments with no wallet: 4.')
  assert.equal(countText('مدفوعات بلا محفظة: {n}.', 12, 'ar'), 'مدفوعات بلا محفظة: ١٢.')
})
