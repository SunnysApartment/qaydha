import { useState } from 'react'
import { Link } from 'react-router'
import { AlertTriangle, ArrowLeftRight, PiggyBank, Plus } from 'lucide-react'
import { Day, ErrorBox, Loading, Money, PageHeader } from '@/components/common'
import { TransferDialog } from '@/components/wallets/TransferDialog'
import { WalletDialog } from '@/components/wallets/WalletDialog'
import { WalletIcon } from '@/components/wallets/WalletIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { countText } from '@/i18n/count'
import { today } from '@/lib/calculations'
import { db, run, useBasics } from '@/lib/data'
import { billLink } from '@/lib/homeBills'
import { isPlanLine, planLink } from '@/lib/installments'
import { usePrefs } from '@/lib/prefs'
import { useWalletLedger } from '@/lib/walletData'
import { missingStarters, shownDescription, STARTER_WALLETS } from '@/lib/walletRules'
import { setAside } from '@/lib/piggy'
import { unassignedPayments, walletBalances } from '@/lib/wallets'
import type { Currency, Wallet } from '@/types'

export default function Wallets() {
  const { t, lang } = usePrefs()
  const basics = useBasics()
  const ledger = useWalletLedger()
  const [adding, setAdding] = useState(false)
  const [moving, setMoving] = useState(false)
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)

  const b = basics.data
  const L = ledger.data
  const loadError = basics.error ?? ledger.error
  if (loadError) return <ErrorBox message={loadError} onRetry={() => { basics.reload(); ledger.reload() }} />
  if (!b || !L) return <Loading />

  const base = b.settings.base_currency
  const { byWallet, unassigned, unassignedCount, total, missingRates } = walletBalances({
    wallets: L.wallets, transactions: L.transactions, transfers: L.transfers, moves: L.moves, base, rates: b.rates, today: today(),
  })
  const loose = unassignedPayments({ wallets: L.wallets, transactions: L.transactions, today: today() })
  // Piggy goals are wallets too (they count in the total), but they are listed on the Piggy bank page.
  const live = L.wallets.filter((w) => !w.archived && w.kind !== 'piggy')
  const archived = L.wallets.filter((w) => w.archived && w.kind !== 'piggy')
  const hasGoals = L.wallets.some((w) => w.kind === 'piggy')
  const starters = missingStarters(L.wallets.map((w) => w.name))

  const addStarter = async (s: (typeof STARTER_WALLETS)[number], amount: string) => {
    setError(null)
    try {
      await run(db().from('wallets').insert({
        name: lang === 'ar' ? s.ar : s.en, kind: s.kind, opening_balance: Number(amount),
        opening_date: today(), sort_order: L.wallets.length,
      }))
      setAmounts((a) => ({ ...a, [s.en]: '' }))
      ledger.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('wallets.title')}>
        <Button data-tour="move-money" variant="outline" onClick={() => setMoving(true)} disabled={live.length < 2}>
          <ArrowLeftRight />{t('wallets.moveMoney')}
        </Button>
        <Button data-tour="add-wallet" onClick={() => setAdding(true)}><Plus />{t('wallets.add')}</Button>
      </PageHeader>

      {missingRates.length > 0 && (
        <Link to="/settings" className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-4 shrink-0" />
          {t('dashboard.missingRates').replace('{x}', missingRates.join(', '))}
        </Link>
      )}
      {error && <ErrorBox message={error} />}

      {L.wallets.length > 0 && (
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs text-muted-foreground">{t('wallets.total')}</div>
          <Money amount={total} currency={base} className="mt-1 block text-2xl font-semibold" />
        </div>
      )}

      {live.length > 0 && (
        <ul data-tour="wallets" className="divide-y rounded-lg border bg-card">
          {live.map((w) => <WalletRow key={w.id} wallet={w} balance={byWallet[w.id] ?? 0} currency={base} />)}
        </ul>
      )}

      {hasGoals && (
        <Link to="/money/piggy" className="flex items-center gap-3 rounded-lg border bg-card p-3 hover:bg-muted/50">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted"><PiggyBank className="size-4" /></span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{t('wallets.setAside')}</span>
          <Money amount={setAside(L.wallets, byWallet)} currency={base} className="text-sm font-semibold" />
        </Link>
      )}

      {unassignedCount > 0 && (
        <section className="rounded-lg border border-dashed bg-card">
          <div className="flex items-center gap-3 p-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{t('wallets.unassigned')}</span>
              <span className="block text-xs text-muted-foreground">{countText(t('wallets.unassignedHint'), unassignedCount, lang)}</span>
            </span>
            <Money amount={unassigned} currency={base} className="text-sm font-semibold" />
          </div>
          {/* Each opens its own form, so a wallet can be chosen for it. */}
          <ul className="divide-y border-t">
            {loose.map((r) => (
              <li key={r.id}>
                <Link
                  to={r.source_type === 'home_bill' ? billLink(r.id) : isPlanLine(r) && r.source_id ? planLink(r.source_id) : `/money/${r.type === 'income' ? 'income' : 'expenses'}?month=${r.date.slice(0, 7)}&edit=${r.id}`}
                  className="flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{shownDescription(r, t('wallet.feeWord')) || t(r.type === 'income' ? 'nav.income' : 'nav.expenses')}</span>
                    <span className="block text-xs text-muted-foreground"><Day date={r.date} /></span>
                  </span>
                  <Money amount={r.type === 'income' ? Number(r.amount) : -Number(r.amount)} currency={r.currency} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {starters.length > 0 && (
        <section className="flex flex-col gap-2">
          {L.wallets.length === 0 && <p className="text-sm text-muted-foreground">{t('wallets.emptyHint')}</p>}
          <h2 className="text-sm font-medium">{t('wallets.quickAdd')}</h2>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {starters.map((s) => {
              const amount = amounts[s.en] ?? ''
              return (
                <li key={s.en} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <WalletIcon kind={s.kind} />{lang === 'ar' ? s.ar : s.en}
                  </div>
                  <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void addStarter(s, amount) }}>
                    <label htmlFor={`starter-${s.en}`} className="text-xs text-muted-foreground">{t('wallets.todayAmount')}</label>
                    <div className="flex items-center gap-2">
                      <Input id={`starter-${s.en}`} type="number" inputMode="decimal" step="0.01" required value={amount}
                        onChange={(e) => setAmounts((a) => ({ ...a, [s.en]: e.target.value }))} />
                      <Button type="submit" size="sm" disabled={amount.trim() === ''}>{t('wallets.addStarter')}</Button>
                    </div>
                  </form>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {archived.length > 0 && (
        <details className="rounded-lg border bg-card">
          <summary className="cursor-pointer p-3 text-sm font-medium">{t('wallets.archived')} ({archived.length})</summary>
          <ul className="divide-y border-t">
            {archived.map((w) => <WalletRow key={w.id} wallet={w} balance={byWallet[w.id] ?? 0} currency={base} />)}
          </ul>
        </details>
      )}

      {adding && (
        <WalletDialog wallet={null} sortOrder={L.wallets.length} onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); ledger.reload() }} />
      )}
      {moving && (
        <TransferDialog wallets={L.wallets} transfer={null} fee={0} onClose={() => setMoving(false)}
          onDone={() => { setMoving(false); ledger.reload() }} />
      )}
    </div>
  )
}

function WalletRow({ wallet, balance, currency }: { wallet: Wallet; balance: number; currency: Currency }) {
  const { t } = usePrefs()
  return (
    <li>
      <Link to={`/money/wallets/${wallet.id}`} className="flex items-center gap-3 p-3 hover:bg-muted/50">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
          <WalletIcon kind={wallet.kind} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{wallet.name}</span>
          <span className="block text-xs text-muted-foreground">{t(`wallets.kind.${wallet.kind}`)}</span>
        </span>
        <Money amount={balance} currency={currency} className="text-sm font-semibold" />
      </Link>
    </li>
  )
}
