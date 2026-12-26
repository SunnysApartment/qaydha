import { useMemo, useState, type FormEvent } from 'react'
import { LogOut, Pencil, Plus, Trash2 } from 'lucide-react'
import { useNavigate } from 'react-router'
import { CurrencySelect, ErrorBox, Field, Loading, str } from '@/components/common'
import { AppVersion } from '@/components/AppVersion'
import { BackupSection } from '@/components/BackupSection'
import { InstallSection } from '@/components/InstallSection'
import { useOnboarding } from '@/components/tour/Onboarding'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { countText } from '@/i18n/count'
import { signOut } from '@/lib/auth'
import { BELL_SOUND, playChime } from '@/lib/chime'
import { db, notifyDataChanged, run, useBasics } from '@/lib/data'
import { PERSON_COLORS } from '@/lib/family'
import { usePeople } from '@/lib/people'
import { display, formatDateTimeWith, formatDayWith, formatMoneyWith, formatTimeWith, numberLocale, type Display } from '@/lib/display'
import { clearSavedData } from '@/lib/pwa'
import { usePrefs, type Lang, type Theme } from '@/lib/prefs'
import { navGroups } from '@/routes'
import { combinedRates } from '@/lib/fx'
import { supabase } from '@/lib/supabase'
import { startSaveAll, useOnline, useSaveAll } from '@/lib/saveOffline'
import { useOutbox } from '@/lib/sync'
import { cn } from '@/lib/utils'
import { CURRENCIES, type Category, type Currency, type Person, type PersonColor } from '@/types'

export default function Settings() {
  const { t, lang, theme, setTheme, notifyInApp, setNotifyInApp } = usePrefs()
  // kept on this phone, not the account: a sound suits one phone and not another
  const [bellSound, setBellSound] = useState(() => {
    try {
      return localStorage.getItem(BELL_SOUND) !== 'off'
    } catch {
      return true
    }
  })

  const themes: Theme[] = ['light', 'dark', 'system']
  const unsent = useOutbox().length
  const { showNews } = useOnboarding()
  const logOut = () => {
    if (unsent > 0 && !confirm(countText(t('auth.unsent'), unsent, lang))) return
    void signOut()
  }

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <h1 className="text-xl font-semibold">{t('nav.settings')}</h1>

      <GeneralSettings />
      <section data-tour="appearance" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <h2 className="text-sm font-medium">{t('settings.appearance')}</h2>
        <div className="flex items-center justify-between gap-4">
          <span className="text-sm">{t('settings.theme')}</span>
          <div className="flex gap-1">
            {themes.map((th) => (
              <Button key={th} size="sm" variant={theme === th ? 'default' : 'outline'} onClick={() => setTheme(th)}>
                {t(th === 'light' ? 'settings.light' : th === 'dark' ? 'settings.dark' : 'settings.system')}
              </Button>
            ))}
          </div>
        </div>
      </section>
      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <h2 className="text-sm font-medium">{t('settings.notifications')}</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={notifyInApp} onChange={(e) => setNotifyInApp(e.target.checked)} className="size-4 accent-primary" />
          {t('settings.notifyInApp')}
        </label>
        <label className={cn('flex items-center gap-2 text-sm', !notifyInApp && 'text-muted-foreground')}>
          <input type="checkbox" checked={bellSound} disabled={!notifyInApp} className="size-4 accent-primary"
            onChange={(e) => {
              setBellSound(e.target.checked)
              try {
                localStorage.setItem(BELL_SOUND, e.target.checked ? 'on' : 'off')
              } catch { /* blocked storage: stays as it was next time */ }
              if (e.target.checked) playChime() // so you hear what it sounds like
            }} />
          {t('settings.bellSound')}
        </label>
      </section>

      <InstallSection />

      {supabase && <OfflineSaveSection />}
      {supabase && <MoneySettings />}
      {supabase && <FamilySettings />}
      {supabase && <PrivacySection />}
      {supabase && <BackupSection />}

      {supabase && (
        <Button variant="outline" className="h-11 self-center rounded-full border-destructive/40 bg-card px-8 text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive/40" onClick={logOut}>
          <LogOut className="rtl:-scale-x-100" />{t('auth.signOut')}
        </Button>
      )}
      <div className="flex flex-col items-center">
        <AppVersion className="text-muted-foreground" />
        <Button variant="link" size="sm" onClick={showNews}>{t('news.title')}</Button>
      </div>
    </div>
  )
}

/** Opens every page once so each one is saved on this phone; the overlay shows the progress. */
function OfflineSaveSection() {
  const { t } = usePrefs()
  const navigate = useNavigate()
  const online = useOnline()
  const walk = useSaveAll()
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div>
        <h2 className="text-sm font-medium">{t('offline.saveTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('offline.saveHint')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button className="self-start" disabled={!online || walk.running} onClick={() => startSaveAll(navigate, t)}>
          {t('offline.saveAll')}
        </Button>
        {!online && <span className="text-sm text-muted-foreground">{t('offline.needsInternet')}</span>}
        {walk.result && (
          <span role="status" className={cn('text-sm', walk.result === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive')}>
            {t(walk.result === 'ok' ? 'offline.savedAll' : 'offline.saveFailed')}
          </span>
        )}
      </div>
    </section>
  )
}

function MoneySettings() {
  const { t } = usePrefs()
  const basics = useBasics()
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<Category | null>(null)

  if (basics.error) return <ErrorBox message={basics.error} onRetry={basics.reload} />
  if (!basics.data) return <Loading />
  const { settings, ownRates, live, liveUpdated, categories, wallets } = basics.data
  // The main four, and any other currency with a rate of your own.
  const others = [...new Set([...CURRENCIES, ...Object.keys(ownRates)])].filter((c) => c !== settings.base_currency)
  const liveOf = (c: Currency) => combinedRates({ base: settings.base_currency, own: {}, live, auto: true }).rates[c]
  // Once a wallet exists the balance comes from the wallets, so the starting balance is not saved from here.
  const hasWallets = wallets.length > 0

  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    setMsg(null)
    try {
      await fn()
      setMsg(t('common.saved'))
      basics.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const saveMoney = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const base = f.get('base_currency') as Currency
    act(async () => {
      await run(db().from('settings').update({
        base_currency: base,
        auto_rates: f.get('auto_rates') === 'on',
        // Left out once wallets exist: the fields are hidden then, and FormData would save them as 0 and "null".
        ...(hasWallets ? {} : {
          starting_balance: Number(f.get('starting_balance')),
          starting_balance_date: String(f.get('starting_balance_date')),
        }),
      }).eq('user_id', settings.user_id))
      // Rates are relative to the base: a new base invalidates all of them.
      if (base !== settings.base_currency) {
        await run(db().from('exchange_rates').delete().eq('user_id', settings.user_id))
        return
      }
      const entered = others.map((c) => ({ currency: c, rate: Number(f.get(`rate_${c}`)) }))
      const rows = entered.filter((r) => r.rate > 0)
      const cleared = entered.filter((r) => !(r.rate > 0)).map((r) => r.currency)
      if (rows.length) await run(db().from('exchange_rates').upsert(rows, { onConflict: 'user_id,currency' }))
      if (cleared.length) await run(db().from('exchange_rates').delete().in('currency', cleared))
    })
  }

  const addCategory = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    const name = String(f.get('name')).trim()
    if (!name) return
    act(async () => {
      await run(db().from('categories').insert({ name, type: f.get('type'), sort_order: 50 }))
      form.reset()
    })
  }

  const removeCategory = (id: string) => {
    if (!confirm(t('common.confirmDelete'))) return
    act(() => run(db().from('categories').delete().eq('id', id)))
  }

  return (
    <>
      <form data-tour="money-settings" onSubmit={saveMoney} className="flex flex-col gap-4 rounded-lg border bg-card p-4">
        <h2 className="text-sm font-medium">{t('settings.money')}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label={t('settings.baseCurrency')} htmlFor="base_currency">
            <CurrencySelect id="base_currency" name="base_currency" defaultValue={settings.base_currency} />
          </Field>
          {!hasWallets && (
            <>
              <Field label={t('settings.startingBalance')} htmlFor="starting_balance">
                <Input id="starting_balance" name="starting_balance" type="number" step="0.01" inputMode="decimal" required defaultValue={settings.starting_balance} />
              </Field>
              <Field label={t('settings.startingBalanceDate')} htmlFor="starting_balance_date">
                <Input id="starting_balance_date" name="starting_balance_date" type="date" required defaultValue={settings.starting_balance_date} />
              </Field>
            </>
          )}
        </div>
        {hasWallets && <p className="text-sm text-muted-foreground">{t('settings.balanceFromWallets')}</p>}

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t('settings.rates')}</h3>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="auto_rates" defaultChecked={settings.auto_rates !== false} className="size-4 accent-primary" />
            {t('settings.autoRates')}
          </label>
          <LiveRatesLine updated={liveUpdated} onRefreshed={basics.reload} />
          <h3 className="mt-2 text-sm font-medium">{t('settings.ownRates')}</h3>
          <p className="text-xs text-muted-foreground">{t('settings.ownRatesHint')}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {others.map((c) => {
              const lv = liveOf(c)
              // Only your own rate goes in the box (saving puts back what is in it); the live one is the hint.
              return (
                <Field key={c} label={`1 ${c} = ${settings.base_currency}`} htmlFor={`rate_${c}`}>
                  <Input id={`rate_${c}`} name={`rate_${c}`} type="number" step="0.000001" min="0" inputMode="decimal"
                    defaultValue={ownRates[c] ?? ''} placeholder={lv ? String(Number(lv.toFixed(4))) : ''} />
                </Field>
              )
            })}
          </div>
          {Object.keys(ownRates).length > 0 && (
            <Button type="button" variant="outline" size="sm" className="self-start"
              onClick={() => confirm(t('settings.useLiveConfirm')) && act(() => run(db().from('exchange_rates').delete().eq('user_id', settings.user_id)))}>
              {t('settings.useLive')}
            </Button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit">{t('common.save')}</Button>
          {msg && <span className="text-sm text-muted-foreground" role="status">{msg}</span>}
        </div>
      </form>

      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <h2 className="text-sm font-medium">{t('settings.categories')}</h2>
        {(['expense', 'income'] as const).map((type) => (
          <div key={type} className="flex flex-col gap-1">
            <div className="text-xs text-muted-foreground">{t(`cat.${type}`)}</div>
            <div className="flex flex-wrap gap-1.5">
              {categories.filter((c) => c.type === type).map((c) => (
                <span key={c.id} className="inline-flex items-center gap-1 rounded-md border py-0.5 ps-2 pe-0.5 text-sm">
                  {c.name}
                  <Button variant="ghost" size="icon-xs" aria-label={`${t('common.edit')} ${c.name}`} onClick={() => setRenaming(c)}>
                    <Pencil />
                  </Button>
                  <Button variant="ghost" size="icon-xs" aria-label={`${t('common.delete')} ${c.name}`} onClick={() => removeCategory(c.id)}>
                    <Trash2 />
                  </Button>
                </span>
              ))}
            </div>
          </div>
        ))}
        <form onSubmit={addCategory} className="flex gap-2">
          <Input name="name" placeholder={t('settings.addCategory')} aria-label={t('settings.addCategory')} required />
          <NativeSelect name="type" defaultValue="expense" aria-label={t('rec.kind')} className="shrink-0">
            <NativeSelectOption value="expense">{t('cat.expense')}</NativeSelectOption>
            <NativeSelectOption value="income">{t('cat.income')}</NativeSelectOption>
          </NativeSelect>
          <Button type="submit" variant="outline">{t('common.save')}</Button>
        </form>
      </section>

      {error && <ErrorBox message={error} />}
      {renaming && (
        <RenameCategory category={renaming} onClose={() => setRenaming(null)} onSaved={() => { setRenaming(null); notifyDataChanged() }} />
      )}
    </>
  )
}

/** A new name for a category: everything filed under it, old and new, shows it. The app keeps its own name for it (types.ts). */
function RenameCategory({ category, onClose, onSaved }: { category: Category; onClose: () => void; onSaved: () => void }) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const name = String(new FormData(e.currentTarget).get('name')).trim()
    if (!name) return
    setSaving(true)
    try {
      await run(db().rpc('rename_category', { cat_id: category.id, new_name: name }))
      onSaved()
    } catch (err) {
      const message = (err as Error).message
      setError(message.includes('a category with this name already exists') ? t('settings.categoryTaken') : message)
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>{t('settings.renameCategory')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label={t('common.name')} htmlFor="category-name" hint={t('settings.renameHint')}>
            <Input id="category-name" name="name" required autoFocus maxLength={60} defaultValue={category.name} />
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Family: add, edit or remove people (Home is always there, and isn't one). Sizes, notes and their pages are on each person's page. */
function FamilySettings() {
  const { t } = usePrefs()
  const { people: everyone, error: loadError, loading, reload } = usePeople()
  const people = everyone.filter((p) => !p.is_home)
  const [editing, setEditing] = useState<Person | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const remove = async (p: Person) => {
    if (!confirm(t('family.confirmRemove').replace('{name}', p.name))) return
    setError(null)
    try {
      await run(db().from('people').delete().eq('id', p.id))
      notifyDataChanged() // the menu and this list reload
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 className="text-sm font-medium">{t('family.title')}</h2>
      {loadError && <ErrorBox message={loadError} onRetry={reload} />}
      {!loading && !loadError && people.length === 0 && <p className="text-sm text-muted-foreground">{t('family.empty')}</p>}
      <ul className="flex flex-col gap-1">
        {people.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-sm">
            <span aria-hidden className="text-lg">{p.emoji}</span>
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(p)}><Pencil /></Button>
            <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={() => remove(p)}><Trash2 /></Button>
          </li>
        ))}
      </ul>
      <Button variant="outline" className="self-start" onClick={() => setEditing('new')}><Plus />{t('family.add')}</Button>
      {error && <ErrorBox message={error} />}
      {editing && (
        <PersonForm
          person={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); notifyDataChanged() }}
        />
      )}
    </section>
  )
}

function PersonForm({ person, onClose, onSaved }: {
  person: Person | null
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const payload = {
      name: String(f.get('name')).trim(),
      emoji: str(f, 'emoji') ?? '🎀',
      color: f.get('color') as PersonColor,
      birthday: str(f, 'birthday'),
    }
    setSaving(true)
    try {
      await run(person
        ? db().from('people').update(payload).eq('id', person.id)
        : db().from('people').insert(payload))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{person ? t('family.edit') : t('family.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.name')} htmlFor="person-name" className="col-span-2">
            <Input id="person-name" name="name" required autoFocus defaultValue={person?.name} />
          </Field>
          <Field label={t('family.emoji')} htmlFor="person-emoji">
            <Input id="person-emoji" name="emoji" maxLength={16} defaultValue={person?.emoji ?? '🎀'} />
          </Field>
          <Field label={t('family.color')} htmlFor="person-color">
            <NativeSelect id="person-color" name="color" defaultValue={person?.color ?? 'rose'} className="w-full">
              {PERSON_COLORS.map((c) => <NativeSelectOption key={c} value={c}>{t(`family.color.${c}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('family.birthday')} htmlFor="person-birthday" className="col-span-2">
            <Input id="person-birthday" name="birthday" type="date" defaultValue={person?.birthday ?? ''} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const LANGS: { value: Lang; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'العربية' },
]
const SAMPLE_DAY = '2026-10-22'
const SAMPLE_TIME = new Date(2026, 9, 22, 13, 5)

/** Language, time zone, date/time/number styles and the first page: saved with the account (components/PrefsSync). */
function GeneralSettings() {
  const { t, lang, setLang, display, setDisplay, landing, setLanding } = usePrefs()
  const phoneZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const zones = useMemo(() => Intl.supportedValuesOf('timeZone'), [])
  // Each choice shows how it looks, in the current language and other choices.
  const as = (over: Partial<Display>): Display => ({ ...display, ...over })
  const day = (f: Display['dateFormat']) => formatDayWith(SAMPLE_DAY, lang, '2000-01-01', as({ dateFormat: f }))
  const time = (f: Display['timeFormat']) => formatTimeWith(SAMPLE_TIME, lang, as({ timeFormat: f, timeZone: null }))
  const number = (over: Partial<Display>) => new Intl.NumberFormat(numberLocale(lang, as(over)), { minimumFractionDigits: 2 }).format(1234.56)
  const money = (f: Display['currencyDisplay']) => formatMoneyWith(1234.5, 'EGP', lang, as({ currencyDisplay: f }))
  const pages = navGroups.flatMap((g) => g.items)
  const select = 'w-full'

  return (
    <section data-tour="general" className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <div>
        <h2 className="text-sm font-medium">{t('settings.general')}</h2>
        <p className="text-xs text-muted-foreground">{t('settings.syncedNote')}</p>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">{t('settings.language')}</span>
        <div className="flex gap-1">
          {LANGS.map((l) => (
            <Button key={l.value} size="sm" variant={lang === l.value ? 'default' : 'outline'} onClick={() => setLang(l.value)}>
              {l.label}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('settings.timeZone')} htmlFor="time_zone">
          <NativeSelect id="time_zone" className={select} value={display.timeZone ?? ''} onChange={(e) => setDisplay({ timeZone: e.target.value || null })}>
            <NativeSelectOption value="">{t('settings.phoneZone').replace('{x}', phoneZone)}</NativeSelectOption>
            {zones.map((z) => <NativeSelectOption key={z} value={z}>{z.replaceAll('_', ' ')}</NativeSelectOption>)}
          </NativeSelect>
        </Field>
        <Field label={t('settings.dateFormat')} htmlFor="date_format">
          <NativeSelect id="date_format" className={select} value={display.dateFormat}
            onChange={(e) => setDisplay({ dateFormat: e.target.value as Display['dateFormat'] })}>
            {(['short', 'dmy', 'ymd'] as const).map((f) => <NativeSelectOption key={f} value={f}>{day(f)}</NativeSelectOption>)}
          </NativeSelect>
        </Field>
        <Field label={t('settings.timeFormat')} htmlFor="time_format">
          <NativeSelect id="time_format" className={select} value={display.timeFormat}
            onChange={(e) => setDisplay({ timeFormat: e.target.value as Display['timeFormat'] })}>
            <NativeSelectOption value="auto">{`${t('settings.byLanguage')} (${time('auto')})`}</NativeSelectOption>
            <NativeSelectOption value="12">{t('settings.hours12').replace('{x}', time('12'))}</NativeSelectOption>
            <NativeSelectOption value="24">{t('settings.hours24').replace('{x}', time('24'))}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label={t('settings.numbers')} htmlFor="number_format">
          <NativeSelect id="number_format" className={select} value={display.numberFormat}
            onChange={(e) => setDisplay({ numberFormat: e.target.value as Display['numberFormat'] })}>
            {(['comma', 'dot', 'space'] as const).map((f) => (
              <NativeSelectOption key={f} value={f}>{number({ numberFormat: f, digits: 'latin' })}</NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t('settings.digits')} htmlFor="digits">
          <NativeSelect id="digits" className={select} value={display.digits} onChange={(e) => setDisplay({ digits: e.target.value as Display['digits'] })}>
            <NativeSelectOption value="auto">{`${t('settings.byLanguage')} (${number({ digits: 'auto' })})`}</NativeSelectOption>
            <NativeSelectOption value="latin">123</NativeSelectOption>
            <NativeSelectOption value="arabic">١٢٣</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label={t('settings.moneyShown')} htmlFor="currency_display">
          <NativeSelect id="currency_display" className={select} value={display.currencyDisplay}
            onChange={(e) => setDisplay({ currencyDisplay: e.target.value as Display['currencyDisplay'] })}>
            <NativeSelectOption value="auto">{`${t('settings.byLanguage')} (${money('auto')})`}</NativeSelectOption>
            <NativeSelectOption value="code">{money('code')}</NativeSelectOption>
            <NativeSelectOption value="symbol">{money('symbol')}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field label={t('settings.firstPage')} htmlFor="landing">
          <NativeSelect id="landing" className={select} value={landing} onChange={(e) => setLanding(e.target.value)}>
            {pages.map((p) => <NativeSelectOption key={p.path} value={p.path}>{t(p.label)}</NativeSelectOption>)}
          </NativeSelect>
        </Field>
      </div>
    </section>
  )
}

/** Clear this phone's saved copy; deleting the account lives on the Profile page. */
function PrivacySection() {
  const { t } = usePrefs()
  const navigate = useNavigate()
  const [cleared, setCleared] = useState(false)
  return (
    <section data-tour="privacy" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 className="text-sm font-medium">{t('settings.privacy')}</h2>
      <div className="flex flex-col gap-1">
        <Button variant="outline" className="self-start" onClick={() => void clearSavedData().then(() => setCleared(true))}>
          {t('settings.clearPhone')}
        </Button>
        <p className="text-xs text-muted-foreground">{cleared ? t('settings.cleared') : t('settings.clearPhoneHint')}</p>
      </div>
      <Button variant="ghost" className="self-start text-destructive" onClick={() => navigate('/profile')}>{t('profile.delete')}</Button>
    </section>
  )
}

/** When the live rates were last fetched, and "Refresh now" (the database fetches at most once an hour). */
function LiveRatesLine({ updated, onRefreshed }: { updated: string | null; onRefreshed: () => void }) {
  const { t, lang } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const refresh = async () => {
    setBusy(true)
    setNote(null)
    try {
      const r = await run(db().rpc('refresh_fx_rates')) as { ok: boolean; skipped?: boolean } | null
      setNote(t(!r?.ok ? 'settings.refreshFailed' : r.skipped ? 'settings.refreshSkipped' : 'settings.refreshed'))
      onRefreshed()
    } catch (e) {
      setNote((e as Error).message)
    }
    setBusy(false)
  }
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <span>{updated ? t('settings.liveUpdated').replace('{x}', formatDateTimeWith(new Date(updated), lang, display())) : t('settings.liveNone')}</span>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>{t('settings.refreshRates')}</Button>
      </div>
      {note && <span role="status">{note}</span>}
      {/* the free rates service asks for this credit */}
      <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">Rates By Exchange Rate API</a>
    </div>
  )
}
