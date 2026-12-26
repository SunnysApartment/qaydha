import { useState, type FormEvent } from 'react'
import { CurrencySelect, Field, str } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { PAYMENT_TERMS, type Client, type Currency, type PaymentTerms } from '@/types'

export function ClientForm({ client, baseCurrency, onClose, onSaved }: {
  client: Client | null
  baseCurrency: Currency
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const { t } = usePrefs()
  const [terms, setTerms] = useState<PaymentTerms>(client?.payment_terms ?? 'deposit')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const payload = {
      name: String(f.get('name')).trim(),
      phone: str(f, 'phone'),
      email: str(f, 'email'),
      store_url: str(f, 'store_url'),
      currency: f.get('currency') as Currency,
      payment_terms: terms,
      deposit_percent: terms === 'deposit' ? Number(f.get('deposit_percent')) : client?.deposit_percent ?? 50,
      notes: str(f, 'notes'),
    }
    setSaving(true)
    try {
      const row = await run<{ id: string }>(client
        ? db().from('clients').update(payload).eq('id', client.id).select('id').single()
        : db().from('clients').insert(payload).select('id').single())
      onSaved(row!.id)
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{client ? t('client.edit') : t('client.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.name')} htmlFor="name" className="col-span-2">
            <Input id="name" name="name" required autoFocus defaultValue={client?.name} />
          </Field>
          <Field label={t('client.phone')} htmlFor="phone">
            <Input id="phone" name="phone" type="tel" dir="ltr" placeholder="+966 50 123 4567" defaultValue={client?.phone ?? ''} />
          </Field>
          <Field label={t('client.email')} htmlFor="email">
            <Input id="email" name="email" type="email" dir="ltr" defaultValue={client?.email ?? ''} />
          </Field>
          <Field label={t('client.store')} htmlFor="store_url" className="col-span-2">
            <Input id="store_url" name="store_url" dir="ltr" placeholder="store.salla.sa" defaultValue={client?.store_url ?? ''} />
          </Field>
          <Field label={t('common.currency')} htmlFor="currency">
            <CurrencySelect id="currency" name="currency" defaultValue={client?.currency ?? baseCurrency} />
          </Field>
          <Field label={t('client.terms')} htmlFor="payment_terms">
            <NativeSelect id="payment_terms" value={terms} onChange={(e) => setTerms(e.target.value as PaymentTerms)} className="w-full">
              {PAYMENT_TERMS.map((p) => <NativeSelectOption key={p} value={p}>{t(`terms.${p}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          {terms === 'deposit' && (
            <Field label={t('client.deposit')} htmlFor="deposit_percent">
              <Input id="deposit_percent" name="deposit_percent" type="number" min="1" max="99" step="1" required defaultValue={client?.deposit_percent ?? 50} />
            </Field>
          )}
          <Field label={t('common.notes')} htmlFor="notes" className="col-span-2">
            <Textarea id="notes" name="notes" rows={3} defaultValue={client?.notes ?? ''} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
