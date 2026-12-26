// Wallet balances and the last wallet used per form. Relative imports only so `node --test` can run it directly.
import { round2, toBase, type Rates } from './calculations.ts'
import type { WalletMove } from './loans.ts'
import type { Currency, Transaction, Transfer, TxType, Wallet } from '../types.ts'

export type WalletBalances = {
  byWallet: Record<string, number>
  /** Completed income and expenses with no wallet, dated on or after the earliest opening date ("Not in a wallet"). */
  unassigned: number
  unassignedCount: number
  total: number
  missingRates: Currency[]
}

/** What a line in another currency saves as its wallet amount: the pounds typed (from the bank or InstaPay message), else
 *  today's rate, so the wallet never moves with the rate later. null for a line in the base currency, or with no rate. */
export function walletAmountFor(typed: string | null, amount: number, currency: Currency, base: Currency, rates: Rates): number | null {
  if (currency === base) return null
  const own = Number(typed)
  if (typed && own > 0) return round2(own)
  const v = toBase(amount, currency, base, rates)
  return v === null ? null : round2(v)
}

/** The day the first wallet opened: payments from then on belong in a wallet; null with no wallets. */
export const firstOpeningDate = (wallets: Pick<Wallet, 'opening_date'>[]) =>
  wallets.reduce<string | null>((d, w) => (d === null || w.opening_date < d ? w.opening_date : d), null)

/** The earliest date any balance counts from: the starting-balance date or a wallet's opening date. Pages load rows from here. */
export const balanceFromDate = (startingBalanceDate: string, wallets: Pick<Wallet, 'opening_date'>[]) =>
  wallets.reduce((d, w) => (w.opening_date < d ? w.opening_date : d), startingBalanceDate)

/**
 * What each wallet holds: its opening amount, then its completed income and expenses (fees included) and its transfers
 * in and out. Each wallet counts only the rows dated on or after its own opening_date; earlier rows are already in the
 * opening amount. Archived wallets still count. Other currencies convert at the app's rates; a currency with no rate is
 * reported and its rows count as 0. Transfers have no currency of their own: they are base-currency amounts.
 * Completed rows with no wallet, from the earliest opening date on, still move the total: they show as "Not in a wallet".
 * With `today`, rows and transfers dated after it don't count yet: the balance is what is there now.
 * Loan moves (money lent, borrowed and paid back) count like one side of a transfer, by the same rules.
 */
export function walletBalances(input: {
  wallets: Wallet[]; transactions: Transaction[]; transfers: Transfer[]; base: Currency; rates: Rates; today?: string
  moves?: WalletMove[]
}): WalletBalances {
  const { wallets, transactions, transfers, base, rates, today, moves = [] } = input
  const due = (date: string) => !today || date <= today
  const byId = new Map(wallets.map((w) => [w.id, w]))
  const sums = new Map(wallets.map((w) => [w.id, Number(w.opening_balance)]))
  const counts = (walletId: string, date: string) => {
    const w = byId.get(walletId)
    return !!w && date >= w.opening_date
  }
  const missing = new Set<Currency>()
  const firstOpening = firstOpeningDate(wallets)
  let unassigned = 0
  let unassignedCount = 0

  for (const t of transactions) {
    if (t.status !== 'completed' || !due(t.date)) continue
    const loose = isUnassigned(t, firstOpening)
    if (!loose && !(t.wallet_id && counts(t.wallet_id, t.date))) continue
    if (loose) unassignedCount++
    // what really left or reached the wallet, when it was saved; else today's rate
    const v = t.wallet_amount != null ? Number(t.wallet_amount) : toBase(Number(t.amount), t.currency, base, rates)
    if (v === null) {
      missing.add(t.currency)
      continue
    }
    const signed = t.type === 'income' ? v : -v
    if (loose) unassigned += signed
    else sums.set(t.wallet_id!, sums.get(t.wallet_id!)! + signed)
  }
  for (const m of transfers) {
    if (!due(m.date)) continue
    const amount = Number(m.amount)
    if (counts(m.from_wallet_id, m.date)) sums.set(m.from_wallet_id, sums.get(m.from_wallet_id)! - amount)
    if (counts(m.to_wallet_id, m.date)) sums.set(m.to_wallet_id, sums.get(m.to_wallet_id)! + amount)
  }
  for (const m of moves) {
    if (due(m.date) && counts(m.walletId, m.date)) sums.set(m.walletId, sums.get(m.walletId)! + m.amount)
  }

  // The total adds up the rounded lines, so the figures on screen add up to the total shown.
  const byWallet: Record<string, number> = {}
  unassigned = round2(unassigned)
  let total = unassigned
  for (const w of wallets) {
    const v = round2(sums.get(w.id)!)
    byWallet[w.id] = v
    total += v
  }
  return { byWallet, unassigned, unassignedCount, total: round2(total), missingRates: [...missing] }
}

// a payment made outside the wallets on purpose (off_wallet) is in none of them, and not "Not in a wallet" either
const isUnassigned = (t: Pick<Transaction, 'wallet_id' | 'date' | 'off_wallet'>, firstOpening: string | null) =>
  !t.wallet_id && !t.off_wallet && firstOpening !== null && t.date >= firstOpening

/** The completed payments with no wallet that walletBalances counts as "Not in a wallet", newest first. */
export function unassignedPayments(input: { wallets: Pick<Wallet, 'opening_date'>[]; transactions: Transaction[]; today?: string }) {
  const firstOpening = firstOpeningDate(input.wallets)
  return input.transactions
    .filter((t) => t.status === 'completed' && (!input.today || t.date <= input.today) && isUnassigned(t, firstOpening))
    .sort((a, b) => b.date.localeCompare(a.date))
}

// Storage can be missing or blocked (private mode, disabled site data): then there is no memory and forms start empty.
type Store = Pick<Storage, 'getItem' | 'setItem'>
const defaultStore = (): Store | null => {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}
const keyFor = (type: TxType) => `raqib.lastWallet.${type}`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The wallet id last used for an income or an expense; null when nothing valid is stored. */
export function readLastWallet(type: TxType, storage: Store | null = defaultStore()): string | null {
  try {
    const id = storage?.getItem(keyFor(type)) ?? null
    return id && UUID.test(id) ? id : null
  } catch {
    return null
  }
}

export function writeLastWallet(type: TxType, id: string, storage: Store | null = defaultStore()): void {
  try {
    storage?.setItem(keyFor(type), id)
  } catch {
    // Blocked or full: the next form simply starts without a pre-filled wallet.
  }
}
