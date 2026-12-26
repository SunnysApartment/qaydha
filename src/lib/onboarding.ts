// Onboarding progress (Stage 6), saved with the account: the welcome seen, each tour's step or "done", and the tours
// already offered (so one added later is offered once as new). Pure, so `node --test` runs it.

export type Onboarding = {
  welcomed?: boolean
  tours?: Record<string, number | 'done'>
  seen?: string[]
  /** The newest version whose "What's new" this account has seen. */
  news?: string
}

const union = (a: string[] = [], b: string[]) => [...new Set([...a, ...b])]

/** The step a tour starts from: where it was left, or the first step (once done, it plays from the start again). */
export const resumeAt = (o: Onboarding, id: string): number => {
  const at = o.tours?.[id]
  return typeof at === 'number' ? at : 0
}

export const tourAt = (o: Onboarding, id: string, step: number): Onboarding => ({ ...o, tours: { ...o.tours, [id]: step } })

export const tourDone = (o: Onboarding, id: string): Onboarding =>
  ({ ...o, tours: { ...o.tours, [id]: 'done' }, seen: union(o.seen, [id]) })

/** After the welcome (taken or skipped): every tour there is today counts as seen. */
export const welcomedWith = (o: Onboarding, all: readonly string[]): Onboarding =>
  ({ ...o, welcomed: true, seen: union(o.seen, [...all]) })

/** Tours added since the welcome and not yet seen or done: offered once as "new". */
export const newTours = (o: Onboarding, all: readonly string[]): string[] =>
  o.welcomed ? all.filter((id) => !(o.seen ?? []).includes(id) && o.tours?.[id] !== 'done') : []
