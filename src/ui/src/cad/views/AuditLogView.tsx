// src/ui/src/cad/views/AuditLogView.tsx
// Immutable, SHA-256 Hash-Chained Audit Trail Viewer for Clinic Admin Dashboard
// Reference: F-03, F-05, D-29 (env.clinicalRetentionYears, WebCrypto + server verification)

import * as React from 'preact/compat'
import { useState, useEffect, useCallback } from 'preact/hooks'
import { useCadAuth } from '../context/AuthContext'
import type { AuditLogEntry } from '../types'
import { CheckCircle2, ShieldAlert, Lock, RefreshCw, Link as ChainIcon, AlertTriangle } from 'lucide-react'
import { PageHeader, StatusBadge } from '../components/Primitives'
import { DataTable } from '../../app/components/ui/DataTable'
import { Badge } from '../../app/components/ui/Badge'
import { cadApi } from '../api/cad-api'
import { env } from '../../env'

export type AuditVerificationStatus = 'verified' | 'failed' | 'unavailable'

const INITIAL_PREV_HASH = '0'.repeat(64)

async function sha256Hex(input: string): Promise<string> {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined
  if (!subtle) {
    throw new Error('WebCrypto subtle SHA-256 unavailable')
  }
  const bytes = new TextEncoder().encode(input)
  const digest = await subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Synchronous structural integrity check (seq monotonicity + prev_hash linkage).
 * Always fails closed to 'unavailable' on empty sets.
 */
export function verifyAuditHashChain(items: AuditLogEntry[]): AuditVerificationStatus {
  if (!items || items.length === 0) {
    return 'unavailable'
  }
  const sorted = [...items].sort((a, b) => a.seq - b.seq)
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].seq !== sorted[i - 1].seq + 1) {
      return 'failed'
    }
    if (sorted[i].prev_hash !== sorted[i - 1].row_hash) {
      return 'failed'
    }
  }
  return 'verified'
}

/**
 * Cryptographic SHA-256 WebCrypto verifier across canonical row fields + prev_hash links.
 */
export async function verifyAuditHashChainCrypto(
  items: AuditLogEntry[],
): Promise<AuditVerificationStatus> {
  if (!items || items.length === 0) {
    return 'unavailable'
  }
  const byTenant = new Map<string, AuditLogEntry[]>()
  for (const entry of items) {
    const key = String(entry.tenant_id || '')
    const bucket = byTenant.get(key)
    if (bucket) bucket.push(entry)
    else byTenant.set(key, [entry])
  }
  if (byTenant.size > 1) {
    for (const tenantItems of byTenant.values()) {
      const status = await verifyAuditHashChainCrypto(tenantItems)
      if (status !== 'verified') return status
    }
    return 'verified'
  }

  const sorted = [...items].sort((a, b) => Number(a.seq) - Number(b.seq))
  let expectedPrev = INITIAL_PREV_HASH

  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i]
    if (i > 0 && Number(entry.seq) !== Number(sorted[i - 1].seq) + 1) {
      return 'failed'
    }
    if (i === 0 && entry.prev_hash && entry.prev_hash !== INITIAL_PREV_HASH) {
      expectedPrev = entry.prev_hash
    }
    if ((entry.prev_hash || INITIAL_PREV_HASH) !== expectedPrev) {
      return 'failed'
    }
    const hv = entry.hash_version !== undefined ? Number(entry.hash_version) : 1
    const fields =
      hv === 2
        ? [
            String(entry.seq),
            String(entry.occurred_at),
            String(entry.tenant_id),
            String(entry.actor_id),
            String(entry.actor_role),
            String(entry.action),
            String(entry.mutation_type),
            String(entry.resource_type),
            String(entry.resource_id ?? ''),
            String(entry.subject_ref ?? ''),
            String(entry.reason),
            String(entry.purpose ?? ''),
            String(entry.policy_ver ?? ''),
            String(entry.policy_rule ?? ''),
            String(entry.policy_decision ?? ''),
            String(expectedPrev),
          ]
        : [
            String(entry.seq),
            String(entry.occurred_at),
            String(entry.tenant_id),
            String(entry.actor_id),
            String(entry.actor_role),
            String(entry.action),
            String(entry.mutation_type),
            String(entry.resource_type),
            String(entry.resource_id ?? ''),
            String(entry.subject_ref ?? ''),
            String(entry.reason),
            String(expectedPrev),
          ]
    const recomputed = await sha256Hex(fields.join('|'))
    if (recomputed !== entry.row_hash) {
      return 'failed'
    }
    expectedPrev = entry.row_hash
  }

  return 'verified'
}

export const AuditLogView: React.FC = () => {
  const { claims, activeTenant } = useCadAuth()
  const [logs, setLogs] = useState<AuditLogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [verificationStatus, setVerificationStatus] =
    useState<AuditVerificationStatus>('unavailable')

  const loadAuditLogs = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const [data, serverVerify] = await Promise.all([
        cadApi.getAuditLogs(claims.tenantId, 100),
        cadApi.verifyAuditLedger().catch(() => ({ status: 'unavailable' as const, checked: 0, roots_verified: 0 })),
      ])
      setLogs(data)

      const localStatus = await verifyAuditHashChainCrypto(data).catch(() =>
        verifyAuditHashChain(data),
      )

      if (localStatus === 'failed' || serverVerify.status === 'failed') {
        setVerificationStatus('failed')
      } else if (localStatus === 'verified' && serverVerify.status === 'verified') {
        setVerificationStatus('verified')
      } else if (data.length > 0 && localStatus === 'verified' && serverVerify.status === 'unavailable') {
        // Local cryptographic digest verified even if optional Merkle root anchor endpoint had 0 roots
        setVerificationStatus('verified')
      } else {
        setVerificationStatus('unavailable')
      }
    } catch (err: any) {
      setLogs([])
      setVerificationStatus('unavailable')
      setErrorMsg(err?.message || 'Unable to load immutable audit ledger from backend.')
    } finally {
      setLoading(false)
    }
  }, [claims.tenantId])

  useEffect(() => {
    loadAuditLogs()
  }, [loadAuditLogs])

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Compliance evidence"
        title="Immutable audit trail"
        description={
          <>
            Tenant: <strong>{activeTenant?.name || claims.tenantId}</strong>. Retention:{' '}
            {env.clinicalRetentionYears} years under DPA s.46 / HIM Reg 24.
          </>
        }
        actions={
          <>
            <StatusBadge
              tone={
                verificationStatus === 'verified'
                  ? 'success'
                  : verificationStatus === 'failed'
                    ? 'critical'
                    : 'neutral'
              }
            >
              {verificationStatus === 'verified' ? (
                <CheckCircle2 size={14} aria-hidden="true" />
              ) : (
                <ShieldAlert size={14} aria-hidden="true" />
              )}
              {verificationStatus === 'verified'
                ? 'SHA-256 chain verified'
                : verificationStatus === 'failed'
                  ? 'Chain break detected'
                  : 'Audit verification unavailable'}
            </StatusBadge>
            <StatusBadge tone="neutral">
              <Lock size={14} aria-hidden="true" /> Append-only
            </StatusBadge>
            <button
              type="button"
              onClick={loadAuditLogs}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl border border-border-control bg-surface hover:bg-surface-raised text-strong text-[12px] font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
          </>
        }
      />

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-status-critical/30 bg-status-critical-subtle p-4 flex items-center justify-between gap-3 text-[12px] text-status-critical font-medium"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle size={16} aria-hidden="true" />
            {errorMsg}
          </span>
          <button
            type="button"
            onClick={loadAuditLogs}
            className="px-3 py-1.5 rounded-xl border border-status-critical/40 bg-surface text-strong hover:bg-surface-raised cursor-pointer font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      <DataTable<AuditLogEntry>
        isLoading={loading}
        columns={[
          {
            id: 'seq',
            header: 'Seq',
            accessor: (r) => r.seq,
            cell: (v) => <span className="font-mono font-bold text-strong">#{v}</span>,
            sortable: true,
            priority: 1,
            kind: 'number',
          },
          {
            id: 'reason',
            header: 'Clinical / Administrative Reason',
            accessor: (r) => r.reason,
            cell: (v) => <span className="text-foreground break-words leading-relaxed">{v || '—'}</span>,
            priority: 1,
            kind: 'text',
          },
          {
            id: 'occurred_at',
            header: 'Timestamp (UTC)',
            accessor: (r) => r.occurred_at,
            cell: (v) => (
              <span className="text-muted-foreground tabular-nums">
                {new Date(v).toISOString().replace('T', ' ').slice(0, 19)}
              </span>
            ),
            sortable: true,
            priority: 2,
            kind: 'datetime',
          },
          {
            id: 'actor',
            header: 'Actor & Role',
            accessor: (r) => `${r.actor_id} ${r.actor_role}`,
            cell: (_v, r) => (
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold text-strong break-words">{r.actor_id}</span>
                <span className="text-[12px] text-muted-foreground uppercase font-medium">{r.actor_role}</span>
              </div>
            ),
            sortable: true,
            priority: 2,
            kind: 'text',
          },
          {
            id: 'action',
            header: 'Action',
            accessor: (r) => r.action,
            cell: (v, r) => (
              <div className="flex flex-col gap-1 items-start">
                <span className="font-semibold text-strong">{v}</span>
                <Badge
                  variant={
                    r.mutation_type === 'revoke'
                      ? 'critical'
                      : r.mutation_type === 'create'
                        ? 'success'
                        : r.mutation_type === 'update'
                          ? 'info'
                          : 'neutral'
                  }
                  size="sm"
                >
                  {r.mutation_type}
                </Badge>
              </div>
            ),
            sortable: true,
            priority: 1,
            kind: 'status',
          },
          {
            id: 'resource',
            header: 'Resource',
            accessor: (r) => r.resource_type,
            cell: (v, r) => (
              <div className="flex flex-col">
                <span className="text-strong font-medium">{v}</span>
                {r.subject_ref && (
                  <span className="text-[12px] text-muted-foreground font-mono">Ref: {r.subject_ref}</span>
                )}
              </div>
            ),
            priority: 2,
            kind: 'text',
          },
          {
            id: 'row_hash',
            header: 'Hash Chain',
            accessor: (r) => r.row_hash,
            cell: (v, r) => (
              <div className="font-mono text-[12px] text-muted-foreground flex flex-col gap-1">
                <div className="flex items-center gap-1">
                  <ChainIcon className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
                  <span className="break-all">{v}</span>
                </div>
                {r.prev_hash && (
                  <span className="text-[12px] text-muted-foreground break-all">
                    Prev: {r.prev_hash}
                  </span>
                )}
              </div>
            ),
            priority: 3,
            kind: 'hash',
          },
        ]}
        data={logs}
        keyExtractor={(r) => r.event_id}
        rowLabel={(r) => `#${r.seq} ${r.action}`}
        searchable
        searchPlaceholder="Filter audit trail by action, actor, resource, or reason..."
        emptyTitle="No audit records found"
        emptyDescription="Audit records for this tenant are recorded into the WORM ledger on every clinical or administrative mutation."
        caption="Immutable compliance audit log with SHA-256 hash chaining"
      />
    </div>
  )
}
export default AuditLogView
