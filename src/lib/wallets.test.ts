import { test } from 'node:test'
import assert from 'node:assert/strict'
import { balanceFromDate, firstOpeningDate, readLastWallet, unassignedPayments, walletAmountFor, walletBalances, writeLastWallet } from './wallets.ts'
import type { Transaction, Transfer, Wallet } from '../types.ts'

const wallet = (p: Partial<Wallet> & { id: string }): Wallet => ({
  name: 'InstaPay', kind: 'bank', opening_balance: 1000, opening_date: '2026-09-01', archived: false, sort_order: 0,
  target_amount: null, target_date: null, ...p,
})
const tx = (p: Partial<Transaction>): Transaction => ({
  id: 't', type: 'expense', amount: 100, currency: 'EGP', category_id: null, date: '2026-09-10',
  description: 'x', payment_method: null, source_type: 'manual', source_id: null, status: 'completed', notes: null,
  wallet_id: 'a', person_id: null, ...p,
})
const transfer = (p: Partial<Transfer>): Transfer => ({
  id: 'm', from_wallet_id: 'a', to_wallet_id: 'b', amount: 200, date: '2026-09-10', note: null, ...p,
})
const base = 'EGP' as const
// Two wallets: a opens with 1000, b with 0 (both on 1 Sep).
const run = (p: Partial<Parameters<typeof walletBalances>[0]> = {}) =>
  walletBalances({
    wallets: [wallet({ id: 'a' }), wallet({ id: 'b', name: 'Cash at home', kind: 'cash', opening_balance: 0 })],
    transactions: [], transfers: [], base, rates: {}, ...p,
  })

test('walletBalances: a wallet with no rows holds its opening amount; the total is the sum', () => {
  assert.deepEqual(run(), { byWallet: { a: 1000, b: 0 }, total: 1000, unassigned: 0, unassignedCount: 0, missingRates: [] })
})

test('walletBalances: completed income adds and completed expenses subtract; planned, pending and cancelled rows are ignored', () => {
  const r = run({
    transactions: [
      tx({ id: 'in', type: 'income', amount: 500 }),
      tx({ id: 'out', amount: 200 }),
      tx({ id: 'p-in', type: 'income', amount: 9999, status: 'planned' }),
      tx({ id: 'pend', amount: 9999, status: 'pending' }),
      tx({ id: 'gone', amount: 9999, status: 'cancelled' }),
    ],
  })
  assert.equal(r.byWallet.a, 1300)
})

test('walletBalances: a fee is an ordinary expense on its wallet, so it reduces the balance', () => {
  const r = run({ transactions: [tx({ id: 'fee', amount: 15, source_type: 'fee', description: 'Fee: move' })] })
  assert.equal(r.byWallet.a, 985)
})

test('walletBalances: transfers move money both ways and are not spending', () => {
  const r = run({
    transfers: [
      transfer({ id: 'm1', from_wallet_id: 'a', to_wallet_id: 'b', amount: 300 }),
      transfer({ id: 'm2', from_wallet_id: 'b', to_wallet_id: 'a', amount: 50 }),
    ],
  })
  assert.deepEqual(r, { byWallet: { a: 750, b: 250 }, total: 1000, unassigned: 0, unassignedCount: 0, missingRates: [] })
})

test('walletBalances: rows dated before a wallet opening_date are ignored; on that date they count', () => {
  const r = run({
    wallets: [wallet({ id: 'a', opening_date: '2026-09-10' }), wallet({ id: 'b', opening_balance: 0 })],
    transactions: [
      tx({ id: 'old', amount: 100, date: '2026-09-09' }),
      tx({ id: 'day', amount: 50, date: '2026-09-10' }),
    ],
    transfers: [transfer({ id: 'm', from_wallet_id: 'a', to_wallet_id: 'b', amount: 70, date: '2026-09-09' })],
  })
  // a: the 9 Sep rows predate its opening (already in the 1000); b opened on 1 Sep, so it receives the 9 Sep transfer.
  assert.deepEqual(r.byWallet, { a: 950, b: 70 })
})

test('walletBalances: other currencies convert at the app rates; a missing rate is reported once and counts as 0', () => {
  const r = run({
    wallets: [wallet({ id: 'a' })],
    transactions: [
      tx({ id: 'usd', amount: 10, currency: 'USD' }), // 10 × 50 = 500 out
      tx({ id: 'eur', amount: 5, currency: 'EUR' }), // no rate: reported, not counted
      tx({ id: 'eur-in', type: 'income', amount: 5, currency: 'EUR' }),
    ],
    rates: { USD: 50 },
  })
  assert.deepEqual(r, { byWallet: { a: 500 }, total: 500, unassigned: 0, unassignedCount: 0, missingRates: ['EUR'] })
})

test('walletBalances: each wallet rounds to 2 decimals and the total is the sum of those rounded lines', () => {
  const r = run({
    wallets: [wallet({ id: 'a' })],
    transactions: [tx({ id: 'usd', amount: 1, currency: 'USD' })],
    rates: { USD: 3.14159 },
  })
  assert.deepEqual(r, { byWallet: { a: 996.86 }, total: 996.86, unassigned: 0, unassignedCount: 0, missingRates: [] })
})

test('walletBalances: archived wallets are still counted', () => {
  const r = run({ wallets: [wallet({ id: 'a', archived: true }), wallet({ id: 'b', opening_balance: 250 })] })
  assert.deepEqual(r, { byWallet: { a: 1000, b: 250 }, total: 1250, unassigned: 0, unassignedCount: 0, missingRates: [] })
})

test('walletBalances: a transfer to an unknown wallet adds to no balance', () => {
  const r = run({ transfers: [transfer({ id: 'x', from_wallet_id: 'a', to_wallet_id: 'gone', amount: 90 })] })
  assert.deepEqual(r.byWallet, { a: 910, b: 0 })
  assert.equal(r.unassigned, 0)
})

test('walletBalances: completed rows with no wallet on or after the earliest opening date count as "Not in a wallet"', () => {
  const loose = (date: string, wallets = [wallet({ id: 'a', opening_date: '2026-10-23' })]) =>
    walletBalances({ wallets, transactions: [tx({ id: 'loose', amount: 50, date, wallet_id: null })], transfers: [], base, rates: {} })
  assert.deepEqual(loose('2026-10-24'), { byWallet: { a: 1000 }, unassigned: -50, unassignedCount: 1, total: 950, missingRates: [] })
  assert.deepEqual(loose('2026-10-20'), { byWallet: { a: 1000 }, unassigned: 0, unassignedCount: 0, total: 1000, missingRates: [] })
  // the earliest opening date counts, not the latest
  const two = [wallet({ id: 'a', opening_date: '2026-10-23' }), wallet({ id: 'b', opening_balance: 0, opening_date: '2026-10-01' })]
  assert.equal(loose('2026-10-20', two).unassigned, -50)
})

test('walletBalances: a bill paid outside the wallets (off_wallet) moves no wallet and no total, and isn\'t "Not in a wallet"', () => {
  const wallets = [wallet({ id: 'a', opening_date: '2026-10-23' })]
  const transactions = [tx({ id: 'off', amount: 220, date: '2026-11-23', wallet_id: null, off_wallet: true, loan_id: 'zag' })]
  assert.deepEqual(walletBalances({ wallets, transactions, transfers: [], base, rates: {} }),
    { byWallet: { a: 1000 }, unassigned: 0, unassignedCount: 0, total: 1000, missingRates: [] })
  assert.deepEqual(unassignedPayments({ wallets, transactions }), [])
})

test('walletBalances: payments and transfers dated after today don\'t count yet', () => {
  const r = run({
    today: '2026-09-15',
    transactions: [
      tx({ id: 'now', amount: 100, date: '2026-09-15' }),
      tx({ id: 'later', amount: 999, date: '2026-09-16' }),
      tx({ id: 'loose-later', amount: 50, date: '2026-09-20', wallet_id: null }),
    ],
    transfers: [transfer({ id: 'm', amount: 300, date: '2026-09-30' })],
  })
  assert.deepEqual(r, { byWallet: { a: 900, b: 0 }, unassigned: 0, unassignedCount: 0, total: 900, missingRates: [] })
})

test('unassignedPayments: the completed payments with no wallet that the total counts, newest first', () => {
  const wallets = [wallet({ id: 'a', opening_date: '2026-10-01' })]
  const rows = unassignedPayments({
    wallets, today: '2026-10-24',
    transactions: [
      tx({ id: 'old', wallet_id: null, date: '2026-09-30' }), // before the first wallet: already in its opening amount
      tx({ id: 'x', wallet_id: null, date: '2026-10-05' }),
      tx({ id: 'y', wallet_id: null, date: '2026-10-20', type: 'income' }),
      tx({ id: 'planned', wallet_id: null, date: '2026-10-21', status: 'planned' }),
      tx({ id: 'future', wallet_id: null, date: '2026-10-30' }),
      tx({ id: 'in-wallet', date: '2026-10-22' }),
    ],
  })
  assert.deepEqual(rows.map((r) => r.id), ['y', 'x'])
  assert.deepEqual(unassignedPayments({ wallets: [], transactions: [tx({ id: 'z', wallet_id: null })] }), [])
})

test('balanceFromDate: the earliest of the starting-balance date and every wallet opening date', () => {
  assert.equal(balanceFromDate('2026-09-01', []), '2026-09-01')
  assert.equal(balanceFromDate('2026-09-01', [{ opening_date: '2026-10-05' }]), '2026-09-01')
  assert.equal(balanceFromDate('2026-09-01', [{ opening_date: '2026-08-20' }, { opening_date: '2026-07-02' }]), '2026-07-02')
})

test('firstOpeningDate: the earliest wallet opening date, or null with no wallets', () => {
  assert.equal(firstOpeningDate([]), null)
  assert.equal(firstOpeningDate([{ opening_date: '2026-10-23' }, { opening_date: '2026-10-01' }]), '2026-10-01')
})

// ───────── last-used wallet (localStorage, never throws)

const ID = '5f1c2a7e-3b9d-4e8a-9c2f-1a2b3c4d5e6f'
const OTHER = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d'
const memory = (init: Record<string, string> = {}) => {
  const data: Record<string, string> = { ...init }
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v } }
}
const blocked = {
  getItem: () => { throw new Error('SecurityError') },
  setItem: () => { throw new Error('QuotaExceededError') },
}

test('last wallet: remembered per type under raqib.lastWallet.<type>', () => {
  const s = memory()
  writeLastWallet('expense', ID, s)
  writeLastWallet('income', OTHER, s)
  assert.deepEqual(s.data, { 'raqib.lastWallet.expense': ID, 'raqib.lastWallet.income': OTHER })
  assert.equal(readLastWallet('expense', s), ID)
  assert.equal(readLastWallet('income', s), OTHER)
})

test('last wallet: nothing stored reads as null', () => {
  assert.equal(readLastWallet('income', memory()), null)
})

test('last wallet: a corrupt stored value reads as null', () => {
  for (const bad of ['', '{"id":', 'not-an-id; drop table']) {
    assert.equal(readLastWallet('expense', memory({ 'raqib.lastWallet.expense': bad })), null, bad)
  }
})

test('last wallet: blocked storage reads as null and a write is dropped without throwing', () => {
  assert.equal(readLastWallet('expense', blocked), null)
  assert.doesNotThrow(() => writeLastWallet('expense', ID, blocked))
})

test('last wallet: with no storage at all (no localStorage in this runtime) it still never throws', () => {
  assert.doesNotThrow(() => readLastWallet('expense'))
  assert.doesNotThrow(() => writeLastWallet('expense', ID))
})

test('walletBalances: loan moves change wallets with the opening-date and today rules', () => {
  const move = (amount: number, date: string) => ({ key: date, walletId: 'w', date, amount, loanId: 'l', what: 'lent' as const, person: 'A' })
  const r = walletBalances({
    wallets: [wallet({ id: 'w', opening_date: '2026-10-20' })], transactions: [], transfers: [], base, rates: {}, today: '2026-10-31',
    moves: [move(-200, '2026-10-25'), move(50, '2026-10-10'), move(-100, '2026-11-05')],
  })
  assert.equal(r.byWallet.w, 800)
  assert.equal(r.total, 800)
})

test('walletBalances: a line in another currency moves the wallet by the pounds it really took, not today\'s rate', () => {
  const usd = (p: Partial<Transaction>) => tx({ id: 'u', amount: 10, currency: 'USD', ...p })
  assert.equal(run({ transactions: [usd({ wallet_amount: 560 })], rates: { USD: 50 } }).byWallet.a, 440)
  assert.equal(run({ transactions: [usd({ type: 'income', wallet_amount: 480 })], rates: { USD: 50 } }).byWallet.a, 1480)
  assert.equal(run({ transactions: [usd({})], rates: { USD: 50 } }).byWallet.a, 500, 'with none saved, today\'s rate as before')
})

test('walletBalances: a saved amount counts even with no rate for that currency', () => {
  const r = run({ transactions: [tx({ amount: 10, currency: 'USD', wallet_amount: 560 })], rates: {} })
  assert.deepEqual([r.byWallet.a, r.missingRates], [440, []])
})

test('walletAmountFor: the pounds typed, else today\'s rate, and nothing for a line in the base currency', () => {
  const rates = { USD: 55.9607 }
  assert.equal(walletAmountFor('358.40', 6.4, 'USD', 'EGP', rates), 358.4)
  assert.equal(walletAmountFor(null, 6.4, 'USD', 'EGP', rates), 358.15)
  assert.equal(walletAmountFor('', 9.79, 'USD', 'EGP', rates), 547.86)
  assert.equal(walletAmountFor('0', 6.4, 'USD', 'EGP', rates), 358.15, 'not a real amount: the estimate')
  assert.equal(walletAmountFor('100', 100, 'EGP', 'EGP', rates), null)
  assert.equal(walletAmountFor(null, 5, 'EUR', 'EGP', rates), null, 'no rate, nothing to freeze')
})
