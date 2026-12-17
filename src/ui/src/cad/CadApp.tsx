// src/ui/src/cad/CadApp.tsx
// Root application layout for NutriScore Clinic Admin Dashboard (CAD)
// Reference: Reports/Plans/CAD_IMPLEMENTATION_PLAN.md (§6.6)

import * as React from 'preact/compat';
import { Suspense, lazy } from 'preact/compat';
import { useState } from 'preact/hooks';
import { Router, Route, Switch, useLocation } from 'wouter'
import { ThemeProvider } from '../app/context/ThemeContext'
import { CadAuthProvider, useCadAuth } from './context/AuthContext'
import { ThemeToggle } from '../app/components/ui/ThemeToggle'
import { AppShell } from './components/AppShell'
import { MfaChallenge } from './components/MfaChallenge'
import { PatientTargetsView } from './views/PatientTargetsView'
import { HealthModesView } from './views/HealthModesView'
import { UserManagementView } from './views/UserManagementView'
import { AuditLogView } from './views/AuditLogView'
import { TenantSettingsView } from './views/TenantSettingsView'
import { BillingSubscriptionView } from './views/BillingSubscriptionView'
import { PatientLinkingConsentView } from './views/PatientLinkingConsentView'
import { PlatformOverviewView } from './views/PlatformOverviewView'
import { TenantOperationsView } from './views/TenantOperationsView'
import { ClinicianWorkspaceView } from './views/ClinicianWorkspaceView'
import { DieticianInsightsView } from './views/DieticianInsightsView'
import { CommercialInsightsView } from './views/CommercialInsightsView'
import { PatientCareSummaryView } from './views/PatientCareSummaryView'

const HospitalDigestAdaptationView = lazy(() => import('./views/HospitalDigestAdaptationView'))
import { Lock, LogIn, AlertCircle } from 'lucide-react'
import { getCadNavigationIds, type CadNavigationId } from './navigation'
import { useCapabilities } from './hooks/useCapabilities'
import { isCadFlagEnabled } from './flags'

const CadMainContent: React.FC = () => {
  const { user, claims, isLoading, mfaRequired, authError, signIn } = useCadAuth()
  const [location, navigate] = useLocation()
  const { nav: dynamicNav } = useCapabilities({ role: claims.role || undefined })

  // Compute currentTab from URL path
  const normalizedPath = location.replace(/^\/cad\/?/, '/').replace(/^\//, '')
  const currentTab: string = normalizedPath === '' || normalizedPath === 'overview' ? 'overview' : normalizedPath

  const handleNavigate = (tab: string) => {
    navigate(tab === 'overview' ? '/' : `/${tab}`)
  }

  const [loginError, setLoginError] = useState('')
  const [isRedirecting, setIsRedirecting] = useState(false)

  const handlePkceLogin = async () => {
    setIsRedirecting(true)
    setLoginError('')
    const res = await signIn()
    if (!res.success) {
      setLoginError(res.error || 'Failed to launch Keycloak OIDC authentication')
      setIsRedirecting(false)
    }
  }

  if (isLoading) {
    return (
      <main className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-brand border-t-transparent" />
          <h1 className="ui-eyebrow text-muted-foreground text-[12px]">
            Loading Clinic Admin Dashboard...
          </h1>
        </div>
      </main>
    )
  }

  // Not signed in -> Show CAD Clinical Login
  if (!user) {
    return (
      <main className="min-h-screen bg-canvas flex flex-col justify-center py-12 sm:px-6 lg:px-8 font-sans text-xs">
        <div className="sm:mx-auto sm:w-full sm:max-w-md">
          <div className="flex justify-center items-center space-x-2">
            <span className="bg-brand text-on-brand font-black text-2xl px-3 py-1 rounded-xl">
              NutriScore
            </span>
            <span className="text-[12px] uppercase font-extrabold tracking-wider bg-surface-raised text-strong px-2 py-0.5 rounded-md border border-border-control/20">
              CAD
            </span>
          </div>
          <h1 className="mt-4 text-center text-2xl font-extrabold text-strong">
            Clinic Admin Dashboard
          </h1>
          <p className="mt-2 text-center text-[12px] text-muted-foreground">
            Secure multi-tenant clinical portal &middot; Authorized medical personnel only
          </p>
        </div>

        <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
          <div className="bg-surface border border-border-control rounded-2xl shadow-sm py-8 px-4 sm:px-10">
            <div className="flex justify-end mb-4">
              <ThemeToggle compact={true} />
            </div>

            {(loginError || authError) && (
              <div
                role="alert"
                className="mb-4 flex items-center gap-2 rounded-xl bg-status-critical-subtle border border-status-critical/30 px-4 py-3 text-[12px] text-status-critical font-medium"
              >
                <AlertCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                <span>{loginError || authError}</span>
              </div>
            )}

            <p className="text-[13px] text-foreground leading-relaxed mb-5">
              Clinical and administrative access uses OAuth 2.1 Authorization Code + PKCE (S256)
              with mandatory multi-factor authentication via Keycloak SSO.
            </p>

            <button
              type="button"
              onClick={handlePkceLogin}
              disabled={isRedirecting}
              className="w-full h-11 px-4 bg-brand text-on-brand rounded-xl font-bold text-[12px] hover:bg-brand-hover transition-colors flex items-center justify-center gap-2 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              <span>{isRedirecting ? 'Redirecting to Keycloak SSO...' : 'Sign In with Keycloak SSO (PKCE)'}</span>
            </button>

            <div className="mt-6 border-t border-border-control/20 pt-4 text-center">
              <span className="flex items-center justify-center gap-1 text-[12px] text-muted-foreground">
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>DPA s.46 Processor Compliant &middot; PKCE S256 &middot; MFA Required</span>
              </span>
            </div>
          </div>
        </div>
      </main>
    )
  }

  // MFA Required for non-patient roles
  if (mfaRequired) {
    return <MfaChallenge />
  }

  const allowedTabs = isCadFlagEnabled('ns.cad.bff_client')
    ? dynamicNav
    : claims.role
      ? getCadNavigationIds(claims.role)
      : []

  const overview = (() => {
    if (
      claims.role === 'role:platform_operator' ||
      claims.role === 'role:cto' ||
      claims.role === 'role:security_privacy_lead'
    ) {
      return <PlatformOverviewView onNavigate={handleNavigate} />
    }
    if (
      claims.role === 'role:hospital_compliance_admin' ||
      claims.role === 'role:hospital_billing_admin'
    ) {
      return <TenantOperationsView onNavigate={handleNavigate} />
    }
    if (claims.role === 'role:writing_clinician') {
      return <ClinicianWorkspaceView onNavigate={handleNavigate} />
    }
    if (claims.role === 'role:clinical_staff_dietitian') {
      return <DieticianInsightsView onNavigate={handleNavigate} />
    }
    if (
      claims.role === 'role:clinical_lead' ||
      claims.role === 'role:general_counsel' ||
      claims.role === 'role:independent_evaluator' ||
      claims.role === 'role:safety_ethics_board_member' ||
      claims.role === 'role:catalogue_reviewer' ||
      claims.role === 'role:key_custodian'
    ) {
      return <AuditLogView />
    }
    if (claims.role === 'role:retailer_enclave_consumer' || claims.role === 'role:insurer_enclave_consumer') {
      return <CommercialInsightsView tier={claims.role === 'role:insurer_enclave_consumer' ? 'T4' : 'T5'} />
    }
    if (claims.role !== 'role:patient') return <p role="status">No approved reports available.</p>
    return <PatientCareSummaryView />
  })()

  return (
    <AppShell currentTab={currentTab} setCurrentTab={handleNavigate}>
      <Switch>
        <Route path="/" component={() => overview} />
        <Route path="/overview" component={() => overview} />
        {allowedTabs.includes('targets') && <Route path="/targets" component={PatientTargetsView} />}
        {allowedTabs.includes('modes') && <Route path="/modes" component={HealthModesView} />}
        {allowedTabs.includes('consent') && <Route path="/consent" component={PatientLinkingConsentView} />}
        {allowedTabs.includes('users') && <Route path="/users" component={UserManagementView} />}
        {allowedTabs.includes('billing') && <Route path="/billing" component={BillingSubscriptionView} />}
        {allowedTabs.includes('audit') && <Route path="/audit" component={AuditLogView} />}
        {allowedTabs.includes('settings') && <Route path="/settings" component={TenantSettingsView} />}
        {allowedTabs.includes('platform') && <Route path="/platform">{() => <PlatformOverviewView onNavigate={handleNavigate} />}</Route>}
        <Route path="/digest">
          {() => (
            <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Loading Hospital Digest...</div>}>
              <HospitalDigestAdaptationView />
            </Suspense>
          )}
        </Route>
        {/* Fallback to role overview */}
        <Route component={() => overview} />
      </Switch>
    </AppShell>
  )
}

/**
 * Resolve runtime router base path dynamically so CAD works identically whether
 * mounted behind a path-prefixed gateway (/cad/*) or at the origin root (/).
 */
export function getCadRouterBase(): string {
  if (typeof window === 'undefined') return ''
  const path = window.location.pathname
  return path === '/cad' || path.startsWith('/cad/') ? '/cad' : ''
}

export const CadApp: React.FC = () => {
  return (
    <ThemeProvider>
      <CadAuthProvider>
        <Router base={getCadRouterBase()}>
          <CadMainContent />
        </Router>
      </CadAuthProvider>
    </ThemeProvider>
  )
}
export default CadApp
