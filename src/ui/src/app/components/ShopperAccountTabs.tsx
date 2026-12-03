import { Suspense, lazy } from 'preact/compat'
import { FileText, Languages, ShieldCheck } from 'lucide-react'

const PatientTransparencyPanel = lazy(() => import('./PatientTransparencyPanel'))
import { Banner } from './ui/Banner'
import { ThemeToggle } from './ui/ThemeToggle'
import {
  DECOY_PRIVACY_POLICY,
  DECOY_TERMS_OF_SERVICE,
  type LegalDoc,
} from '../legal/decoyLegalDocs'

export type DisplayLanguage = 'en' | 'sw'

export function ShopperCarePlanTab({
  clinicName,
  language,
  onLanguageChange,
  onOpenLegal,
}: {
  clinicName: string
  language: DisplayLanguage
  onLanguageChange: (lang: DisplayLanguage) => void
  onOpenLegal: (doc: LegalDoc) => void
}) {
  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <div>
        <h2 className="text-[18px] font-bold text-strong">Clinician Care Plan &amp; Preferences</h2>
        <p className="text-[13px] text-muted-foreground">
          Prescribed dietary bounds alongside your display and language preferences
        </p>
      </div>

      <Banner
        tier={0}
        title="Read-Only Clinical Targets"
        message="Dietary ceilings are prescribed by your clinician via the Clinic Admin Dashboard (CAD) and stored locally inside a signed Dietary Profile Token (DPT) without diagnosis strings."
      />

      <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs flex flex-col gap-4">
        <h3 className="text-[14px] font-bold text-strong border-b border-border-subtle pb-2">
          Active Threshold Limits
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-surface-raised p-4 rounded-xl border border-border-subtle flex flex-col gap-1">
            <span className="text-muted-foreground font-medium text-[12px]">
              Maximum Sodium Ceiling
            </span>
            <span className="text-[16px] font-bold text-strong tabular-nums">600 mg / 100g</span>
            <span className="text-[12px] text-muted-foreground">
              Fail-closed: products exceeding 600mg trigger alerts
            </span>
          </div>
          <div className="bg-surface-raised p-4 rounded-xl border border-border-subtle flex flex-col gap-1">
            <span className="text-muted-foreground font-medium text-[12px]">
              Maximum Sugar Ceiling
            </span>
            <span className="text-[16px] font-bold text-strong tabular-nums">10.0 g / 100g</span>
            <span className="text-[12px] text-muted-foreground">
              Fail-closed: products exceeding 10g trigger alerts
            </span>
          </div>
          <div className="bg-surface-raised p-4 rounded-xl border border-border-subtle flex flex-col gap-1">
            <span className="text-muted-foreground font-medium text-[12px]">
              Maximum Saturated Fat
            </span>
            <span className="text-[16px] font-bold text-strong tabular-nums">5.0 g / 100g</span>
            <span className="text-[12px] text-muted-foreground">
              Fail-closed: products exceeding 5g trigger alerts
            </span>
          </div>
          <div className="bg-surface-raised p-4 rounded-xl border border-border-subtle flex flex-col gap-1">
            <span className="text-muted-foreground font-medium text-[12px]">
              Assigned Care Clinic
            </span>
            <span className="text-[16px] font-bold text-strong">{clinicName}</span>
            <span className="text-[12px] text-muted-foreground">OIDC Tenant ID: verified</span>
          </div>
        </div>
      </section>

      <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs flex flex-col gap-4">
        <h3 className="text-[14px] font-bold text-strong border-b border-border-subtle pb-2">
          Display &amp; Language Settings
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 items-start">
          <div className="flex flex-col gap-2">
            <span className="text-[12px] font-semibold text-strong">Appearance</span>
            <ThemeToggle />
          </div>

          <div className="flex flex-col gap-2">
            <label
              htmlFor="shopper-language"
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-strong"
            >
              <Languages className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
              <span>Display Language</span>
            </label>
            <select
              id="shopper-language"
              value={language}
              onChange={(e) => onLanguageChange(e.currentTarget.value as DisplayLanguage)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-border-control bg-surface text-foreground text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <option value="en">English (Official)</option>
              <option value="sw">Kiswahili (Sanifu)</option>
            </select>
          </div>
        </div>
      </section>

      <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs flex flex-col gap-3">
        <h3 className="text-[14px] font-bold text-strong border-b border-border-subtle pb-2">
          Clinical Governance &amp; Legal Disclosures
        </h3>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onOpenLegal(DECOY_TERMS_OF_SERVICE)}
            className="inline-flex items-center gap-2 min-h-[38px] px-3.5 py-2 rounded-xl border border-border-control bg-surface-raised text-strong text-[12px] font-semibold hover:bg-surface-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <FileText className="w-4 h-4 text-brand" aria-hidden="true" />
            <span>View Terms of Service</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenLegal(DECOY_PRIVACY_POLICY)}
            className="inline-flex items-center gap-2 min-h-[38px] px-3.5 py-2 rounded-xl border border-border-control bg-surface-raised text-strong text-[12px] font-semibold hover:bg-surface-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <ShieldCheck className="w-4 h-4 text-brand" aria-hidden="true" />
            <span>View Privacy Policy</span>
          </button>
        </div>
      </section>
    </div>
  )
}

export function ShopperPrivacyTab({
  onRequestClear,
  onOpenLegal,
}: {
  onRequestClear: () => void
  onOpenLegal: (doc: LegalDoc) => void
}) {
  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <div>
        <h2 className="text-[18px] font-bold text-strong">Privacy &amp; Data Governance</h2>
        <p className="text-[13px] text-muted-foreground">
          Kenya Data Protection Act (DPA 2019) compliance and device retention controls
        </p>
      </div>

      <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs flex flex-col gap-3">
        <h3 className="text-[14px] font-bold text-strong">3-Calendar-Month Device Storage Ceiling</h3>
        <p className="text-[13px] text-muted-foreground leading-relaxed">
          In compliance with Digital Health Platform standards and ADR-005, your shopping ledger is
          stored exclusively on your local device (IndexedDB) and capped at a strict 3-calendar-month
          window. Records older than 3 calendar months are automatically purged on startup and daily.
        </p>
        <div className="mt-2 p-3 bg-surface-raised rounded-xl border border-border-subtle flex items-center justify-between text-[12px]">
          <span className="text-muted-foreground font-medium">Retention Status:</span>
          <span className="font-semibold text-status-success">Active (Purging daily)</span>
        </div>
      </section>

      <section className="bg-surface rounded-2xl border border-border-subtle p-5 shadow-xs flex flex-col gap-3">
        <h3 className="text-[14px] font-bold text-strong">DPA 2019 Section 40: Right of Erasure</h3>
        <p className="text-[13px] text-muted-foreground leading-relaxed">
          You hold the right to erase all personal shopping records from your device at any time.
          This action is irreversible and wipes shopping ledger entries, product cache, price cache,
          and queued cart sync records.
        </p>
        <div className="mt-2 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={onRequestClear}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-critical text-on-critical text-[13px] font-semibold hover:bg-critical-hover transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            Delete all my shopping data
          </button>
          <button
            type="button"
            onClick={() => onOpenLegal(DECOY_PRIVACY_POLICY)}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-border-control bg-surface-raised text-strong text-[13px] font-semibold hover:bg-surface-muted transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            Read Full Privacy Notice
          </button>
        </div>
      </section>

      <Suspense fallback={<div className="text-[12px] text-muted-foreground">Loading consent &amp; telemetry transparency controls...</div>}>
        <PatientTransparencyPanel />
      </Suspense>
    </div>
  )
}
