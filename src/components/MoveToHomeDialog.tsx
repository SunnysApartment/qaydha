import { useState } from 'react'
import { ErrorBox, Field, Loading, Money } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { countText } from '@/i18n/count'
import { spentAmount, toBase } from '@/lib/calculations'
import { db, fetchAll, notifyDataChanged, run, useQuery, type Basics } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import type { Transaction } from '@/types'

const NONE = 'none'  // expenses with no category

/** Everything already entered as Me, moved to Home a category at a time (or back). The bills in a category move with it, so
 *  their next payments are for the same one. Only who it's for changes. */
export function MoveToHomeDialog({ homeId, basics, onClose }: { homeId: string; basics: Basics; onClose: () => void }) {
  const { t, lang } = usePrefs()
  const [toHome, setToHome] = useState(true)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [moved, setMoved] = useState<number | null>(null)
  const list = useQuery(() => fetchAll(() => {
    const q = db().from('transactions').select('category_id, amount, loan_part, currency').eq('type', 'expense')
    return toHome ? q.is('person_id', null) : q.eq('person_id', homeId)
  }), [toHome])

  const base = basics.settings.base_currency
  const groups = new Map<string, { count: number; total: number }>()
  for (const r of (list.data ?? []) as Pick<Transaction, 'category_id' | 'amount' | 'loan_part' | 'currency'>[]) {
    const g = groups.get(r.category_id ?? NONE) ?? { count: 0, total: 0 }
    g.count++
    g.total += toBase(spentAmount(r), r.currency, base, basics.rates) ?? 0
    groups.set(r.category_id ?? NONE, g)
  }
  const nameOf = (id: string) => basics.categories.find((c) => c.id === id)?.name ?? t('shop.noCategory')
  const rows = [...groups].sort((a, b) => b[1].count - a[1].count)
  const count = rows.reduce((n, [id, g]) => n + (picked.has(id) ? g.count : 0), 0)
  const all = rows.length > 0 && rows.every(([id]) => picked.has(id))
  const toggle = (id: string) => {
    const next = new Set(picked)
    if (!next.delete(id)) next.add(id)
    setPicked(next)
    setMoved(null)
  }

  const move = async () => {
    setError(null)
    setSaving(true)
    try {
      const n = await run<number>(db().rpc('move_person_money', {
        p_from: toHome ? null : homeId, p_to: toHome ? homeId : null,
        p_categories: [...picked].filter((id) => id !== NONE), p_none: picked.has(NONE),
      }))
      setMoved(n ?? 0)
      setPicked(new Set())
      notifyDataChanged() // this list, and the page behind it
    } catch (e) {
      setError((e as Error).message)
    }
    setSaving(false)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('move.title')}</DialogTitle>
          <DialogDescription>{t('move.hint')}</DialogDescription>
        </DialogHeader>
        <Field label={t('move.direction')} htmlFor="move-direction">
          <NativeSelect id="move-direction" value={toHome ? 'home' : 'me'} className="w-full"
            onChange={(e) => { setToHome(e.target.value === 'home'); setPicked(new Set()); setMoved(null) }}>
            <NativeSelectOption value="home">{t('move.toHome')}</NativeSelectOption>
            <NativeSelectOption value="me">{t('move.toMe')}</NativeSelectOption>
          </NativeSelect>
        </Field>
        {list.error ? <ErrorBox message={list.error} onRetry={list.reload} /> : list.loading ? <Loading /> : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('move.empty')}</p>
        ) : (
          <div className="rounded-lg border">
            <label className="flex items-center gap-3 border-b p-3 text-sm font-medium">
              <input type="checkbox" className="size-4 accent-primary" checked={all}
                onChange={() => { setPicked(all ? new Set() : new Set(rows.map(([id]) => id))); setMoved(null) }} />
              {t('move.all')}
            </label>
            <ul className="max-h-[45vh] divide-y overflow-y-auto">
              {rows.map(([id, g]) => (
                <li key={id}>
                  <label className="flex items-center gap-3 p-3 text-sm">
                    <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={picked.has(id)} onChange={() => toggle(id)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{nameOf(id)}</span>
                      <span className="block text-xs text-muted-foreground">{countText(t('move.count'), g.count, lang)}</span>
                    </span>
                    <Money amount={g.total} currency={base} className="whitespace-nowrap" />
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
        {moved !== null && <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{countText(t('move.done'), moved, lang)}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('common.close')}</Button>
          <Button type="button" disabled={saving || list.loading || picked.size === 0} onClick={() => void move()}>
            {t('move.action')}{count > 0 && countText(' ({n})', count, lang)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
