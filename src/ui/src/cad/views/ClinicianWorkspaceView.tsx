import { useState, useEffect, useCallback } from 'preact/hooks'
import { AlertTriangle, ClipboardPlus, FileClock, HeartPulse, RefreshCw, UserRound } from 'lucide-react'
import { MetricCard, PageHeader } from '../components/Primitives'
import { useCadAuth } from '../context/AuthContext'
import { cadApi, type NutrientTarget } from '../api/cad-api'

interface PatientDirectoryEntry {
  id: string
  patient_ref: string
  display_name?: string
  consent_status?: string
  active_targets?: NutrientTarget[]
}

export function ClinicianWorkspaceView({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const { claims } = useCadAuth()
  const canReadDirectory =
    claims.role === 'role:writing_clinician' || claims.role === 'role:clinical_staff_dietitian'
  const [patients, setPatients] = useState<PatientDirectoryEntry[]>([])
  const [targets, setTargets] = useState<NutrientTarget[]>([])
  const [selectedRef, setSelectedRef] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const loadWorkspace = useCallback(async () => {
    if (!canReadDirectory) {
      setPatients([])
      setTargets([])
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const dir = await cadApi.getPatientDirectory()
      setPatients(dir)
      const activeSubject = selectedRef || dir[0]?.patient_ref || ''
      if (dir.length > 0 && !selectedRef) {
        setSelectedRef(dir[0].patient_ref)
      }
      const tgtList = activeSubject ? await cadApi.getTargets(activeSubject) : []
      setTargets(tgtList)
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load clinical workspace records.')
    } finally {
      setLoading(false)
    }
  }, [selectedRef, canReadDirectory])

  useEffect(() => {
    loadWorkspace()
  }, [loadWorkspace])

  const selectedPatient = patients.find((p) => p.patient_ref === selectedRef) || null
  const pendingCosignCount = targets.filter((t) => t.status === 'pending_cosign').length
  const criticalCount = targets.filter((t) => t.severity === 'critical' && t.status === 'active').length

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Clinical workspace"
        title="Triage, prescribe, and review"
        description="The patient context stays visible while clinical targets and signed bundles are reviewed."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="ui-button ui-button-secondary"
              onClick={loadWorkspace}
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              className="ui-button ui-button-secondary"
              onClick={() => onNavigate('digest')}
            >
              <FileClock size={15} aria-hidden="true" />
              Digest &amp; Adaptation
            </button>
            <button
              type="button"
              className="ui-button ui-button-primary"
              onClick={() => onNavigate('targets')}
            >
              <ClipboardPlus size={17} aria-hidden="true" /> Prescribe target
            </button>
          </div>
        }
      />

      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-status-critical/30 bg-status-critical-subtle p-4 flex items-center justify-between text-xs text-status-critical font-medium"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={loadWorkspace}
            className="px-3 py-1 rounded-lg border border-status-critical/40 bg-surface text-strong cursor-pointer font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard
          label="Patients linked"
          value={loading ? '…' : String(patients.length)}
          detail="Consent-confirmed care relationships"
          icon={UserRound}
          tone="info"
        />
        <MetricCard
          label="Pending co-sign"
          value={loading ? '…' : String(pendingCosignCount)}
          detail="Renal/paediatric targets awaiting review"
          icon={FileClock}
          tone={pendingCosignCount > 0 ? 'warning' : 'neutral'}
        />
        <MetricCard
          label="Critical rules"
          value={loading ? '…' : String(criticalCount)}
          detail="Active high-severity nutrient bounds"
          icon={AlertTriangle}
          tone={criticalCount > 0 ? 'critical' : 'neutral'}
        />
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <article className="ui-card p-4 xl:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="ui-eyebrow">Current patient</p>
              <h2 className="mt-1 text-xl font-bold text-strong">
                {selectedPatient ? selectedPatient.display_name || selectedPatient.patient_ref : 'No patient selected'}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {selectedPatient
                  ? `Consent status: ${selectedPatient.consent_status || 'unknown'} · ${
                      (selectedPatient.active_targets || []).length
                    } active target(s)`
                  : 'Link a patient via Linking & Consent to view their active care plan and clinical targets.'}
              </p>
            </div>
            {patients.length > 0 && (
              <div className="flex flex-col gap-1">
                <label htmlFor="workspace-patient-select" className="text-[12px] font-semibold text-strong">
                  Switch patient
                </label>
                <select
                  id="workspace-patient-select"
                  value={selectedRef}
                  onChange={(e) => setSelectedRef(e.currentTarget.value)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-border-control bg-surface text-foreground text-xs"
                >
                  {patients.map((p) => (
                    <option key={p.patient_ref} value={p.patient_ref}>
                      {p.patient_ref}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className="ui-button ui-button-secondary"
              onClick={() => onNavigate('digest')}
            >
              <FileClock size={15} aria-hidden="true" />
              Digest &amp; Adaptation
            </button>
            <button
              type="button"
              className="ui-button ui-button-primary"
              onClick={() => onNavigate('targets')}
            >
              Review clinical targets
            </button>
            <button
              type="button"
              className="ui-button ui-button-secondary"
              onClick={() => onNavigate('consent')}
            >
              View consent ledger
            </button>
          </div>
        </article>

        <aside className="ui-card h-fit p-4 xl:sticky xl:top-24">
          <div className="flex items-center gap-2">
            <span className="metric-icon metric-icon-critical">
              <HeartPulse size={20} aria-hidden="true" />
            </span>
            <div>
              <p className="ui-eyebrow">Priority alerts</p>
              <h2 className="font-bold text-strong">Clinical review</h2>
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {pendingCosignCount > 0 ? (
              <div className="rounded-lg border border-status-critical/30 bg-status-critical-subtle p-3">
                <p className="font-semibold text-status-critical">
                  {pendingCosignCount} target(s) awaiting co-signature
                </p>
                <p className="mt-1 text-sm text-foreground">
                  Renal and paediatric electrolytes require dual clinician verification before enforcement.
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-border-subtle bg-surface-raised p-3">
                <p className="font-semibold text-strong">No pending clinical alerts</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  All active patient targets have completed verification.
                </p>
              </div>
            )}
            <button
              type="button"
              className="ui-button ui-button-secondary w-full"
              onClick={() => onNavigate('targets')}
            >
              Open review queue
            </button>
          </div>
        </aside>
      </section>
    </div>
  )
}
