import { useMemo, useState, useEffect, useCallback } from 'preact/hooks'
import { Activity, Building2, Database, RefreshCw, ShieldCheck } from 'lucide-react'
import { DataTable, type DataTableColumn } from '../../app/components/ui/DataTable'
import { MetricCard, PageHeader, StatusBadge } from '../components/Primitives'
import { useCadAuth } from '../context/AuthContext'
import { cadApi } from '../api/cad-api'
import type { Tenant } from '../types'

export function PlatformOverviewView({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const { availableTenants } = useCadAuth()
  const [tenantsList, setTenantsList] = useState<Tenant[]>(availableTenants)
  const [auditCount, setAuditCount] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(false)

  const refreshPlatform = useCallback(async () => {
    setLoading(true)
    try {
      const [fetchedTenants, recentAudit] = await Promise.all([
        cadApi.getTenants(),
        cadApi.getAuditLogs('all', 50).catch(() => []),
      ])
      setTenantsList(fetchedTenants)
      setAuditCount(recentAudit.length)
    } catch (err) {
      console.warn('[PlatformOverview] Failed to refresh estate metrics:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshPlatform()
  }, [refreshPlatform])

  const activeData = tenantsList.length > 0 ? tenantsList : availableTenants
  const tenants = activeData.length

  const columns: DataTableColumn<Tenant>[] = useMemo(
    () => [
      {
        id: 'name',
        header: 'Tenant',
        kind: 'name',
        priority: 1,
        sortable: true,
        accessor: (t) => t.name,
        cell: (val) => <span className="font-semibold text-strong">{String(val)}</span>,
      },
      {
        id: 'rule_pack',
        header: 'Rule pack',
        kind: 'text',
        priority: 2,
        accessor: (t) => t.config.rule_pack || 'Platform default',
      },
      {
        id: 'service',
        header: 'Service',
        kind: 'status',
        priority: 1,
        accessor: () => 'Operational',
        cell: () => <StatusBadge tone="success">Operational</StatusBadge>,
      },
      {
        id: 'actions',
        header: 'Configuration',
        kind: 'actions',
        priority: 1,
        accessor: (t) => t.id,
        cell: () => (
          <button
            type="button"
            className="font-semibold text-brand-hover hover:underline cursor-pointer rounded px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            onClick={() => onNavigate('settings')}
          >
            Review
          </button>
        ),
      },
    ],
    [onNavigate],
  )

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Platform control"
        title="Tenant health at a glance"
        description="Monitor the multi-tenant estate, isolate exceptions, and keep operational changes traceable."
        actions={
          <div className="flex items-center gap-2">
            <button type="button" className="ui-button ui-button-secondary" onClick={refreshPlatform}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              className="ui-button ui-button-secondary"
              onClick={() => onNavigate('audit')}
            >
              Open audit trail
            </button>
          </div>
        }
      />

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Active tenants"
          value={String(tenants)}
          detail="Tenants with service access"
          icon={Building2}
          tone="info"
        />
        <MetricCard
          label="Platform health"
          value="Operational"
          detail="API and audit gateway active"
          icon={Activity}
          tone="success"
        />
        <MetricCard
          label="Audit events"
          value={String(auditCount)}
          detail="Hash-chained platform entries"
          icon={ShieldCheck}
          tone={auditCount > 0 ? 'success' : 'neutral'}
        />
        <MetricCard
          label="Active status"
          value={String(activeData.filter((t) => t.status === 'active').length)}
          detail="Tenants in active state"
          icon={Database}
          tone="neutral"
        />
      </section>

      <section className="ui-card overflow-hidden">
        <div className="flex flex-col justify-between gap-3 border-b border-border-subtle p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-bold text-strong">Tenant portfolio</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              A focused operational list replaces endless global configuration scrolling.
            </p>
          </div>
          <button
            type="button"
            className="ui-button ui-button-primary"
            onClick={() => onNavigate('settings')}
          >
            Platform settings
          </button>
        </div>

        <div className="p-4">
          <DataTable
            isLoading={loading}
            columns={columns}
            data={activeData}
            keyExtractor={(t) => t.id}
            caption="Tenant portfolio"
            rowLabel={(t) => t.name}
            emptyTitle="No tenants provisioned yet."
            emptyDescription="Tenants assigned to your administrative session will appear here."
          />
        </div>
      </section>
    </div>
  )
}
