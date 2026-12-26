// Installments (أقساط): something paid monthly. Its payments are expense lines (source 'installment_payment'), unpaid ones
// planned, so every money total already counts them; a down payment paid from a wallet is one paid line
// ('installment_down'). Relative imports only so `node --test` runs it.
import { addMonths, round2, toBase, type Rates } from './calculations.ts'
import type { WalletMove } from './loans.ts'
import type { Category, Currency, InstallmentKind, InstallmentPlan, Transaction } from '../types.ts'

/** A payment or the down payment of an installment: changed through it, not on its own. */
export const isPlanLine = (t: Pick<Transaction, 'source_type'>) =>
  t.source_type === 'installment_payment' || t.source_type === 'installment_down'

/** Where an installment opens, with its payments showing. */
export const planLink = (id: string) => `/money/installments?plan=${id}`

const paymentsOf = (planId: string, lines: Transaction[]) =>
  lines.filter((t) => t.source_type === 'installment_payment' && t.source_id === planId)

/** Finished: paid off early, or no payment left unpaid. */
export const planFinished = (plan: Pick<InstallmentPlan, 'id' | 'paid_off_on'>, lines: Transaction[]) =>
  !!plan.paid_off_on || !paymentsOf(plan.id, lines).some((t) => t.status === 'planned')

export type PlanStatus = {
  /** Payments made, the ones paid before the app included ("4 of 12"). */
  made: number
  /** Payments still to pay. */
  left: number
  amountLeft: number
  next: Transaction | null
  overdue: boolean
  /** 'YYYY-MM' of the last payment. */
  endMonth: string
  finished: boolean
  paidOffEarly: boolean
  /** Fees or interest: what is paid above the price, when a price is known and it's above 0. */
  extraCost: number | null
}

export function planStatus(plan: InstallmentPlan, lines: Transaction[], today: string): PlanStatus {
  const mine = paymentsOf(plan.id, lines)
  const unpaid = mine.filter((t) => t.status === 'planned').sort((a, b) => a.date.localeCompare(b.date))
  const paid = mine.filter((t) => t.status === 'completed')
  const next = plan.paid_off_on ? null : unpaid[0] ?? null
  const price = plan.cash_price ?? plan.loan_amount
  const total = Number(plan.down_payment ?? 0) + plan.already_paid * Number(plan.monthly_amount)
    + mine.reduce((s, t) => s + Number(t.amount), 0)
  const extra = price === null ? null : round2(total - Number(price))
  return {
    made: plan.already_paid + paid.length,
    left: unpaid.length,
    amountLeft: round2(unpaid.reduce((s, t) => s + Number(t.amount), 0)),
    next,
    overdue: !!next && next.date < today,
    endMonth: (plan.paid_off_on ?? addMonths(plan.first_date, plan.payments - plan.already_paid - 1)).slice(0, 7),
    finished: planFinished(plan, lines),
    paidOffEarly: !!plan.paid_off_on,
    extraCost: extra !== null && extra > 0 ? extra : null,
  }
}

/** The top of the page: what the active installments cost each month and what is left on them, in the base currency. */
export function planTotals(plans: InstallmentPlan[], lines: Transaction[], base: Currency, rates: Rates) {
  const missing = new Set<Currency>()
  const conv = (amount: number, currency: Currency) => {
    const v = toBase(Number(amount), currency, base, rates)
    if (v === null) missing.add(currency)
    return v ?? 0
  }
  let monthly = 0
  let left = 0
  for (const p of plans) {
    if (planFinished(p, lines)) continue
    monthly += conv(p.monthly_amount, p.currency)
    for (const t of paymentsOf(p.id, lines)) if (t.status === 'planned') left += conv(t.amount, t.currency)
  }
  return { monthly: round2(monthly), left: round2(left), missingRates: [...missing] }
}

export type InstallmentProblem = 'name' | 'amount' | 'payments' | 'alreadyPaid' | 'belowPaid' | 'loanRequired' | 'money'

/** The installment form: what it refuses before saving (the database checks the same). */
export function installmentProblem(f: {
  name: string; kind: InstallmentKind; monthly: number; payments: number; alreadyPaid: number; paidLines: number
  down: number | null; price: number | null
}): InstallmentProblem | null {
  if (!f.name.trim()) return 'name'
  if (!Number.isFinite(f.monthly) || f.monthly <= 0) return 'amount'
  if (!Number.isInteger(f.payments) || f.payments < 1 || f.payments > 600) return 'payments'
  if (!Number.isInteger(f.alreadyPaid) || f.alreadyPaid < 0 || f.alreadyPaid >= f.payments) return 'alreadyPaid'
  if (f.alreadyPaid + f.paidLines > f.payments) return 'belowPaid'
  if (f.kind === 'bank' && f.price === null) return 'loanRequired'
  if ((f.down !== null && !(f.down > 0)) || (f.price !== null && !(f.price > 0))) return 'money'
  return null
}

/** Borrowed money put into a wallet: it raises the wallet, as borrowing in Loans does, and is never income. In the
 *  base currency (the database allows a loan wallet only then). */
export const installmentMoves = (plans: InstallmentPlan[]): WalletMove[] =>
  plans.flatMap((p) => (p.loan_wallet_id && p.loan_amount
    ? [{ key: `inst-${p.id}`, walletId: p.loan_wallet_id, date: p.started_on, amount: Number(p.loan_amount), loanId: p.id,
        what: 'installmentLoan' as const, person: p.name }]
    : []))

/** The account's "Installments" category, as installments_category() in the database finds it. */
export const installmentsCategoryId = (categories: Pick<Category, 'id' | 'name' | 'type' | 'app_name'>[]) =>
  categories.find((c) => c.type === 'expense' && ['installments', 'أقساط', 'الأقساط'].includes((c.app_name ?? c.name).trim().toLowerCase()))?.id ?? null
