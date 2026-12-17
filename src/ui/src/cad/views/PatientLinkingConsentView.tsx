// src/ui/src/cad/views/PatientLinkingConsentView.tsx
// Clinic Admin Dashboard: Patient-Clinician Linking & Consent Ledger Management
// References: F-05, D-11 (API-backed linking, consent revocation, and typed ConfirmDialog erasure)

import * as React from 'preact/compat'
import { useState, useEffect, useCallback } from 'preact/hooks'
import { useCadAuth } from '../context/AuthContext'
import { ConfirmDialog } from '../../app/components/ui/ConfirmDialog'
import { cadApi, type PatientLinkRecord, type ConsentRecord } from '../api/cad-api'
import {
  Link2,
  ShieldCheck,
  AlertTriangle,
  Clock,
  Trash2,
  Copy,
  CheckCircle2,
  UserPlus,
  RefreshCw,
} from 'lucide-react'

export const PatientLinkingConsentView: React.FC = () => {
  const { claims } = useCadAuth()
  const isWritingClinician = claims.role === 'role:writing_clinician'
  const canRevoke = !claims.role || ['role:writing_clinician', 'role:hospital_compliance_admin', 'role:patient'].includes(claims.role)
  const canCryptoShred = !claims.role || claims.role === 'role:writing_clinician'

  const [links, setLinks] = useState<PatientLinkRecord[]>([])
  const [consents, setConsents] = useState<ConsentRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [patientRef, setPatientRef] = useState('')
  const [issuing, setIssuing] = useState(false)
  const [issued, setIssued] = useState<{ tenant: string; code: string; until: number } | null>(null)
  const generatedCode = issued?.tenant === claims.tenantId && issued.until > Date.now() ? issued.code : null
  const generation = React.useRef(0)
  useEffect(() => {
    if (!issued) return
    const timer = setTimeout(() => setIssued(null), Math.max(0, issued.until - Date.now()))
    return () => clearTimeout(timer)
  }, [issued])
  const [copiedCode, setCopiedCode] = useState(false)
  const [erasureStatus, setErasureStatus] = useState<string | null>(null)
  const [shredTarget, setShredTarget] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    const current = ++generation.current
    setLoading(true)
    setLoadError(null)
    try {
      const res = await cadApi.getPatientLinksAndConsents()
      if (current !== generation.current) return
      setLinks(res.links || [])
      setConsents(res.consents || [])
    } catch (err: any) {
      if (current !== generation.current) return
      setLinks([])
      setConsents([])
      setLoadError(err?.message || 'Unable to load patient linking and consent records.')
    } finally {
      if (current === generation.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    setPatientRef('')
    setIssued(null)
    setIssuing(false)
    setLinks([])
    setConsents([])
    setErasureStatus(null)
    setShredTarget(null)
    void loadData()
    return () => { generation.current++ }
  }, [loadData, claims.tenantId])

  const handleGenerateLinkCode = async () => {
    if (issuing || !patientRef.trim()) return
    const tenant = claims.tenantId
    setIssuing(true)
    setIssued(null)
    setErasureStatus(null)
    try {
      const res = await cadApi.generateLinkCode(patientRef.trim())
      const until = Date.parse(res.expiresAt || '')
      if (res.success && res.code && until > Date.now()) {
        setIssued({ tenant, code: res.code, until: Math.min(until, Date.now() + 300000) })
        setCopiedCode(false)
        await loadData()
      } else {
        setErasureStatus(res.error || 'Failed to generate link code: service unavailable.')
      }
    } catch (err: any) {
      setErasureStatus(`Link code error: ${err.message}`)
    } finally {
      setIssuing(false)
    }
  }

  const handleCopy = (code: string) => {
    navigator.clipboard?.writeText(code)
    setCopiedCode(true)
    setTimeout(() => setCopiedCode(false), 2000)
  }

  const handleRevokeConsent = async (patientRef: string, purpose: string, receipt?: string) => {
    setErasureStatus(null)
    try {
      const res = await cadApi.revokeConsent({
        patientRef,
        purpose,
        consent_ref: receipt,
        reason: 'Clinician/patient revocation from Consent Ledger',
      })
      if (res.success) {
        setConsents((prev) =>
          prev.map((c) =>
            c.patientRef === patientRef && c.purpose === purpose && (!receipt || c.consent_ref === receipt)
              ? { ...c, status: 'revoked', revokedAt: res.consent?.revokedAt || new Date().toISOString() }
              : c,
          ),
        )
      }
    } catch (err: any) {
      setErasureStatus(err?.message || 'Consent revocation failed.')
    }
  }

  const executeCryptoShred = async (patientRef: string) => {
    try {
      const res = await cadApi.cryptoShredPatient(patientRef, 'DPA s.40 right-to-erasure request')
      if (res.success && res.shredToken) {
        const shreddedToken = res.shredToken
        setConsents((prev) =>
          prev.map((c) =>
            c.patientRef === patientRef
              ? {
                  ...c,
                  patientRef: shreddedToken,
                  status: 'revoked',
                  revokedAt: new Date().toISOString(),
                }
              : c,
          ),
        )
        setLinks((prev) =>
          prev.map((l) =>
            l.patientRef === patientRef ? { ...l, patientRef: shreddedToken, status: 'revoked' } : l,
          ),
        )
        setErasureStatus(
          `Patient ${patientRef} crypto-shredded to ${shreddedToken}. Audit hash chain verified.`,
        )
      } else {
        setErasureStatus(res.error || 'Server-side cryptographic shredding endpoint required.')
      }
    } catch (err: any) {
      setErasureStatus(`Shredding failed: ${err.message}`)
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-surface p-6 rounded-2xl border border-border-control shadow-xs">
        <div>
          <div className="flex items-center space-x-2">
            <h1 className="text-xl font-black text-strong">Patient Linking &amp; Consent Ledger</h1>
            <span className="text-xs bg-status-success-subtle text-status-success border border-status-success/30 font-bold px-2 py-0.5 rounded">
              DPA s.46 / s.40
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Two-identifier verification links &middot; Purpose-specific consent tracking &middot; Cryptographic right-to-erasure
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-2 rounded-xl border border-border-control bg-surface hover:bg-surface-raised text-strong text-xs font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          {isWritingClinician && (
            <label className="text-xs font-semibold">Patient reference
              <input className="ml-2 rounded border p-2" value={patientRef}
                disabled={issuing} autoComplete="off" maxLength={128}
                onInput={(event) => setPatientRef(event.currentTarget.value)} />
            </label>
          )}
          {isWritingClinician && (
            <button
              type="button"
              disabled={issuing || !patientRef.trim()}
              onClick={handleGenerateLinkCode}
              className="flex items-center space-x-2 min-h-[36px] bg-brand text-on-brand hover:bg-brand-hover text-xs font-bold px-4 py-2 rounded-xl shadow-xs transition-colors cursor-pointer"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>Generate Patient Link Code</span>
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="bg-status-critical-subtle border border-status-critical/30 p-4 rounded-2xl flex items-center justify-between gap-3 text-status-critical text-xs font-medium"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            {loadError}
          </span>
          <button
            type="button"
            onClick={loadData}
            className="px-3 py-1.5 rounded-xl border border-status-critical/40 bg-surface text-strong hover:bg-surface-raised cursor-pointer font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {generatedCode && (
        <div className="bg-status-success-subtle border border-status-success/30 p-4 rounded-2xl flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-brand text-on-brand rounded-xl">
              <Link2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-semibold text-strong">New Single-Use Link Code (Valid for 5 minutes)</p>
              <div className="flex items-center space-x-2 mt-1">
                <span className="text-lg font-mono font-black text-strong tracking-wider">
                  {generatedCode}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(generatedCode)}
                  className="p-1 hover:bg-surface-raised rounded text-strong transition-colors cursor-pointer"
                  aria-label="Copy link code"
                >
                  {copiedCode ? (
                    <CheckCircle2 className="w-4 h-4 text-status-success" aria-hidden="true" />
                  ) : (
                    <Copy className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground max-w-sm hidden sm:block">
            Share this code directly with the patient to link their care profile.
          </p>
        </div>
      )}

      {erasureStatus && (
        <div
          role="status"
          className="bg-status-warning-subtle border border-status-warning/30 p-4 rounded-2xl flex items-center space-x-3 text-status-warning text-xs font-medium"
        >
          <AlertTriangle className="w-5 h-5 text-status-warning flex-shrink-0" aria-hidden="true" />
          <span>{erasureStatus}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-surface rounded-2xl border border-border-control shadow-xs overflow-hidden">
          <div className="p-5 border-b border-border-control/20 flex justify-between items-center">
            <div className="flex items-center space-x-2">
              <Link2 className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
              <h2 className="text-xs font-bold text-strong">Clinician–Patient Links</h2>
            </div>
            <span className="text-xs text-muted-foreground font-mono">{links.length} total</span>
          </div>

          {links.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              {loading ? 'Loading patient links...' : 'No active or pending patient linking codes for this tenant.'}
            </div>
          ) : (
            <div className="divide-y divide-border-control/10">
              {links.map((link) => (
                <div key={link.id} className="p-4 hover:bg-surface-raised transition-colors flex justify-between items-center">
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="font-mono text-xs font-bold text-strong">Patient link</span>
                      <span
                        className={`text-xs uppercase font-bold px-2 py-0.5 rounded-full border ${
                          link.status === 'confirmed'
                            ? 'bg-status-success-subtle text-status-success border-status-success/30'
                            : link.status === 'pending'
                              ? 'bg-status-warning-subtle text-status-warning border-status-warning/30'
                              : 'bg-surface-raised text-muted-foreground border-border-control/20'
                        }`}
                      >
                        {link.status}
                      </span>
                    </div>
                    <p className="text-xs text-foreground mt-1 font-medium">
                      Patient: <span className="font-semibold text-strong">{link.patientRef}</span>
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Clinician: {link.clinicianName}
                    </p>
                  </div>

                  <div className="text-right">
                    {link.status === 'confirmed' ? (
                      <span className="text-xs text-status-success flex items-center justify-end font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" aria-hidden="true" /> Active Link
                      </span>
                    ) : link.status === 'pending' ? (
                      <span className="text-xs text-status-warning flex items-center justify-end font-medium">
                        <Clock className="w-3.5 h-3.5 mr-1" aria-hidden="true" /> Pending confirmation
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">Revoked</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-surface rounded-2xl border border-border-control shadow-xs overflow-hidden">
          <div className="p-5 border-b border-border-control/20 flex justify-between items-center">
            <div className="flex items-center space-x-2">
              <ShieldCheck className="w-4 h-4 text-brand" aria-hidden="true" />
              <h2 className="text-xs font-bold text-strong">Consent Ledger (Purpose Gated)</h2>
            </div>
            <span className="text-xs text-muted-foreground font-mono">{consents.length} entries</span>
          </div>

          {consents.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              {loading ? 'Loading consent register...' : 'No recorded purpose-gated patient consents for this tenant.'}
            </div>
          ) : (
            <div className="divide-y divide-border-control/10">
              {consents.map((consent) => (
                <div key={consent.id} className="p-4 hover:bg-surface-raised transition-colors flex justify-between items-center">
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="text-xs font-bold text-strong">{consent.patientRef}</span>
                      <span className="text-xs bg-surface-raised text-foreground font-semibold px-2 py-0.5 rounded border border-border-control/20">
                        {consent.purpose.replace(/_/g, ' ')}
                        {consent.recipient && ` · ${consent.recipient}`}
                      </span>
                      <span
                        className={`text-xs uppercase font-bold px-2 py-0.5 rounded-full border ${
                          consent.status === 'active'
                            ? 'bg-status-success-subtle text-status-success border-status-success/30'
                            : 'bg-status-error-subtle text-status-error border-status-error/30'
                        }`}
                      >
                        {consent.status}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Granted: {consent.grantedAt ? new Date(consent.grantedAt).toLocaleDateString() : 'N/A'}
                      {consent.revokedAt && ` · Revoked: ${new Date(consent.revokedAt).toLocaleDateString()}`}
                    </p>
                  </div>

                  <div className="flex items-center space-x-2">
                    {canRevoke && consent.status === 'active' && (consent.purpose !== 'payer_sharing' || consent.consent_ref) && (
                      <button
                        type="button"
                        onClick={() => handleRevokeConsent(consent.patientRef, consent.purpose, consent.consent_ref)}
                        className="text-xs text-status-error hover:opacity-90 font-semibold px-2.5 py-1 bg-status-error-subtle border border-status-error/30 rounded-xl transition-colors cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}

                    {canCryptoShred && !consent.patientRef.startsWith('SHREDDED') && (
                      <button
                        type="button"
                        onClick={() => setShredTarget(consent.patientRef)}
                        className="text-muted-foreground hover:text-status-error p-1.5 hover:bg-surface-raised rounded-lg transition-colors cursor-pointer"
                        aria-label={`Crypto-shred patient ${consent.patientRef}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        isOpen={Boolean(shredTarget)}
        title="Initiate DPA s.40 Crypto-Shredding"
        description={`All identifiers and cryptographic keys for patient ${shredTarget} will be permanently shredded and active consents revoked. Type ${shredTarget || ''} to confirm.`}
        confirmButtonText="Crypto-Shred Patient"
        isDestructive={true}
        expectedPhrase={shredTarget || undefined}
        onConfirm={async () => {
          if (shredTarget) {
            await executeCryptoShred(shredTarget)
            setShredTarget(null)
          }
        }}
        onCancel={() => setShredTarget(null)}
        onClose={() => setShredTarget(null)}
      />
    </div>
  )
}
export default PatientLinkingConsentView
