import { useEffect, useState, type FormEvent } from 'react'
import { CarFront } from 'lucide-react'
import { Field, str } from '@/components/common'
import { PersonSelect } from '@/components/PersonSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useAuth } from '@/lib/auth'
import { deleteCar, removeCarPhoto, saveCar, setCarPhoto } from '@/lib/carData'
import { FUEL_TYPES, type FuelType } from '@/lib/fuel'
import { usePrefs } from '@/lib/prefs'
import { avatarUrl } from '@/lib/profile'
import { cn } from '@/lib/utils'
import type { Car, Person } from '@/types'

const num = (f: FormData, k: string) => {
  const v = str(f, k)
  return v === null ? null : Number(v)
}

/** The car's picture (a signed link to the private file), or a car icon. */
export function CarPhoto({ car, className }: { car: Car; className?: string }) {
  const [link, setLink] = useState<{ path: string; url: string | null } | null>(null)
  useEffect(() => {
    let alive = true
    const path = car.photo_path
    if (path) void avatarUrl(path).then((url) => { if (alive) setLink({ path, url }) })
    return () => { alive = false }
  }, [car.photo_path])
  // a link for an older picture is never shown
  const url = link && link.path === car.photo_path ? link.url : null
  return url
    ? <img src={url} alt="" className={cn('size-12 shrink-0 rounded-lg object-cover', className)} />
    : <span aria-hidden className={cn('flex size-12 shrink-0 items-center justify-center rounded-lg bg-muted', className)}><CarFront className="size-6 text-muted-foreground" /></span>
}

/** Add or edit a car: its details, usual fuel, tank, driver and photo. A car with fill-ups can't be deleted. */
export function CarDialog({ car, people, onClose, onSaved, onDeleted }: {
  car: Car | null
  people: Person[]
  onClose: () => void
  onSaved: (id: string) => void
  onDeleted: () => void
}) {
  const { t } = usePrefs()
  const { session } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const photo = f.get('photo')
    const year = str(f, 'year')
    const tank = str(f, 'tank_liters')
    setError(null)
    setSaving(true)
    try {
      const id = await saveCar({
        id: car?.id, name: String(f.get('name')).trim(), make: str(f, 'make'), model: str(f, 'model'),
        year: year ? Number(year) : null, plate: str(f, 'plate'), color: str(f, 'color'),
        fuel_type: String(f.get('fuel_type')) as FuelType, tank_liters: tank ? Number(tank) : null,
        person_id: str(f, 'person_id'),
        license_ends: str(f, 'license_ends'), insurance_ends: str(f, 'insurance_ends'),
        service_every_km: num(f, 'service_every_km'), service_every_months: num(f, 'service_every_months'),
        last_service_date: str(f, 'last_service_date'), last_service_km: num(f, 'last_service_km'),
      })
      if (photo instanceof File && photo.size > 0 && session) {
        await setCarPhoto(car ?? ({ id, photo_path: null } as Car), session.user.id, photo)
      }
      onSaved(id)
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }
  const act = async (fn: () => Promise<void>, done: () => void) => {
    setError(null)
    setSaving(true)
    try {
      await fn()
      done()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{t(car ? 'car.edit' : 'car.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('car.name')} htmlFor="car-name" className="col-span-2">
            <Input id="car-name" name="name" required autoFocus={!car} defaultValue={car?.name} />
          </Field>
          <Field label={t('car.make')} htmlFor="car-make"><Input id="car-make" name="make" defaultValue={car?.make ?? ''} /></Field>
          <Field label={t('car.model')} htmlFor="car-model"><Input id="car-model" name="model" defaultValue={car?.model ?? ''} /></Field>
          <Field label={t('car.year')} htmlFor="car-year">
            <Input id="car-year" name="year" type="number" inputMode="numeric" min="1950" max="2100" defaultValue={car?.year ?? ''} />
          </Field>
          <Field label={t('car.plate')} htmlFor="car-plate"><Input id="car-plate" name="plate" defaultValue={car?.plate ?? ''} /></Field>
          <Field label={t('car.color')} htmlFor="car-color"><Input id="car-color" name="color" defaultValue={car?.color ?? ''} /></Field>
          <Field label={t('car.fuel')} htmlFor="car-fuel">
            <NativeSelect id="car-fuel" name="fuel_type" defaultValue={car?.fuel_type ?? '92'} className="w-full">
              {FUEL_TYPES.map((ft) => <NativeSelectOption key={ft} value={ft}>{ft}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('car.tank')} htmlFor="car-tank">
            <Input id="car-tank" name="tank_liters" type="number" inputMode="decimal" step="0.1" min="0.1" defaultValue={car?.tank_liters ?? ''} />
          </Field>
          {people.some((p) => !p.is_home) && (
            <Field label={t('car.driver')} htmlFor="car-driver">
              <PersonSelect id="car-driver" name="person_id" people={people.filter((p) => !p.is_home)} defaultValue={car?.person_id} />
            </Field>
          )}
          <h3 className="col-span-2 mt-1 text-sm font-medium">{t('car.papers')}</h3>
          <Field label={t('car.licenseEnds')} htmlFor="car-license">
            <Input id="car-license" name="license_ends" type="date" defaultValue={car?.license_ends ?? ''} />
          </Field>
          <Field label={t('car.insuranceEnds')} htmlFor="car-insurance">
            <Input id="car-insurance" name="insurance_ends" type="date" defaultValue={car?.insurance_ends ?? ''} />
          </Field>
          <h3 className="col-span-2 mt-1 text-sm font-medium">{t('car.service')}</h3>
          <Field label={t('car.serviceEveryKm')} htmlFor="car-every-km">
            <Input id="car-every-km" name="service_every_km" type="number" inputMode="numeric" min="1" step="1" defaultValue={car?.service_every_km ?? ''} />
          </Field>
          <Field label={t('car.serviceEveryMonths')} htmlFor="car-every-months">
            <Input id="car-every-months" name="service_every_months" type="number" inputMode="numeric" min="1" max="120" step="1" defaultValue={car?.service_every_months ?? ''} />
          </Field>
          <Field label={t('car.lastService')} htmlFor="car-last-service">
            <Input id="car-last-service" name="last_service_date" type="date" defaultValue={car?.last_service_date ?? ''} />
          </Field>
          <Field label={t('car.lastServiceKm')} htmlFor="car-last-km">
            <Input id="car-last-km" name="last_service_km" type="number" inputMode="numeric" min="0" step="1" defaultValue={car?.last_service_km ?? ''} />
          </Field>
          <Field label={t('car.photo')} htmlFor="car-photo" className="col-span-2">
            <div className="flex items-center gap-3">
              {car && <CarPhoto car={car} />}
              <Input id="car-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" />
            </div>
          </Field>
          {car?.photo_path && (
            <Button type="button" variant="outline" size="sm" className="col-span-2 justify-self-start" disabled={saving}
              onClick={() => void act(() => removeCarPhoto(car), () => onSaved(car.id))}>{t('car.removePhoto')}</Button>
          )}
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            {car && (
              <Button type="button" variant="destructive" className="sm:me-auto" disabled={saving}
                onClick={() => { if (confirm(t('car.confirmDelete'))) void act(() => deleteCar(car), onDeleted) }}>
                {t('common.delete')}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
