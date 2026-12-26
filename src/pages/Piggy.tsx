import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Plus } from 'lucide-react'
import { Empty, ErrorBox, Loading, Money, PageHeader } from '@/components/common'
import { GoalDialog } from '@/components/piggy/GoalDialog'
import { TransferDialog } from '@/components/wallets/TransferDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDay, formatMoney, today } from '@/lib/calculations'
import { numberLocale } from '@/lib/display'
import { db, run, useBasics } from '@/lib/data'
import { doneProblem, goalProgress, monthlyToSave, spendableWallets } from '@/lib/piggy'
import { usePrefs } from '@/lib/prefs'
import { withParam } from '@/lib/urlView'
import { useWalletLedger } from '@/lib/walletData'
import { isWalletUnused } from '@/lib/walletRules'
import { walletBalances } from '@/lib/wallets'
import type { Wallet } from '@/types'

/** "الحصالة": savings goals. Each is a wallet of kind 'piggy'; money goes in and out of it by transfers. */
export default function Piggy() {
  const { t, lang } = usePrefs()
  const [params, setParams] = useSearchParams()
  const basics = useBasics()
  const ledger = useWalletLedger()
  const [editing, setEditing] = useState<Wallet | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [moving, setMoving] = useState<{ from: string | null; to: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadError = basics.error ?? ledger.error
  if (loadError) return <ErrorBox message={loadError} onRetry={() => { basics.reload(); ledger.reload() }} />
  const b = basics.data
  const L = ledger.data
  if (!b || !L) return <Loading />

  const base = b.settings.base_currency
  const now = today()
  const { byWallet } = walletBalances({
    wallets: L.wallets, transactions: L.transactions, transfers: L.transfers, moves: L.moves, base, rates: b.rates, today: now,
  })
  const goals = L.wallets.filter((w) => w.kind === 'piggy')
  const live = goals.filter((g) => !g.archived)
  const done = goals.filter((g) => g.archived)
  const spendable = spendableWallets(L.wallets)

  const close = () => {
    setEditing(null)
    if (params.get('new')) setParams((p) => withParam(p, 'new', '', ''), { replace: true })
  }
  const reload = () => {
    close()
    setMoving(null)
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
  const markDone = (g: Wallet) => {
    const problem = doneProblem(byWallet[g.id] ?? 0)
    if (problem) {
      return setError(t(problem.action === 'takeOut' ? 'piggy.emptyFirst' : 'piggy.fillFirst').replace('{x}', formatMoney(problem.amount, base, lang)))
    }
    if (confirm(t('piggy.confirmDone'))) void act(() => db().from('wallets').update({ archived: true }).eq('id', g.id))
  }
  const remove = (g: Wallet) => {
    if (confirm(t('common.confirmDelete'))) void act(() => db().from('wallets').delete().eq('id', g.id))
  }

  const card = (g: Wallet) => {
    const saved = byWallet[g.id] ?? 0
    const target = Number(g.target_amount ?? 0)
    const { pct, reached } = goalProgress(saved, target)
    const monthly = monthlyToSave({ saved, target, targetDate: g.target_date, today: now })
    const unused = isWalletUnused(g.id, L.transactions, L.transfers, L.moves)
    return (
      <li key={g.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <div className="flex items-start justify-between gap-2">
          <Link to={`/money/wallets/${g.id}`} className="min-w-0 truncate font-medium hover:underline">{g.name}</Link>
          {reached && <Badge>{t('piggy.reached')}</Badge>}
        </div>
        <div className="flex flex-wrap items-baseline gap-1 text-sm">
          <Money amount={saved} currency={base} className="text-lg font-semibold" />
          <span className="text-muted-foreground">
            {t('piggy.of')} <Money amount={target} currency={base} /> · {new Intl.NumberFormat(numberLocale(lang), { style: 'percent' }).format(pct / 100)}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}
          aria-label={g.name}>
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        {(g.target_date || monthly !== null) && (
          <p className="text-xs text-muted-foreground">
            {g.target_date && t('piggy.by').replace('{d}', formatDay(g.target_date, lang, now))}
            {g.target_date && monthly !== null && ' · '}
            {monthly !== null && t(g.target_date?.slice(0, 7) === now.slice(0, 7) ? 'piggy.thisMonth' : 'piggy.perMonth')
              .replace('{x}', formatMoney(monthly, base, lang))}
          </p>
        )}
        {!g.archived ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setMoving({ from: null, to: g.id })} disabled={spendable.length === 0}>{t('piggy.putIn')}</Button>
            <Button size="sm" variant="outline" onClick={() => setMoving({ from: g.id, to: null })} disabled={saved <= 0}>{t('piggy.takeOut')}</Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(g)}>{t('common.edit')}</Button>
            <Button size="sm" variant="outline" onClick={() => markDone(g)}>{t('piggy.done')}</Button>
            {unused && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => remove(g)}>{t('common.delete')}</Button>}
          </div>
        ) : (
          <div><Button size="sm" variant="outline" onClick={() => void act(() => db().from('wallets').update({ archived: false }).eq('id', g.id))}>
            {t('piggy.reopen')}
          </Button></div>
        )}
      </li>
    )
  }

  const editingGoal = shown === 'new' ? null : shown
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('piggy.title')}>
        <Button onClick={() => setEditing('new')} disabled={spendable.length === 0}><Plus />{t('piggy.add')}</Button>
      </PageHeader>
      {/* A goal is a wallet: with no wallets yet it would switch the whole app to wallet balances, so one comes first. */}
      {spendable.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t('piggy.walletFirst')} <Link to="/money/wallets" className="font-medium text-foreground underline">{t('wallets.title')}</Link>
        </p>
      )}
      {error && <ErrorBox message={error} />}
      {live.length === 0 ? <Empty>{t('piggy.empty')}</Empty> : <ul className="grid gap-3 sm:grid-cols-2">{live.map(card)}</ul>}
      {done.length > 0 && (
        <details className="rounded-lg">
          <summary className="cursor-pointer text-sm font-medium">{t('piggy.doneSection')} ({done.length})</summary>
          <ul className="mt-2 grid gap-3 sm:grid-cols-2">{done.map(card)}</ul>
        </details>
      )}

      {shown && (shown !== 'new' || spendable.length > 0) && <GoalDialog goal={editingGoal} wallets={spendable} sortOrder={L.wallets.length} onClose={close} onSaved={reload} />}
      {moving && (
        <TransferDialog wallets={L.wallets} transfer={null} fee={0} defaultFrom={moving.from} defaultTo={moving.to}
          onClose={() => setMoving(null)} onDone={reload} />
      )}
    </div>
  )
}
