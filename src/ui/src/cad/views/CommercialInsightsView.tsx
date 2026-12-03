// src/ui/src/cad/views/CommercialInsightsView.tsx
import { useEffect, useState, useCallback } from 'preact/hooks'
import { BarChart3, RefreshCw, ShieldCheck, TrendingUp, UsersRound } from 'lucide-react'
import { MetricCard, PageHeader } from '../components/Primitives'
import { cadApi } from '../api/cad-api'

interface CommercialProgramme {
  label: string
  adherencePct: number
  cohortCount?: number
}

interface CommercialInsightsProps {
  programmes?: CommercialProgramme[]
}

export function CommercialInsightsView({ programmes }: CommercialInsightsProps) {
  const [liveProgrammes, setLiveProgrammes] = useState<CommercialProgramme[]>(programmes || [])
  const [smallCellK, setSmallCellK] = useState<number>(5)
  const [loading, setLoading] = useState<boolean>(!programmes)
  const [loadError, setLoadError] = useState<string | null>(null)

  const fetchInsights = useCallback(async () => {
    if (programmes) return
    setLoading(true)
    setLoadError(null)
    try {
      const res = await cadApi.getCommercialInsights()
      setLiveProgrammes(res.programmes || [])
      if (res.small_cell_k) setSmallCellK(res.small_cell_k)
    } catch (err: any) {
      setLiveProgrammes([])
      setLoadError(err?.message || 'Unable to load privacy-preserving commercial aggregates.')
    } finally {
      setLoading(false)
    }
  }, [programmes])

  useEffect(() => {
    if (programmes) {
      setLiveProgrammes(programmes)
      setLoading(false)
    } else {
      fetchInsights()
    }
  }, [programmes, fetchInsights])

  const items = programmes ?? liveProgrammes
  const hasData = items.length > 0

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Commercial intelligence"
        title="Aggregate adoption, without patient exposure"
        description={`Executive reporting enforces k>=${smallCellK} small-cell suppression before metrics leave the server.`}
        actions={
          !programmes ? (
            <button type="button" className="ui-button ui-button-secondary" onClick={fetchInsights}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
          ) : undefined
        }
      />
      {loadError && (
        <div role="alert" className="rounded-xl border border-status-critical/30 bg-status-critical-subtle p-4 flex items-center justify-between text-xs text-status-critical">
          <span>{loadError}</span>
          <button type="button" onClick={fetchInsights} className="px-3 py-1 rounded-lg border border-status-critical/40 bg-surface text-strong cursor-pointer font-semibold">
            Retry
          </button>
        </div>
      )}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Active cohorts"
          value={hasData ? String(items.length) : '—'}
          detail={hasData ? 'Cohorts meeting k-anonymity threshold' : 'No aggregate cohorts above k-threshold'}
          icon={UsersRound}
          tone="info"
        />
        <MetricCard
          label="Target adherence"
          value={
            hasData
              ? `${Math.round(
                  items.reduce((acc, p) => acc + p.adherencePct, 0) / items.length,
                )}%`
              : '—'
          }
          detail="Aggregate clinical programme measure"
          icon={TrendingUp}
          tone={hasData ? 'success' : 'neutral'}
        />
        <MetricCard
          label="Privacy status"
          value={`k >= ${smallCellK}`}
          detail="Small-cell suppression enforced server-side"
          icon={ShieldCheck}
          tone="success"
        />
        <MetricCard
          label="Consented events"
          value={
            hasData
              ? String(items.reduce((acc, p) => acc + (p.cohortCount || 0), 0))
              : '—'
          }
          detail="Statutory purpose C4 aggregate base"
          icon={BarChart3}
          tone={hasData ? 'info' : 'neutral'}
        />
      </section>
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <article className="ui-card p-4 xl:col-span-2">
          <h2 className="font-bold text-strong">
            Programme adoption
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Only aggregate cohort counts and compliance measures are available in this role.
          </p>
          <div className="mt-5 space-y-4">
            {hasData ? (
              items.map((p) => (
                <div key={p.label}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-strong">
                      {p.label}
                    </span>
                    <span className="text-xs font-semibold text-muted-foreground">
                      {p.adherencePct}% adherence
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-full rounded-full bg-brand"
                      style={{ width: `${p.adherencePct}%` }}
                    />
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-border-subtle p-6 text-center text-sm text-muted-foreground">
                No active programme adoption data above k-anonymity threshold.
              </div>
            )}
          </div>
        </article>
        <aside className="ui-card p-4">
          <p className="ui-eyebrow">Reporting scope</p>
          <h2 className="mt-1 font-bold text-[color:var(--color-text-strong)]">Safe by default</h2>
          <ul className="mt-4 space-y-3 text-sm text-[color:var(--color-text-muted)]">
            <li>• Patient references never enter commercial reports.</li>
            <li>• Cohorts below the tenant’s small-cell threshold are withheld.</li>
            <li>• Revenue and conversion remain unavailable until an approved source is connected.</li>
          </ul>
        </aside>
      </section>
    </div>
  )
}
