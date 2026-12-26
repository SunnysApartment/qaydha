import { useEffect, useRef, useState } from 'react'
import { Field } from '@/components/common'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatDay, today } from '@/lib/calculations'
import { usePrefs } from '@/lib/prefs'
import { beforeStart } from '@/lib/walletRules'
import type { Wallet } from '@/types'

/**
 * A wallet picker for a form. Required: no "None" choice, and the browser asks for one.
 * Warns when the form's date (its input named "date") is before the chosen wallet's start date: the balance skips it.
 * `extra`: choices after the wallets that aren't a wallet (a bill paid another way); `onChange` hears the value picked.
 */
export function WalletSelect({ id, name = 'wallet_id', label, wallets, defaultValue, required, className, extra, onChange, hint: own }: {
  id: string
  name?: string
  label: string
  wallets: Wallet[]
  defaultValue: string | null
  required: boolean
  className?: string
  extra?: { value: string; label: string }[]
  onChange?: (value: string) => void
  hint?: string
}) {
  const { t, lang } = usePrefs()
  const ref = useRef<HTMLSelectElement>(null)
  const [walletId, setWalletId] = useState(defaultValue ?? '')
  const [date, setDate] = useState('')
  useEffect(() => {
    const input = ref.current?.form?.elements.namedItem('date')
    if (!(input instanceof HTMLInputElement)) return
    const read = () => setDate(input.value)
    read()
    // Some phone date pickers only fire 'change'.
    input.addEventListener('input', read)
    input.addEventListener('change', read)
    return () => { input.removeEventListener('input', read); input.removeEventListener('change', read) }
  }, [])
  const chosen = wallets.find((w) => w.id === walletId)
  const hint = chosen && beforeStart(chosen, date)
    ? t('wallet.beforeStart').replace('{x}', chosen.name).replaceAll('{d}', formatDay(chosen.opening_date, lang, today()))
    : own
  return (
    <Field label={label} htmlFor={id} className={className} hint={hint} live>
      <NativeSelect ref={ref} id={id} name={name} required={required} defaultValue={defaultValue ?? ''} className="w-full"
        onChange={(e) => { setWalletId(e.target.value); onChange?.(e.target.value) }}>
        {required
          ? <NativeSelectOption value="" disabled>{t('wallet.choose')}</NativeSelectOption>
          : <NativeSelectOption value="">{t('common.none')}</NativeSelectOption>}
        {[...wallets].sort((a, b) => Number(a.kind === 'piggy') - Number(b.kind === 'piggy')).map((w) => (
          <NativeSelectOption key={w.id} value={w.id}>
            {w.kind === 'piggy' ? `${w.name} (${t('wallets.kind.piggy')})` : w.archived ? `${w.name} (${t('wallets.archived')})` : w.name}
          </NativeSelectOption>
        ))}
        {extra?.map((x) => <NativeSelectOption key={x.value} value={x.value}>{x.label}</NativeSelectOption>)}
      </NativeSelect>
    </Field>
  )
}
