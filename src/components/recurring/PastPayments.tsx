import { Link } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Day, Empty, ErrorBox, Loading, Money } from '@/components/common'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { countText } from '@/i18n/count'
import { round2 } from '@/lib/calculations'
import { db, fetchAll, useQuery } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { billTitle } from '@/lib/recurringGroups'
import type { RecurringItem, Transaction, Wallet } from '@/types'

/** A bill's payments (a salary's: what was received), newest first: each "Mark paid" or "Mark received" saved a line
 *  tied to it. A line typed by hand in Expenses isn't tied to the bill, and a skip saves nothing, so neither shows.
 *  Tapping a line opens it in Expenses (Income) for its month. */
export function PastPayments({ item, wallets, onClose }: { item: RecurringItem; wallets: Wallet[]; onClose: () => void }) {
  const { t, lang } = usePrefs()
  const income = item.type === 'income'
  const lines = useQuery(() => fetchAll(() => db().from('transactions').select('*').eq('source_type', 'recurring')
    .eq('source_id', item.id).eq('status', 'completed').order('date', { ascending: false }).order('created_at', { ascending: false })), [item.id])
  // whose loan paid a bill paid outside the wallets. A failure only shows "No wallet".
  const loans = useQuery(async () => await db().from('loans').select('id, person'), [])
  const rows = (lines.data ?? []) as Transaction[]
  const person = (id: string | null | undefined) =>
    id ? ((loans.data ?? []) as { id: string; person: string }[]).find((l) => l.id === id)?.person : undefined
  const paidHow = (r: Transaction) => {
    if (r.wallet_id) return wallets.find((w) => w.id === r.wallet_id)?.name
    if (!r.off_wallet) return undefined
    const who = person(r.loan_id)
    return who ? t('tx.paidWithLoan').replace('{x}', who) : t('tx.noWallet')
  }
  const done = rows.filter((r) => r.status === 'completed')
  // a total only when every line is in one currency: amounts in different currencies don't add up
  const oneCurrency = done.length > 0 && done.every((r) => r.currency === done[0].currency)

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(income ? 'rec.pastReceived' : 'rec.pastPayments')}: {billTitle(item)}</DialogTitle>
        </DialogHeader>
        {lines.error ? <ErrorBox message={lines.error} onRetry={lines.reload} /> : !lines.data ? <Loading /> : rows.length === 0 ? (
          <Empty>{t(income ? 'rec.noPastReceived' : 'rec.noPastPayments')}</Empty>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {countText(t(income ? 'rec.timesReceived' : 'rec.paymentCount'), done.length, lang)}
              {oneCurrency && (
                <>{' · '}<Money amount={round2(done.reduce((n, r) => n + Number(r.amount), 0))} currency={done[0].currency}
                  className="font-medium text-foreground" /></>
              )}
            </p>
            <ul className="-mx-2 max-h-[60vh] divide-y overflow-y-auto">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link to={`/money/${income ? 'income' : 'expenses'}?month=${r.date.slice(0, 7)}&edit=${r.id}`}
                    className="flex items-start gap-3 rounded-md px-2 py-2 text-sm hover:bg-muted/50">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <Day date={r.date} year />
                      {paidHow(r) && <span className="text-xs break-words text-muted-foreground">{paidHow(r)}</span>}
                      {Number(r.fee) > 0 && <span className="text-xs text-muted-foreground">{t('tx.inclFee')} <Money amount={Number(r.fee)} currency={r.currency} /></span>}
                    </span>
                    {r.status !== 'completed' && <Badge variant="outline">{t(`status.${r.status}`)}</Badge>}
                    <Money amount={Number(r.amount)} currency={r.currency} className="shrink-0 font-medium" />
                  </Link>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">{t('rec.pastHint').replace('{x}', t(income ? 'nav.income' : 'nav.expenses'))}</p>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
