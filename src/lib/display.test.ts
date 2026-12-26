import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_DISPLAY, formatDateTimeWith, formatDayWith, formatMoneyWith, formatTimeWith, hourIn, numberLocale, todayIn, withDigits, type Display } from './display.ts'

const d = (over: Partial<Display>): Display => ({ ...DEFAULT_DISPLAY, ...over })
// Intl puts invisible direction marks and narrow spaces in some locales; compare what a person sees.
const seen = (s: string) => s.replace(/[‎‏؜]/g, '').replace(/[  ]/g, ' ')

test('defaults keep today\'s look: Western digits in English, Arabic digits in Arabic', () => {
  assert.equal(seen(formatMoneyWith(1234.5, 'EGP', 'en', DEFAULT_DISPLAY)), 'EGP 1,234.50')
  assert.match(seen(formatMoneyWith(1234.5, 'EGP', 'ar', DEFAULT_DISPLAY)), /١٬٢٣٤٫٥٠/)
  assert.equal(formatDayWith('2026-10-22', 'en', '2026-11-02', DEFAULT_DISPLAY), '22 Oct')
  assert.equal(formatDayWith('2025-10-22', 'en', '2026-11-02', DEFAULT_DISPLAY), '22 Oct 2025')
})

test('number format: 1,234.56 / 1.234,56 / 1 234,56, with Western digits', () => {
  assert.equal(seen(formatMoneyWith(1234.56, 'USD', 'en', d({ numberFormat: 'dot' }))), '1.234,56 $')
  assert.match(seen(formatMoneyWith(1234.56, 'USD', 'en', d({ numberFormat: 'space' }))), /^1 234,56 /)
  assert.match(seen(formatMoneyWith(1234.56, 'EGP', 'ar', d({ digits: 'latin' }))), /1,234\.56/)
})

test('currency display: the code (EGP) or the symbol (E£)', () => {
  assert.equal(seen(formatMoneyWith(10, 'EGP', 'en', d({ currencyDisplay: 'code' }))), 'EGP 10.00')
  assert.equal(seen(formatMoneyWith(10, 'EGP', 'en', d({ currencyDisplay: 'symbol' }))), 'E£10.00')
  assert.equal(seen(formatMoneyWith(10, 'USD', 'en', d({ currencyDisplay: 'code' }))), 'USD 10.00')
})

test('date format: short / 22/10/2026 / 2026-10-22, in the chosen digits', () => {
  assert.equal(formatDayWith('2026-10-22', 'en', '2026-11-02', d({ dateFormat: 'dmy' })), '22/10/2026')
  assert.equal(formatDayWith('2026-10-22', 'en', '2026-11-02', d({ dateFormat: 'ymd' })), '2026-10-22')
  assert.equal(formatDayWith('2026-10-22', 'ar', '2026-11-02', d({ dateFormat: 'dmy' })), '٢٢/١٠/٢٠٢٦')
  assert.equal(formatDayWith('2026-10-22', 'ar', '2026-11-02', d({ dateFormat: 'dmy', digits: 'latin' })), '22/10/2026')
  assert.equal(formatDayWith('not a date', 'en', '2026-11-02', d({ dateFormat: 'dmy' })), '')
  assert.equal(formatDayWith('2026-10-22T23:00:00Z', 'en', '2026-11-02', d({ dateFormat: 'ymd' })), '2026-10-22', 'a timestamp counts by its day')
})

test('time format: 12 or 24 hours, in the chosen time zone', () => {
  const at = new Date('2026-11-02T13:05:00Z')
  assert.equal(seen(formatTimeWith(at, 'en', d({ timeFormat: '24', timeZone: 'UTC' }))), '13:05')
  assert.match(seen(formatTimeWith(at, 'en', d({ timeFormat: '12', timeZone: 'UTC' }))), /^1:05 PM$/i)
  assert.equal(seen(formatTimeWith(at, 'en', d({ timeFormat: '24', timeZone: 'Africa/Cairo' }))), '15:05')
})

test('todayIn: the date in a chosen time zone; the phone\'s own when none', () => {
  const lateUtc = new Date('2026-11-02T23:30:00Z')
  assert.equal(todayIn('Africa/Cairo', lateUtc), '2026-11-03')
  assert.equal(todayIn('America/New_York', lateUtc), '2026-11-02')
  assert.match(todayIn(null, lateUtc), /^2026-11-0[23]$/)
  assert.match(todayIn('Not/AZone', lateUtc), /^2026-11-0[23]$/, 'an unknown zone falls back to the phone')
})

test('numberLocale: which locale numbers use', () => {
  assert.equal(numberLocale('en', DEFAULT_DISPLAY), 'en-US')
  assert.equal(numberLocale('ar', DEFAULT_DISPLAY), 'ar-EG')
  assert.equal(numberLocale('ar', d({ digits: 'latin' })), 'ar-EG-u-nu-latn')
  assert.equal(numberLocale('en', d({ digits: 'arabic' })), 'ar-EG')
  assert.equal(numberLocale('ar', d({ digits: 'latin', numberFormat: 'dot' })), 'de-DE')
})

test('withDigits: the app\'s own wording follows the chosen digits; digits inside a word (Gam3ya) stay', () => {
  assert.equal(withDigits('8 أحرف على الأقل.', 'ar', d({})), '٨ أحرف على الأقل.')
  assert.equal(withDigits('خلال ٣٠ يومًا', 'ar', d({ digits: 'latin' })), 'خلال 30 يومًا')
  assert.equal(withDigits('At least 8 characters.', 'en', d({})), 'At least 8 characters.')
  assert.equal(withDigits('Gam3ya: 10 MB', 'en', d({ digits: 'arabic' })), 'Gam3ya: ١٠ MB')
})

test('an unknown time zone (newer than this browser knows) shows the phone\'s own time instead of failing', () => {
  const at = new Date('2026-10-22T13:05:00Z')
  assert.doesNotThrow(() => formatTimeWith(at, 'en', d({ timeZone: 'Mars/Olympus' })))
  assert.doesNotThrow(() => formatDateTimeWith(at, 'en', d({ timeZone: 'Mars/Olympus' })))
})

test('hourIn: the hour (0–23) in a chosen time zone; the phone\'s own when none or unknown', () => {
  const at = new Date('2026-11-02T21:30:00Z')
  assert.equal(hourIn('Africa/Cairo', at), 23)
  assert.equal(hourIn('Asia/Riyadh', at), 0)
  assert.equal(hourIn(null, at), at.getHours())
  assert.equal(hourIn('Mars/Olympus', at), at.getHours())
})
