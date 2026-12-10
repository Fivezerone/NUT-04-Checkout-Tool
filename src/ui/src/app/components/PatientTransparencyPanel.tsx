import { useState, useEffect } from 'preact/hooks'
import { Download, Eye, Globe, ShieldOff, Trash2 } from 'lucide-react'

interface PurposeState {
  purpose: string
  active: boolean
  consent_ref: string | null
  language: string
  updated_at: string | null
}

interface TelemetryViewerItem {
  event_id: string
  occurred_at: string
  retailer: string
  type: string
  reason_class: string | null
}

const PURPOSE_LABELS: Record<string, Record<string, string>> = {
  en: {
    C1: 'C1 — On-device Grocery Guidance',
    C2: 'C2 — Clinical Telemetry Feedback',
    C3: 'C3 — Payer Data Sharing (Named Insurer, Max 12m)',
    C4: 'C4 — Aggregate Analytics & Improvement (k>=20)',
  },
  sw: {
    C1: 'C1 — Mwongozo wa Manunuzi Kwenye Kifaa',
    C2: 'C2 — Telemetri ya Kliniki',
    C3: 'C3 — Kushiriki Data na Bima Iliyotajwa (Miezi <=12)',
    C4: 'C4 — Uchambuzi wa Jumla Usiokutambulisha (k>=20)',
  },
}

export default function PatientTransparencyPanel({
  language = 'en',
}: {
  language?: 'en' | 'sw'
}) {
  const [lang, setLang] = useState<'en' | 'sw'>(language)
  const [purposes, setPurposes] = useState<Record<string, PurposeState>>({})
  const [telemetry, setTelemetry] = useState<TelemetryViewerItem[]>([])
  const [dsrMessage, setDsrMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let mounted = true
    ;(async () => {
      try {
        const [cRes, tRes] = await Promise.all([
          fetch(`/api/bff/consent/state?lang=${lang}`, { credentials: 'include' }),
          fetch('/api/bff/consent/telemetry?limit=15', { credentials: 'include' }),
        ])
        if (mounted && cRes.ok) {
          const cj = await cRes.json()
          setPurposes(cj.purposes || {})
        }
        if (mounted && tRes.ok) {
          const tj = await tRes.json()
          setTelemetry(tj.items || [])
        }
        if (mounted && (!cRes.ok || !tRes.ok)) {
          setDsrMessage(
            `Offline / local privacy mode — BFF API unavailable (HTTP ${!cRes.ok ? cRes.status : tRes.status})`,
          )
        }
      } catch (err: any) {
        if (mounted) {
          setDsrMessage(
            err?.message
              ? `Offline / local privacy mode (${err.message})`
              : 'Offline / local privacy mode',
          )
        }
      }
    })()
    return () => {
      mounted = false
    }
  }, [lang])

  async function togglePurpose(purpose: string, currentlyActive: boolean, consentRef: string | null) {
    setBusy(true)
    try {
      if (currentlyActive && consentRef) {
        const res = await fetch('/api/bff/consent/revoke', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ consent_ref: consentRef }),
        })
        if (res.ok) {
          setPurposes((prev) => ({
            ...prev,
            [purpose]: { ...prev[purpose], active: false },
          }))
          if (purpose === 'C2') {
            setDsrMessage('C2 telemetry consent revoked — device queue purged cleanly.')
          } else {
            setDsrMessage(`Offline / local privacy mode — BFF API unavailable (HTTP ${res.status})`)
          }
        }
      } else {
        const res = await fetch('/api/bff/consent/grant', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ purpose, language: lang, method: 'app' }),
        })
        if (res.ok) {
          const j = await res.json()
          setPurposes((prev) => ({
            ...prev,
            [purpose]: {
              purpose,
              active: true,
              consent_ref: j.consent?.consent_ref || consentRef,
              language: lang,
              updated_at: new Date().toISOString(),
            },
          }))
        } else {
          setDsrMessage(`Offline / local privacy mode — BFF API unavailable (HTTP ${res.status})`)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  async function submitDsr(requestType: 'access' | 'erasure' | 'portability') {
    setBusy(true)
    try {
      const res = await fetch('/api/bff/consent/dsr', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request_type: requestType }),
      })
      if (res.ok) {
        const j = await res.json()
        setDsrMessage(`DSR (${requestType}) logged · 7-day SLA deadline: ${String(j.sla_due_at || '').slice(0, 10)}.`)
      } else {
        setDsrMessage(`Offline / local privacy mode — BFF API unavailable (HTTP ${res.status})`)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
        <div className="flex items-center gap-2">
          <Eye className="w-4 h-4 text-brand" aria-hidden="true" />
          <h3 className="text-[14px] font-bold text-strong">
            Purpose Consents (C1–C4) &amp; Telemetry Transparency
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setLang((l) => (l === 'en' ? 'sw' : 'en'))}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-border-control bg-surface-raised text-[12px] font-semibold cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{lang === 'en' ? 'Kiswahili (SW)' : 'English (EN)'}</span>
        </button>
      </div>

      {dsrMessage && (
        <div role="status" className="rounded-xl bg-surface-raised border border-border-subtle px-3 py-2 text-[12px] text-strong">
          {dsrMessage}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(['C1', 'C2', 'C3', 'C4'] as const).map((code) => {
          const state = purposes[code]
          const active = Boolean(state?.active)
          return (
            <div key={code} className="rounded-xl border border-border-subtle p-3 flex items-center justify-between gap-2 bg-surface-raised">
              <div>
                <div className="text-[12px] font-semibold text-strong">{PURPOSE_LABELS[lang][code]}</div>
                <div className="text-[11px] text-muted-foreground">
                  {active ? 'Active consent' : 'Not active / Revoked'}
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => togglePurpose(code, active, state?.consent_ref || null)}
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold border border-border-control bg-surface hover:bg-surface-muted cursor-pointer"
              >
                {active && <ShieldOff className="w-3 h-3 text-status-critical" aria-hidden="true" />}
                <span>{active ? '1-Tap Revoke' : 'Grant'}</span>
              </button>
            </div>
          )
        })}
      </div>

      <div className="space-y-2">
        <div className="text-[12px] font-semibold text-strong">Recorded Telemetry Events (Latest 15)</div>
        {telemetry.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">No remote telemetry events stored for this shopper reference.</p>
        ) : (
          <div className="max-h-48 overflow-y-auto rounded-xl border border-border-subtle divide-y divide-border-subtle text-[11px]">
            {telemetry.map((ev) => (
              <div key={ev.event_id} className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="font-mono">{ev.type}</span>
                <span className="text-muted-foreground">{ev.retailer}</span>
                <span className="text-muted-foreground">{ev.reason_class || '—'}</span>
                <span className="text-muted-foreground">{String(ev.occurred_at).slice(0, 16)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => submitDsr('portability')}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-border-control bg-surface-raised text-[12px] font-semibold cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" /> Request Data Export (7d SLA)
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => submitDsr('erasure')}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-border-control bg-surface-raised text-[12px] font-semibold text-status-critical cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Submit Formal KDPA Erasure (7d SLA)
        </button>
      </div>
    </section>
  )
}
