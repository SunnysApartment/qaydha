import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { ErrorBox, Loading, MonthNav, PageHeader } from '@/components/common'
import { CommitmentsTab } from '@/components/reports/CommitmentsTab'
import { ForecastTab } from '@/components/reports/ForecastTab'
import { MonthTab } from '@/components/reports/MonthTab'
import { YearTab } from '@/components/reports/YearTab'
import { Button } from '@/components/ui/button'
import type { TranslationKey } from '@/i18n/en'
import { currentMonth } from '@/lib/calculations'
import { numberLocale } from '@/lib/display'
import { useBasics } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { withParam } from '@/lib/urlView'

const TABS = ['month', 'year', 'forecast', 'commitments'] as const
type Tab = (typeof TABS)[number]
const TAB_LABEL: Record<Tab, TranslationKey> = {
  month: 'rep.tabMonth', year: 'rep.tabYear', forecast: 'rep.tabForecast', commitments: 'rep.tabCommitments',
}
const TAB_KEY = 'raqib.reports.tab'

// ?tab= wins, else this device's last tab. A private window or a bad stored value falls back to Month.
function readTab(fromUrl: string | null): Tab {
  const named = TABS.find((x) => x === fromUrl)
  if (named) return named
  try {
    const v = localStorage.getItem(TAB_KEY)
    return TABS.find((x) => x === v) ?? 'month'
  } catch {
    return 'month'
  }
}

function YearNav({ year, onChange }: { year: number; onChange: (y: number) => void }) {
  const { t, lang } = usePrefs()
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon" aria-label={t('rep.prevYear')} onClick={() => onChange(year - 1)}>
        <ChevronLeft className="rtl:rotate-180" />
      </Button>
      <span className="min-w-16 text-center text-sm font-medium tabular-nums">
        {new Intl.NumberFormat(numberLocale(lang), { useGrouping: false }).format(year)}
      </span>
      <Button variant="ghost" size="icon" aria-label={t('rep.nextYear')} onClick={() => onChange(year + 1)}>
        <ChevronRight className="rtl:rotate-180" />
      </Button>
    </div>
  )
}

export default function Reports() {
  const { t } = usePrefs()
  const [params, setParams] = useSearchParams()
  // The address wins (so ?tab=year opens Year even while Reports is open), else this device's last tab.
  const [stored, setStored] = useState<Tab>(() => readTab(null))
  const tab = TABS.find((x) => x === params.get('tab')) ?? stored
  const [month, setMonth] = useState(currentMonth())
  const [year, setYear] = useState(Number(currentMonth().slice(0, 4)))
  const basics = useBasics()
  const b = basics.data

  const pick = (v: Tab) => {
    if (v === 'year' && tab !== 'year') setYear(Number(month.slice(0, 4))) // open on the year being viewed
    setStored(v)
    if (params.get('tab')) setParams((p) => withParam(p, 'tab', v, ''), { replace: true })
    try {
      localStorage.setItem(TAB_KEY, v)
    } catch {
      // not remembered on this device
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.reports')}>
        {tab === 'month' && <MonthNav month={month} onChange={setMonth} />}
        {tab === 'year' && <YearNav year={year} onChange={setYear} />}
      </PageHeader>

      <div className="flex flex-wrap gap-1">
        {TABS.map((v) => (
          <Button key={v} size="sm" variant={tab === v ? 'default' : 'outline'} aria-pressed={tab === v} onClick={() => pick(v)}>
            {t(TAB_LABEL[v])}
          </Button>
        ))}
      </div>

      {basics.error && <ErrorBox message={basics.error} onRetry={basics.reload} />}
      {!b ? (!basics.error && <Loading />) : tab === 'month' ? (
        <MonthTab month={month} basics={b} />
      ) : tab === 'year' ? (
        <YearTab year={year} basics={b} onPickMonth={(m) => { setMonth(m); pick('month') }} />
      ) : tab === 'forecast' ? (
        <ForecastTab basics={b} />
      ) : (
        <CommitmentsTab basics={b} />
      )}
    </div>
  )
}
