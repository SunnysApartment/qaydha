import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { PERSON_STYLE, unlistedPerson } from '@/lib/family'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import type { Person } from '@/types'

/** "For: Me / Home / <name>". The forms show it once the list has loaded. */
export function PersonSelect({ id, name, people, defaultValue }: {
  id: string; name: string; people: Person[]; defaultValue?: string | null
}) {
  const { t } = usePrefs()
  const unlisted = unlistedPerson(people, defaultValue)
  return (
    <NativeSelect id={id} name={name} defaultValue={defaultValue ?? ''} className="w-full">
      <NativeSelectOption value="">{t('family.me')}</NativeSelectOption>
      {people.map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.emoji} {p.name}</NativeSelectOption>)}
      {unlisted && <NativeSelectOption value={unlisted}>{t('family.someoneElse')}</NativeSelectOption>}
    </NativeSelect>
  )
}

/** The small chip on a row marked for someone: their emoji and name in their colour. Nothing when no one is set. */
export function PersonChip({ people, personId }: { people: Person[]; personId: string | null }) {
  const person = people.find((p) => p.id === personId)
  if (!person) return null
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', PERSON_STYLE[person.color].chip)}>
      <span aria-hidden>{person.emoji}</span>
      {person.name}
    </span>
  )
}
