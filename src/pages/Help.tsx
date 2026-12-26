import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { PageHeader } from '@/components/common'
import { useOnboarding } from '@/components/tour/Onboarding'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { GUIDES, HELP_SECTIONS, type Guide } from '@/help/guides'
import { usePrefs } from '@/lib/prefs'
import { TOUR_NAMES, TOURS, type TourName } from '@/lib/tours'
import { cn } from '@/lib/utils'

/** A guide's paragraphs; lines starting with "- " become a list. */
function Body({ lines }: { lines: string[] }) {
  const blocks: (string | string[])[] = []
  for (const line of lines) {
    if (!line.startsWith('- ')) blocks.push(line)
    else if (Array.isArray(blocks.at(-1))) (blocks.at(-1) as string[]).push(line.slice(2))
    else blocks.push([line.slice(2)])
  }
  return blocks.map((b, i) => (Array.isArray(b)
    ? <ul key={i} className="list-disc ps-5">{b.map((x, j) => <li key={j}>{x}</li>)}</ul>
    : <p key={i}>{b}</p>))
}

/** Help (Stage 6): the guided tours with their progress, and every guide by topic, searchable, in both languages. */
export default function HelpPage() {
  const { t, lang } = usePrefs()
  const { state, startTour, showWelcome } = useOnboarding()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const q = query.trim().toLowerCase()
  const matches = (g: Guide) => !q || [g.title[lang], ...g.body[lang]].join(' ').toLowerCase().includes(q)
  const found = GUIDES.filter(matches)
  const progress = (id: TourName) => state?.tours?.[id]

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={t('nav.help')}>
        <Button variant="outline" onClick={showWelcome}>{t('help.restart')}</Button>
      </PageHeader>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">{t('help.tours')}</h2>
        <ul className="divide-y rounded-lg border bg-card">
          {TOUR_NAMES.map((id) => {
            const at = progress(id)
            return (
              <li key={id} className="flex items-center justify-between gap-3 p-3">
                <span className="text-sm">
                  {t(TOURS[id].name)}
                  {at === 'done' && <span className="text-muted-foreground"> · {t('help.tourDone')}</span>}
                  {typeof at === 'number' && at > 0 && (
                    <span className="text-muted-foreground"> · {t('tour.of').replace('{x}', String(at + 1)).replace('{y}', String(TOURS[id].steps.length))}</span>
                  )}
                </span>
                <Button size="sm" variant="outline" onClick={() => startTour(id)}>
                  {t(typeof at === 'number' && at > 0 ? 'help.resume' : 'help.showMe')}
                </Button>
              </li>
            )
          })}
        </ul>
      </section>

      <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('help.search')} aria-label={t('help.search')} />
      {found.length === 0 && <p className="text-sm text-muted-foreground">{t('help.noResults')}</p>}

      {HELP_SECTIONS.map((section) => {
        const list = found.filter((g) => g.section === section.id)
        if (!list.length) return null
        return (
          <section key={section.id} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">{section.title[lang]}</h2>
            <ul className="divide-y rounded-lg border bg-card">
              {list.map((g) => {
                // a search opens every guide it found
                const shown = !!q || open === g.id
                return (
                  <li key={g.id}>
                    <button type="button" aria-expanded={shown} onClick={() => setOpen(open === g.id ? null : g.id)}
                      className="flex w-full items-center justify-between gap-3 p-3 text-start text-sm font-medium hover:bg-muted/50">
                      {g.title[lang]}
                      <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', shown && 'rotate-180')} />
                    </button>
                    {shown && (
                      <div className="flex flex-col gap-2 px-3 pb-3 text-sm text-muted-foreground">
                        <Body lines={g.body[lang]} />
                        {g.tour && g.tour in TOURS && (
                          <Button size="sm" variant="outline" className="self-start" onClick={() => startTour(g.tour as TourName)}>
                            {t('help.showMe')}
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
