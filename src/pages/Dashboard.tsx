import { Link } from 'react-router'
import { AlertTriangle } from 'lucide-react'
import { Day, ErrorBox, Loading, Money } from '@/components/common'
import { InstallBanner } from '@/components/InstallSection'
import { WalletIcon } from '@/components/wallets/WalletIcon'
import { BreakdownList } from '@/components/reports/parts'
import { Badge } from '@/components/ui/badge'
import { countText } from '@/i18n/count'
import {
  addMonths, clientBalances, currentMonth, dashboardRange, formatDay, formatMoney, formatMonth, gam3yaProgress, monthRange, pharmacyDue, safePerDay,
  summarize, today,
} from '@/lib/calculations'
import { carReminders, currentKm, firstReminder, reminderText } from '@/lib/carCare'
import { loadCarCare, type CarCare } from '@/lib/carData'
import { db, fetchAll, useBasics, useQuery } from '@/lib/data'
import { formatNumber } from '@/lib/fuel'
import { usePrefs } from '@/lib/prefs'
import { dateLocale, hourIn, numberLocale } from '@/lib/display'
import { nextBirthday } from '@/lib/family'
import { installmentMoves } from '@/lib/installments'
import { countedMoves, loanMoves, loanTotals, takeOffs } from '@/lib/loans'
import { goalProgress, setAside, spendableWallets } from '@/lib/piggy'
import { useProfile } from '@/lib/profile'
import { breakdown } from '@/lib/reports'
import { balanceFromDate, walletBalances } from '@/lib/wallets'
import { cn } from '@/lib/utils'
import type { Gam3ya, InstallmentPlan, Loan, LoanPayment, Person, PharmacyItem, Project, RecurringItem, Task, Transaction, Transfer } from '@/types'

export default function Dashboard() {
  const { t, lang, display } = usePrefs()
  const profile = useProfile()
  const basics = useBasics()
  const month = currentMonth()
  const now = today()
  const settings = basics.data?.settings
  const wallets = basics.data?.wallets ?? []
  const balanceFrom = settings ? balanceFromDate(settings.starting_balance_date, wallets) : null
  const data = useQuery(async () => {
    if (!settings || !balanceFrom) return { data: null, error: null }
    // Completed since the balance date (for balance) + this month + anything still outstanding. The request's dates
    // only change monthly (fetchUntil) so the copy saved for offline use matches every day; trimmed to `until` below.
    const { from, until, fetchUntil } = dashboardRange(month, now, balanceFrom)
    const [tx, open, rec, proj, tasks, shop, pharm, cl, gam, gamTx, trf, ln, lp, ppl, car, bills, inst] = await Promise.all([
      fetchAll(() => db().from('transactions').select('*').gte('date', from).lte('date', fetchUntil).eq('status', 'completed')),
      // All unreceived money, any date: "Still expected" covers installments beyond this month.
      fetchAll(() => db().from('transactions').select('*').in('status', ['planned', 'pending'])),
      db().from('recurring_items').select('*'),
      db().from('projects').select('id, client_id, status'),
      db().from('tasks').select('*').eq('completed', false).not('due_date', 'is', null).order('due_date'),
      // A GET (not a HEAD count) so the service worker can save it for offline use.
      db().from('shopping_items').select('id').eq('purchased', false),
      db().from('pharmacy_items').select('purchased, next_reminder').eq('purchased', false),
      db().from('clients').select('id, name'),
      db().from('gam3ya').select('*').eq('status', 'active'),
      // All of a gam3ya's rows (incl. months paid long ago) for progress; kept out of the money totals above.
      fetchAll(() => db().from('transactions').select('*').eq('source_type', 'gam3ya')),
      fetchAll(() => db().from('transfers').select('*').gte('date', from).lte('date', fetchUntil)),
      // Every loan and repayment: they move wallets (and the Loans card), never the income and expense totals.
      fetchAll(() => db().from('loans').select('*')),
      fetchAll(() => db().from('loan_payments').select('*')),
      db().from('people').select('id, name, birthday'),
      loadCarCare(),
      // Every home bill, however old: the estimate for a bill not in yet comes from them.
      fetchAll(() => db().from('transactions').select('*').eq('source_type', 'home_bill')),
      // installments' borrowed money put into a wallet moves it, like a loan
      fetchAll(() => db().from('installments').select('*')),
    ])
    const error = tx.error ?? open.error ?? rec.error ?? proj.error ?? tasks.error ?? shop.error ?? pharm.error ?? cl.error
      ?? gam.error ?? gamTx.error ?? trf.error ?? ln.error ?? lp.error ?? ppl.error ?? bills.error ?? inst.error
    if (error) return { data: null, error }
    return {
      data: {
        transactions: [...((tx.data ?? []) as Transaction[]).filter((t) => t.date <= until), ...(open.data ?? [])] as Transaction[],
        transfers: ((trf.data ?? []) as Transfer[]).filter((m) => m.date <= until),
        loans: (ln.data ?? []) as Loan[],
        loanPayments: (lp.data ?? []) as LoanPayment[],
        installments: (inst.data ?? []) as InstallmentPlan[],
        recurring: (rec.data ?? []) as RecurringItem[],
        homeBills: (bills.data ?? []) as Transaction[],
        projects: (proj.data ?? []) as Pick<Project, 'id' | 'client_id' | 'status'>[],
        clients: (cl.data ?? []) as { id: string; name: string }[],
        gam3ya: (gam.data ?? []) as Gam3ya[],
        gam3yaTx: (gamTx.data ?? []) as Transaction[],
        tasksDue: ((tasks.data ?? []) as Task[]).filter((k) => k.due_date! <= now),
        toBuy: (shop.data ?? []).length,
        pharmacyDue: ((pharm.data ?? []) as Pick<PharmacyItem, 'purchased' | 'next_reminder'>[]).filter((p) => pharmacyDue(p, now)).length,
        people: (ppl.data ?? []) as Pick<Person, 'id' | 'name' | 'birthday'>[],
        // the Car card is a bonus: if cars can't be read, the rest of the Dashboard still shows
        cars: car.error ? null : car.data,
      },
      error: null,
    }
  }, [balanceFrom])

  const error = basics.error ?? data.error
  if (error) return <ErrorBox message={error} onRetry={() => { basics.reload(); data.reload() }} />
  if (!basics.data || !data.data) return <Loading />

  const base = basics.data.settings.base_currency
  const { loans: loanRows, loanPayments } = data.data
  // With wallets, their total is the balance; with none, the starting-balance rule applies.
  const moves = [...loanMoves(loanRows, loanPayments), ...installmentMoves(data.data.installments)]
  // The moves go along too: a loan dated later this month still changes the month-end balance.
  const walletTotal = wallets.length > 0
    ? {
      ...walletBalances({
        wallets, transactions: data.data.transactions, transfers: data.data.transfers, base, rates: basics.data.rates, today: now, moves,
      }),
      moves: countedMoves(moves, wallets),
    }
    : undefined
  const fuelThisMonth = data.data.transactions
    .filter((t) => (t.source_type === 'fuel' || t.source_type === 'fuel_tips') && t.status === 'completed' && t.date.startsWith(month))
    .reduce((n, t) => n + Number(t.amount), 0)
  const s = summarize({
    month, today: now, settings: basics.data.settings, rates: basics.data.rates,
    transactions: data.data.transactions, recurring: data.data.recurring, projects: data.data.projects, wallets: walletTotal,
    homeBills: data.data.homeBills, takeOff: (r, dates) => takeOffs(r, dates, loanRows, loanPayments, now),
  })
  const { byClient } = clientBalances({
    projects: data.data.projects, transactions: data.data.transactions, base, rates: basics.data.rates, today: now,
  })
  const topClients = Object.entries(byClient)
    .filter(([, b]) => b.expected > 0)
    .sort(([, a], [, b]) => b.expected - a.expected)
    .slice(0, 3)
    .map(([id, b]) => ({ id, name: data.data!.clients.find((c) => c.id === id)?.name ?? '—', ...b }))
  const gam3yas = data.data.gam3ya
    .map((g) => ({ g, p: gam3yaProgress(g, data.data!.gam3yaTx, now) }))
    .sort((x, y) => (x.p.next?.date ?? '9999').localeCompare(y.p.next?.date ?? '9999'))
    .slice(0, 3)
  const monthLabel = new Intl.DateTimeFormat(dateLocale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${now}T00:00:00Z`))

  // Piggy goals are part of the balance; this line says how much of it is set aside in them.
  const aside = walletTotal ? setAside(wallets, walletTotal.byWallet) : 0
  const loans = loanTotals(data.data.loans, data.data.loanPayments, now)
  const { start, end } = monthRange(month)
  const spent = breakdown(data.data.transactions.filter((x) => x.date >= start && x.date <= end), 'expense',
    basics.data.categories, base, basics.data.rates, t('rep.other'))
  const red = (n: number) => (n < 0 ? 'text-destructive' : undefined)
  const hour = hourIn(display.timeZone)
  const greet = t(hour >= 5 && hour < 12 ? 'dashboard.morning' : hour >= 12 && hour < 17 ? 'dashboard.afternoon' : 'dashboard.evening')
  const firstName = profile.data?.full_name?.trim().split(/\s+/)[0]
  // "Good evening, Mona", or just "Good evening" with no name in the profile.
  const greeting = firstName ? greet.replace('{x}', firstName) : greet.replace(/[,،]\s*\{x\}/, '')
  const todayLabel = new Intl.DateTimeFormat(dateLocale(lang), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${now}T00:00:00Z`))
  const daysLeft = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${now}T00:00:00Z`)) / 864e5)
  const safe = safePerDay({ expectedEnd: s.expectedEndBalance, lateIncome: s.lateIncome, setAside: aside, today: now, monthEnd: end })
  const byWallet = walletTotal?.byWallet ?? {}
  const goals = wallets.filter((w) => w.kind === 'piggy' && !w.archived).slice(0, 3)
  const percent = new Intl.NumberFormat(numberLocale(lang), { style: 'percent' })
  const birthdays = data.data.people
    .flatMap((p) => (p.birthday ? [{ p, next: nextBirthday(p.birthday, now) }] : []))
    .filter((b) => b.next.days <= 30)
    .sort((a, b) => a.next.days - b.next.days)

  return (
    <div className="flex flex-col gap-6">
      <InstallBanner />
      {/* Phone: the greeting, then "Monday 2 November · 28 days left" on one line. Wider: the date on the far side. */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-0.5">
        <div>
          <h1 className="text-xl font-semibold">{greeting}</h1>
          <p className="hidden text-sm text-muted-foreground sm:block">{monthLabel}</p>
        </div>
        <p className="text-sm text-muted-foreground sm:text-end">
          <span className="font-medium text-foreground sm:block">{todayLabel}</span>
          <span className="sm:hidden"> · </span>
          {daysLeft > 0 ? countText(t('dashboard.daysLeft'), daysLeft, lang) : t('dashboard.lastDay')}
        </p>
      </div>

      {s.missingRates.length > 0 && (
        <Link to="/settings" className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-4 shrink-0" />
          {t('dashboard.missingRates').replace('{x}', s.missingRates.join(', '))}
        </Link>
      )}

      {/* "Am I OK this month?" first: the balance now and at month end; then the month's money in and out, and where it went. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section data-tour="totals" className="flex flex-col gap-3 lg:col-span-2">
          <div className="grid grid-cols-1 gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2">
            <div>
              <div className="text-xs text-muted-foreground">{t('dashboard.balance')}</div>
              <Money amount={s.balance} currency={base} className={cn('mt-1 block text-2xl font-semibold', red(s.balance))} />
              {aside > 0 && (
                <div className="mt-0.5 text-xs text-muted-foreground">{t('dashboard.setAside').replace('{x}', formatMoney(aside, base, lang))}</div>
              )}
            </div>
            <div>
              <div className="text-xs text-muted-foreground">{t('dashboard.expectedEnd')}</div>
              <Money amount={s.expectedEndBalance} currency={base} className={cn('mt-1 block text-2xl font-semibold', red(s.expectedEndBalance))} />
            </div>
            <dl className="flex flex-wrap gap-x-6 gap-y-1 border-t pt-3 text-sm sm:col-span-2">
              <div className="flex gap-1.5"><dt className="text-muted-foreground">{t('dashboard.toReceive')}</dt><dd><Money amount={s.toReceive} currency={base} /></dd></div>
              <div className="flex gap-1.5"><dt className="text-muted-foreground">{t('dashboard.toPay')}</dt><dd><Money amount={s.toPay} currency={base} /></dd></div>
            </dl>
            {s.homeEstimate > 0 && (
              <p className="-mt-2 text-xs text-muted-foreground sm:col-span-2">{t('dashboard.homeEstimate').replace('{x}', formatMoney(s.homeEstimate, base, lang))}</p>
            )}
            {/* After the bills still due, with this month's income but not late income or money kept in goals. */}
            <p className={cn('text-sm font-medium sm:col-span-2', safe === null && 'text-amber-700 dark:text-amber-400')}>
              {safe !== null ? t('dashboard.safe').replace('{x}', formatMoney(safe, base, lang)) : t('dashboard.safeNone')}
            </p>
          </div>
          <dl className="grid grid-cols-3 rounded-lg border bg-card text-sm">
            {([['dashboard.income', s.actualIncome], ['dashboard.expenses', s.actualExpenses], ['dashboard.net', s.net]] as const).map(([key, value], i) => (
              <div key={key} className={cn('min-w-0 px-2 py-3 sm:p-3', i > 0 && 'border-s')}>
                <dt className="text-xs text-muted-foreground">{t(key)}</dt>
                <dd><Money amount={value} currency={base} className={cn('block text-xs font-medium sm:text-sm', red(value))} /></dd>
              </div>
            ))}
          </dl>
        </section>
        <BreakdownList title={t('rep.whereWent')} data={{ ...spent, rows: spent.rows.slice(0, 5) }} kind="expense" base={base} empty={t('rep.noExpenses')}
          more={{ to: '/reports?tab=month', label: t('common.seeAll') }} />
      </div>

      {walletTotal && spendableWallets(wallets).length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium"><Link to="/money/wallets" className="hover:underline">{t('nav.wallets')}</Link></h2>
          {/* Every wallet's amount in view, to check against the real accounts. */}
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]">
            {spendableWallets(wallets).map((w) => (
              <li key={w.id}>
                <Link to={`/money/wallets/${w.id}`} className="flex flex-col gap-0.5 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted/50">
                  <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                    <WalletIcon kind={w.kind} className="size-4 shrink-0" />
                    <span className="truncate">{w.name}</span>
                  </span>
                  <Money amount={byWallet[w.id] ?? 0} currency={base} className={cn('font-medium', red(byWallet[w.id] ?? 0))} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section data-tour="upcoming" className="rounded-lg border bg-card p-4 lg:col-span-2">
          <h2 className="text-sm font-medium">{t('dashboard.upcoming')}</h2>
          {s.upcoming.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{t('dashboard.noUpcoming')}</p>
          ) : (
            <ul className="mt-2 divide-y">
              {s.upcoming.slice(0, 12).map((u) => (
                <li key={u.key} className="flex items-center gap-3 py-2 text-sm">
                  <span className={cn('min-w-16 shrink-0 whitespace-nowrap tabular-nums text-muted-foreground sm:min-w-24', u.overdue && 'font-medium text-destructive')}><Day date={u.date} /></span>
                  {/* on a phone "Overdue" goes under the name, so the name keeps its room */}
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:gap-3">
                    <span className="line-clamp-2 w-full min-w-0 break-words sm:w-auto sm:flex-1">{u.name}</span>
                    {u.overdue && <Badge variant="destructive">{t('dashboard.overdue')}</Badge>}
                  </span>
                  <Money amount={u.type === 'income' ? u.amount : -u.amount} currency={u.currency}
                    className={u.type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <div data-tour="side" className="flex flex-col gap-4">
        <TodoCard tasks={data.data.tasksDue} toBuy={data.data.toBuy} pharmacy={data.data.pharmacyDue} now={now} />
        {data.data.cars && data.data.cars.cars.length > 0 && <CarCard fuel={fuelThisMonth} care={data.data.cars} now={now} />}

        {birthdays.length > 0 && (
          <section className="rounded-lg border bg-card p-4">
            <h2 className="text-sm font-medium">{t('dashboard.birthdays')}</h2>
            <ul className="mt-2 flex flex-col gap-1.5 text-sm">
              {birthdays.map(({ p, next }) => (
                <li key={p.id}>
                  <Link to={`/family/${p.id}`} className="flex justify-between gap-3 hover:underline">
                    <span className="truncate">{p.name}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {next.days === 0 ? t('family.birthdayToday') : next.days === 1 ? t('family.birthdayTomorrow') : <Day date={next.date} />}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-lg border bg-card p-4">
          <h2 className="text-sm font-medium">{t('dashboard.work')}</h2>
          <dl className="mt-2 flex flex-col gap-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-muted-foreground">{t('dashboard.activeProjects')}</dt><dd className="tabular-nums">{s.activeProjects}</dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">{t('dashboard.pendingPayments')}</dt><dd><Money amount={s.pendingPayments} currency={base} /></dd></div>
            {s.overduePayments > 0 && (
              <div className="flex justify-between text-destructive"><dt>{t('dashboard.overdueProjects')}</dt><dd className="tabular-nums">{s.overduePayments}</dd></div>
            )}
            {topClients.length > 0 && (
              <div className="mt-1 flex flex-col gap-1 border-t pt-1.5">
                <dt className="text-xs text-muted-foreground">{t('dashboard.topClients')}</dt>
                {topClients.map((c) => (
                  <dd key={c.id}>
                    <Link to={`/work/clients/${c.id}`} className="flex justify-between gap-3 hover:underline">
                      <span className={cn('truncate', c.overdue > 0 && 'text-destructive')}>{c.name}</span>
                      <Money amount={c.expected} currency={base} />
                    </Link>
                  </dd>
                ))}
              </div>
            )}
          </dl>
        </section>

        {(loans.owedToMe > 0 || loans.iOwe > 0) && (
          <section className="rounded-lg border bg-card p-4">
            <h2 className="text-sm font-medium">{t('nav.loans')}</h2>
            <Link to="/money/loans" className="mt-2 flex flex-col gap-1.5 text-sm hover:underline">
              <span className="flex justify-between gap-3">{t('loans.owedToMe')}<Money amount={loans.owedToMe} currency={base} /></span>
              <span className="flex justify-between gap-3">{t('loans.iOwe')}<Money amount={loans.iOwe} currency={base} /></span>
              {loans.late > 0 && <span className="text-destructive">{countText(t('dashboard.loansLate'), loans.late, lang)}</span>}
            </Link>
          </section>
        )}

        {goals.length > 0 && (
          <section className="rounded-lg border bg-card p-4">
            <h2 className="text-sm font-medium">{t('nav.piggy')}</h2>
            <ul className="mt-2 flex flex-col gap-3 text-sm">
              {goals.map((g) => {
                const saved = byWallet[g.id] ?? 0
                const target = Number(g.target_amount ?? 0)
                const { pct } = goalProgress(saved, target)
                return (
                  <li key={g.id}>
                    <Link to="/money/piggy" className="flex flex-col gap-1 hover:underline">
                      <span className="flex justify-between gap-3">
                        <span className="truncate">{g.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">{percent.format(pct / 100)}</span>
                      </span>
                      <span className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                      </span>
                      <span className="text-xs text-muted-foreground">
                        <Money amount={saved} currency={base} /> {t('piggy.of')} <Money amount={target} currency={base} />
                      </span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {gam3yas.length > 0 && (
          <section className="rounded-lg border bg-card p-4">
            <h2 className="text-sm font-medium">{t('nav.gam3ya')}</h2>
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {gam3yas.map(({ g, p }) => (
                <li key={g.id}>
                  <Link to="/money/gam3ya" className="flex flex-col gap-0.5 hover:underline">
                    <span className="flex justify-between gap-3">
                      <span className="truncate">{g.name}</span>
                      <bdi dir="ltr" className="tabular-nums text-muted-foreground">{p.paid}/{p.total}</bdi>
                    </span>
                    <span className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
                      <span className={cn(p.overdue && 'text-destructive')}>
                        {p.next
                          ? <>{t('gam.next')} <Day date={p.next.date} /> · <Money amount={p.next.amount} currency={p.next.currency} /></>
                          : t('gam.allPaid')}
                      </span>
                      <span>
                        {p.received
                          ? t('gam.received')
                          : <>{formatMonth(addMonths(g.start_date, g.receiving_month - 1), lang)} · <Money amount={g.expected_payout} currency={g.currency} /></>}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-lg border bg-card p-4">
          <h2 className="text-sm font-medium">{t('dashboard.recurring')}</h2>
          <dl className="mt-2 flex flex-col gap-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-muted-foreground">{t('dashboard.personal')}</dt><dd><Money amount={s.recurringPersonal} currency={base} /></dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">{t('dashboard.work')}</dt><dd><Money amount={s.recurringWork} currency={base} /></dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">{t('dashboard.home')}</dt><dd><Money amount={s.recurringHome} currency={base} /></dd></div>
            <div className="flex justify-between border-t pt-1.5 font-medium"><dt>{t('common.total')}</dt><dd><Money amount={s.recurringPersonal + s.recurringWork + s.recurringHome} currency={base} /></dd></div>
          </dl>
        </section>
        </div>
      </div>
    </div>
  )
}

/** This month's fuel and tips (from the fill-ups' expense lines), linking to the car page. */
function CarCard({ fuel, care, now }: { fuel: number; care: CarCare; now: string }) {
  const { t, lang } = usePrefs()
  // the most urgent car reminder across all cars (papers or service)
  const first = firstReminder(care.cars.flatMap((c) => carReminders(c, currentKm(c.id, care.fills, care.costs), now)))
  const car = first && care.cars.find((c) => c.id === first.car_id)
  return (
    <Link to="/life/car" className="rounded-lg border bg-card p-4 hover:bg-muted/50">
      <h2 className="text-sm font-medium">{t('nav.car')}</h2>
      <div className="mt-2 flex justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{t('dashboard.fuelThisMonth')}</span>
        <Money amount={fuel} currency="EGP" />
      </div>
      {first && car && (
        <p className={cn('mt-1.5 text-sm', first.state === 'due' && 'font-medium text-destructive')}>
          {car.name}: {reminderText(first, t, (x) => formatDay(x, lang, now), (n) => formatNumber(n, lang, 0))}
        </p>
      )}
    </Link>
  )
}

function TodoCard({ tasks, toBuy, pharmacy, now }: { tasks: Task[]; toBuy: number; pharmacy: number; now: string }) {
  const { t } = usePrefs()
  const empty = tasks.length === 0 && toBuy === 0 && pharmacy === 0
  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="text-sm font-medium">{t('dashboard.todo')}</h2>
      {empty ? (
        <p className="mt-2 text-sm text-muted-foreground">{t('dashboard.allClear')}</p>
      ) : (
        <div className="mt-2 flex flex-col gap-1.5 text-sm">
          {tasks.slice(0, 5).map((task) => (
            <Link key={task.id} to="/life/tasks" className="flex justify-between gap-3 hover:underline">
              <span className="truncate">{task.title}</span>
              <span className={cn('shrink-0 tabular-nums', task.due_date! < now ? 'text-destructive' : 'text-muted-foreground')}>
                {task.due_date! < now ? t('dashboard.overdue') : t('task.today')}
              </span>
            </Link>
          ))}
          {tasks.length > 5 && (
            <Link to="/life/tasks" className="text-muted-foreground hover:underline">+{tasks.length - 5} {t('dashboard.tasksDue')}</Link>
          )}
          {toBuy > 0 && (
            <Link to="/life/shopping" className="flex justify-between border-t pt-1.5 hover:underline">
              <span className="text-muted-foreground">{t('dashboard.toBuy')}</span><span className="tabular-nums">{toBuy}</span>
            </Link>
          )}
          {pharmacy > 0 && (
            <Link to="/life/pharmacy" className="flex justify-between hover:underline">
              <span className="text-muted-foreground">{t('dashboard.pharmacyDue')}</span><span className="tabular-nums text-destructive">{pharmacy}</span>
            </Link>
          )}
        </div>
      )}
    </section>
  )
}
