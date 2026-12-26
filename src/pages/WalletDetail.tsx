import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Archive, ArchiveRestore, ArrowLeft, ArrowLeftRight, Pencil, Trash2 } from 'lucide-react'
import { Day, Empty, ErrorBox, Loading, Money, MonthNav } from '@/components/common'
import { TransferDialog } from '@/components/wallets/TransferDialog'
import { GoalDialog } from '@/components/piggy/GoalDialog'
import { WalletDialog } from '@/components/wallets/WalletDialog'
import { WalletIcon } from '@/components/wallets/WalletIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { currentMonth, formatDay, monthRange, today } from '@/lib/calculations'
import { db, run, useBasics } from '@/lib/data'
import { planLink } from '@/lib/installments'
import { usePrefs } from '@/lib/prefs'
import { useWalletLedger } from '@/lib/walletData'
import { feeOf, isWalletUnused, walletActivity } from '@/lib/walletRules'
import { walletBalances } from '@/lib/wallets'
import { cn } from '@/lib/utils'
import type { Transfer } from '@/types'

export default function WalletDetail() {
  const { id = '' } = useParams()
  const { t, lang } = usePrefs()
  const navigate = useNavigate()
  const basics = useBasics()
  const ledger = useWalletLedger()
  const [month, setMonth] = useState(currentMonth)
  const [editing, setEditing] = useState(false)
  const [moving, setMoving] = useState(false)
  const [editingTransfer, setEditingTransfer] = useState<Transfer | null>(null)
  const [error, setError] = useState<string | null>(null)

  const goal = ledger.data?.wallets.find((w) => w.id === id)?.kind === 'piggy'
  const back = (
    <Link to={goal ? '/money/piggy' : '/money/wallets'} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4 rtl:rotate-180" />{t(goal ? 'piggy.title' : 'wallets.title')}
    </Link>
  )
  const loadError = basics.error ?? ledger.error
  if (loadError) return <div className="flex flex-col gap-4">{back}<ErrorBox message={loadError} onRetry={() => { basics.reload(); ledger.reload() }} /></div>

  const b = basics.data
  const L = ledger.data
  if (!b || !L) return <Loading />
  const wallet = L.wallets.find((w) => w.id === id)
  if (!wallet) return <div className="flex flex-col gap-4">{back}<Empty>{t('wallets.notFound')}</Empty></div>

  const base = b.settings.base_currency
  const now = today()
  const balance = walletBalances({
    wallets: L.wallets, transactions: L.transactions, transfers: L.transfers, moves: L.moves, base, rates: b.rates, today: now,
  }).byWallet[wallet.id] ?? 0
  const { start, end } = monthRange(month)
  const rows = walletActivity({
    walletId: wallet.id, start, end, base, transactions: L.transactions, transfers: L.transfers, feeWord: t('wallet.feeWord'),
    openingDate: wallet.opening_date, moves: L.moves,
  })
  const unused = isWalletUnused(wallet.id, L.transactions, L.transfers, L.moves)
  const nameOf = (wid: string | null) => L.wallets.find((w) => w.id === wid)?.name ?? '—'
  const counted = rows.filter((r) => r.counted)
  const earlier = rows.filter((r) => !r.counted)

  const list = (items: typeof rows) => (
    <ul className="divide-y rounded-lg border bg-card">
      {items.map((r) => {
        const body = (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {r.kind === 'transfer'
                  ? t(r.direction === 'out' ? 'wallets.toWallet' : 'wallets.fromWallet').replace('{x}', nameOf(r.otherWalletId))
                  : r.move ? t(`wallets.loan.${r.move.what}`).replace('{x}', r.move.person) : (r.description || '—')}
              </span>
              <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <Day date={r.date} />
                {/* dated later: listed, but the balance counts it only from its date */}
                {r.date > now && <Badge variant="secondary">{t('wallets.notYet')}</Badge>}
              </span>
            </span>
            <span className={cn('text-sm font-medium', r.direction === 'in' && 'text-emerald-700 dark:text-emerald-400')}>
              {r.direction === 'in' ? '+' : '−'}<Money amount={r.amount} currency={r.currency} />
            </span>
          </>
        )
        if (r.kind === 'payment') return <li key={r.key} className="flex items-center gap-3 p-3">{body}</li>
        if (r.kind === 'loan') return <li key={r.key}><Link to={r.move?.what === 'installmentLoan' ? planLink(r.move.loanId) : '/money/loans'} className="flex items-center gap-3 p-3 hover:bg-muted/50">{body}</Link></li>
        const transfer = L.transfers.find((x) => x.id === r.transferId)
        return (
          <li key={r.key}>
            <button type="button" className="flex w-full items-center gap-3 p-3 text-start hover:bg-muted/50"
              onClick={() => setEditingTransfer(transfer ?? null)}>
              {body}
            </button>
          </li>
        )
      })}
    </ul>
  )

  const setArchived = async (archived: boolean) => {
    setError(null)
    try {
      await run(db().from('wallets').update({ archived }).eq('id', wallet.id))
      ledger.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const remove = async () => {
    if (!confirm(t('common.confirmDelete'))) return
    setError(null)
    try {
      await run(db().from('wallets').delete().eq('id', wallet.id))
      navigate(goal ? '/money/piggy' : '/money/wallets')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {back}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted">
            <WalletIcon kind={wallet.kind} className="size-5" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold">{wallet.name}</h1>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{t(`wallets.kind.${wallet.kind}`)}</span>
              {wallet.archived && <Badge variant="outline">{t('wallets.archived')}</Badge>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(true)}><Pencil /></Button>
          {!goal && (
            <Button variant="ghost" size="sm" onClick={() => setArchived(!wallet.archived)}>
              {wallet.archived ? <ArchiveRestore /> : <Archive />}{t(wallet.archived ? 'wallets.unarchive' : 'wallets.archive')}
            </Button>
          )}
          <Button variant="destructive" size="sm" disabled={!unused}
            aria-describedby={unused ? undefined : 'wallet-delete-hint'} onClick={remove}>
            <Trash2 />{t('wallets.delete')}
          </Button>
        </div>
      </div>
      {!unused && <p id="wallet-delete-hint" className="text-sm text-muted-foreground">{t('wallets.deleteHint')}</p>}
      {error && <ErrorBox message={error} />}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
        <div>
          <div className="text-xs text-muted-foreground">{t('wallets.balanceNow')}</div>
          <Money amount={balance} currency={base} className="mt-1 block text-2xl font-semibold" />
        </div>
        <Button variant="outline" onClick={() => setMoving(true)}><ArrowLeftRight />{t('wallets.moveMoney')}</Button>
      </div>

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{t('wallets.activity')}</h2>
          <MonthNav month={month} onChange={setMonth} />
        </div>
        {counted.length === 0 ? <Empty>{t('wallets.noActivity')}</Empty> : list(counted)}
      </section>

      {/* Dated before the wallet's start: already part of the starting amount, so listed apart and left out of the balance. */}
      {earlier.length > 0 && (
        <section className="flex flex-col gap-2">
          <div>
            <h2 className="text-sm font-medium">{t('wallets.beforeStart')}</h2>
            <p className="text-xs text-muted-foreground">
              {t('wallets.beforeStartHint').replace('{d}', formatDay(wallet.opening_date, lang, today()))}
            </p>
          </div>
          {list(earlier)}
        </section>
      )}

      {editing && (goal
        ? <GoalDialog goal={wallet} wallets={[]} sortOrder={wallet.sort_order} onClose={() => setEditing(false)}
            onSaved={() => { setEditing(false); ledger.reload() }} />
        : <WalletDialog wallet={wallet} sortOrder={wallet.sort_order} onClose={() => setEditing(false)}
            onSaved={() => { setEditing(false); ledger.reload() }} />)}
      {moving && (
        <TransferDialog wallets={L.wallets} transfer={null} fee={0} defaultFrom={wallet.id} onClose={() => setMoving(false)}
          onDone={() => { setMoving(false); ledger.reload() }} />
      )}
      {editingTransfer && (
        <TransferDialog wallets={L.wallets} transfer={editingTransfer} fee={feeOf(editingTransfer.id, L.transactions)}
          onClose={() => setEditingTransfer(null)} onDone={() => { setEditingTransfer(null); ledger.reload() }} />
      )}
    </div>
  )
}
