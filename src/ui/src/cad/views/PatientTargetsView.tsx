// src/ui/src/cad/views/PatientTargetsView.tsx
// Clinician Nutrient Target Prescription & Server-Signed Bundle Management
// References: F-05, D-11 (zero client Math.random(), explicit error/retry states)

import * as React from 'preact/compat'
import { useState, useRef, useEffect, useCallback } from 'preact/hooks'
import { useCadAuth } from '../context/AuthContext'
import type { NutrientTarget } from '../types'
import { Plus, CheckCircle, X, AlertTriangle, RefreshCw } from 'lucide-react'
import { PageHeader } from '../components/Primitives'
import { DataTable } from '../../app/components/ui/DataTable'
import { Badge } from '../../app/components/ui/Badge'
import { Button } from '../../app/components/ui/Button'
import { Input } from '../../app/components/ui/Input'
import { Select } from '../../app/components/ui/Select'
import { cadApi } from '../api/cad-api'

const COMPARATOR_SYMBOL: Record<NutrientTarget['comparator'], string> = {
  lte: '≤',
  lt: '<',
  gte: '≥',
  gt: '>',
  between: '↔',
}

export const PatientTargetsView: React.FC = () => {
  const { claims, activeTenant } = useCadAuth()
  const isWritingClinician = claims.role === 'role:writing_clinician'

  const [targets, setTargets] = useState<NutrientTarget[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)

  const [patientRef, setPatientRef] = useState('')
  const [nutrientCode, setNutrientCode] = useState('SodiumMG')
  const [comparator, setComparator] = useState<'lte' | 'lt' | 'gte' | 'gt'>('lte')
  const [value, setValue] = useState('')
  const [basis, setBasis] = useState<'per_day' | 'per_100g'>('per_day')
  const [unit, setUnit] = useState<'mg' | 'g'>('mg')
  const [severity, setSeverity] = useState<'info' | 'caution' | 'critical'>('critical')
  const [reason, setReason] = useState('')

  const [subject, setSubject] = useState('')
  const [selection, setSelection] = useState('')
  const request = useRef(0)
  const loadTargets = useCallback(async () => {
    const seq = ++request.current
    setTargets([])
    setLoadError(null)
    if (!subject && claims.role !== 'role:patient') {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const data = await cadApi.getTargets(subject)
      if (seq === request.current) setTargets(data)
    } catch (err: any) {
      if (seq === request.current) setLoadError(err?.message || 'Unable to load clinical targets.')
    } finally {
      if (seq === request.current) setLoading(false)
    }
  }, [subject, claims.role])

  useEffect(() => {
    void loadTargets()
    return () => { request.current++ }
  }, [loadTargets, claims.tenantId])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (showModal) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [showModal])

  const handleCreateTarget = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!value.trim() || !reason.trim() || !patientRef.trim() || submitting) return

    setSubmitting(true)
    setActionError(null)
    try {
      const created = await cadApi.createTarget({
        scope: 'patient',
        subject_ref: patientRef.trim(),
        nutrient_code: nutrientCode,
        unit,
        basis,
        comparator,
        value: Number(value),
        severity,
        reason: reason.trim(),
      })
      setSelection(patientRef.trim())
      setSubject(patientRef.trim())
      if (subject === patientRef.trim()) setTargets((prev) => [created, ...prev])
      setShowModal(false)
      setPatientRef('')
      setReason('')
      setValue('')
    } catch (err: any) {
      setActionError(err?.message || 'Failed to prescribe clinical target.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleCosign = async (targetId: string) => {
    setActionError(null)
    try {
      const updated = await cadApi.cosignTarget(targetId)
      setTargets((prev) => prev.map((t) => (t.target_id === targetId ? updated : t)))
    } catch (err: any) {
      setActionError(err?.message || 'Dual clinician co-sign failed.')
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Clinical targets"
        title="Nutrient targets and signed bundles"
        description={
          <>
            Clinic <strong>{activeTenant?.name || claims.tenantId}</strong>. Review targets for one patient at a time.
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={loadTargets}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </Button>
            {isWritingClinician && (
              <Button variant="primary" onClick={() => setShowModal(true)}>
                <Plus size={17} aria-hidden="true" /> Prescribe target
              </Button>
            )}
          </div>
        }
      />

      {claims.role !== 'role:patient' && (
        <form className="flex items-end gap-2" onSubmit={(event) => {
          event.preventDefault()
          if (subject === selection.trim()) void loadTargets()
          else setSubject(selection.trim())
        }}>
          <Input required label="Patient reference" value={selection}
            onChange={(event) => setSelection(event.currentTarget.value)} />
          <Button type="submit" disabled={!selection.trim() || loading}>View targets</Button>
        </form>
      )}

      {(loadError || actionError) && (
        <div
          role="alert"
          className="rounded-2xl border border-status-critical/30 bg-status-critical-subtle p-4 flex items-center justify-between gap-3 text-[12px] text-status-critical font-medium"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle size={16} aria-hidden="true" />
            {actionError || loadError}
          </span>
          {loadError && (
            <Button size="sm" variant="secondary" onClick={loadTargets}>
              Retry
            </Button>
          )}
        </div>
      )}

      <DataTable<NutrientTarget>
        isLoading={loading}
        columns={[
          {
            id: 'subject_ref',
            header: 'Patient Ref',
            accessor: (r) => r.subject_ref || 'Cohort Baseline',
            cell: (v) => <span className="font-mono font-bold text-strong">{v}</span>,
            sortable: true,
            priority: 1,
            kind: 'id',
          },
          {
            id: 'reason',
            header: 'Clinical Reason & Evidence',
            accessor: (r) => r.reason,
            cell: (v) => <span className="text-foreground break-words leading-relaxed">{v || '—'}</span>,
            priority: 1,
            kind: 'text',
          },
          {
            id: 'constraint',
            header: 'Rule Constraint',
            accessor: (r) => `${r.nutrient_code} ${r.comparator} ${r.value}${r.unit}`,
            cell: (_v, r) => (
              <div className="flex items-center gap-1.5 font-semibold text-strong">
                <span>{r.nutrient_code.replace('MG', '').replace('G', '')}</span>
                <span className="font-mono text-muted-foreground">
                  {COMPARATOR_SYMBOL[r.comparator] || r.comparator}
                </span>
                <span>
                  {r.value} {r.unit}/day
                </span>
              </div>
            ),
            sortable: true,
            priority: 2,
            kind: 'text',
          },
          {
            id: 'severity',
            header: 'Severity',
            accessor: (r) => r.severity,
            cell: (v) => (
              <Badge variant={v === 'critical' ? 'critical' : v === 'caution' ? 'warning' : 'info'}>
                {v}
              </Badge>
            ),
            sortable: true,
            priority: 2,
            kind: 'status',
          },
          {
            id: 'status',
            header: 'Status',
            accessor: (r) => r.status,
            cell: (v) => (
              <Badge variant={v === 'active' ? 'success' : 'warning'}>
                {v === 'active' ? 'Active' : 'Pending Cosign'}
              </Badge>
            ),
            sortable: true,
            priority: 2,
            kind: 'status',
          },
          {
            id: 'actions',
            header: 'Action',
            accessor: (r) => r.target_id,
            cell: (id, r) =>
              r.status === 'pending_cosign' && isWritingClinician ? (
                <Button size="sm" variant="secondary" onClick={() => handleCosign(id)}>
                  <CheckCircle size={14} aria-hidden="true" /> Cosign
                </Button>
              ) : null,
            priority: 1,
            kind: 'actions',
          },
        ]}
        data={targets}
        keyExtractor={(r) => r.target_id}
        searchable
        searchPlaceholder="Filter targets by patient ref, nutrient, or clinical reason..."
        emptyTitle="No clinical targets prescribed yet"
        emptyDescription="Writing clinicians can prescribe patient-specific thresholds compiled into cryptographic Dietary Profile Tokens."
        caption="Active clinical nutrient prescription rules"
      />

      <dialog
        ref={dialogRef}
        onClose={() => setShowModal(false)}
        className="backdrop:bg-black/50 backdrop:backdrop-blur-xs rounded-2xl bg-surface border border-border-control p-6 max-w-lg w-full text-foreground shadow-xl m-auto"
      >
        <div className="flex items-center justify-between pb-3 border-b border-border-control/20">
          <h2 className="text-[16px] font-bold text-strong">Prescribe clinical nutrient target</h2>
          <button
            type="button"
            onClick={() => setShowModal(false)}
            aria-label="Close dialog"
            className="p-1 rounded-lg text-muted-foreground hover:text-strong hover:bg-surface-raised cursor-pointer"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleCreateTarget} className="mt-4 flex flex-col gap-4 text-xs">
          <Input
            label="Patient identifier ref"
            required
            placeholder="patient-ref"
            value={patientRef}
            onChange={(e) => setPatientRef(e.currentTarget.value)}
          />
          <label>Target basis
            <select value={basis} onChange={(event) => {
              setBasis(event.currentTarget.value as 'per_day' | 'per_100g')
              setValue('')
            }}>
              <option value="per_day">Daily target</option>
              <option value="per_100g">Per 100 g limit</option>
            </select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Nutrient"
              value={nutrientCode}
              onChange={(e) => {
                const nextCode = e.currentTarget.value
                setNutrientCode(nextCode)
                setUnit(
                  nextCode === 'SodiumMG' || nextCode === 'PotassiumMG' || nextCode === 'PhosphorusMG'
                    ? 'mg'
                    : 'g',
                )
              }}
            >
              <option value="SodiumMG">Sodium (mg)</option>
              <option value="SugarsG">Sugars (g)</option>
              <option value="SaturatedFatG">Saturated Fat (g)</option>
              <option value="PotassiumMG">Potassium (mg) [Renal]</option>
              <option value="PhosphorusMG">Phosphorus (mg) [Renal]</option>
              <option value="ProteinG">Protein (g)</option>
            </Select>

            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-strong">Comparator &amp; Limit</span>
              <div className="flex gap-2">
                <select
                  aria-label="Comparator"
                  value={comparator}
                  onChange={(e) => setComparator(e.currentTarget.value as any)}
                  className="h-10 px-2.5 bg-surface text-foreground text-[12px] rounded-xl border border-border-control outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <option value="lte">≤</option>
                  <option value="lt">&lt;</option>
                  <option value="gte">≥</option>
                </select>
                <input
                  aria-label="Target numeric limit"
                  type="number"
                  required min="0" step="any"
                  value={value}
                  onChange={(e) => setValue(e.currentTarget.value)}
                  className="h-10 px-3 bg-surface text-foreground font-bold text-[12px] rounded-xl border border-border-control outline-none focus-visible:ring-2 focus-visible:ring-focus w-full"
                />
              </div>
            </div>
          </div>

          <Select
            label="Severity"
            value={severity}
            onChange={(e) => setSeverity(e.currentTarget.value as any)}
          >
            <option value="critical">Critical (Breach triggers emergency alert)</option>
            <option value="caution">Caution (Warning on high concentration)</option>
            <option value="info">Informational</option>
          </Select>

          <div className="flex flex-col gap-1">
            <label htmlFor="patient-target-reason" className="text-[12px] font-medium text-strong">
              Clinical rationale &amp; evidence reference
            </label>
            <textarea
              id="patient-target-reason"
              required
              rows={3}
              placeholder="Clinical indication and guideline reference..."
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
              className="p-3 bg-surface text-foreground text-[12px] rounded-xl border border-border-control outline-none focus-visible:ring-2 focus-visible:ring-focus leading-relaxed"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border-control/20">
            <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? 'Publishing...' : 'Publish Target'}
            </Button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
export default PatientTargetsView
