// Loans: money lent to people or borrowed from them, paid back in parts. Relative imports only so `node --test` runs it.
import { payOn, round2 } from './calculations.ts'
import type { Loan, LoanDirection, LoanPayment, RecurringItem, Wallet } from '../types.ts'

/** One loan or repayment as a wallet sees it: a signed base-currency amount (out is negative). */
export type WalletMove = {
  key: string
  walletId: string
  date: string
  amount: number
  loanId: string
  /** installmentLoan: an installment's borrowed money put into a wallet (loanId is the installment). */
  what: 'lent' | 'borrowed' | 'repaidToMe' | 'repaidByMe' | 'installmentLoan'
  person: string
}

/** The moves a wallet balance counts: on a known wallet, dated on or after its start (earlier ones are in its starting
 *  amount), as walletBalances counts them. */
export const countedMoves = (moves: WalletMove[], wallets: Pick<Wallet, 'id' | 'opening_date'>[]) =>
  moves.filter((m) => wallets.some((w) => w.id === m.walletId && m.date >= w.opening_date))

/**
 * The wallet moves of loans and their repayments: lending takes money out and its repayments bring it back; borrowing
 * brings money in and paying it back takes it out. Rows with no wallet move nothing.
 */
export function loanMoves(loans: Loan[], payments: LoanPayment[]): WalletMove[] {
  const byId = new Map(loans.map((l) => [l.id, l]))
  const moves: WalletMove[] = []
  for (const l of loans) {
    if (!l.wallet_id) continue
    const lent = l.direction === 'lent'
    moves.push({ key: `loan-${l.id}`, walletId: l.wallet_id, date: l.date, amount: lent ? -Number(l.amount) : Number(l.amount),
      loanId: l.id, what: lent ? 'lent' : 'borrowed', person: l.person })
  }
  // One payment to a person split over their loans is saved in one insert, so its rows share created_at: one move.
  const together = new Map<string, WalletMove>()
  for (const p of payments) {
    const l = byId.get(p.loan_id)
    if (!l || !p.wallet_id) continue
    const lent = l.direction === 'lent'
    const amount = lent ? Number(p.amount) : -Number(p.amount)
    const batch = p.created_at && [p.created_at, p.wallet_id, p.date, l.direction, l.person.trim().toLowerCase()].join('|')
    const same = batch ? together.get(batch) : undefined
    if (same) {
      same.amount = round2(same.amount + amount)
      continue
    }
    const move: WalletMove = { key: `repaid-${p.id}`, walletId: p.wallet_id, date: p.date, amount,
      loanId: l.id, what: lent ? 'repaidToMe' : 'repaidByMe', person: l.person }
    moves.push(move)
    if (batch) together.set(batch, move)
  }
  return moves
}

export type LoanStatus = { paid: number; left: number; closed: boolean; forgiven: boolean; late: boolean }

/** How much of a loan is paid back and what is left. Closed when nothing is left or the rest was forgiven; late when its
 *  pay-back-by date has passed with money still left. */
export function loanStatus(loan: Loan, payments: LoanPayment[], today: string): LoanStatus {
  const paid = round2(payments.reduce((sum, p) => (p.loan_id === loan.id ? sum + Number(p.amount) : sum), 0))
  const left = Math.max(0, round2(Number(loan.amount) - paid))
  const forgiven = !!loan.forgiven_on
  const closed = left <= 0 || forgiven
  return { paid, left, closed, forgiven, late: !closed && !!loan.due_date && loan.due_date < today }
}

/** The loan form: an amount above 0 and not below what has already been paid back; a pay-back-by date on or after the
 *  loan's date; and the loan not dated after its first repayment. */
export function loanProblem(opts: {
  amount: number; paidSoFar: number; date?: string; dueDate?: string | null; firstRepayment?: string | null
}): 'amount' | 'belowPaid' | 'dueBeforeDate' | 'afterRepayment' | null {
  if (!Number.isFinite(opts.amount) || opts.amount <= 0) return 'amount'
  if (opts.amount < opts.paidSoFar) return 'belowPaid'
  if (opts.date && opts.dueDate && opts.dueDate < opts.date) return 'dueBeforeDate'
  if (opts.date && opts.firstRepayment && opts.date > opts.firstRepayment) return 'afterRepayment'
  return null
}

/** The repayment form: above 0, not more than what is left (half a cent of slack for typed decimals), and not dated
 *  before the loan. */
export function paymentProblem(opts: {
  amount: number; left: number; date?: string; loanDate?: string
}): 'amount' | 'tooMuch' | 'beforeLoan' | null {
  if (!Number.isFinite(opts.amount) || opts.amount <= 0) return 'amount'
  if (opts.amount > opts.left + 0.005) return 'tooMuch'
  return opts.date && opts.loanDate && opts.date < opts.loanDate ? 'beforeLoan' : null
}

export type PersonGroup = { person: string; direction: LoanDirection; left: number; late: boolean; loans: Loan[] }

/** Open loans by direction and person (names match ignoring case and outer spaces; the first spelling names the group),
 *  the most money left first. */
export function byPerson(loans: Loan[], payments: LoanPayment[], today: string): PersonGroup[] {
  const groups = new Map<string, PersonGroup>()
  for (const l of loans) {
    const s = loanStatus(l, payments, today)
    if (s.closed) continue
    const key = `${l.direction}|${l.person.trim().toLowerCase()}`
    const g = groups.get(key) ?? { person: l.person.trim(), direction: l.direction, left: 0, late: false, loans: [] }
    g.left = round2(g.left + s.left)
    g.late ||= s.late
    g.loans.push(l)
    groups.set(key, g)
  }
  // each person's loans oldest first, in the order splitPayment pays them
  for (const g of groups.values()) g.loans.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  return [...groups.values()].sort((a, b) => b.left - a.left)
}

export type HistoryRow = { key: string; date: string; loan: Loan; payment: LoanPayment | null }

/** Loans and their repayments as one list, oldest first (a loan before a repayment on the same day), with how much was
 *  lent or borrowed and paid back in all. */
export function loanHistory(loans: Loan[], payments: LoanPayment[]) {
  const rows: HistoryRow[] = []
  let took = 0
  let paid = 0
  for (const l of loans) {
    rows.push({ key: l.id, date: l.date, loan: l, payment: null })
    took += Number(l.amount)
    for (const p of payments) {
      if (p.loan_id !== l.id) continue
      rows.push({ key: p.id, date: p.date, loan: l, payment: p })
      paid += Number(p.amount)
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || Number(!!a.payment) - Number(!!b.payment))
  return { rows, took: round2(took), paid: round2(paid) }
}

/** The Dashboard's loans card: what people owe you, what you owe, and how many open loans are late. Salary advances are
 *  left out, as on the Loans page: they show on their salary, coming off what it brings. */
export function loanTotals(loans: Loan[], payments: LoanPayment[], today: string) {
  let owedToMe = 0
  let iOwe = 0
  let late = 0
  for (const l of loans) {
    const s = loanStatus(l, payments, today)
    if (s.closed || l.recurring_item_id) continue
    if (l.direction === 'lent') owedToMe += s.left
    else iOwe += s.left
    if (s.late) late++
  }
  return { owedToMe: round2(owedToMe), iOwe: round2(iOwe), late }
}

/** A salary's open advances (borrowed loans tied to it), oldest first. */
export const advancesOf = (salaryId: string, loans: Loan[]) =>
  loans.filter((l) => l.recurring_item_id === salaryId && !l.forgiven_on)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))

/**
 * What comes off a salary on each of its next paydays (`dates`, in order) for its advances: every open advance taken by
 * then gives its "each payday" amount (all it still owes when it has none), oldest first, never more than the salary.
 * The default Receive takes off; pay_recurring (migration 46) splits it the same way. With `from` (today), a payday
 * already late is received then at the earliest, so an advance taken since still comes off it.
 */
export function takeOffs(
  salary: Pick<RecurringItem, 'id' | 'amount'> & Partial<Pick<RecurringItem, 'start_date' | 'first_amount'>>,
  dates: string[], loans: Loan[], payments: LoanPayment[], from?: string,
): number[] {
  const open = advancesOf(salary.id, loans)
  const left = new Map(open.map((l) => [l.id, loanStatus(l, payments, '').left]))
  return dates.map((d) => {
    const at = from && d < from ? from : d
    const pay = payOn(salary, d)
    let room = pay
    for (const l of open) {
      if (l.date > at || room <= 0) continue
      const owed = left.get(l.id)!
      const part = round2(Math.min(owed, l.take_off == null ? owed : Number(l.take_off), room))
      left.set(l.id, round2(owed - part))
      room = round2(room - part)
    }
    return round2(pay - room)
  })
}

export type PaymentSplit =
  | { problem: 'amount' | 'tooMuch' | 'beforeLoan'; portions: [] }
  | { problem: null; portions: { loanId: string; amount: number }[] }

/**
 * One payment toward everything owed by (or to) a person: it pays their oldest open loans first. Only loans dated on or
 * before the payment can take part of it, and it can't be more than those have left.
 */
export function splitPayment(opts: { loans: Loan[]; payments: LoanPayment[]; amount: number; date: string }): PaymentSplit {
  const { loans, payments, amount, date } = opts
  if (!Number.isFinite(amount) || amount <= 0) return { problem: 'amount', portions: [] }
  const open = loans
    .filter((l) => l.date <= date)
    .map((l) => ({ l, left: loanStatus(l, payments, date) }))
    .filter((x) => !x.left.closed)
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || a.l.id.localeCompare(b.l.id))
  if (open.length === 0) return { problem: 'beforeLoan', portions: [] }
  const total = round2(open.reduce((sum, x) => sum + x.left.left, 0))
  if (amount > total + 0.005) return { problem: 'tooMuch', portions: [] }
  const portions: { loanId: string; amount: number }[] = []
  let rest = round2(Math.min(amount, total))
  for (const x of open) {
    if (rest <= 0) break
    const part = round2(Math.min(rest, x.left.left))
    portions.push({ loanId: x.l.id, amount: part })
    rest = round2(rest - part)
  }
  return { problem: null, portions }
}
