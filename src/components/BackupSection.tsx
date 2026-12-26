import { useState } from 'react'
import { Download, FileSpreadsheet, Share } from 'lucide-react'
import { ErrorBox } from '@/components/common'
import { Button } from '@/components/ui/button'
import { BACKUP_TABLES, backupJson, backupKey, paymentsCsv, type BackupTable } from '@/lib/backup'
import { today } from '@/lib/calculations'
import { db, fetchAll, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import type { Transaction } from '@/types'

// The service worker leaves these to the network: a slow answer must fail, not quietly become an old saved copy.
const fresh = <Q extends { setHeader(name: string, value: string): Q }>(q: Q) => q.setHeader('X-Raqib-Fresh', '1')

/** Every row of each table (RLS keeps them to this user); fails at once offline. */
async function load<T extends BackupTable>(names: readonly T[]) {
  const lists = await Promise.all(names.map((n) => run(fetchAll<Record<string, unknown>>(() => fresh(db().from(n).select('*')), backupKey(n)))))
  return Object.fromEntries(names.map((n, i) => [n, lists[i] ?? []])) as Record<T, Record<string, unknown>[]>
}

function save(file: File) {
  const url = URL.createObjectURL(file)
  const a = Object.assign(document.createElement('a'), { href: url, download: file.name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

// iPhone/iPad (iPadOS reports a Mac with touch): a download link is unreliable there, above all in the home-screen app.
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** Settings: a full backup file, and payments as a spreadsheet for Excel. */
export function BackupSection() {
  const { t } = usePrefs()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // On iPhone the file waits for a second tap: the share sheet ("Save to Files") only opens straight from a tap.
  const [ready, setReady] = useState<File | null>(null)

  const download = async (make: () => Promise<File>) => {
    setBusy(true)
    setError(null)
    setReady(null)
    try {
      const file = await make()
      if (ios() && navigator.canShare?.({ files: [file] })) setReady(file)
      else save(file)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const share = (file: File) => {
    setReady(null)
    navigator.share({ files: [file] }).catch((e: Error) => { if (e.name !== 'AbortError') save(file) })
  }

  const backup = () => download(async () => {
    const [settings, tables] = await Promise.all([run(fresh(db().from('settings').select('*')).maybeSingle()), load(BACKUP_TABLES)])
    return new File([backupJson(settings, tables, new Date().toISOString())], `qaydha-backup-${today()}.json`, { type: 'application/json' })
  })

  const payments = () => download(async () => {
    const L = await load(['transactions', 'categories', 'wallets', 'people'] as const)
    const named = (rows: Record<string, unknown>[]) => rows as { id: string; name: string }[]
    const csv = paymentsCsv(L.transactions as Transaction[], {
      categories: named(L.categories.map((c) => ({ ...c, name: c.label ?? c.name }))), wallets: named(L.wallets),
      people: named(L.people.map((p) => (p.is_home ? { ...p, name: t('family.home') } : p))), t,
    })
    return new File([csv], `qaydha-payments-${today()}.csv`, { type: 'text/csv;charset=utf-8' })
  })

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div>
        <h2 className="text-sm font-medium">{t('backup.title')}</h2>
        <p className="text-sm text-muted-foreground">{t('backup.hint')}</p>
      </div>
      {error && <ErrorBox message={error} />}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void backup()}><Download />{t('backup.download')}</Button>
        <Button variant="outline" disabled={busy} onClick={() => void payments()}><FileSpreadsheet />{t('backup.payments')}</Button>
      </div>
      {ready && (
        <Button className="self-start" onClick={() => share(ready)}><Share />{t('backup.saveFile')}</Button>
      )}
    </section>
  )
}
