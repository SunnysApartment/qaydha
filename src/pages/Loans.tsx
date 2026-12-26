import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { ChevronDown, MoreHorizontal, Plus } from 'lucide-react'
import { Day, Empty, ErrorBox, Loading, Money, PageHeader } from '@/components/common'
import { LoanDialog } from '@/components/loans/LoanDialog'
import { PersonPaymentDialog } from '@/components/loans/PersonPaymentDialog'
import { RepaymentDialog } from '@/components/loans/RepaymentDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { today } from '@/lib/calculations'
import { db, fetchAll, run, useBasics, useQuery } from '@/lib/data'
import { byPerson, loanHistory, loanStatus, type PersonGroup } from '@/lib/loans'
import { usePrefs } from '@/lib/prefs'
import { withParam } from '@/lib/urlView'
import { cn } from '@/lib/utils'
import { useWalletLedger } from '@/lib/walletData'
import type { Currency, Loan, LoanPayment } from '@/types'

/** "أدفع الـ عليك": money you lent (people owe you) and money you borrowed (you owe), paid back in parts. Each person
 *  opens to one history of their loans and repayments, oldest first; each loan's actions sit in its ⋯ menu. */
export default function Loans() {
  const { t } = usePrefs()
  const [params, setParams] = useSearchParams()
  const basics = useBasics()
  const ledger = useWalletLedger()
  // the bills money you borrowed paid for (Mark paid, "Paid with a loan"). A failure only hides them.
  const paidWith = useQuery(() => fetchAll(() => db().from('transactions').select('loan_id, description')
    .not('loan_id', 'is', null).order('date')), [])
  const [editing, setEditing] = useState<Loan | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [repaying, setRepaying] = useState<{ loan: Loan; payment: LoanPayment | null } | null>(null)
  const [preset, setPreset] = useState<{ person: string; direction: Loan['direction'] } | null>(null)
  const [payingPerson, setPayingPerson] = useState<PersonGroup | null>(null)
  const [openGroups, setOpenGroups] = useState<string[]>([])
  const [showPaid, setShowPaid] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadError = basics.error ?? ledger.error
  if (loadError) return <ErrorBox message={loadError} onRetry={() => { basics.reload(); ledger.reload() }} />
  const b = basics.data
  const L = ledger.data
  if (!b || !L) return <Loading />

  const base = b.settings.base_currency
  const now = today()
  const { loanPayments: payments } = L
  // salary advances live on their salary (Income, Recurring), not here
  const loans = L.loans.filter((l) => !l.recurring_item_id)
  const status = (l: Loan) => loanStatus(l, payments, now)
  const paidFor = (l: Loan) => [...new Set(((paidWith.data ?? []) as { loan_id: string; description: string | null }[])
    .filter((x) => x.loan_id === l.id && x.description).map((x) => x.description))].join(', ')
  const groups = byPerson(loans, payments, now)
  const closed = loans.filter((l) => status(l).closed).sort((x, y) => y.date.localeCompare(x.date) || x.id.localeCompare(y.id))
  const names = [...new Set(loans.map((l) => l.person.trim()))].sort()

  const close = () => {
    setEditing(null)
    setPreset(null)
    if (params.get('new')) setParams((p) => withParam(p, 'new', '', ''), { replace: true })
  }
  const saved = () => {
    close()
    setRepaying(null)
    ledger.reload()
  }
  const act = async (send: () => Parameters<typeof run>[0]) => {
    setError(null)
    try {
      await run(send())
      ledger.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const forgive = (l: Loan) => {
    if (confirm(t('loans.confirmForgive'))) void act(() => db().from('loans').update({ forgiven_on: now }).eq('id', l.id))
  }
  const remove = (l: Loan) => {
    if (confirm(t('loans.confirmDelete'))) void act(() => db().from('loans').delete().eq('id', l.id))
  }

  const loanMenu = (l: Loan) => {
    const s = status(l)
    return (
      // not modal: a dialog opened from it keeps the page clickable when the menu closes
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label={t('loans.options')}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {!s.closed && <DropdownMenuItem onSelect={() => setRepaying({ loan: l, payment: null })}>{t('loans.recordPayment')}</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => setEditing(l)}>{t('common.edit')}</DropdownMenuItem>
          {!s.closed && s.left > 0 && (
            <DropdownMenuItem onSelect={() => forgive(l)}>{t(l.direction === 'lent' ? 'loans.forgive' : 'loans.forgiveBorrowed')}</DropdownMenuItem>
          )}
          {s.forgiven && (
            <DropdownMenuItem onSelect={() => void act(() => db().from('loans').update({ forgiven_on: null }).eq('id', l.id))}>
              {t('loans.undoForgive')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" onSelect={() => remove(l)}>{t('common.delete')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  /** The loans and their repayments as one list, oldest first; a repayment opens to edit, a loan has its ⋯ menu. */
  const history = (items: Loan[]) => {
    const several = items.length > 1
    return (
      <ul className="divide-y">
        {loanHistory(items, payments).rows.map(({ key, loan: l, payment: p }) => {
          if (p) {
            return (
              <li key={key}>
                <button type="button" onClick={() => setRepaying({ loan: l, payment: p })}
                  className="flex w-full items-start gap-2 px-3 py-2 text-start text-sm hover:bg-muted/50">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-muted-foreground">{t('loans.payment')}</span>
                    <span className="text-xs text-muted-foreground">
                      <Day date={p.date} year />{several && <> · {t('loans.forLoan')} <Day date={l.date} year /></>}
                    </span>
                    {p.note && <span className="text-xs break-words text-muted-foreground">{p.note}</span>}
                  </span>
                  <Money amount={-Number(p.amount)} currency={base} className="shrink-0" />
                  {/* keeps the amounts lined up with the loans' ⋯ */}
                  <span aria-hidden className="size-8 shrink-0" />
                </button>
              </li>
            )
          }
          const s = status(l)
          return (
            <li key={key} className="flex items-start gap-2 px-3 py-2 text-sm">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="font-medium">{t(l.direction === 'lent' ? 'loans.lent' : 'loans.borrowed')}</span>
                <span className="text-xs text-muted-foreground"><Day date={l.date} year /></span>
                {l.note && <span className="text-xs break-words text-muted-foreground">{l.note}</span>}
                {paidFor(l) && <span className="text-xs break-words text-muted-foreground">{t('loans.paidFor').replace('{x}', paidFor(l))}</span>}
                {(s.paid > 0 && !s.closed) || (l.due_date && !s.closed) || s.forgiven ? (
                  <div className="flex flex-wrap gap-1">
                    {s.paid > 0 && !s.closed && <Badge variant="secondary"><Money amount={s.left} currency={base} /> {t('loans.left')}</Badge>}
                    {l.due_date && !s.closed && (
                      <Badge variant={s.late ? 'destructive' : 'secondary'}>
                        {s.late ? t('loans.late') : t('loans.due')} · <Day date={l.due_date} year />
                      </Badge>
                    )}
                    {s.forgiven && <Badge variant="secondary">{t(l.direction === 'lent' ? 'loans.forgiven' : 'loans.forgiveBorrowed')}</Badge>}
                  </div>
                ) : null}
              </div>
              <Money amount={Number(l.amount)} currency={base} className="shrink-0 font-medium" />
              <span className="-my-1.5">{loanMenu(l)}</span>
            </li>
          )
        })}
      </ul>
    )
  }

  const section = (title: string, items: PersonGroup[], tour: string) => (
    <section data-tour={tour} className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">{title}</h2>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">{t('loans.noneOpen')}</p> : (
        <ul className="divide-y rounded-lg border bg-card">
          {items.map((g) => {
            const key = `${g.direction}|${g.person.toLowerCase()}`
            const open = openGroups.includes(key)
            const { took, paid } = loanHistory(g.loans, payments)
            return (
              <li key={key}>
                <button type="button" aria-expanded={open}
                  onClick={() => setOpenGroups((o) => (open ? o.filter((k) => k !== key) : [...o, key]))}
                  className="flex w-full items-center gap-3 p-3 text-start hover:bg-muted/50">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{g.person}</span>
                  {g.late && <Badge variant="destructive">{t('loans.late')}</Badge>}
                  <Money amount={g.left} currency={base} className="text-sm font-semibold" />
                  <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
                </button>
                {open && (
                  <div className="border-t bg-muted/20">
                    <div className="flex flex-wrap gap-x-4 gap-y-1 px-3 pt-3 text-sm text-muted-foreground">
                      <span>{t(g.direction === 'lent' ? 'loans.lent' : 'loans.borrowed')} <Money amount={took} currency={base} className="font-medium text-foreground" /></span>
                      <span>{t('loans.paidSoFar')} <Money amount={paid} currency={base} className="font-medium text-foreground" /></span>
                    </div>
                    <div className="flex flex-wrap gap-2 px-3 py-3">
                      {/* With several loans, one payment for the person goes to the oldest first. */}
                      <Button size="sm" onClick={() => (g.loans.length > 1 ? setPayingPerson(g) : setRepaying({ loan: g.loans[0], payment: null }))}>
                        {t(g.direction === 'lent' ? 'loans.paidMe' : 'loans.iPaid').replace('{x}', g.person)}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => { setPreset({ person: g.person, direction: g.direction }); setEditing('new') }}>
                        <Plus />{t('loans.addMore')}
                      </Button>
                    </div>
                    <div className="border-t">{history(g.loans)}</div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )

  const editingLoan = shown === 'new' ? null : shown
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('loans.title')}>
        <Button data-tour="add-loan" onClick={() => setEditing('new')}><Plus />{t('loans.add')}</Button>
      </PageHeader>
      {error && <ErrorBox message={error} />}
      {loans.length === 0 ? <Empty>{t('loans.empty')}</Empty> : (
        <>
          {section(t('loans.owedToMe'), groups.filter((g) => g.direction === 'lent'), 'owed-to-me')}
          {section(t('loans.iOwe'), groups.filter((g) => g.direction === 'borrowed'), 'i-owe')}
          {closed.length > 0 && (
            <section className="flex flex-col gap-2">
              <button type="button" aria-expanded={showPaid} onClick={() => setShowPaid(!showPaid)}
                className="flex items-center gap-1 text-sm font-medium">
                {t('loans.paidBack')} ({closed.length})
                <ChevronDown className={cn('size-4 text-muted-foreground transition-transform', showPaid && 'rotate-180')} />
              </button>
              {showPaid && (
                <ul className="divide-y rounded-lg border bg-card">
                  {closed.map((l) => (
                    <li key={l.id}>
                      <p className="px-3 pt-3 text-sm font-medium">
                        {t(l.direction === 'lent' ? 'wallets.loan.lent' : 'wallets.loan.borrowed').replace('{x}', l.person)}
                      </p>
                      {history([l])}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      {shown && (
        <LoanDialog loan={editingLoan} preset={editingLoan ? undefined : preset ?? undefined} wallets={L.wallets} names={names}
          onClose={close} onSaved={saved}
          paidSoFar={editingLoan ? status(editingLoan).paid : 0}
          firstRepayment={editingLoan ? payments.filter((p) => p.loan_id === editingLoan.id).reduce<string | null>((d, p) => (d === null || p.date < d ? p.date : d), null) : null} />
      )}
      {payingPerson && (
        <PersonPaymentDialog group={payingPerson} payments={payments} wallets={L.wallets} base={base}
          onClose={() => setPayingPerson(null)} onSaved={() => { setPayingPerson(null); ledger.reload() }} />
      )}
      {repaying && (
        <RepaymentDialog loan={repaying.loan} payment={repaying.payment} wallets={L.wallets} base={base as Currency}
          left={status(repaying.loan).left + (repaying.payment ? Number(repaying.payment.amount) : 0)}
          onClose={() => setRepaying(null)} onSaved={saved} />
      )}
    </div>
  )
}
