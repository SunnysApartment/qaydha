import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  beforeStart, choosableWallets, feeOf, isWalletUnused, missingStarters, shownDescription, startWallet, transferProblem, walletActivity, walletProblem,
} from './walletRules.ts'

const w = (id: string, archived = false) => ({
  id, name: id, kind: 'bank' as const, opening_balance: 0, opening_date: '2026-01-01', archived, sort_order: 0,
  target_amount: null, target_date: null,
})

test('walletProblem: with no wallets at all, nothing is required', () => {
  assert.equal(walletProblem({ paid: true, walletCount: 0, walletId: null }), null)
})

test('walletProblem: a paid row needs a wallet once wallets exist', () => {
  assert.equal(walletProblem({ paid: true, walletCount: 2, walletId: null }), 'wallet')
  assert.equal(walletProblem({ paid: true, walletCount: 2, walletId: 'a' }), null)
})

test('walletProblem: an unpaid row (planned, pending, shopping not bought) never needs a wallet', () => {
  assert.equal(walletProblem({ paid: false, walletCount: 2, walletId: null }), null)
})

test('walletProblem: a fee needs a paid row; a zero fee needs nothing', () => {
  assert.equal(walletProblem({ paid: false, walletCount: 2, walletId: null, fee: 5 }), 'feeNeedsPaid')
  assert.equal(walletProblem({ paid: false, walletCount: 2, walletId: null, fee: 0 }), null)
  assert.equal(walletProblem({ paid: true, walletCount: 2, walletId: 'a', fee: 12 }), null)
})

test('walletProblem: a fee must be a finite number of 0 or more', () => {
  for (const fee of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(walletProblem({ paid: true, walletCount: 1, walletId: 'a', fee }), 'feeAmount')
  }
})

test('startWallet: the row being edited keeps its wallet, even an archived one', () => {
  assert.equal(startWallet({ current: 'a', remembered: 'b', wallets: [w('a', true), w('b')] }), 'a')
})

test('startWallet: a new row starts with the remembered wallet when it still exists and is live', () => {
  assert.equal(startWallet({ current: null, remembered: 'b', wallets: [w('a'), w('b')] }), 'b')
})

test('startWallet: an archived, deleted or never-remembered wallet gives no start', () => {
  assert.equal(startWallet({ current: null, remembered: 'b', wallets: [w('a'), w('b', true)] }), null)
  assert.equal(startWallet({ current: null, remembered: 'zz', wallets: [w('a')] }), null)
  assert.equal(startWallet({ current: null, remembered: null, wallets: [w('a')] }), null)
})

test('choosableWallets: live wallets plus the row\'s own archived wallet, nothing else archived', () => {
  const list = choosableWallets([w('a'), w('b', true), w('c', true)], 'b')
  assert.deepEqual(list.map((x) => x.id), ['a', 'b'])
})

test('transferProblem: both wallets, different ones, a positive amount and a fee of 0 or more', () => {
  assert.equal(transferProblem({ from: null, to: 'b', amount: 5, fee: 0 }), 'missing')
  assert.equal(transferProblem({ from: 'a', to: 'a', amount: 5, fee: 0 }), 'same')
  assert.equal(transferProblem({ from: 'a', to: 'b', amount: 0, fee: 0 }), 'amount')
  assert.equal(transferProblem({ from: 'a', to: 'b', amount: Number.NaN, fee: 0 }), 'amount')
  assert.equal(transferProblem({ from: 'a', to: 'b', amount: 5, fee: -1 }), 'feeAmount')
  assert.equal(transferProblem({ from: 'a', to: 'b', amount: 5, fee: 0 }), null)
  assert.equal(transferProblem({ from: 'a', to: 'b', amount: 5, fee: 1.5 }), null)
})

test('missingStarters: the four starters, minus the ones already made (any case, either language)', () => {
  assert.equal(missingStarters([]).length, 4)
  const left = missingStarters(['  instapay ', 'TELDA', 'نقد في البيت']).map((s) => s.en)
  assert.deepEqual(left, ['Vodafone Cash'])
  assert.deepEqual(missingStarters(['InstaPay', 'Telda', 'Vodafone Cash', 'Cash at home']), [])
})

test('isWalletUnused: a wallet with any payment or transfer is in use', () => {
  const txs = [{ wallet_id: 'a' }, { wallet_id: null }]
  const trs = [{ from_wallet_id: 'b', to_wallet_id: 'c' }]
  assert.equal(isWalletUnused('z', txs, trs), true)
  assert.equal(isWalletUnused('a', txs, trs), false)
  assert.equal(isWalletUnused('b', txs, trs), false)
  assert.equal(isWalletUnused('c', txs, trs), false)
})

test('feeOf: the fee row written for a transfer or an expense; 0 when there is none', () => {
  const txs = [
    { source_type: 'fee', source_id: 'tr1', amount: 5 },
    { source_type: 'salla', source_id: 'tr1', amount: 900 },
    { source_type: 'fee', source_id: 'p2', amount: 7 },
  ]
  assert.equal(feeOf('tr1', txs), 5)
  assert.equal(feeOf('p2', txs), 7)
  assert.equal(feeOf('none', txs), 0)
})

test('walletActivity: only this wallet\'s completed rows and transfers in the month, newest first', () => {
  const txs = [
    { id: 't1', type: 'income', amount: 1000, currency: 'EGP', date: '2026-10-03', status: 'completed', description: 'Salary', wallet_id: 'a', source_type: 'manual', source_id: null },
    { id: 't2', type: 'expense', amount: 200, currency: 'EGP', date: '2026-10-10', status: 'completed', description: 'Groceries', wallet_id: 'a', source_type: 'manual', source_id: null },
    { id: 't3', type: 'expense', amount: 5, currency: 'EGP', date: '2026-10-10', status: 'completed', description: 'Fee: move', wallet_id: 'a', source_type: 'fee', source_id: 'tr1' },
    { id: 't4', type: 'expense', amount: 50, currency: 'EGP', date: '2026-10-12', status: 'planned', description: 'Later', wallet_id: 'a', source_type: 'manual', source_id: null },
    { id: 't5', type: 'income', amount: 300, currency: 'EGP', date: '2026-10-05', status: 'completed', description: 'Other', wallet_id: 'b', source_type: 'manual', source_id: null },
    { id: 't6', type: 'expense', amount: 80, currency: 'EGP', date: '2026-09-28', status: 'completed', description: 'Last month', wallet_id: 'a', source_type: 'manual', source_id: null },
    { id: 't7', type: 'income', amount: 40, currency: 'EGP', date: '2026-10-31', status: 'cancelled', description: 'Cancelled', wallet_id: 'a', source_type: 'manual', source_id: null },
  ]
  const trs = [
    { id: 'tr1', from_wallet_id: 'a', to_wallet_id: 'b', amount: 100, date: '2026-10-10', note: null },
    { id: 'tr2', from_wallet_id: 'b', to_wallet_id: 'a', amount: 70, date: '2026-10-20', note: null },
    { id: 'tr3', from_wallet_id: 'b', to_wallet_id: 'c', amount: 10, date: '2026-10-22', note: null },
  ]
  const rows = walletActivity({ walletId: 'a', start: '2026-10-01', end: '2026-10-31', base: 'EGP', transactions: txs, transfers: trs })
  assert.deepEqual(rows.map((r) => r.key), ['transfer-tr2', 'payment-t2', 'payment-t3', 'transfer-tr1', 'payment-t1'])
  assert.deepEqual(rows.map((r) => r.direction), ['in', 'out', 'out', 'out', 'in'])
  assert.deepEqual(rows.map((r) => r.amount), [70, 200, 5, 100, 1000])
  assert.equal(rows[0].otherWalletId, 'b')
  assert.equal(rows[3].otherWalletId, 'b')
  assert.equal(rows[3].transferId, 'tr1')
  assert.equal(rows[1].transferId, null)
  assert.equal(rows[1].description, 'Groceries')
  assert.equal(rows[0].currency, 'EGP')
})

test('walletActivity: a month with nothing gives an empty list', () => {
  const rows = walletActivity({ walletId: 'a', start: '2026-11-01', end: '2026-11-30', base: 'EGP', transactions: [], transfers: [] })
  assert.deepEqual(rows, [])
})

test('walletActivity: a payment with no wallet never shows on a wallet page', () => {
  const loose = { id: 'n1', type: 'expense', amount: 50, currency: 'EGP', date: '2026-10-10', status: 'completed', description: 'Loose', wallet_id: null, source_type: 'manual', source_id: null }
  const rows = walletActivity({ walletId: 'a', start: '2026-10-01', end: '2026-10-31', base: 'EGP', transactions: [loose], transfers: [] })
  assert.deepEqual(rows, [])
})

test('walletProblem: a payment dated before the first wallet opened needs no wallet', () => {
  assert.equal(walletProblem({ paid: true, walletCount: 2, walletId: null, beforeWallets: true }), null)
  assert.equal(walletProblem({ paid: true, walletCount: 2, walletId: null, beforeWallets: false }), 'wallet')
})

test('startWallet: an existing row with no wallet stays without one (the remembered wallet is for new rows)', () => {
  assert.equal(startWallet({ current: null, remembered: 'b', wallets: [w('a'), w('b')], editing: true }), null)
  assert.equal(startWallet({ current: 'a', remembered: 'b', wallets: [w('a'), w('b')], editing: true }), 'a')
})

test('shownDescription: a fee row reads in the page\'s language; other rows are as typed', () => {
  assert.equal(shownDescription({ source_type: 'fee', description: 'Fee: Groceries' }, 'رسوم'), 'رسوم: Groceries')
  assert.equal(shownDescription({ source_type: 'fee', description: 'Fee: transfer' }, 'Fee'), 'Fee: transfer')
  assert.equal(shownDescription({ source_type: 'manual', description: 'Fee: my own words' }, 'رسوم'), 'Fee: my own words')
  assert.equal(shownDescription({ source_type: 'fee', description: null }, 'رسوم'), null)
})

test('walletActivity: with the wallet\'s start date, rows before it are listed but marked not counted (as the balance does)', () => {
  const txs = [
    { id: 'old', type: 'expense', amount: 2788, currency: 'EGP', date: '2026-10-23', status: 'completed', description: 'Gone shopping.', wallet_id: 'a', source_type: 'manual', source_id: null },
    { id: 'new', type: 'expense', amount: 50, currency: 'EGP', date: '2026-10-24', status: 'completed', description: 'Wipes', wallet_id: 'a', source_type: 'manual', source_id: null },
  ]
  const trs = [{ id: 'early', from_wallet_id: 'b', to_wallet_id: 'a', amount: 10, date: '2026-10-20', note: null }]
  const base = { walletId: 'a', start: '2026-10-01', end: '2026-10-31', base: 'EGP' as const, transactions: txs, transfers: trs }
  const rows = walletActivity({ ...base, openingDate: '2026-10-24' })
  assert.deepEqual(rows.map((r) => `${r.key}:${r.counted}`), ['payment-new:true', 'payment-old:false', 'transfer-early:false'])
  assert.ok(walletActivity(base).every((r) => r.counted), 'no start date given: everything counts')
})

test('beforeStart: a date before the wallet\'s start date doesn\'t change its balance', () => {
  const meeza = { opening_date: '2026-10-24' }
  assert.equal(beforeStart(meeza, '2026-10-23'), true)
  assert.equal(beforeStart(meeza, '2026-10-24'), false)
  assert.equal(beforeStart(meeza, '2026-10-30'), false)
  assert.equal(beforeStart(undefined, '2026-10-23'), false)
  assert.equal(beforeStart(meeza, ''), false)
})

const loanMove = (p: { walletId: string; date: string; amount: number }) =>
  ({ key: `m-${p.date}`, loanId: 'l1', what: p.amount < 0 ? 'lent' as const : 'repaidToMe' as const, person: 'Ahmed', ...p })

test('walletActivity lists loan moves on their wallet, in the month, marked counted by opening date', () => {
  const rows = walletActivity({
    walletId: 'a', start: '2026-10-01', end: '2026-10-31', base: 'EGP', transactions: [], transfers: [], openingDate: '2026-10-05',
    moves: [
      loanMove({ walletId: 'a', date: '2026-10-25', amount: -1000 }),
      loanMove({ walletId: 'a', date: '2026-10-02', amount: 300 }),
      loanMove({ walletId: 'b', date: '2026-10-20', amount: -50 }),
      loanMove({ walletId: 'a', date: '2026-11-02', amount: 70 }),
    ],
  })
  assert.deepEqual(rows.map((r) => [r.kind, r.direction, r.amount, r.counted]), [['loan', 'out', 1000, true], ['loan', 'in', 300, false]])
  assert.equal(rows[0].loanId, 'l1')
  assert.equal(rows[0].currency, 'EGP')
  assert.equal(rows[0].move?.person, 'Ahmed')
})

test('isWalletUnused: a wallet with loan moves is in use', () => {
  assert.equal(isWalletUnused('a', [], [], [loanMove({ walletId: 'a', date: '2026-10-25', amount: -10 })]), false)
  assert.equal(isWalletUnused('b', [], [], [loanMove({ walletId: 'a', date: '2026-10-25', amount: -10 })]), true)
})

test('transferProblem: a transfer dated before a goal started is refused', () => {
  const ok = { from: 'a', to: 'g', amount: 5, fee: 0 }
  assert.equal(transferProblem({ ...ok, date: '2026-10-30', goalStarts: ['2026-10-31'] }), 'beforeGoal')
  assert.equal(transferProblem({ ...ok, date: '2026-10-31', goalStarts: ['2026-10-31'] }), null)
  assert.equal(transferProblem({ ...ok, date: '2026-10-30', goalStarts: [] }), null)
})

test('startWallet: a remembered piggy goal is never the start for a new row (buying from a goal once must not make it the default)', () => {
  const goal = { id: 'g', archived: false, kind: 'piggy' as const }
  const cash = { id: 'c', archived: false, kind: 'cash' as const }
  assert.equal(startWallet({ current: null, remembered: 'g', wallets: [cash, goal] }), null)
  assert.equal(startWallet({ current: null, remembered: 'c', wallets: [cash, goal] }), 'c')
  assert.equal(startWallet({ current: 'g', remembered: null, wallets: [cash, goal], editing: true }), 'g')
})
