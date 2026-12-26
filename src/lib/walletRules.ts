// Wallet rules for the forms and the wallet pages. Pure: type-only imports, so `node --test` runs it directly.
import type { TranslationKey } from '../i18n/en.ts'
import type { WalletMove } from './loans.ts'
import type { Currency, Transaction, Transfer, Wallet, WalletKind } from '../types.ts'

export type WalletProblem = 'wallet' | 'feeNeedsPaid' | 'feeAmount'

export const WALLET_PROBLEM_KEY: Record<WalletProblem, TranslationKey> = {
  wallet: 'wallet.required',
  feeNeedsPaid: 'wallet.feeNeedsPaid',
  feeAmount: 'wallet.feeAmount',
}

/**
 * What a payment or receipt needs from its wallet. `paid` is true for a completed row or a payment being recorded
 * (money moves now). Once any wallet exists, a paid row must name one; a fee is an expense taken from that wallet.
 */
export function walletProblem(opts: {
  paid: boolean; walletCount: number; walletId: string | null; fee?: number
  /** Dated before the first wallet opened: that money was never in a wallet, so none is asked for. */
  beforeWallets?: boolean
}): WalletProblem | null {
  const fee = opts.fee ?? 0
  if (!Number.isFinite(fee) || fee < 0) return 'feeAmount'
  if (fee > 0 && !opts.paid) return 'feeNeedsPaid'
  if (opts.paid && opts.walletCount > 0 && !opts.walletId && !opts.beforeWallets) return 'wallet'
  return null
}

/** The wallet a form starts with: the row's own (even archived, so editing keeps it), else, for a new row, the remembered
 *  one if it is still live and not a piggy goal (paying for the goal's thing once must not make it every form's default).
 *  An existing row with no wallet starts with none. */
export function startWallet(opts: {
  current: string | null
  remembered: string | null
  wallets: (Pick<Wallet, 'id' | 'archived'> & { kind?: WalletKind })[]
  editing?: boolean
}): string | null {
  if (opts.current || opts.editing) return opts.current
  const live = opts.remembered !== null && opts.wallets.some((w) => w.id === opts.remembered && !w.archived && w.kind !== 'piggy')
  return live ? opts.remembered : null
}

/** The wallets a form offers: the live ones, plus any archived one the row already uses (`current`). */
export function choosableWallets<T extends Pick<Wallet, 'id' | 'archived'>>(wallets: T[], ...current: (string | null | undefined)[]): T[] {
  return wallets.filter((w) => !w.archived || current.includes(w.id))
}

export type TransferProblem = 'missing' | 'same' | 'amount' | 'feeAmount' | 'beforeGoal'

export const TRANSFER_PROBLEM_KEY: Record<TransferProblem, TranslationKey> = {
  missing: 'transfer.missing',
  same: 'transfer.same',
  amount: 'transfer.amount',
  feeAmount: 'wallet.feeAmount',
  beforeGoal: 'transfer.beforeGoal',
}

/** `goalStarts`: the start dates of the chosen wallets that are piggy goals. A goal didn't exist before its start, so
 *  money dated earlier would leave one wallet without reaching the other (or the reverse). */
export function transferProblem(opts: {
  from: string | null; to: string | null; amount: number; fee: number; date?: string; goalStarts?: string[]
}): TransferProblem | null {
  if (!opts.from || !opts.to) return 'missing'
  if (opts.from === opts.to) return 'same'
  if (!Number.isFinite(opts.amount) || opts.amount <= 0) return 'amount'
  if (!Number.isFinite(opts.fee) || opts.fee < 0) return 'feeAmount'
  if (opts.date && opts.goalStarts?.some((d) => opts.date! < d)) return 'beforeGoal'
  return null
}

/** The wallets offered on the first visit and as quick adds. Names are kept in both languages so a name made in either is recognised. */
export const STARTER_WALLETS: { kind: WalletKind; en: string; ar: string }[] = [
  { kind: 'wallet', en: 'InstaPay', ar: 'InstaPay' },
  { kind: 'card', en: 'Telda', ar: 'Telda' },
  { kind: 'wallet', en: 'Vodafone Cash', ar: 'Vodafone Cash' },
  { kind: 'cash', en: 'Cash at home', ar: 'نقد في البيت' },
]

/** Starters not made yet, matched by name (any case, surrounding spaces ignored). */
export function missingStarters(walletNames: string[]) {
  const taken = new Set(walletNames.map((n) => n.trim().toLowerCase()))
  return STARTER_WALLETS.filter((s) => !taken.has(s.en.toLowerCase()) && !taken.has(s.ar.toLowerCase()))
}

/** A wallet can be deleted only when no payment or transfer points at it (the database refuses otherwise). */
export function isWalletUnused(
  walletId: string,
  txs: Pick<Transaction, 'wallet_id'>[],
  transfers: Pick<Transfer, 'from_wallet_id' | 'to_wallet_id'>[],
  moves: Pick<WalletMove, 'walletId'>[] = [],
): boolean {
  return !txs.some((t) => t.wallet_id === walletId) &&
    !transfers.some((r) => r.from_wallet_id === walletId || r.to_wallet_id === walletId) &&
    !moves.some((m) => m.walletId === walletId)
}

/** The fee row written for a transfer or an expense (its source_id is that row's id); 0 when there is none. */
export function feeOf(sourceId: string, txs: Pick<Transaction, 'source_type' | 'source_id' | 'amount'>[]): number {
  const row = txs.find((t) => t.source_type === 'fee' && t.source_id === sourceId)
  return row ? Number(row.amount) : 0
}

export type ActivityRow = {
  key: string
  kind: 'payment' | 'transfer' | 'loan'
  direction: 'in' | 'out'
  date: string
  amount: number
  /** A payment's own currency; a transfer is in the base currency (all wallets are). */
  currency: Currency
  /** A payment's description; null for a transfer. */
  description: string | null
  /** A transfer's other wallet. */
  otherWalletId: string | null
  /** False before the wallet's start date: listed, but not in the balance (walletBalances skips it too). */
  counted: boolean
  /** A transfer's id, so its row can be opened to edit. */
  transferId: string | null
  /** A loan move's loan, and the move itself (who, and lent / borrowed / paid back). */
  loanId: string | null
  move: WalletMove | null
}

/**
 * One wallet's month: its completed payments (fees included, as they are expenses) and its transfers, newest first.
 * On the same day payments come before transfers.
 */
export function walletActivity(opts: {
  walletId: string
  start: string
  end: string
  base: Currency
  transactions: Pick<Transaction, 'id' | 'type' | 'amount' | 'currency' | 'date' | 'status' | 'description' | 'wallet_id' | 'source_type'>[]
  transfers: Pick<Transfer, 'id' | 'from_wallet_id' | 'to_wallet_id' | 'amount' | 'date'>[]
  /** The page's word for "Fee" (fee rows are stored in English). */
  feeWord?: string
  /** The wallet's start date: rows before it are marked not counted. */
  openingDate?: string
  moves?: WalletMove[]
}): ActivityRow[] {
  const inMonth = (d: string) => d >= opts.start && d <= opts.end
  const counted = (d: string) => !opts.openingDate || d >= opts.openingDate
  const payments: ActivityRow[] = opts.transactions
    .filter((t) => t.wallet_id === opts.walletId && t.status === 'completed' && inMonth(t.date))
    .map((t) => ({
      key: `payment-${t.id}`, kind: 'payment', direction: t.type === 'income' ? 'in' : 'out',
      date: t.date, amount: Number(t.amount), currency: t.currency, description: shownDescription(t, opts.feeWord ?? 'Fee'),
      otherWalletId: null, transferId: null, counted: counted(t.date), loanId: null, move: null,
    }))
  const moves: ActivityRow[] = opts.transfers
    .filter((r) => (r.from_wallet_id === opts.walletId || r.to_wallet_id === opts.walletId) && inMonth(r.date))
    .map((r) => {
      const out = r.from_wallet_id === opts.walletId
      return {
        key: `transfer-${r.id}`, kind: 'transfer', direction: out ? 'out' : 'in',
        date: r.date, amount: Number(r.amount), currency: opts.base, description: null,
        otherWalletId: out ? r.to_wallet_id : r.from_wallet_id, transferId: r.id, counted: counted(r.date), loanId: null, move: null,
      }
    })
  const loans: ActivityRow[] = (opts.moves ?? [])
    .filter((m) => m.walletId === opts.walletId && inMonth(m.date))
    .map((m) => ({
      key: m.key, kind: 'loan', direction: m.amount < 0 ? 'out' : 'in', date: m.date, amount: Math.abs(m.amount),
      currency: opts.base, description: null, otherWalletId: null, transferId: null, counted: counted(m.date), loanId: m.loanId, move: m,
    }))
  return [...payments, ...moves, ...loans].sort((a, b) => b.date.localeCompare(a.date))
}

/** A payment or move dated before the wallet's start date: its starting amount already covers that time, so the balance skips it. */
export const beforeStart = (wallet: Pick<Wallet, 'opening_date'> | undefined, date: string) => !!wallet && !!date && date < wallet.opening_date

/** A fee row's description in the page's language: the database writes "Fee: <what for>" in English. */
export function shownDescription(tx: { source_type: string; description: string | null }, feeWord: string): string | null {
  const d = tx.description
  return tx.source_type === 'fee' && d?.startsWith('Fee: ') ? `${feeWord}: ${d.slice(5)}` : d
}
