// src/ui/src/cad/views/TenantSettingsView.tsx
// Clinic Configuration, Policy Settings & Privacy Parameters
// Reference: Reports/Plans/CAD_IMPLEMENTATION_PLAN.md (§6.1, §6.6, §11.1)
//
import * as React from 'preact/compat'
import { useState, useEffect } from 'preact/hooks'
import { useCadAuth } from '../context/AuthContext'
import { cadApi } from '../api/cad-api'
import { Settings, Shield, Globe, Database, Save, Check, AlertTriangle } from 'lucide-react'

export const TenantSettingsView: React.FC = () => {
  const { claims, activeTenant } = useCadAuth()
  const [name, setName] = useState(activeTenant?.name || '')
  const [rulePack, setRulePack] = useState(activeTenant?.config?.rule_pack || 'diabetes_hypertension')
  const [language, setLanguage] = useState(activeTenant?.config?.language || 'en')
  const [smallCellK, setSmallCellK] = useState(activeTenant?.config?.small_cell_k || 5)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    if (activeTenant) {
      setName(activeTenant.name || '')
      setRulePack(activeTenant.config?.rule_pack || 'diabetes_hypertension')
      setLanguage(activeTenant.config?.language || 'en')
      setSmallCellK(activeTenant.config?.small_cell_k || 5)
    }
  }, [activeTenant])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    setSaved(false)
    setSaveError(null)

    const updatedConfig = {
      ...activeTenant?.config,
      rule_pack: rulePack,
      language,
      small_cell_k: Number(smallCellK),
    }

    try {
      await cadApi.updateTenantSettings({
        name: name.trim(),
        config: updatedConfig,
        reason: 'Updated facility configuration via CAD Tenant Settings',
      })
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to save tenant settings.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="bg-surface p-5 rounded-2xl border border-border-control shadow-xs flex items-center justify-between">
        <div>
          <h1 className="text-base font-bold text-strong flex items-center space-x-2">
            <Settings className="w-5 h-5 text-brand" aria-hidden="true" />
            <span>Facility Configuration & Privacy Parameters</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Tenant ID:{' '}
            <code className="bg-surface-raised px-1 py-0.5 rounded font-mono text-strong">
              {claims.tenantId || activeTenant?.id || '00000000-0000-0000-0000-000000000000'}
            </code>
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <span className="text-xs text-muted-foreground">Status:</span>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-status-success-subtle text-status-success uppercase border border-status-success/30">
            {activeTenant?.status || 'Active'}
          </span>
        </div>
      </div>

      <form onSubmit={handleSave} className="bg-surface rounded-2xl border border-border-control shadow-xs p-6 space-y-6">
        {saveError && (
          <div
            role="alert"
            className="rounded-xl border border-status-critical/30 bg-status-critical-subtle px-4 py-3 text-xs text-status-critical font-medium flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{saveError}</span>
          </div>
        )}
        {/* Basic Facility Info */}
        <div className="space-y-4">
          <h2 className="text-xs font-bold text-strong border-b border-border-control/20 pb-2">
            Facility Information
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="tenant-facility-name" className="block text-xs font-semibold text-strong">Facility / Clinic Name</label>
              <input
                id="tenant-facility-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
                className="mt-1 w-full px-3 py-2 border border-border-control rounded-xl text-xs bg-surface text-foreground focus:outline-none focus:ring-2 focus:ring-focus"
              />
            </div>

            <div>
              <label htmlFor="tenant-slug" className="block text-xs font-semibold text-strong">Tenant Slug</label>
              <input
                id="tenant-slug"
                type="text"
                disabled
                value={activeTenant?.slug || ''}
                className="mt-1 w-full px-3 py-2 border border-border-control/30 bg-surface-raised rounded-xl text-xs font-mono text-muted-foreground cursor-not-allowed"
              />
            </div>
          </div>
        </div>

        {/* Clinical Rule Pack Defaults */}
        <div className="space-y-4">
          <h2 className="text-xs font-bold text-strong border-b border-border-control/20 pb-2 flex items-center space-x-2">
            <Shield className="w-4 h-4 text-brand" aria-hidden="true" />
            <span>Clinical Rule Pack & Scoring Defaults</span>
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="tenant-rule-pack" className="block text-xs font-semibold text-strong">Default Rule Pack</label>
              <select
                id="tenant-rule-pack"
                value={rulePack}
                onChange={(e) => setRulePack(e.currentTarget.value)}
                className="mt-1 w-full px-3 py-2 border border-border-control rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-focus bg-surface text-foreground"
              >
                <option value="diabetes_hypertension">Cardiometabolic (Diabetes & Hypertension)</option>
                <option value="renal_unit">Renal Care Unit (Low Sodium, Potassium, Phosphorus)</option>
                <option value="paediatric_nutrition">Paediatric Nutrition Standards</option>
                <option value="general_wellness">General Population Wellness (KFCT 2018)</option>
              </select>
              <p className="text-xs text-muted-foreground mt-1">
                Sets default baseline nutrient bounds pushed to client extension target bundles.
              </p>
            </div>

            <div>
              <label htmlFor="tenant-language" className="block text-xs font-semibold text-strong flex items-center space-x-1">
                <Globe className="w-3.5 h-3.5" />
                <span>Primary Language</span>
              </label>
              <select
                id="tenant-language"
                value={language}
                onChange={(e) => setLanguage(e.currentTarget.value as 'en' | 'sw')}
                className="mt-1 w-full px-3 py-2 border border-border-control rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-focus bg-surface text-foreground"
              >
                <option value="en">English (Official)</option>
                <option value="sw">Kiswahili (Sanifu)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Data Privacy & Small-Cell Suppression */}
        <div className="space-y-4">
          <h2 className="text-xs font-bold text-strong border-b border-border-control/20 pb-2 flex items-center space-x-2">
            <Database className="w-4 h-4 text-brand" aria-hidden="true" />
            <span>Privacy & Small-Cell Suppression (DPA s.37 / HIM Reg 24)</span>
          </h2>

          <div className="max-w-md">
            <label htmlFor="tenant-small-cell-k" className="block text-xs font-semibold text-strong">
              Minimum Cohort Size (k-Anonymity Threshold)
            </label>
            <div className="flex items-center space-x-3 mt-1">
              <input
                id="tenant-small-cell-k"
                type="number"
                min={3}
                max={20}
                value={smallCellK}
                onChange={(e) => setSmallCellK(Number(e.currentTarget.value))}
                className="w-24 px-3 py-2 border border-border-control rounded-xl text-xs text-center font-bold bg-surface text-foreground focus:outline-none focus:ring-2 focus:ring-focus"
              />
              <span className="text-xs text-muted-foreground">
                Patients (cohorts below {smallCellK} are suppressed in de-identified reports)
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1.5">
              Prevents re-identification of small patient groups by Commercial Stakeholders or external auditors.
            </p>
          </div>
        </div>

        <div className="flex justify-between items-center pt-4 border-t border-border-control/20">
          <div className="text-xs text-muted-foreground">
            Per-tenant data key encryption active. Destroying key crypto-shreds tenant data.
          </div>

          {claims.role === 'role:platform_operator' || claims.role === 'role:cto' ? (
            <button
              type="submit"
              disabled={isSaving}
              className="flex items-center space-x-2 px-5 py-2.5 bg-brand text-on-brand hover:bg-brand-hover rounded-xl text-xs font-bold shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              {saved ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Saved Changes</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>{isSaving ? 'Saving...' : 'Save Configuration'}</span>
                </>
              )}
            </button>
          ) : (
            <span className="text-xs font-medium text-muted-foreground">
              Read-only view (changes require platform operator or CTO approval)
            </span>
          )}
        </div>
      </form>
    </div>
  )
}

