// How dates, times, numbers and money are shown (Stage 3 preferences). The current choice is kept here, outside React,
// so plain functions like today() and formatMoney() follow it. Relative imports only so `node --test` runs it.

export type Display = {
  /** short: "22 Oct" (the year only when not this year) · dmy: 22/10/2026 · ymd: 2026-10-22 */
  dateFormat: 'short' | 'dmy' | 'ymd'
  /** auto: the language's own way */
  timeFormat: 'auto' | '12' | '24'
  /** comma: 1,234.56 · dot: 1.234,56 · space: 1 234,56 (with Western digits) */
  numberFormat: 'comma' | 'dot' | 'space'
  /** auto: Arabic digits in Arabic, Western in English */
  digits: 'auto' | 'latin' | 'arabic'
  /** auto: the language's own way (EGP in English, ج.م in Arabic) · code: EGP · symbol: E£ */
  currencyDisplay: 'auto' | 'code' | 'symbol'
  /** An IANA time zone ("Africa/Cairo"), or null for the phone's own. */
  timeZone: string | null
}

export const DEFAULT_DISPLAY: Display = {
  dateFormat: 'short', timeFormat: 'auto', numberFormat: 'comma', digits: 'auto', currencyDisplay: 'auto', timeZone: null,
}

let current = DEFAULT_DISPLAY
export const display = () => current
export const setDisplay = (d: Display) => { current = d }

type Lang = 'en' | 'ar'
const arabicDigits = (lang: string, d: Display) => (d.digits === 'auto' ? lang === 'ar' : d.digits === 'arabic')

/** The locale numbers and money are written in. Arabic digits bring Arabic separators with them. */
export function numberLocale(lang: string, d: Display = current): string {
  if (arabicDigits(lang, d)) return 'ar-EG'
  if (d.numberFormat === 'dot') return 'de-DE'
  if (d.numberFormat === 'space') return 'fr-FR'
  return lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US'
}

/** The locale for month and day names, with the chosen digits. */
export function dateLocale(lang: string, d: Display = current): string {
  if (lang !== 'ar') return arabicDigits(lang, d) ? 'en-GB-u-nu-arab' : 'en-GB'
  return arabicDigits(lang, d) ? 'ar-EG' : 'ar-EG-u-nu-latn'
}

const CURRENCY_DISPLAY = { auto: 'symbol', code: 'code', symbol: 'narrowSymbol' } as const

export function formatMoneyWith(amount: number, currency: string, lang: string, d: Display): string {
  return new Intl.NumberFormat(numberLocale(lang, d), {
    style: 'currency', currency, currencyDisplay: CURRENCY_DISPLAY[d.currencyDisplay], maximumFractionDigits: 2,
  }).format(amount)
}

const toArabicDigits = (s: string) => s.replace(/[0-9]/g, (c) => '٠١٢٣٤٥٦٧٨٩'[Number(c)])

/** The app's own wording ("8 characters", "٣٠ days") in the chosen digits; a digit inside a word (Gam3ya) stays. */
export function withDigits(text: string, lang: string, d: Display = current): string {
  return arabicDigits(lang, d)
    ? text.replace(/(?<![A-Za-z])[0-9]+(?![A-Za-z])/g, toArabicDigits)
    : text.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
}

// A zone this browser doesn't know (newer than its time zone data) would stop every date from showing: the phone's own.
const zone = (d: Display) => {
  if (!d.timeZone) return {}
  try {
    return { timeZone: new Intl.DateTimeFormat('en', { timeZone: d.timeZone }).resolvedOptions().timeZone }
  } catch {
    return {}
  }
}

/** A day ("2026-10-22", or a timestamp counted by its day) in the chosen date format; '' when it isn't a date. */
export function formatDayWith(date: string, lang: Lang, today: string, d: Display): string {
  const day = date.slice(0, 10)
  const at = new Date(`${day}T00:00:00Z`)
  if (Number.isNaN(at.getTime())) return ''
  if (d.dateFormat !== 'short') {
    const [y, m, dd] = day.split('-')
    const text = d.dateFormat === 'dmy' ? `${dd}/${m}/${y}` : `${y}-${m}-${dd}`
    return arabicDigits(lang, d) ? toArabicDigits(text) : text
  }
  const sameYear = day.slice(0, 4) === today.slice(0, 4)
  return new Intl.DateTimeFormat(dateLocale(lang, d), {
    day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC',
  }).format(at)
}

/** A clock time in the chosen 12/24-hour style and time zone. */
export function formatTimeWith(at: Date, lang: string, d: Display): string {
  return new Intl.DateTimeFormat(dateLocale(lang, d), {
    hour: 'numeric', minute: '2-digit',
    ...(d.timeFormat === 'auto' ? {} : { hourCycle: d.timeFormat === '12' ? 'h12' : 'h23' }),
    ...zone(d),
  }).format(at)
}

/** Today's date (YYYY-MM-DD) in a time zone, or the phone's own when there is none (or it isn't a known zone). */
export function todayIn(timeZone: string | null, now = new Date()): string {
  if (timeZone) {
    try {
      // en-CA writes dates as YYYY-MM-DD
      return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
    } catch { /* an unknown zone: the phone's date */ }
  }
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

/** The hour (0–23) in a time zone, or the phone's own when there is none (or it isn't a known zone). */
export function hourIn(timeZone: string | null, now = new Date()): number {
  if (timeZone) {
    try {
      return Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now))
    } catch { /* an unknown zone: the phone's hour */ }
  }
  return now.getHours()
}

/** A moment with its date and time ("2 Nov 2026, 13:05"), in the chosen time style and zone. */
export function formatDateTimeWith(at: Date, lang: string, d: Display): string {
  return new Intl.DateTimeFormat(dateLocale(lang, d), {
    dateStyle: 'medium', timeStyle: 'short',
    ...(d.timeFormat === 'auto' ? {} : { hourCycle: d.timeFormat === '12' ? 'h12' : 'h23' }),
    ...zone(d),
  }).format(at)
}
