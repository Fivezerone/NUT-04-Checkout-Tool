import { useState, useEffect, useMemo, useRef } from 'preact/hooks'
import { lazy, Suspense } from 'preact/compat'
import { Route, Router, Switch } from 'wouter'
import { useHashLocation } from 'wouter/use-hash-location'
import {
  Home,
  Clock,
  HeartPulse,
  ShieldCheck,
  ArrowLeft,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { toast } from 'sonner'
import { ChartBox } from './ChartBox'
import { DonutChart, LineTrend, StackedHBarChart, type StackedHBar } from './charts/Charts'
import { GradeBadge } from './ui/GradeBadge'
import { KpiCard } from './ui/KpiCard'
import { TargetMeter } from './ui/TargetMeter'
import { ConditionChip } from './ui/ConditionChip'
import type { LegalDoc } from '../legal/decoyLegalDocs'

const ShopperHistoryPanel = lazy(() => import('./ShopperHistoryPanel'))
const ShopperCarePlanTab = lazy(() =>
  import('./ShopperAccountTabs').then((m) => ({ default: m.ShopperCarePlanTab })),
)
const ShopperPrivacyTab = lazy(() =>
  import('./ShopperAccountTabs').then((m) => ({ default: m.ShopperPrivacyTab })),
)
const ConsentDocModal = lazy(() =>
  import('./ConsentDocModal').then((m) => ({ default: m.ConsentDocModal })),
)
const ConfirmDialog = lazy(() =>
  import('./ui/ConfirmDialog').then((m) => ({ default: m.ConfirmDialog })),
)
import {
  getEntriesInRange,
  purgeAll,
  deleteLedgerEntry,
  purgeLedgerOlderThan,
  resolveTimeframe,
  calculateAnalytics,
} from '../lib/db'
import {
  getTimeframe,
  retentionCutoff,
  TIMEFRAME_OPTIONS,
  type TimeframeKey,
} from '../lib/timeframes'
import {
  GRADE_ORDER,
  gradeColorVar,
  type ShoppingLedgerRow,
  type Grade,
  type DashboardViewModel,
} from '../lib/nutriscore'
import { useTheme } from '../context/ThemeContext'
import type { ChromeExtensionStorage } from '../../services/storage'

import type { DisplayLanguage } from './ShopperAccountTabs'

export type ShopperDestination = 'home' | 'history' | 'careplan' | 'privacy'

export interface ShopperShellProps {
  onBack: () => void
}

const RETAILER_OPTIONS = [
  { value: 'all', label: 'All Retailers' },
  { value: 'NAIVAS', label: 'Naivas' },
  { value: 'CARREFOUR', label: 'Carrefour' },
  { value: 'QUICKMART', label: 'Quickmart' },
] as const

type RetailerKey = (typeof RETAILER_OPTIONS)[number]['value']

const ROUTE_BY_DEST: Record<ShopperDestination, string> = {
  home: '/overview',
  history: '/history',
  careplan: '/care',
  privacy: '/privacy',
}

function destinationFromPath(path: string): ShopperDestination {
  const clean = (path || '/').toLowerCase()
  if (clean.startsWith('/history')) return 'history'
  if (clean.startsWith('/care')) return 'careplan'
  if (clean.startsWith('/privacy')) return 'privacy'
  return 'home'
}

function isEntryFlagged(item: ShoppingLedgerRow): boolean {
  const rf = (item as ShoppingLedgerRow & { riskFlags?: Record<string, boolean> }).riskFlags
  if (rf && (rf.diabetes || rf.hypertension || rf.renal || rf.obesity || rf.cvd)) {
    return true
  }
  const snap = item.nutritionSnapshot
  const sod = snap?.sodiumMg ?? null
  const sug = snap?.sugarsG ?? null
  const sat = snap?.satFatG ?? null
  return (sod !== null && sod > 600) || (sug !== null && sug > 10) || (sat !== null && sat > 5)
}

function ShopperShellInner({ onBack }: ShopperShellProps) {
  const [location, setLocation] = useHashLocation()
  const destination = destinationFromPath(location)

  const [entries, setEntries] = useState<ShoppingLedgerRow[]>([])
  const [loading, setLoading] = useState(true)
  const [range, setRange] = useState<TimeframeKey>('week')
  const [retailerFilter, setRetailerFilter] = useState<RetailerKey>('all')
  const [selectedGrade, setSelectedGrade] = useState<string | null>(null)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [activeLegalDoc, setActiveLegalDoc] = useState<LegalDoc | null>(null)
  const [userData, setUserData] = useState<Partial<ChromeExtensionStorage> | null>(null)
  const [language, setLanguage] = useState<DisplayLanguage>('en')
  const timeframeRefs = useRef<Array<HTMLButtonElement | null>>([])
  const { activeTheme } = useTheme()

  const navigateTo = (dest: ShopperDestination) => {
    setLocation(ROUTE_BY_DEST[dest])
  }

  const loadData = async () => {
    try {
      setLoading(true)
      const cutoff = retentionCutoff()
      await purgeLedgerOlderThan(cutoff)
      const retained = await getEntriesInRange(cutoff, Date.now())
      setEntries(retained)
    } catch (err) {
      console.warn('[ShopperShell] Load error:', err)
      toast.error('Failed to load shopping records')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get(null, (res) => {
        const stored = res as Partial<ChromeExtensionStorage>
        setUserData(stored)
        if (stored?.preferred_language === 'en' || stored?.preferred_language === 'sw') {
          setLanguage(stored.preferred_language)
        }
      })
    } else if (typeof localStorage !== 'undefined') {
      const savedLang = localStorage.getItem('ns_lang')
      if (savedLang === 'en' || savedLang === 'sw') {
        setLanguage(savedLang)
      }
    }
  }, [])

  const handleLanguageChange = (next: DisplayLanguage) => {
    setLanguage(next)
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ preferred_language: next })
    } else if (typeof localStorage !== 'undefined') {
      localStorage.setItem('ns_lang', next)
    }
    toast.success('Display language updated')
  }

  const filtered = useMemo(() => {
    const tf = getTimeframe(range)
    const cutoff = retentionCutoff()
    const effectiveStart = Math.max(tf.start, cutoff)
    return entries.filter((e) => {
      const inTime = e.addedAt >= effectiveStart && e.addedAt <= tf.end
      const inRetailer =
        retailerFilter === 'all' || (e.retailer && e.retailer.toUpperCase() === retailerFilter)
      return inTime && inRetailer && e.status !== 'removed'
    })
  }, [entries, range, retailerFilter])

  const drillDownFiltered = useMemo(() => {
    if (!selectedGrade) return filtered
    return filtered.filter((e) => (e.gradeSnapshot || (e as { grade?: string }).grade) === selectedGrade)
  }, [filtered, selectedGrade])

  const analytics = useMemo<DashboardViewModel | null>(() => {
    if (!entries.length) return null
    return calculateAnalytics(filtered, entries.length, resolveTimeframe(range))
  }, [filtered, entries.length, range])

  const basketData = useMemo(() => {
    if (!analytics) return []
    return GRADE_ORDER.map((g) => ({
      grade: g,
      value: analytics.basketQuality.distribution[g] || 0,
    }))
  }, [analytics])

  const totalRated = useMemo(() => {
    if (!analytics) return 0
    const dist = analytics.basketQuality.distribution
    return (dist.A || 0) + (dist.B || 0) + (dist.C || 0) + (dist.D || 0) + (dist.E || 0)
  }, [analytics])

  const goodCount = useMemo(() => {
    if (!analytics) return 0
    const dist = analytics.basketQuality.distribution
    return (dist.A || 0) + (dist.B || 0)
  }, [analytics])

  const qualityPct = totalRated > 0 ? Math.round((goodCount / totalRated) * 100) : 0
  const typicalGrade = totalRated > 0 ? (analytics?.basketQuality.averageGrade as Grade) : null

  const alertCounts = analytics?.healthAlerts || {
    diabetes: 0,
    hypertension: 0,
    cvd: 0,
    kidney: 0,
    obesity: 0,
    flaggedItems: 0,
  }
  const totalAlerts =
    alertCounts.flaggedItems ??
    alertCounts.diabetes +
      alertCounts.hypertension +
      alertCounts.cvd +
      alertCounts.kidney +
      alertCounts.obesity

  // Delta eligibility: require >= 3 items in both current & previous periods, within 3-month cutoff
  const previousPeriodMetrics = useMemo(() => {
    const tf = getTimeframe(range)
    const cutoff = retentionCutoff()
    if (!tf.previous || tf.previous.end < cutoff) return null

    const prevStart = Math.max(cutoff, tf.previous.start)
    const prevEnd = tf.previous.end
    const prevEntries = entries.filter((e) => {
      const inTime = e.addedAt >= prevStart && e.addedAt <= prevEnd
      const inRetailer =
        retailerFilter === 'all' || (e.retailer && e.retailer.toUpperCase() === retailerFilter)
      return inTime && inRetailer && e.status !== 'removed'
    })

    if (prevEntries.length < 3 || filtered.length < 3) return null

    let prevGood = 0
    let prevTotal = 0
    let prevAlerts = 0

    for (const e of prevEntries) {
      const g = (e.gradeSnapshot || (e as { grade?: string }).grade || '').toUpperCase()
      if (g === 'A' || g === 'B') {
        prevGood++
        prevTotal++
      } else if (g === 'C' || g === 'D' || g === 'E') {
        prevTotal++
      }
      if (isEntryFlagged(e)) prevAlerts++
    }

    const prevQualityPct = prevTotal >= 3 ? Math.round((prevGood / prevTotal) * 100) : null
    const periodLabel =
      range === 'week' ? 'vs last week' : range === 'month' ? 'vs last month' : 'vs yesterday'

    return {
      prevTotal,
      prevEntryCount: prevEntries.length,
      prevQualityPct,
      prevAlerts,
      periodLabel,
    }
  }, [entries, filtered.length, range, retailerFilter])

  const abDelta =
    previousPeriodMetrics &&
    previousPeriodMetrics.prevQualityPct !== null &&
    totalRated >= 3
      ? {
          value: qualityPct - previousPeriodMetrics.prevQualityPct,
          label: previousPeriodMetrics.periodLabel,
          favorableDirection: 'up' as const,
        }
      : undefined

  const alertsDelta =
    previousPeriodMetrics && filtered.length >= 3 && previousPeriodMetrics.prevEntryCount >= 3
      ? {
          value: totalAlerts - previousPeriodMetrics.prevAlerts,
          label: previousPeriodMetrics.periodLabel,
          favorableDirection: 'down' as const,
        }
      : undefined

  const nutrientAdherence = useMemo(() => {
    let sodiumOk = 0
    let sugarOk = 0
    let satFatOk = 0
    let totalWithData = 0

    for (const item of filtered) {
      const snap = item.nutritionSnapshot
      const sod = snap?.sodiumMg ?? null
      const sug = snap?.sugarsG ?? null
      const sat = snap?.satFatG ?? null

      if (sod !== null || sug !== null || sat !== null) {
        totalWithData++
        if (sod !== null && sod <= 600) sodiumOk++
        if (sug !== null && sug <= 10) sugarOk++
        if (sat !== null && sat <= 5) satFatOk++
      }
    }

    return {
      total: totalWithData,
      sodiumPct: totalWithData > 0 ? Math.round((sodiumOk / totalWithData) * 100) : 0,
      sugarPct: totalWithData > 0 ? Math.round((sugarOk / totalWithData) * 100) : 0,
      satFatPct: totalWithData > 0 ? Math.round((satFatOk / totalWithData) * 100) : 0,
    }
  }, [filtered])

  const categoryData = useMemo((): StackedHBar[] => {
    const VALID_GRADES = new Set(['A', 'B', 'C', 'D', 'E'])
    const catMap: Record<string, Record<string, { spend: number; count: number }>> = {}
    for (const item of drillDownFiltered) {
      const cat = item.category || 'Other'
      const gr = (item.gradeSnapshot || 'UNKNOWN').toUpperCase()
      if (!VALID_GRADES.has(gr)) continue
      const price = (item.priceSnapshot || 0) * (item.quantity || 1)
      if (!catMap[cat]) catMap[cat] = {}
      if (!catMap[cat][gr]) catMap[cat][gr] = { spend: 0, count: 0 }
      catMap[cat][gr].spend += price
      catMap[cat][gr].count += item.quantity || 1
    }

    const result: StackedHBar[] = []
    for (const [catName, grades] of Object.entries(catMap)) {
      const segments = GRADE_ORDER.filter((g) => (grades[g]?.spend ?? 0) > 0).map((g) => ({
        grade: g,
        price: Math.round(grades[g].spend),
        color: gradeColorVar(g as Grade),
      }))
      if (segments.length === 0) continue
      const totalPrice = segments.reduce((sum, seg) => sum + seg.price, 0)
      const totalItems = GRADE_ORDER.reduce((sum, g) => sum + (grades[g]?.count ?? 0), 0)
      result.push({
        id: catName,
        label: `${catName} (${totalItems})`,
        totalPrice,
        segments,
      })
    }
    return result.sort((a, b) => b.totalPrice - a.totalPrice).slice(0, 6)
  }, [drillDownFiltered])

  // Preserve null gaps instead of coercing missing buckets to 0 (D-36)
  const trendData = useMemo(() => {
    const raw = analytics?.nutrientTrends?.data || []
    const firstNonNull = raw.findIndex(
      (d) => d.sodiumMg !== null || d.sugarsG !== null || d.satFatG !== null,
    )
    const sliced = firstNonNull <= 0 ? raw : raw.slice(firstNonNull)
    const tickMap = new Map((analytics?.nutrientTrends?.ticks || []).map((t) => [t.ts, t.label]))

    return sliced.map((d, i) => {
      const dDate = new Date(d.ts)
      const label =
        tickMap.get(d.ts) ||
        `${dDate.getDate()} ${dDate.toLocaleString('default', { month: 'short' })}`
      return {
        id: `bucket-${d.ts || i}`,
        ts: d.ts,
        label,
        sodium: d.sodiumMg ?? null,
        sugar: d.sugarsG ?? null,
        satFat: d.satFatG ?? null,
        hasData: d.sodiumMg !== null || d.sugarsG !== null || d.satFatG !== null,
      }
    })
  }, [analytics])

  const handleDeleteItem = (id: string) => {
    const itemToDelete = entries.find((e) => e.id === id)
    if (!itemToDelete) return
    setEntries((prev) => prev.filter((e) => e.id !== id))
    let isUndone = false
    const deleteTimer = setTimeout(async () => {
      if (!isUndone) {
        try {
          await deleteLedgerEntry(id)
        } catch (err) {
          console.warn('Failed to delete item from storage', err)
        }
      }
    }, 8000)

    toast('Removed item from ledger', {
      duration: 8000,
      action: {
        label: 'Undo',
        onClick: () => {
          isUndone = true
          clearTimeout(deleteTimer)
          setEntries((prev) => [itemToDelete, ...prev])
          toast.success('Restored item to ledger')
        },
      },
    })
  }

  const handleClearAll = async () => {
    try {
      await purgeAll()
      setEntries([])
      setShowClearConfirm(false)
      toast.success('Shopping records deleted')
    } catch {
      toast.error('Failed to erase shopping history')
    }
  }

  const handleTimeframeKeyDown = (idx: number, e: KeyboardEvent) => {
    const len = TIMEFRAME_OPTIONS.length
    let nextIdx: number | null = null
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % len
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + len) % len
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = len - 1
    if (nextIdx !== null) {
      e.preventDefault()
      setRange(TIMEFRAME_OPTIONS[nextIdx].key)
      timeframeRefs.current[nextIdx]?.focus()
    }
  }

  const clinicName = userData?.tenant_name || 'Primary Care Clinical Unit'

  const renderOverview = () => (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          variant="hero"
          label="Basket Quality"
          value={totalRated > 0 ? `${qualityPct}%` : '—'}
          unit={totalRated > 0 ? 'rated A–B' : ''}
          subtitle={
            totalRated > 0 ? `Grade ${typicalGrade || '—'} typical` : 'No graded purchases'
          }
          delta={abDelta}
          tone="mint"
        />
        <KpiCard
          label="Items Chosen"
          value={`${filtered.length}`}
          unit="items"
          subtitle={
            totalRated > 0 ? `${totalRated} of ${filtered.length} graded` : 'Waiting for items'
          }
          tone="neutral"
        />
        <KpiCard
          label="Health Heads-ups"
          value={`${totalAlerts}`}
          unit="flagged"
          subtitle={
            totalAlerts > 0 ? 'Crossed recommended thresholds' : 'Within planned thresholds'
          }
          delta={alertsDelta}
          tone={totalAlerts > 0 ? 'coral' : 'mint'}
          direction={totalAlerts === 0 ? 'favorable' : 'unfavorable'}
        />
        <KpiCard
          label="Nutri-Score A/B"
          value={`${goodCount}`}
          unit="items"
          subtitle={goodCount > 0 ? 'Healthy everyday choices' : 'Explore healthier swaps below'}
          tone="mint"
          direction="favorable"
        />
      </div>

      <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs">
        <div className="border-b border-border-subtle pb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand" aria-hidden="true" />
            <h2 className="text-[14px] font-bold text-strong">
              Care Targets &amp; Nutrient Adherence
            </h2>
          </div>
          <span className="text-[12px] text-muted-foreground">Per 100g guidelines</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4">
          <TargetMeter
            label="Sodium"
            current={nutrientAdherence.sodiumPct}
            max={100}
            unit="%"
            helperText="≤ 600 mg / 100g target"
          />
          <TargetMeter
            label="Sugar"
            current={nutrientAdherence.sugarPct}
            max={100}
            unit="%"
            helperText="≤ 10 g / 100g target"
          />
          <TargetMeter
            label="Saturated Fat"
            current={nutrientAdherence.satFatPct}
            max={100}
            unit="%"
            helperText="≤ 5 g / 100g target"
          />
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs flex flex-col">
          <div className="border-b border-border-subtle pb-2">
            <h3 className="text-[14px] font-bold text-strong">Basket Grade Quality</h3>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              {selectedGrade
                ? `Grade ${selectedGrade}: tap again to clear`
                : 'Nutri-Score breakdown for active items'}
            </p>
          </div>
          <div className="flex-1 py-4 flex flex-col items-center justify-center">
            <ChartBox height={190}>
              {(size) => (
                <DonutChart
                  size={size}
                  selectedId={selectedGrade}
                  onSelect={(id) => setSelectedGrade((cur) => (cur === id ? null : id))}
                  data={basketData.map((d) => ({
                    id: d.grade,
                    label: `Grade ${d.grade}`,
                    value: d.value,
                    color: gradeColorVar(d.grade),
                  }))}
                />
              )}
            </ChartBox>
          </div>
        </section>

        <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs lg:col-span-2 flex flex-col">
          <div className="border-b border-border-subtle pb-2">
            <h3 className="text-[14px] font-bold text-strong">Nutrient Trends</h3>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              {filtered.length >= 3
                ? `Average intake across ${TIMEFRAME_OPTIONS.find((o) => o.key === range)?.label.toLowerCase()}`
                : 'Requires ≥ 3 items for comparison trends'}
            </p>
          </div>
          <div className="flex-1 py-4">
            <ChartBox height={216}>
              {(size) => (
                <LineTrend
                  size={size}
                  data={trendData}
                  showSodium={['hypertension', 'kidney', 'general'].includes(activeTheme)}
                  showSugar={['diabetes', 'obesity', 'general'].includes(activeTheme)}
                  showSatFat={['obesity', 'general'].includes(activeTheme)}
                  primaryKey={['diabetes', 'obesity'].includes(activeTheme) ? 'sugar' : 'sodium'}
                />
              )}
            </ChartBox>
          </div>
        </section>
      </div>

      {categoryData.length > 0 && (
        <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs">
          <div className="border-b border-border-subtle pb-2">
            <h3 className="text-[14px] font-bold text-strong">Category Spend &amp; Quality</h3>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              KES spend by category colored by Nutri-Score grade
            </p>
          </div>
          <div className="pt-4">
            <ChartBox height={Math.max(160, 52 * categoryData.length + 36)}>
              {(size) => <StackedHBarChart data={categoryData} size={size} />}
            </ChartBox>
          </div>
        </section>
      )}

      <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-border-subtle pb-3">
          <h3 className="text-[14px] font-bold text-strong">Recent Purchases</h3>
          <button
            type="button"
            onClick={() => navigateTo('history')}
            className="text-[12px] font-semibold text-strong hover:underline cursor-pointer rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            View full history &rarr;
          </button>
        </div>
        {filtered.slice(0, 5).length === 0 ? (
          <div className="p-6 text-center text-muted-foreground text-[13px]">
            No items in selected timeframe
          </div>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {filtered.slice(0, 5).map((item) => (
              <li key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <GradeBadge grade={(item.gradeSnapshot || null) as Grade | null} size="sm" />
                  <div className="flex flex-col min-w-0">
                    <span className="text-[13px] font-medium text-strong break-words">
                      {item.name}
                    </span>
                    <span className="text-[12px] text-muted-foreground">
                      {item.retailer} &bull; {new Date(item.addedAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>
                <span className="text-[12px] font-semibold text-strong tabular-nums shrink-0">
                  KES {((item.priceSnapshot || 0) * (item.quantity || 1)).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )

  return (
    <div className="min-h-screen bg-canvas text-foreground pb-6 flex flex-col font-sans text-[1rem]">
      <div className="h-[3px] bg-gradient-to-r from-brand via-status-info to-brand-hover shrink-0" />

      <header className="sticky top-0 z-30 bg-surface border-b border-border-subtle px-4 py-3 shadow-xs">
        <div className="max-w-7xl mx-auto w-full flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to store"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-control text-strong hover:bg-surface-raised transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <h1 className="text-[15px] font-bold text-strong leading-tight">
              Shopping Analytics
            </h1>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1 min-w-0">
            <ConditionChip condition={activeTheme} size="sm" />
            <p className="text-[12px] text-muted-foreground">
              Care clinic: <span className="font-medium text-strong">{clinicName}</span>
            </p>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto w-full p-4 sm:p-6 flex-1 flex flex-col gap-6">
        <div className="w-full flex flex-wrap min-[1140px]:flex-nowrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Timeframe"
            className="inline-flex flex-wrap items-center p-1 bg-surface rounded-xl border border-border-subtle shadow-xs max-w-full"
          >
            {TIMEFRAME_OPTIONS.map((opt, idx) => (
              <button
                key={opt.key}
                ref={(el) => {
                  timeframeRefs.current[idx] = el
                }}
                type="button"
                role="tab"
                aria-selected={range === opt.key}
                tabIndex={range === opt.key ? 0 : -1}
                onKeyDown={(e) => handleTimeframeKeyDown(idx, e)}
                onClick={() => setRange(opt.key)}
                className={`px-2.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus whitespace-nowrap ${
                  range === opt.key
                    ? 'bg-brand text-on-brand shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <nav
            aria-label="Primary destinations"
            className="inline-flex flex-wrap items-center gap-1 bg-surface p-1 rounded-xl border border-border-subtle shadow-xs max-w-full"
          >
            <button
              type="button"
              aria-current={destination === 'home' ? 'page' : undefined}
              onClick={() => navigateTo('home')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus whitespace-nowrap ${
                destination === 'home'
                  ? 'bg-brand text-on-brand shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Home className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Home</span>
            </button>
            <button
              type="button"
              aria-current={destination === 'history' ? 'page' : undefined}
              onClick={() => navigateTo('history')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus whitespace-nowrap ${
                destination === 'history'
                  ? 'bg-brand text-on-brand shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>History ({entries.length})</span>
            </button>
            <button
              type="button"
              aria-current={destination === 'careplan' ? 'page' : undefined}
              onClick={() => navigateTo('careplan')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus whitespace-nowrap ${
                destination === 'careplan'
                  ? 'bg-brand text-on-brand shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <HeartPulse className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Care plan</span>
            </button>
            <button
              type="button"
              aria-current={destination === 'privacy' ? 'page' : undefined}
              onClick={() => navigateTo('privacy')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus whitespace-nowrap ${
                destination === 'privacy'
                  ? 'bg-brand text-on-brand shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Privacy</span>
            </button>
          </nav>

          <div
            role="group"
            aria-label="Filter by retailer"
            className="inline-flex flex-wrap items-center p-1 bg-surface rounded-xl border border-border-subtle shadow-xs max-w-full"
          >
            {RETAILER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={retailerFilter === opt.value}
                onClick={() => setRetailerFilter(opt.value)}
                className={`px-2.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus whitespace-nowrap ${
                  retailerFilter === opt.value
                    ? 'bg-surface-raised text-strong shadow-xs border border-border-control'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center text-muted-foreground flex flex-col items-center justify-center gap-3">
            <RefreshCw className="w-8 h-8 animate-spin text-brand" aria-hidden="true" />
            <span className="text-[13px]">Loading your shopping records...</span>
          </div>
        ) : (
          <Switch>
            <Route path="/overview">{renderOverview()}</Route>
            <Route path="/history">
              <Suspense
                fallback={
                  <div className="p-8 text-center text-[13px] text-muted-foreground">
                    Loading shopping history...
                  </div>
                }
              >
                <ShopperHistoryPanel
                  entries={entries}
                  onRequestClear={() => setShowClearConfirm(true)}
                  onDeleteItem={handleDeleteItem}
                />
              </Suspense>
            </Route>
            <Route path="/care">
              <Suspense
                fallback={
                  <div className="p-8 text-center text-[13px] text-muted-foreground">
                    Loading care plan...
                  </div>
                }
              >
                <ShopperCarePlanTab
                  clinicName={clinicName}
                  language={language}
                  onLanguageChange={handleLanguageChange}
                  onOpenLegal={setActiveLegalDoc}
                />
              </Suspense>
            </Route>
            <Route path="/privacy">
              <Suspense
                fallback={
                  <div className="p-8 text-center text-[13px] text-muted-foreground">
                    Loading privacy controls...
                  </div>
                }
              >
                <ShopperPrivacyTab
                  onRequestClear={() => setShowClearConfirm(true)}
                  onOpenLegal={setActiveLegalDoc}
                />
              </Suspense>
            </Route>
            <Route>{renderOverview()}</Route>
          </Switch>
        )}
      </main>

      {showClearConfirm && (
        <Suspense fallback={null}>
          <ConfirmDialog
            isOpen={showClearConfirm}
            title="Delete All Shopping Records?"
            description="This action is irreversible under Kenya DPA 2019 Section 40. All local purchase histories, basket scores, pending cart syncs, and trend entries will be permanently erased."
            expectedPhrase="DELETE"
            confirmButtonText="Permanently Erase"
            isDestructive
            onConfirm={handleClearAll}
            onCancel={() => setShowClearConfirm(false)}
            onClose={() => setShowClearConfirm(false)}
          />
        </Suspense>
      )}

      {activeLegalDoc !== null && (
        <Suspense fallback={null}>
          <ConsentDocModal
            doc={activeLegalDoc}
            isOpen={activeLegalDoc !== null}
            onClose={() => setActiveLegalDoc(null)}
          />
        </Suspense>
      )}
    </div>
  )
}

export function ShopperShell({ onBack }: ShopperShellProps) {
  return (
    <Router hook={useHashLocation}>
      <ShopperShellInner onBack={onBack} />
    </Router>
  )
}
