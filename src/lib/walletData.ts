import { db, fetchAll, useQuery } from '@/lib/data'
import { installmentMoves } from '@/lib/installments'
import { loanMoves, type WalletMove } from '@/lib/loans'
import { firstOpeningDate } from '@/lib/wallets'
import type { InstallmentPlan, Loan, LoanPayment, Transaction, Transfer, Wallet } from '@/types'

/** Every wallet in the order the user set, archived ones included. */
export function useWallets() {
  const q = useQuery(() => db().from('wallets').select('*').order('sort_order').order('created_at'))
  return { ...q, data: q.data as Wallet[] | null }
}

/** Salary advances and every repayment (they make what's left), where salaries are shown. A failure only hides them. */
export function useAdvances(on: boolean) {
  return useQuery(async () => {
    if (!on) return { data: { loans: [] as Loan[], payments: [] as LoanPayment[] }, error: null }
    const [ln, lp] = await Promise.all([
      fetchAll(() => db().from('loans').select('*').not('recurring_item_id', 'is', null)),
      fetchAll(() => db().from('loan_payments').select('*')),
    ])
    return { data: { loans: (ln.data ?? []) as Loan[], payments: (lp.data ?? []) as LoanPayment[] }, error: ln.error ?? lp.error }
  }, [on])
}

export type WalletLedger = {
  wallets: Wallet[]; transactions: Transaction[]; transfers: Transfer[]; loans: Loan[]; loanPayments: LoanPayment[]; moves: WalletMove[]
}

/** The wallets, every payment that names one (any status, fee rows included), the completed payments with no wallet
 *  since the first wallet opened ("Not in a wallet"), every transfer, and every loan and repayment as wallet moves:
 *  what balances are built from. */
export function useWalletLedger() {
  return useQuery(async () => {
    const w = await db().from('wallets').select('*').order('sort_order').order('created_at')
    if (w.error) return { data: null, error: w.error }
    const wallets = (w.data ?? []) as Wallet[]
    const firstOpening = firstOpeningDate(wallets)
    const [t, loose, r, ln, lp, inst] = await Promise.all([
      fetchAll(() => db().from('transactions').select('*').not('wallet_id', 'is', null)),
      firstOpening
        ? fetchAll(() => db().from('transactions').select('*').is('wallet_id', null).eq('status', 'completed').gte('date', firstOpening))
        : Promise.resolve({ data: [], error: null }),
      fetchAll(() => db().from('transfers').select('*')),
      fetchAll(() => db().from('loans').select('*')),
      fetchAll(() => db().from('loan_payments').select('*')),
      fetchAll(() => db().from('installments').select('*')),
    ])
    const error = t.error ?? loose.error ?? r.error ?? ln.error ?? lp.error ?? inst.error
    if (error) return { data: null, error }
    return {
      data: {
        wallets,
        transactions: [...(t.data ?? []), ...(loose.data ?? [])] as Transaction[],
        transfers: (r.data ?? []) as Transfer[],
        loans: (ln.data ?? []) as Loan[],
        loanPayments: (lp.data ?? []) as LoanPayment[],
        // loans' moves, and installments' borrowed money put into a wallet
        moves: [...loanMoves((ln.data ?? []) as Loan[], (lp.data ?? []) as LoanPayment[]), ...installmentMoves((inst.data ?? []) as InstallmentPlan[])],
      } satisfies WalletLedger,
      error: null,
    }
  })
}
