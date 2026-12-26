import { useState, type FormEvent } from 'react'
import { CategorySelect, CurrencySelect, Field, str } from '@/components/common'
import { PersonSelect } from '@/components/PersonSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { recurringType } from '@/lib/recurringGroups'
import type { Category, Person, RecurringItem } from '@/types'

/** "Edit group": the name and the details a group's items share, changed on every item at once. */
export function GroupDialog({ from, categories, people, onClose, onSaved }: {
  /** One of the group's items: it holds the group's current shared details. */
  from: RecurringItem
  categories: Category[]
  people: Person[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const p = {
      group_name: String(f.get('group_name')).trim(),
      kind: f.get('kind'),
      provider: str(f, 'provider'),
      category_id: str(f, 'category_id'),
      currency: f.get('currency'),
      // the For field shows only once there are people; without it the group keeps who it's for
      person_id: people.length > 0 ? str(f, 'person_id') : from.person_id,
    }
    setError(null)
    setSaving(true)
    try {
      await run(db().rpc('set_bill_group', { old_name: from.group_name, p }))
      onSaved()
    } catch (err) {
      const message = (err as Error).message
      setError(message.includes('a group with this name already exists') ? t('rec.groupExists') : message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{t('rec.editGroup')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('rec.groupName')} htmlFor="group-name">
            <Input id="group-name" name="group_name" required autoFocus defaultValue={from.group_name ?? ''} />
          </Field>
          <Field label={t('rec.kind')} htmlFor="group-kind">
            <NativeSelect id="group-kind" name="kind" defaultValue={from.kind} className="w-full">
              <NativeSelectOption value="personal">{t('rec.kind.personal')}</NativeSelectOption>
              <NativeSelectOption value="work">{t('rec.kind.work')}</NativeSelectOption>
              {recurringType(from) === 'expense' && <NativeSelectOption value="home">{t('rec.kind.home')}</NativeSelectOption>}
            </NativeSelect>
          </Field>
          <Field label={t('rec.provider')} htmlFor="group-provider">
            <Input id="group-provider" name="provider" defaultValue={from.provider ?? ''} />
          </Field>
          <Field label={t('common.currency')} htmlFor="group-currency">
            <CurrencySelect id="group-currency" name="currency" defaultValue={from.currency} />
          </Field>
          <Field label={t('common.category')} htmlFor="group-category">
            <CategorySelect id="group-category" name="category_id" categories={categories} type={from.type} defaultValue={from.category_id} />
          </Field>
          {people.length > 0 && (
            <Field label={t('family.for')} htmlFor="group-person">
              <PersonSelect id="group-person" name="person_id" people={people} defaultValue={from.person_id} />
            </Field>
          )}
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
