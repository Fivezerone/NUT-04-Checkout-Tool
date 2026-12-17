// src/ui/src/cad/views/DieticianInsightsView.tsx
import { useEffect, useState, useCallback } from 'preact/hooks'
import { BarChart3, CalendarDays, LineChart, RefreshCw, Users } from 'lucide-react'
import { ChartBox } from '../../app/components/ChartBox'
import { LineTrend, type TrendPoint } from '../../app/components/charts/Charts'
import { MetricCard, PageHeader, StatusBadge } from '../components/Primitives'
import { cadApi } from '../api/cad-api'

interface DieticianInsightsProps {
  onNavigate: (tab: string) => void
  cohortTrend?: TrendPoint[]
}

export function DieticianInsightsView({ onNavigate, cohortTrend }: DieticianInsightsProps) {
  const [liveTrend, setLiveTrend] = useState<TrendPoint[]>(cohortTrend || [])
  const [loading, setLoading] = useState<boolean>(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const loadInsights = useCallback(async () => {
    if (!cohortTrend) {
      setLiveTrend([])
      setLoading(false)
      setLoadError(null)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const res = await cadApi.getDieticianInsights()
      setLiveTrend(res.cohortTrend || [])
    } catch (err: any) {
      setLiveTrend([])
      setLoadError(err?.message || 'Unable to load dietetic cohort insights.')
    } finally {
      setLoading(false)
    }
  }, [cohortTrend])

  useEffect(() => {
    if (cohortTrend) {
      setLiveTrend(cohortTrend)
      setLoading(false)
    } else {
      setLiveTrend([])
      setLoading(false)
    }
  }, [cohortTrend])

  const points = cohortTrend ?? liveTrend
  const hasData = points.length > 0

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Read-only nutrition insights"
        title="See dietary change over time"
        description="Longitudinal trends are paired with plain-language summaries and remain read-only for dietetic review."
        actions={
          <div className="flex items-center gap-2">
            {!cohortTrend && (
              <button type="button" className="ui-button ui-button-secondary" onClick={loadInsights}>
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
                Refresh
              </button>
            )}
            <button type="button" className="ui-button ui-button-secondary" onClick={() => onNavigate('consent')}>
              Review data scope
            </button>
          </div>
        }
      />
      {loadError && (
        <div role="alert" className="rounded-xl border border-status-critical/30 bg-status-critical-subtle p-4 flex items-center justify-between text-xs text-status-critical">
          <span>{loadError}</span>
          <button type="button" onClick={loadInsights} className="px-3 py-1 rounded-lg border border-status-critical/40 bg-surface text-strong cursor-pointer font-semibold">
            Retry
          </button>
        </div>
      )}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard
          label="Tracked buckets"
          value={hasData ? String(points.length) : '—'}
          detail={hasData ? 'Within authorized scope' : 'No cohort data connected'}
          icon={Users}
          tone="info"
        />
        <MetricCard
          label="Trend direction"
          value={hasData ? 'Active' : '—'}
          detail={hasData ? 'Derived from consented events' : 'No longitudinal events recorded'}
          icon={LineChart}
          tone={hasData ? 'success' : 'neutral'}
        />
        <MetricCard
          label="Review cadence"
          value="Weekly"
          detail="Scheduled clinical dietetic review"
          icon={CalendarDays}
          tone="neutral"
        />
      </section>
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <article className="ui-card p-4 xl:col-span-2">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
            <div>
              <h2 className="font-bold text-strong">
                Nutrient trajectory
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Sodium is the focal line; sugar is shown as supporting context.
              </p>
            </div>
            {hasData && <StatusBadge tone="success">Active trend</StatusBadge>}
          </div>
          <div className="mt-4">
            {hasData ? (
              <ChartBox height={280}>
                {(size) => (
                  <LineTrend
                    data={points}
                    size={size}
                    showSodium
                    showSugar
                    primaryKey="sodium"
                  />
                )}
              </ChartBox>
            ) : (
              <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-border-subtle p-8 text-center text-sm text-muted-foreground">
                <BarChart3 className="mb-2 h-8 w-8 text-muted-foreground" aria-hidden="true" />
                <p className="font-semibold text-strong">
                  No cohort trend data available
                </p>
                <p className="mt-1 max-w-sm text-xs">
                  Longitudinal dietetic trends will populate as linked patients sync consented
                  grocery purchase events.
                </p>
              </div>
            )}
          </div>
        </article>
        <aside className="ui-card p-4">
          <div className="flex items-center gap-2">
            <span className="metric-icon metric-icon-info">
              <BarChart3 size={20} />
            </span>
            <h2 className="font-bold text-[color:var(--color-text-strong)]">Interpretation</h2>
          </div>
          <dl className="mt-4 space-y-3 text-sm">
            <div>
              <dt className="ui-eyebrow">Data source</dt>
              <dd className="mt-1 font-semibold text-[color:var(--color-text-strong)]">
                Consented shopping ledger
              </dd>
            </div>
            <div>
              <dt className="ui-eyebrow">Status</dt>
              <dd className="mt-1 text-[color:var(--color-text-muted)]">
                {hasData
                  ? 'Active cohort measurements available.'
                  : 'Awaiting initial cohort sync.'}
              </dd>
            </div>
            <div>
              <dt className="ui-eyebrow">Data handling</dt>
              <dd className="mt-1 text-[color:var(--color-text-muted)]">
                Metrics are derived from consented shopping events only.
              </dd>
            </div>
          </dl>
        </aside>
      </section>
    </div>
  )
}
