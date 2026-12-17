// src/ui/src/cad/context/AuthContext.tsx
// Clinic Admin Dashboard Authentication & Multi-Tenant Context
// References: ADR-003, ADR-004, Findings F-02, F-05, D-30 (PKCE + server BFF/acr enforcement).

import * as React from 'preact/compat'
import { createContext } from 'preact'
import { useContext, useEffect, useState, useMemo, useCallback } from 'preact/hooks'
import type { CadRole, Tenant } from '../types'
import { claimsFromAccessToken, type CanonicalClaims } from '../../../../shared/claims'
import { HUMAN_ROLES } from '../../../../shared/rbac-generated'
import { OidcCodePkceProvider } from '../../../../shared/auth-provider'
import { isCadFlagEnabled } from '../flags'
import { defaultBffClient } from '../api/bff-client'
import { cadApi } from '../api/cad-api'
import { env, loadRuntimePublicConfig, resolveCadRuntimeApiUrl } from '../../env'

export interface CadUserClaims {
  userId: string
  tenantId: string
  role: CadRole | null
  licenceVerified: boolean
  email?: string
  acr?: string
  amr?: string[]
}

interface AuthContextType {
  user: { id: string; email?: string } | null
  claims: CadUserClaims
  activeTenant: Tenant | null
  availableTenants: Tenant[]
  isLoading: boolean
  mfaVerified: boolean
  mfaRequired: boolean
  authError: string | null
  switchTenant: (tenantId: string) => Promise<void>
  signIn: (email?: string, password?: string) => Promise<{ success: boolean; error?: string }>
  beginPkceSignIn: (options?: { acrValues?: string }) => Promise<{ success: boolean; error?: string }>
  verifyMfa: (code: string) => Promise<boolean>
  sendEmailOtp: () => Promise<{ sent: boolean; maskedEmail?: string; expiresInS?: number; error?: string }>
  enrollTotp: () => Promise<{ secret?: string; otpauthUri?: string; error?: string }>
  signOut: () => Promise<void>
}

const ZERO_TENANT_ID = '00000000-0000-0000-0000-000000000000'

const defaultClaims: CadUserClaims = {
  userId: '',
  tenantId: ZERO_TENANT_ID,
  role: null,
  licenceVerified: false,
}

const pkceProvider = new OidcCodePkceProvider()

function toCadUserClaims(claims: CanonicalClaims | null): CadUserClaims {
  if (!claims) return defaultClaims
  return {
    userId: claims.sub,
    tenantId: claims.tenantId || ZERO_TENANT_ID,
    role: (claims.appRole as CadRole) || null,
    licenceVerified: claims.licOk,
    acr: claims.acr,
    amr: claims.amr,
  }
}

function hasServerMfaAssurance(acr?: string | number, amr?: string[]): boolean {
  const acrStr = acr !== undefined ? String(acr) : ''
  const hasAcr2 = acrStr === 'aal2' || acrStr === '2'
  if (!hasAcr2) return false
  if (Array.isArray(amr) && amr.length > 0) {
    return amr.includes('otp') || amr.includes('webauthn') || amr.includes('mfa')
  }
  return true
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  claims: defaultClaims,
  activeTenant: null,
  availableTenants: [],
  isLoading: true,
  mfaVerified: false,
  mfaRequired: false,
  authError: null,
  switchTenant: async () => {},
  signIn: async () => ({ success: false }),
  beginPkceSignIn: async () => ({ success: false }),
  verifyMfa: async () => false,
  sendEmailOtp: async () => ({ sent: false, error: 'Auth context unavailable' }),
  enrollTotp: async () => ({ error: 'Auth context unavailable' }),
  signOut: async () => {},
})

export const useCadAuth = () => useContext(AuthContext)

const TENANT_LISTING_ROLES = new Set<CadRole>([
  'role:platform_operator',
  'role:cto',
  'role:security_privacy_lead',
  'role:hospital_compliance_admin',
  'role:hospital_billing_admin',
])

export const CadAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<{ id: string; email?: string } | null>(null)
  const [claims, setClaims] = useState<CadUserClaims>(defaultClaims)
  const [activeTenant, setActiveTenant] = useState<Tenant | null>(null)
  const [availableTenants, setAvailableTenants] = useState<Tenant[]>([])
  const [mfaVerified, setMfaVerified] = useState<boolean>(false)
  const [isLoading, setIsLoading] = useState<boolean>(true)
  const [authError, setAuthError] = useState<string | null>(null)

  // MFA is mandatory for every authenticated non-patient role (Plan §6.4, F-02)
  const mfaRequired = useMemo(() => {
    return Boolean(claims.role && claims.role !== 'role:patient' && !mfaVerified)
  }, [claims.role, mfaVerified])

  const resolveUserClaims = (
    accessToken: string | null | undefined,
    email?: string,
  ): CadUserClaims => {
    const canonical = claimsFromAccessToken(accessToken)
    if (canonical) {
      return {
        ...toCadUserClaims(canonical),
        email,
      }
    }
    if (accessToken) {
      try {
        const parts = accessToken.split('.')
        if (parts.length === 3) {
          const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
          if (payload.exp && payload.exp * 1000 < Date.now()) {
            console.warn('[CAD Auth] Token expired')
            return { ...defaultClaims, email }
          }
          const roles = (payload.realm_access?.roles || []) as string[]
          const rawCandidate = (payload.app_role as string | undefined) || roles[0] || ''
          const matchedRole = (HUMAN_ROLES as readonly string[]).includes(rawCandidate)
            ? (rawCandidate as CadRole)
            : undefined
          if (matchedRole || payload.sub) {
            return {
              userId: payload.sub || '',
              tenantId: payload.tenant_id || ZERO_TENANT_ID,
              role: matchedRole || null,
              licenceVerified: payload.lic_ok === true || payload.lic_ok === 'true',
              email: email || payload.email,
              acr: payload.acr ? String(payload.acr) : payload.aal ? String(payload.aal) : undefined,
              amr: Array.isArray(payload.amr) ? payload.amr : undefined,
            }
          }
        }
      } catch (e) {
        console.warn('[CAD Auth] JWT decode error:', e)
      }
    }
    return { ...defaultClaims, email }
  }

  const refreshTenants = useCallback(
    async (targetTenantId: string, role?: CadRole | null, fallbackTenant?: Tenant | null) => {
      if (!role || !TENANT_LISTING_ROLES.has(role)) {
        if (fallbackTenant) {
          setAvailableTenants([fallbackTenant])
          setActiveTenant(fallbackTenant)
        } else {
          setAvailableTenants([])
        }
        return
      }
      try {
        const list = await cadApi.getTenants()
        setAvailableTenants(list)
        const matched = list.find((t) => t.id === targetTenantId) || null
        if (matched) {
          setActiveTenant(matched)
        }
      } catch (err) {
        console.warn('[CAD Auth] Failed to load tenants from server:', err)
        setAvailableTenants(fallbackTenant ? [fallbackTenant] : [])
      }
    },
    [],
  )

  useEffect(() => {
    let mounted = true

    const initAuth = async () => {
      try {
        // Hydrate twelve-factor runtime config early so API calls and OIDC PKCE use gateway truth
        await loadRuntimePublicConfig()

        // 1. Handle OIDC Authorization Code + PKCE callback if returning from Keycloak
        if (typeof window !== 'undefined' && window.location.search) {
          const callbackParams = pkceProvider.consumeCallbackParams(window.location.search)
          if (callbackParams) {
            const pkceRes = await defaultBffClient.pkceCallback({
              code: callbackParams.code,
              code_verifier: callbackParams.codeVerifier,
              redirect_uri: callbackParams.redirectUri,
            })
            window.history.replaceState({}, document.title, window.location.pathname + window.location.hash)

            if (mounted && pkceRes.ok && pkceRes.user && pkceRes.claims) {
              setUser({ id: pkceRes.user.id, email: pkceRes.user.email })
              setClaims({
                userId: pkceRes.claims.userId,
                tenantId: pkceRes.claims.tenantId,
                role: pkceRes.claims.role as CadRole,
                licenceVerified: Boolean(pkceRes.claims.licenceVerified),
                email: pkceRes.user.email,
                acr: pkceRes.claims.acr,
                amr: pkceRes.claims.amr,
              })
              if (pkceRes.tenant) {
                setActiveTenant(pkceRes.tenant)
              }
              setMfaVerified(hasServerMfaAssurance(pkceRes.claims.acr, pkceRes.claims.amr))
              await refreshTenants(
                pkceRes.claims.tenantId,
                pkceRes.claims.role as CadRole,
                pkceRes.tenant || null,
              )
              setIsLoading(false)
              return
            }
          }
        }

        // 2. Restore verified server BFF session (__Host-ns_sid cookie + /v1/capabilities)
        if (isCadFlagEnabled('ns.cad.bff_client')) {
          try {
            const capsRes = await defaultBffClient.getCapabilities()
            if (mounted && capsRes?.user?.id && capsRes?.user?.role && capsRes.tenant) {
              const verifiedRole = capsRes.user.role as CadRole

              setUser({ id: capsRes.user.id, email: capsRes.user.email })
              setClaims({
                userId: capsRes.user.id,
                email: capsRes.user.email,
                tenantId: capsRes.tenant.id,
                role: verifiedRole,
                licenceVerified: Boolean(capsRes.user.licence_verified),
                acr: capsRes.user.acr,
                amr: capsRes.user.amr,
              })
              const resolvedTenantRecord =
                capsRes.tenant_record || {
                  id: capsRes.tenant.id,
                  name: capsRes.tenant.label,
                  slug: capsRes.tenant.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                  status: 'active' as const,
                  config: {},
                  config_version: 1,
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                }
              setActiveTenant(resolvedTenantRecord)
              setMfaVerified(
                capsRes.step_up_required.length === 0 &&
                  hasServerMfaAssurance(capsRes.user.acr, capsRes.user.amr),
              )
              await refreshTenants(capsRes.tenant.id, verifiedRole, resolvedTenantRecord)
              setIsLoading(false)
              return
            }
          } catch (err) {
            console.debug('[CAD Auth] Active BFF session absent:', err)
          }
        }

        // 3. Fallback: verify bearer JWT stored in sessionStorage (when BFF flag inactive)
        const storedToken = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('cad_access_token') : null
        if (storedToken) {
          const userClaims = resolveUserClaims(storedToken)
          if (userClaims && userClaims.userId && userClaims.role) {
            setUser({ id: userClaims.userId, email: userClaims.email })
            setClaims(userClaims)
            setMfaVerified(hasServerMfaAssurance(userClaims.acr, userClaims.amr))
            await refreshTenants(userClaims.tenantId, userClaims.role)
          }
        }
      } catch (err: any) {
        console.warn('[CAD Auth] Init error:', err)
        if (mounted) {
          setAuthError(err?.message || 'Authentication initialization failed')
        }
      } finally {
        if (mounted) setIsLoading(false)
      }
    }

    initAuth()

    return () => {
      mounted = false
    }
  }, [refreshTenants])

  const switchTenant = async (tenantId: string) => {
    if (claims.role !== 'role:platform_operator' && claims.role !== 'role:cto') {
      throw new Error('Only platform_operator or cto can switch active tenant')
    }
    const res = await defaultBffClient.switchTenant(tenantId)
    setClaims((prev) => ({ ...prev, tenantId: res.tenantId }))
    setActiveTenant(res.tenant)
  }

  const beginPkceSignIn = async (options?: { acrValues?: string }) => {
    setAuthError(null)
    try {
      if (typeof window === 'undefined') {
        return { success: false, error: 'Browser window is required for OIDC PKCE login' }
      }
      const runtimeCfg = await loadRuntimePublicConfig()
      const redirectUri = `${window.location.origin}${window.location.pathname}`
      const authorizeUrl = await pkceProvider.buildAuthorizeUrl({
        issuerUrl: runtimeCfg.oidcIssuer,
        clientId: runtimeCfg.oidcClientId,
        redirectUri,
        acrValues: options?.acrValues,
      })
      window.location.assign(authorizeUrl)
      return { success: true }
    } catch (err: any) {
      const message = err?.message || 'Unable to launch Keycloak OIDC PKCE authentication.'
      setAuthError(message)
      return { success: false, error: message }
    }
  }

  const signIn = async () => beginPkceSignIn()

  const verifyMfa = async (code: string) => {
    if (!code || code.trim().length !== 6 || !/^\d{6}$/.test(code.trim())) {
      return false
    }
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      }
      const csrf = defaultBffClient.getCsrfToken()
      if (csrf) headers['X-NS-CSRF'] = csrf
      const storedToken =
        typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('cad_access_token') : null
      if (storedToken) headers['Authorization'] = `Bearer ${storedToken}`

      const base = resolveCadRuntimeApiUrl() ? resolveCadRuntimeApiUrl().replace(/\/+$/, '') : ''
      const response = await fetch(`${base}/v1/auth/mfa/verify`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ code: code.trim() }),
      })

      if (!response.ok) {
        return false
      }
      const resData = await response.json().catch(() => null)
      if (!resData?.mfaVerified) {
        return false
      }

      setClaims((prev) => ({
        ...prev,
        acr: String(resData.acr || '2'),
        amr: Array.isArray(resData.amr) ? resData.amr : ['pwd', 'otp'],
      }))
      setMfaVerified(true)
      return true
    } catch (err) {
      console.warn('[CAD Auth] MFA verification request error:', err)
      return false
    }
  }

  const buildMfaHeaders = () => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const csrf = defaultBffClient.getCsrfToken()
    if (csrf) headers['X-NS-CSRF'] = csrf
    const storedToken =
      typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('cad_access_token') : null
    if (storedToken) headers['Authorization'] = `Bearer ${storedToken}`
    return headers
  }

  const sendEmailOtp = async () => {
    try {
      const base = resolveCadRuntimeApiUrl() ? resolveCadRuntimeApiUrl().replace(/\/+$/, '') : ''
      const response = await fetch(`${base}/v1/auth/mfa/send-email`, {
        method: 'POST',
        headers: buildMfaHeaders(),
        credentials: 'same-origin',
        body: '{}',
      })
      const json = await response.json().catch(() => null)
      if (!response.ok) {
        return { sent: false, error: json?.detail || json?.title || `Failed (${response.status})` }
      }
      return {
        sent: true,
        maskedEmail: json?.masked_email,
        expiresInS: json?.expires_in_s,
      }
    } catch (err: any) {
      return { sent: false, error: err?.message || 'Unable to send email code' }
    }
  }

  const enrollTotp = async () => {
    try {
      const base = resolveCadRuntimeApiUrl() ? resolveCadRuntimeApiUrl().replace(/\/+$/, '') : ''
      const response = await fetch(`${base}/v1/auth/mfa/totp/enroll`, {
        method: 'POST',
        headers: buildMfaHeaders(),
        credentials: 'same-origin',
        body: '{}',
      })
      const json = await response.json().catch(() => null)
      if (!response.ok) {
        return { error: json?.detail || `Enrollment failed (${response.status})` }
      }
      return { secret: json?.secret, otpauthUri: json?.otpauth_uri }
    } catch (err: any) {
      return { error: err?.message || 'TOTP enrollment failed' }
    }
  }

  const signOut = async () => {
    await pkceProvider.signOut()
    if (isCadFlagEnabled('ns.cad.bff_client')) {
      await defaultBffClient.logout().catch((err) => {
        console.warn('[CAD Auth] BFF logout failed:', err)
      })
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('cad_access_token')
      sessionStorage.removeItem('cad_refresh_token')
    }
    setUser(null)
    setClaims(defaultClaims)
    setActiveTenant(null)
    setAvailableTenants([])
    setMfaVerified(false)
    setAuthError(null)
  }

  const value: AuthContextType = {
    user,
    claims,
    activeTenant,
    availableTenants,
    isLoading,
    mfaVerified,
    mfaRequired,
    authError,
    switchTenant,
    signIn,
    beginPkceSignIn,
    verifyMfa,
    sendEmailOtp,
    enrollTotp,
    signOut,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
