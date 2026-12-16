import { useState } from 'preact/hooks'
import { Activity, CheckCircle2, ClipboardCheck, Download, FileHeart, ShieldAlert, XCircle } from 'lucide-react'
import { MetricCard, PageHeader, StatusBadge } from '../components/Primitives'
import { defaultBffClient } from '../api/bff-client'
import { cadApi } from '../api/cad-api'
import { useCadAuth } from '../context/AuthContext'
import type { NutrientTarget } from '../types'

interface DigestPayload {
  schema: string
  digest_id: string
  patient_uuid: string
  window: { current: boolean; watermark: string | null }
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
  const [receipt, setReceipt] = useState('')
  const [duration, setDuration] = useState('')
  const [channel, setChannel] = useState('')
  const [hba1cNgsp, setHba1cNgsp] = useState('')
  const [sbpMmHg, setSbpMmHg] = useState('')
  const [dbpMmHg, setDbpMmHg] = useState('')
  const [careNote, setCareNote] = useState('')
  const [digest, setDigest] = useState<DigestPayload | null>(null)
  const [proposals, setProposals] = useState<AdaptationRecord[]>([])
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const canSign = useCadAuth().claims.role === 'role:writing_clinician'
  const [targets, setTargets] = useState<NutrientTarget[]>([])
  const [weights, setWeights] = useState<Record<string, string>>({})
  const [metric, setMetric] = useState('sbp_mmhg')
  const [effective, setEffective] = useState('')
  const selected = targets.filter((t) => Boolean(weights[t.target_id]))

  async function review(action: 'targets' | 'compile' | 'evaluate') {
    if (!canSign || !patientUuid.trim() || !receipt.trim() || busy) return
    setBusy(true)
    setErrorMsg(null)
    setStatusMsg(null)
    try {
      if (action === 'targets') {
        setTargets([])
        setWeights({})
        const active = (await cadApi.getTargets(patientUuid.trim())).filter((t) => t.status === 'active')
        setTargets(active)
        if (!active.length) setStatusMsg('No active targets for this patient.')
        return
      }
      const base = { patient_uuid: patientUuid.trim(), c1_consent_ref: receipt.trim() }
      if (action === 'compile') {
        const result = await defaultBffClient.request<{ version: number }>('/bff/clinical/profile/compile', {
          method: 'POST',
          body: JSON.stringify({ ...base, selected_targets: selected.map((t) => ({
            id: t.target_id, weight: t.basis === 'per_day' ? Number(weights[t.target_id]) : undefined,
          })) }),
        })
        setStatusMsg('Signed clinical profile version ' + result.version)
        setProposals([])
        setDigest(null)
        setWeights({})
      } else {
        const p = await defaultBffClient.request<AdaptationRecord>('/bff/clinical/adaptation/evaluate', {
          method: 'POST', body: JSON.stringify({ ...base, biomarker: metric }),
        })
        setProposals([p])
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Clinical review unavailable.')
    } finally {
      setBusy(false)
    }
  }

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
        headers: { 'Content-Type': 'application/json', 'X-NS-CSRF': defaultBffClient.getCsrfToken() ?? '' },
        body: JSON.stringify({
          patient_uuid: patientUuid.trim(),
          c1_consent_ref: receipt.trim(),
          mode: 'structured_form',
          form: {
            patient_uuid: patientUuid.trim(),
            effective_dt: new Date(effective).toISOString(),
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
        headers: { 'Content-Type': 'application/json', 'X-NS-CSRF': defaultBffClient.getCsrfToken() ?? '' },
        body: JSON.stringify({ patient_uuid: patientUuid.trim(), c1_consent_ref: receipt.trim() }),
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
        headers: { 'Content-Type': 'application/json', 'X-NS-CSRF': defaultBffClient.getCsrfToken() ?? '' },
        body: JSON.stringify({
          patient_uuid: patientUuid.trim(),
          c1_consent_ref: receipt.trim(),
          channel,
          duration_minutes: Number(duration),
          realtime_ts: new Date().toISOString(),
          note_type: 'consultation',
          summary: careNote.trim(),
          profile_version: digest?.profile_version,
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
        headers: { 'Content-Type': 'application/json', 'X-NS-CSRF': defaultBffClient.getCsrfToken() ?? '' },
        body: JSON.stringify({
          patient_uuid: patientUuid.trim(),
          c1_consent_ref: receipt.trim(),
          proposal_id: proposalId,
          approve,
          reason: approve ? 'Clinician accepted shadow review' : 'Retained current clinical baseline',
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
        description="Review clinical observations, sign patient targets and assess proposed weight changes in shadow mode."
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
        <label>Active care receipt <input disabled={busy} type="password" value={receipt} autoComplete="off"
          onInput={e => { setReceipt(e.currentTarget.value); setTargets([]); setWeights({}); setDigest(null); setProposals([]) }} /></label>
        <form className="grid grid-cols-1 sm:grid-cols-4 gap-3" onSubmit={ingestClinicalForm}>
          <input
            required disabled={busy} aria-label="Patient UUID"
            placeholder="Opaque Patient UUID"
            value={patientUuid}
            onInput={(e) => { setPatientUuid(e.currentTarget.value); setDigest(null); setProposals([])
              setTargets([]); setWeights({}); setEffective(''); setStatusMsg(null); setErrorMsg(null)
              setReceipt(''); setCareNote(''); setHba1cNgsp(''); setSbpMmHg(''); setDbpMmHg('') }}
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
          <label>Observation time (local)
            <input required type="datetime-local" value={effective} onInput={e => setEffective(e.currentTarget.value)} />
          </label>
          <div className="sm:col-span-4 flex justify-end">
            <button type="submit" disabled={busy || !receipt.trim() || !(hba1cNgsp || sbpMmHg || dbpMmHg)} className="ui-button ui-button-primary">
              <Activity size={14} aria-hidden="true" /> Normalize &amp; Propose Guidelines
            </button>
          </div>
        </form>
      </section>

      {canSign && <section className="ui-card p-5 space-y-3">
        <h2 className="text-sm font-bold">Review and sign active targets</h2>
        <p>Select daily targets by entering positive relative weights. Per 100 g limits are optional and must be prescribed separately.</p>
        <button type="button" className="ui-button ui-button-secondary"
          disabled={busy || !patientUuid.trim() || !receipt.trim()} onClick={() => review('targets')}>Load active targets</button>
        {targets.map((t) => {
          const daily = t.basis === 'per_day' && ['lte', 'gte'].includes(t.comparator)
          const density = t.basis === 'per_100g' && t.comparator === 'lte' &&
            ['SodiumMG', 'SugarsG', 'SaturatedFatG', 'PotassiumMG'].includes(t.nutrient_code)
          return <label key={t.target_id} className="flex items-center gap-3">
            {t.nutrient_code} {t.comparator} {t.value} {t.unit} {t.basis}
            {daily ? <input type="number" min="0" step="any" placeholder="Weight" disabled={busy}
              value={weights[t.target_id] ?? ''} onInput={e => setWeights({ ...weights, [t.target_id]: e.currentTarget.value })} />
              : density ? <input type="checkbox" disabled={busy} checked={Boolean(weights[t.target_id])}
                onChange={e => setWeights({ ...weights, [t.target_id]: e.currentTarget.checked ? 'include' : '' })} />
              : <span>Requires separate review</span>}
          </label>
        })}
        <button type="button" className="ui-button ui-button-primary" onClick={() => review('compile')}
          disabled={busy || !selected.some(t => t.basis === 'per_day') ||
            selected.some(t => t.basis === 'per_day' && !(Number(weights[t.target_id]) > 0))}>
          Sign selected targets
        </button>
      </section>}
      {digest && <p role="status">Order data through {digest.window.watermark ?? 'an unknown date'}.
        {!digest.window.current && ' Scoring is paused until a current batch passes the quality checks.'}</p>}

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
        {canSign && <div className="flex flex-wrap gap-2">
          <select aria-label="Clinical measurement" value={metric} onChange={e => setMetric(e.currentTarget.value)}>
            <option value="sbp_mmhg">Systolic pressure</option><option value="dbp_mmhg">Diastolic pressure</option>
            <option value="hba1c_pct">HbA1c</option>
          </select>
          <button type="button" className="ui-button ui-button-secondary" disabled={busy || !receipt.trim() || !patientUuid.trim()}
            onClick={() => review('evaluate')}>Evaluate in shadow mode</button>
        </div>}
        {proposals.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Shadow decisions leave the signed profile unchanged.
          </p>
        ) : (
          <div className="space-y-3">
            {proposals.map((p) => (
              <div key={p.proposal_id} className="rounded-xl border border-border-subtle p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-strong uppercase">{p.biomarker} · {p.trend_class}</span>
                    <StatusBadge tone={p.frozen_by_med_change ? 'warning' : 'info'}>
                      {p.status === 'frozen' ? 'Review required' : p.status}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {p.matrix_action} · {p.adherence_tier}
                    {Object.entries(p.proposed_weights).map(([key, next]) =>
                      <span key={key} className="block">{key} {p.current_weights[key]} → {next}</span>)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button disabled={busy || p.status === 'frozen' || ['approved','rejected'].includes(p.status)} type="button" className="ui-button ui-button-primary" onClick={() => decideProposal(p.proposal_id, true)}>
                    <CheckCircle2 size={14} aria-hidden="true" /> Accept shadow proposal
                  </button>
                  <button disabled={busy || ['approved','rejected'].includes(p.status)} type="button" className="ui-button ui-button-secondary" onClick={() => decideProposal(p.proposal_id, false)}>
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
          <label>Contact <select value={channel} onChange={e => setChannel(e.currentTarget.value)}>
            <option value="">Select channel</option><option value="in_person">In person</option>
            <option value="phone">Phone</option><option value="video">Video</option>
            <option value="async_review">Asynchronous review</option>
          </select></label>
          <label>Minutes <input type="number" min="1" max="480" value={duration}
            onInput={e => setDuration(e.currentTarget.value)} /></label>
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
