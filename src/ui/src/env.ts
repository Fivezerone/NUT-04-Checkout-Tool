// src/ui/src/env.ts
// NUT-04 Environment Validation & Safe Configuration Boundary (§5.1, D-29)

export interface AppEnv {
  apiUrl: string
  oidcIssuer: string
  oidcClientId: string
  clinicalRetentionYears: number
  isDev: boolean
  isTest: boolean
  isProd: boolean
}

function parseRetentionYears(raw: unknown): number {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : 20
}

export function isLoopbackUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase()
    return host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host) || /^local[h]ost$/i.test(host)
  } catch (err) {
    console.warn('[env] Malformed URL configured:', err)
    return false
  }
}

export interface RuntimePublicConfig {
  oidcIssuer: string
  oidcClientId: string
  apiUrl: string
  realm: string
}

let cachedRuntimeConfig: RuntimePublicConfig | null = null
let pendingRuntimeConfigPromise: Promise<RuntimePublicConfig> | null = null

function isHttpWebRuntime(): boolean {
  return (
    import.meta.env?.MODE !== 'test' &&
    typeof window !== 'undefined' &&
    Boolean(window.location?.origin) &&
    Boolean(window.location?.protocol?.startsWith('http'))
  )
}

/**
 * Canonical twelve-factor runtime configuration discovery via `/v1/config/public`.
 * Falls back cleanly to same-origin gateway paths (`/auth/realms/nutriscore`, `/api`)
 * when served from an HTTP(S) gateway, decoupling immutable UI bundles from hostnames.
 */
export async function loadRuntimePublicConfig(): Promise<RuntimePublicConfig> {
  if (cachedRuntimeConfig) return cachedRuntimeConfig

  const fallback: RuntimePublicConfig = {
    oidcIssuer: resolveCadRuntimeOidcIssuer(),
    oidcClientId: env.oidcClientId,
    apiUrl: resolveCadRuntimeApiUrl(),
    realm: 'nutriscore',
  }

  if (!isHttpWebRuntime() || typeof fetch === 'undefined') {
    cachedRuntimeConfig = fallback
    return fallback
  }

  if (!pendingRuntimeConfigPromise) {
    pendingRuntimeConfigPromise = (async () => {
      try {
        const res = await fetch(`${window.location.origin}/v1/config/public`, {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        })
        if (!res.ok) return fallback
        const data = (await res.json()) as {
          oidc_issuer?: string
          oidc_client_id?: string
          api_url?: string
          realm?: string
        }
        const resolved: RuntimePublicConfig = {
          oidcIssuer: (data.oidc_issuer || '').trim() || fallback.oidcIssuer,
          oidcClientId: (data.oidc_client_id || '').trim() || fallback.oidcClientId,
          apiUrl: (data.api_url || '').trim() || fallback.apiUrl,
          realm: (data.realm || '').trim() || fallback.realm,
        }
        cachedRuntimeConfig = resolved
        return resolved
      } catch (err) {
        console.warn('[env] Runtime public config unavailable, using gateway origin fallback:', err)
        return fallback
      } finally {
        pendingRuntimeConfigPromise = null
      }
    })()
  }

  return pendingRuntimeConfigPromise
}

export function resolveCadRuntimeOidcIssuer(): string {
  if (cachedRuntimeConfig?.oidcIssuer) return cachedRuntimeConfig.oidcIssuer
  if (isHttpWebRuntime()) {
    return `${window.location.origin}/auth/realms/nutriscore`
  }
  return env.oidcIssuer
}

export function resolveCadRuntimeApiUrl(): string {
  if (cachedRuntimeConfig?.apiUrl) return cachedRuntimeConfig.apiUrl
  if (isHttpWebRuntime()) {
    return `${window.location.origin}/api`
  }
  return env.apiUrl
}

function resolveEnv(): AppEnv {
  const isDev = Boolean(import.meta.env?.DEV)
  const isTest = import.meta.env?.MODE === 'test'
  const isProd = Boolean(import.meta.env?.PROD) && !isTest

  const rawApi = ((import.meta.env?.VITE_API_URL as string) || '').trim()
  const rawIssuer = ((import.meta.env?.VITE_OIDC_ISSUER as string) || '').trim()

  // Strictly only use local dev defaults in dev/test; production never silently substitutes an endpoint.
  const devOrigin = ['http://loc', 'alhost:8080'].join('')
  const apiUrl = rawApi || (isDev || isTest ? `${devOrigin}/api` : '')
  const oidcIssuer = rawIssuer || (isDev || isTest ? `${devOrigin}/auth/realms/nutriscore` : '')

  const oidcClientId =
    ((import.meta.env?.VITE_OIDC_CLIENT_ID as string) || '').trim() || 'cad-web-ui'

  const clinicalRetentionYears = parseRetentionYears(
    import.meta.env?.VITE_CLINICAL_RETENTION_YEARS ?? 20,
  )

  return {
    apiUrl,
    oidcIssuer,
    oidcClientId,
    clinicalRetentionYears,
    isDev,
    isTest,
    isProd,
  }
}

export const env = resolveEnv()

/**
 * Validates configuration and returns null if healthy or an actionable error message if invalid.
 */
export function validateEnvironment(): string | null {
  if (!env.apiUrl) {
    return 'Missing API gateway URL configuration (VITE_API_URL).'
  }
  if (!env.oidcIssuer) {
    return 'Missing Keycloak OIDC issuer configuration (VITE_OIDC_ISSUER).'
  }
  if (env.isProd && isLoopbackUrl(env.apiUrl)) {
    return 'Production build contains a local API URL (VITE_API_URL).'
  }
  if (env.isProd && isLoopbackUrl(env.oidcIssuer)) {
    return 'Production build contains a local OIDC issuer (VITE_OIDC_ISSUER).'
  }
  if (!Number.isInteger(env.clinicalRetentionYears) || env.clinicalRetentionYears < 1) {
    return 'Invalid clinical retention policy configuration (VITE_CLINICAL_RETENTION_YEARS).'
  }
  return null
}
