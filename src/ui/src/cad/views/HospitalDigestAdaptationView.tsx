import { useState } from 'preact/hooks'
import { Activity, CheckCircle2, ClipboardCheck, Download, FileHeart, ShieldAlert, XCircle } from 'lucide-react'
import { MetricCard, PageHeader, StatusBadge } from '../components/Primitives'

interface DigestPayload {
  schema: string
  digest_id: string
  patient_uuid: string
  profile_version: number
  adherence: {
    status: string
    spend_coverage_c: number
    intake_confidence: number
    score_raw: number | null
    score_ema: number | null
    median_4w: number | null
    ci80_low: number | null
    ci80_high: number | null
    composite_vs: number | null
    bhi_score: number | null
    safety_capped: boolean
  }
  nutrient_variances: Array<{
    nutrient: string
    exposure_ek: number
    target_value: number
    target_mode: string
    rel_variance_vk: number
    decay_score_sk: number
  }>
  top_contributors: Array<{
    sku_label: string
    nutrient: string
    contribution_cik: number
  }>
}

interface AdaptationRecord {
  proposal_id: string
  biomarker: string
  trend_class: string
  theil_sen_slope?: number | null
  adherence_tier: string
  matrix_action: string
  frozen_by_med_change: boolean
  shadow_mode: boolean
  status: string
  current_weights: Record<string, number>
  proposed_weights: Record<string, number>
}

export default function HospitalDigestAdaptationView() {
  const [patientUuid, setPatientUuid] = useState('')
  const [hba1cNgsp, setHba1cNgsp] = useState('')
  const [sbpMmHg, setSbpMmHg] = useState('')
  const [dbpMmHg, setDbpMmHg] = useState('')
  const [careNote, setCareNote] = useState('')
  const [digest, setDigest] = useState<DigestPayload | null>(null)
  const [proposals, setProposals] = useState<AdaptationRecord[]>([])
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function ingestClinicalForm(e: Event) {
    e.preventDefault()
    if (!patientUuid.trim()) {
      setErrorMsg('Enter an opaque synthetic or clinic-linked patient UUID first.')
      return
    }
    setBusy(true)
    setErrorMsg(null)
    try {
      const res = await fetch('/api/bff/clinical/cia/ingest', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'structured_form',
          form: {
            patient_uuid: patientUuid.trim(),
            hba1c_pct: hba1cNgsp ? Number(hba1cNgsp) : undefined,
            sbp_mmhg: sbpMmHg ? Number(sbpMmHg) : undefined,
            dbp_mmhg: dbpMmHg ? Number(dbpMmHg) : undefined,
          },
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.detail || json.error || 'CIA ingestion failed')
      setStatusMsg(
        `Canonical clinical normalization complete in ${json.elapsed_ms ?? 0}ms (${json.proposed?.proposals?.length ?? 0} proposed thresholds).`,
      )
    } catch (err: any) {
      setErrorMsg(err?.message || 'Clinical ingestion failed')
    } finally {
      setBusy(false)
    }
  }

  async function loadDigest(format: 'json' | 'fhir' | 'pdf_payload' = 'json') {
    if (!patientUuid.trim()) {
      setErrorMsg('Provide a patient UUID to compute or export hospital digest.')
      return
    }
    setBusy(true)
    setErrorMsg(null)
    try {
      const query = format === 'json' ? '' : `?format=${format}`
      const res = await fetch(`/api/bff/clinical/digest${query}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ patient_uuid: patientUuid.trim() }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.detail || json.error || 'Digest load failed')
      if (format === 'json') {
        setDigest(json)
        setStatusMsg('Loaded nutriscore.hospital_digest/1.0 snapshot.')
      } else {
        const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' })
        const href = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = href
        a.download = `hospital-digest-${format}.json`
        a.click()
        URL.revokeObjectURL(href)
        setStatusMsg(`Exported ${format.toUpperCase()} bundle.`)
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Digest fetch failed')
    } finally {
      setBusy(false)
    }
  }

  async function submitCareLog(e: Event) {
    e.preventDefault()
    if (!patientUuid.trim() || !careNote.trim()) return
    setBusy(true)
    setErrorMsg(null)
    try {
      const res = await fetch('/api/bff/clinical/care-logs', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patient_uuid: patientUuid.trim(),
          note_type: 'consultation',
          summary: careNote.trim(),
          profile_version: digest?.profile_version || 1,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.detail || 'Care log write failed')
      setCareNote('')
      setStatusMsg('Consultation care log recorded against profile version.')
    } catch (err: any) {
      setErrorMsg(err?.message || 'Care log failed')
    } finally {
      setBusy(false)
    }
  }

  async function decideProposal(proposalId: string, approve: boolean) {
    setBusy(true)
    setErrorMsg(null)
    try {
      const res = await fetch('/api/bff/clinical/adaptation/decide', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proposal_id: proposalId,
          approve,
          reason: approve ? 'Clinician signed adaptation weights' : 'Retained current clinical baseline',
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.detail || 'Decision failed')
      setProposals((prev) => prev.map((p) => (p.proposal_id === proposalId ? json : p)))
      setStatusMsg(`Adaptation proposal ${approve ? 'approved' : 'rejected'}.`)
    } catch (err: any) {
      setErrorMsg(err?.message || 'Adaptation decision error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Clinical Intelligence & Digest"
        title="Hospital Digest, CIA & Dynamic Adaptation"
        description="Structured FHIR/form normalization (<2s), bounded nutritional adherence digests, consultation notes, and clinician-signed adaptation reviews."
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" className="ui-button ui-button-secondary" disabled={busy} onClick={() => loadDigest('fhir')}>
              <Download size={14} aria-hidden="true" /> Export FHIR Bundle
            </button>
            <button type="button" className="ui-button ui-button-primary" disabled={busy} onClick={() => loadDigest('json')}>
              <FileHeart size={14} aria-hidden="true" /> Load Digest
            </button>
          </div>
        }
      />

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-status-critical/40 bg-status-critical-subtle px-4 py-3 text-sm text-status-critical">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div role="status" className="rounded-xl border border-status-success/40 bg-status-success-subtle px-4 py-3 text-sm text-status-success">
          {statusMsg}
        </div>
      )}

      <section className="ui-card p-5 space-y-4">
        <h2 className="text-sm font-bold text-strong">1. Clinical Ingestion Adapter (Structured Form -&gt; Canonical Model)</h2>
        <form className="grid grid-cols-1 sm:grid-cols-4 gap-3" onSubmit={ingestClinicalForm}>
          <input
            aria-label="Patient UUID"
            placeholder="Opaque Patient UUID"
            value={patientUuid}
            onInput={(e) => setPatientUuid((e.target as HTMLInputElement).value)}
            className="rounded-xl border border-border-control bg-surface px-3 py-2 text-sm"
          />
          <input
            aria-label="HbA1c (%)"
            type="number"
            step="0.1"
            placeholder="HbA1c % (e.g. 7.4)"
            value={hba1cNgsp}
            onInput={(e) => setHba1cNgsp((e.target as HTMLInputElement).value)}
            className="rounded-xl border border-border-control bg-surface px-3 py-2 text-sm"
          />
          <input
            aria-label="Systolic BP (mmHg)"
            type="number"
            placeholder="SBP mmHg"
            value={sbpMmHg}
            onInput={(e) => setSbpMmHg((e.target as HTMLInputElement).value)}
            className="rounded-xl border border-border-control bg-surface px-3 py-2 text-sm"
          />
          <input
            aria-label="Diastolic BP (mmHg)"
            type="number"
            placeholder="DBP mmHg"
            value={dbpMmHg}
            onInput={(e) => setDbpMmHg((e.target as HTMLInputElement).value)}
            className="rounded-xl border border-border-control bg-surface px-3 py-2 text-sm"
          />
          <div className="sm:col-span-4 flex justify-end">
            <button type="submit" disabled={busy} className="ui-button ui-button-primary">
              <Activity size={14} aria-hidden="true" /> Normalize &amp; Propose Guidelines
            </button>
          </div>
        </form>
      </section>

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricCard
          label="Adherence Score (AS)"
          value={digest?.adherence?.score_raw != null ? `${digest.adherence.score_raw}` : 'Insufficient Data'}
          detail={
            digest?.adherence?.ci80_low != null
              ? `80% CI: ${digest.adherence.ci80_low}–${digest.adherence.ci80_high} · EMA ${digest.adherence.score_ema ?? '—'}`
              : 'Requires >= 70% verified basket spend coverage'
          }
          icon={ClipboardCheck}
          tone={digest?.adherence?.safety_capped ? 'warning' : 'neutral'}
        />
        <MetricCard
          label="Intake Confidence (C × ω)"
          value={digest ? `${Math.round(digest.adherence.intake_confidence * 100)}%` : '—'}
          detail={digest ? `Spend coverage C = ${Math.round(digest.adherence.spend_coverage_c * 100)}%` : 'Load a patient digest'}
          icon={Activity}
          tone="info"
        />
        <MetricCard
          label="Basket Health Index (BHI)"
          value={digest?.adherence?.bhi_score != null ? `${digest.adherence.bhi_score}` : '—'}
          detail={digest?.adherence?.safety_capped ? 'Safety Cap <= 50 active (hard exclusion overridden)' : 'FSA-NPS spend-weighted quality'}
          icon={FileHeart}
          tone="neutral"
        />
      </section>

      <section className="ui-card p-5 space-y-3">
        <h2 className="text-sm font-bold text-strong">2. Dynamic Adaptation &amp; Shadow-Mode Governance</h2>
        {proposals.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No pending adaptation proposals loaded. Adaptation weight adjustments operate in 8-week shadow mode and freeze automatically following antihypertensive or hypoglycaemic medication changes.
          </p>
        ) : (
          <div className="space-y-3">
            {proposals.map((p) => (
              <div key={p.proposal_id} className="rounded-xl border border-border-subtle p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-strong uppercase">{p.biomarker} · {p.trend_class}</span>
                    <StatusBadge tone={p.frozen_by_med_change ? 'warning' : 'info'}>
                      {p.frozen_by_med_change ? 'Med-Change Freeze' : p.shadow_mode ? 'Shadow Mode (8w)' : p.status}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Matrix Action: {p.matrix_action} · Tier: {p.adherence_tier}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" className="ui-button ui-button-primary" onClick={() => decideProposal(p.proposal_id, true)}>
                    <CheckCircle2 size={14} aria-hidden="true" /> Sign &amp; Approve
                  </button>
                  <button type="button" className="ui-button ui-button-secondary" onClick={() => decideProposal(p.proposal_id, false)}>
                    <XCircle size={14} aria-hidden="true" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="ui-card p-5 space-y-3">
        <h2 className="text-sm font-bold text-strong">3. Consultation &amp; Care Log Note</h2>
        <form className="flex flex-col sm:flex-row gap-3" onSubmit={submitCareLog}>
          <input
            aria-label="Care Log Summary"
            placeholder="Record brief dietary counselling summary (linked to profile version)"
            value={careNote}
            onInput={(e) => setCareNote((e.target as HTMLInputElement).value)}
            className="flex-1 rounded-xl border border-border-control bg-surface px-3 py-2 text-sm"
          />
          <button type="submit" disabled={busy || !careNote.trim()} className="ui-button ui-button-secondary">
            <ShieldAlert size={14} aria-hidden="true" /> Save Care Log
          </button>
        </form>
      </section>
    </div>
  )
}
