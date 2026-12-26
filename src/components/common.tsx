import { cloneElement, isValidElement, useMemo, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Clock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatDay, formatMoney, shiftMonth, today } from '@/lib/calculations'
import { dateLocale } from '@/lib/display'
import type { Pending } from '@/lib/outbox'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import { knownCurrencies } from '@/lib/currencies'
import { currencyChoices } from '@/lib/fx'
import type { Category, CategoryType, Currency } from '@/types'

export function Money({ amount, currency, className }: { amount: number; currency: Currency; className?: string }) {
  const { lang } = usePrefs()
  // <bdi> isolates the amount from surrounding text without forcing a direction (Intl adds its own RTL marks).
  return <bdi className={cn('tabular-nums', className)}>{formatMoney(Number(amount), currency, lang)}</bdi>
}

/** A friendly date: "22 Oct" this year, "22 Oct 2025" otherwise (Arabic in ar); `year` always shows the year. */
export function Day({ date, year }: { date: string; year?: boolean }) {
  const { lang } = usePrefs()
  // with no "today" no date counts as this year's, so the year shows
  return <bdi className="tabular-nums">{formatDay(date, lang, year ? '' : today())}</bdi>
}

/** Grey shapes of a heading and a list where the page will be, so loading feels like the page arriving. */
export function Loading() {
  const { t } = usePrefs()
  const bar = 'rounded bg-foreground/10'
  return (
    <div role="status" className="flex flex-col gap-3 py-2 motion-safe:animate-pulse">
      <span className="sr-only">{t('common.loading')}</span>
      <div className={cn(bar, 'h-5 w-32')} />
      <div className="divide-y rounded-lg border bg-card">
        {['w-40', 'w-28', 'w-36', 'w-24'].map((w) => (
          <div key={w} className="flex items-center justify-between gap-4 p-4">
            <div className="flex flex-col gap-2">
              <div className={cn(bar, 'h-4', w)} />
              <div className={cn(bar, 'h-3 w-20')} />
            </div>
            <div className={cn(bar, 'h-4 w-16')} />
          </div>
        ))}
      </div>
    </div>
  )
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = usePrefs()
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
      <span>{message === 'RAQIB_OFFLINE' ? t('offline.notSaved') : message}</span>
      {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>{t('common.retry')}</Button>}
    </div>
  )
}

/** A small clock on a row changed offline ("Not sent yet"), or "Couldn't send" when the server refused it. */
export function PendingMark({ row }: { row: Pending }) {
  const { t } = usePrefs()
  if (!row.pending) return null
  if (row.failed) return <span className="shrink-0 text-xs text-destructive">{t('offline.cantSend')}</span>
  return (
    <span className="inline-flex shrink-0 text-muted-foreground" title={t('offline.notSent')}>
      <Clock className="size-3" aria-hidden />
      <span className="sr-only">{t('offline.notSent')}</span>
    </span>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{children}</div>
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-semibold">{title}</h1>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const { lang, t } = usePrefs()
  const label = new Intl.DateTimeFormat(dateLocale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00Z`))
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon" aria-label={t('common.prevMonth')} onClick={() => onChange(shiftMonth(month, -1))}>
        <ChevronLeft className="rtl:rotate-180" />
      </Button>
      <span className="min-w-32 text-center text-sm font-medium">{label}</span>
      <Button variant="ghost" size="icon" aria-label={t('common.nextMonth')} onClick={() => onChange(shiftMonth(month, 1))}>
        <ChevronRight className="rtl:rotate-180" />
      </Button>
    </div>
  )
}

export function Field({ label, htmlFor, children, className, hint, live }: {
  label: string; htmlFor: string; children: ReactNode; className?: string; hint?: string
  /** The hint comes and goes as the form changes: a polite live region, kept in the page so the change is read out. */
  live?: boolean
}) {
  // The hint is read out with the field: the single control inside gets aria-describedby pointing at it. (A custom
  // component as the child must pass the prop on to its input for this to reach it.)
  const hintId = hint ? `${htmlFor}-hint` : undefined
  const control = hintId && isValidElement<{ 'aria-describedby'?: string }>(children)
    ? cloneElement(children, { 'aria-describedby': hintId })
    : children
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {control}
      {(hint || live) && (
        <p id={hintId} aria-live={live ? 'polite' : undefined} className={cn('text-xs text-muted-foreground', !hint && 'sr-only')}>{hint}</p>
      )}
    </div>
  )
}

export function CurrencySelect({ id, name, defaultValue, onChange }: {
  id: string; name: string; defaultValue: Currency; onChange?: (currency: Currency) => void
}) {
  return (
    <NativeSelect id={id} name={name} defaultValue={defaultValue} className="w-full" onChange={onChange && ((e) => onChange(e.target.value as Currency))}>
      <CurrencyOptions current={defaultValue} />
    </NativeSelect>
  )
}

/** A currency menu's choices: the main four first, then every currency the live rates know, each with its name. The
 *  current one is always there, even if the rates don't know it. */
export function CurrencyOptions({ current }: { current?: Currency | null }) {
  const { lang } = usePrefs()
  const names = useMemo(() => new Intl.DisplayNames([lang], { type: 'currency' }), [lang])
  return currencyChoices(knownCurrencies(), current ? [current] : []).map((c) => (
    <NativeSelectOption key={c} value={c}>{`${c} · ${names.of(c) ?? c}`}</NativeSelectOption>
  ))
}

export function CategorySelect({ id, name, categories, type, defaultValue }: {
  id: string; name: string; categories: Category[]; type: CategoryType; defaultValue?: string | null
}) {
  const { t } = usePrefs()
  return (
    <NativeSelect id={id} name={name} defaultValue={defaultValue ?? ''} className="w-full">
      <NativeSelectOption value="">{t('common.none')}</NativeSelectOption>
      {categories.filter((c) => c.type === type).map((c) => (
        <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>
      ))}
    </NativeSelect>
  )
}

/** Read a FormData field as trimmed string or null. */
export const str = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? '').trim()
  return v === '' ? null : v
}
