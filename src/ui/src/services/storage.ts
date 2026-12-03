// src/ui/src/services/storage.ts
// OIDC Session Adapter & PostgREST REST Client for NutriScore Extension & CAD

import { SESSION_STORAGE_KEY } from '../../../shared/session-key.mjs'
import { env } from '../env'

export { SESSION_STORAGE_KEY }

export interface ChromeExtensionStorage {
  onboarding_completed?: boolean
  patient_consent_accepted?: boolean
  preferred_language?: 'en' | 'sw'
  user_preferences?: Record<string, unknown>
  tenant_id?: string
  tenant_name?: string
  user_account?: {
    fullName?: string
    email?: string
    condition?: string
    metric?: string
  }
  [key: string]: unknown
}

export interface OidcTokens {
  access_token: string
  refresh_token?: string
  id_token?: string
  expires_at?: number
  claims?: {
    sub: string
    email?: string
    role?: string
    tenant_id?: string
    name?: string
  }
}

async function resolveBearerToken(): Promise<string | null> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const res = await chrome.storage.local.get(SESSION_STORAGE_KEY)
      const raw = res?.[SESSION_STORAGE_KEY]
      if (raw) {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
        if (parsed?.access_token) return String(parsed.access_token)
      }
    }
    if (typeof sessionStorage !== 'undefined') {
      const cadToken = sessionStorage.getItem('cad_access_token')
      if (cadToken) return cadToken
    }
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY) || localStorage.getItem('nutriscore_token')
      if (raw) {
        if (raw.startsWith('{')) {
          const parsed = JSON.parse(raw)
          if (parsed?.access_token) return String(parsed.access_token)
        } else {
          return raw
        }
      }
    }
  } catch (err) {
    console.warn('[Storage] Failed to resolve bearer token:', err)
  }
  return null
}

/** PostgREST REST Client targeting Gateway `/api/*` directly (no `/rest/v1` prefix). */
class PostgrestQueryBuilder {
  private endpoint: string
  private queryParams: Record<string, string> = {}
  private headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }

  constructor(table: string, baseUrl?: string) {
    const rawRoot = (baseUrl || env.apiUrl || '').replace(/\/+$/, '')
    const normalizedRoot = rawRoot.replace(/\/rest\/v1$/i, '')
    this.endpoint = normalizedRoot ? `${normalizedRoot}/${table}` : ''
  }

  select(columns = '*'): this {
    this.queryParams['select'] = columns
    return this
  }

  eq(column: string, value: unknown): this {
    this.queryParams[column] = `eq.${String(value)}`
    return this
  }

  neq(column: string, value: unknown): this {
    this.queryParams[column] = `neq.${String(value)}`
    return this
  }

  order(column: string, options: { ascending?: boolean } = { ascending: true }): this {
    this.queryParams['order'] = `${column}.${options.ascending ? 'asc' : 'desc'}`
    return this
  }

  limit(count: number): this {
    this.queryParams['limit'] = String(count)
    return this
  }

  private buildUrl(): string {
    if (!this.endpoint) {
      throw new Error('API endpoint not configured (VITE_API_URL missing)')
    }
    const params = new URLSearchParams(this.queryParams).toString()
    return params ? `${this.endpoint}?${params}` : this.endpoint
  }

  private async getHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = { ...this.headers }
    const token = await resolveBearerToken()
    if (token && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`
    }
    return headers
  }

  async single(): Promise<{ data: any; error: any; notFound?: boolean }> {
    try {
      this.headers['Accept'] = 'application/vnd.pgrst.object+json'
      const res = await fetch(this.buildUrl(), {
        headers: await this.getHeaders(),
        credentials: 'same-origin',
      })
      if (res.status === 404 || res.status === 406) {
        return { data: null, error: null, notFound: true }
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`)
      const data = await res.json()
      return { data, error: null }
    } catch (err) {
      return { data: null, error: err }
    }
  }

  async maybeSingle(): Promise<{ data: any; error: any; notFound?: boolean }> {
    try {
      this.limit(1)
      const res = await fetch(this.buildUrl(), {
        headers: await this.getHeaders(),
        credentials: 'same-origin',
      })
      if (res.status === 404 || res.status === 406) {
        return { data: null, error: null, notFound: true }
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`)
      const data = await res.json()
      const item = Array.isArray(data) ? data[0] ?? null : data
      return { data: item, error: null }
    } catch (err) {
      return { data: null, error: err }
    }
  }

  then(resolve: (val: { data: any[]; error: any }) => any, reject?: (err: any) => any): Promise<any> {
    return (async () => {
      try {
        const res = await fetch(this.buildUrl(), {
          headers: await this.getHeaders(),
          credentials: 'same-origin',
        })
        if (res.status === 404) return { data: [], error: null }
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`)
        const data = await res.json()
        return { data: Array.isArray(data) ? data : [data], error: null }
      } catch (err) {
        return { data: [], error: err }
      }
    })().then(resolve, reject)
  }
}

export const apiClient = {
  auth: {
    getSession: async (): Promise<{ data: { session: any }; error: any }> => {
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          const res = await chrome.storage.local.get(SESSION_STORAGE_KEY)
          const raw = res[SESSION_STORAGE_KEY] || null
          const session = typeof raw === 'string' ? JSON.parse(raw) : raw
          return { data: { session }, error: null }
        }
        if (typeof localStorage !== 'undefined') {
          const raw = localStorage.getItem(SESSION_STORAGE_KEY)
          const session = raw ? JSON.parse(raw) : null
          return { data: { session }, error: null }
        }
      } catch (err) {
        console.warn('[Storage] Failed to read session:', err)
      }
      return { data: { session: null }, error: null }
    },
    onAuthStateChange: (_event: unknown, _cb: unknown) => ({
      data: { subscription: { unsubscribe: () => {} } },
    }),
    signOut: async (): Promise<{ error: any }> => {
      await signOutUser()
      return { error: null }
    },
  },
  from: (table: string) => new PostgrestQueryBuilder(table),
  rpc: async (_fn: string, _args?: unknown): Promise<{ data: any; error: any }> => ({
    data: null,
    error: new Error('RPC calls must use dedicated REST endpoints'),
  }),
}

export const USER_STORAGE_KEYS = [
  SESSION_STORAGE_KEY,
  'onboarding_completed',
  'patient_consent_accepted',
  'partial_onboarding',
  'user_health_profile',
]

/** Strips PII before persistence */
export const setPartialOnboardingData = async (data: Record<string, any>): Promise<void> => {
  const { mpesaPhone: _m, dob: _d, gender: _g, ...safeData } = data
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ partial_onboarding: safeData })
  }
}

/** Sign out — removes active credentials and local session tokens */
export const signOutUser = async (): Promise<void> => {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.remove(USER_STORAGE_KEYS)
    }
    if (typeof localStorage !== 'undefined') {
      USER_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k))
    }
  } catch (err) {
    console.warn('[Storage] Failed to clear user storage keys:', err)
  }
}

/** Mark onboarding / care enrollment completed */
export async function setOnboardingCompleted(_userId?: string, completed = true): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ onboarding_completed: completed })
  }
}

export const ChromeExtensionStorage = {
  get: async <T>(key: string): Promise<T | null> => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return null
    const result = await chrome.storage.local.get(key)
    return (result[key] ?? null) as T | null
  },
  set: async (key: string, value: unknown): Promise<void> => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return
    await chrome.storage.local.set({ [key]: value })
  },
}

export const ExtensionStorage = {
  getOnboardingData: async (_userId?: string): Promise<Record<string, any> | null> => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return null
    const data = await chrome.storage.local.get(['partial_onboarding', 'user_preferences', 'user_account'])
    return data || null
  },
  updatePreferences: async (prefs: Record<string, unknown>) => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const existing = (await chrome.storage.local.get('user_preferences'))?.user_preferences || {}
      await chrome.storage.local.set({ user_preferences: { ...existing, ...prefs } })
    }
  },
}
