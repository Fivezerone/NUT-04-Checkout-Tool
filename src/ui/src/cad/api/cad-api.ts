/**
 * src/ui/src/cad/api/cad-api.ts
 *
 * Typed REST API client for CAD backend resources (ADR-001, ADR-008, F-03, F-05).
 * Connects strictly through configured env.apiUrl using BFF session cookies + CSRF
 * or verified OIDC bearer tokens. Never falls back to synthetic local data or hardcoded URLs.
 */

import { resolveCadRuntimeApiUrl } from '../../env'
import { defaultBffClient } from './bff-client'
import type {
  AuditLogEntry,
  CadRole,
  NutrientTarget,
  Tenant,
  TenantMember,
} from '../types'
import type { TrendPoint } from '../../app/components/charts/Charts'

export type { AuditLogEntry, CadRole, NutrientTarget, Tenant, TenantMember }

export interface LinkCodeResponse {
  success: boolean
  code?: string
  expiresAt?: string
  error?: string
}

export interface ShredResponse {
  success: boolean
  shredToken?: string
  error?: string
}

export interface StaffInviteResponse {
  success: boolean
  inviteId?: string
  member?: TenantMember
  error?: string
}

export interface PatientLinkRecord {
  id: string
  patientRef: string
  clinicianName: string
  status: 'pending' | 'confirmed' | 'expired' | 'revoked'
  expiresAt: string
  confirmedAt?: string
}

export interface ConsentRecord {
  id: string
  patientRef: string
  purpose:
    | 'clinician_link'
    | 'purchase_timeline'
    | 'payer_sharing'
    | 'aggregate_improvement'
    | 'de_identified_aggregates'
  status: 'active' | 'revoked' | 'pending' | 'expired'
  consent_ref?: string
  recipient?: string
  grantedAt?: string
  revokedAt?: string
}

export interface BillingInvoice {
  id: string
  period: string
  amount_kes: number
  status: string
  receipt: string
  method: string
}

export interface BillingSummary {
  subscription: {
    tenant_id: string
    plan: 'clinic_monthly' | 'clinic_quarterly' | 'clinic_annual'
    status: 'active' | 'past_due' | 'suspended'
    grace_days_left: number
    current_period: string
  }
  invoices: BillingInvoice[]
}

export interface OverviewMetrics {
  active_staff: number
  pending_invites: number
  licences_due: number
  active_links: number
  pending_cosign: number
  total_targets: number
}

export class CadApiClient {
  private baseUrl: string

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl ?? resolveCadRuntimeApiUrl()).replace(/\/+$/, '')
  }

  private getHeaders(method: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json, application/problem+json',
      'Content-Type': 'application/json',
    }
    if (typeof sessionStorage !== 'undefined') {
      const token = sessionStorage.getItem('cad_access_token')
      if (token) {
        headers['Authorization'] = `Bearer ${token}`
      }
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) {
      const csrf = defaultBffClient.getCsrfToken()
      if (csrf) {
        headers['X-NS-CSRF'] = csrf
      }
    }
    return headers
  }

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.baseUrl) {
      throw new Error('API endpoint is not configured (VITE_API_URL missing).')
    }
    const method = (init.method || 'GET').toUpperCase()
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`
    const res = await fetch(url, {
      ...init,
      method,
      headers: {
        ...this.getHeaders(method),
        ...((init.headers as Record<string, string>) || {}),
      },
      credentials: 'same-origin',
    })

    if (!res.ok) {
      const problem = await res.json().catch(() => null)
      const detail = problem?.detail || problem?.error || problem?.title || res.statusText
      throw new Error(`HTTP ${res.status}: ${detail}`)
    }
    return (await res.json()) as T
  }

  async getAuditLogs(tenantId: string, limit = 100): Promise<AuditLogEntry[]> {
    const query =
      tenantId && tenantId !== '00000000-0000-0000-0000-000000000000'
        ? `?tenantId=${encodeURIComponent(tenantId)}&limit=${limit}`
        : `?limit=${limit}`
    return this.requestJson<AuditLogEntry[]>(`/v1/audit${query}`)
  }

  async verifyAuditLedger(): Promise<{
    status: 'verified' | 'failed' | 'unavailable'
    checked: number
    roots_verified: number
    reason?: string
  }> {
    return this.requestJson(`/v1/audit/verify`)
  }

  async getTenants(): Promise<Tenant[]> {
    return this.requestJson<Tenant[]>(`/v1/tenants`)
  }

  async updateTenantSettings(patch: {
    name?: string
    config?: Record<string, unknown>
    reason?: string
  }): Promise<{ ok: boolean; tenant: Tenant }> {
    return this.requestJson(`/v1/tenant/settings`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
  }

  async getMembers(tenantId?: string): Promise<TenantMember[]> {
    const query =
      tenantId && tenantId !== '00000000-0000-0000-0000-000000000000'
        ? `?tenantId=${encodeURIComponent(tenantId)}`
        : ''
    return this.requestJson<TenantMember[]>(`/v1/staff${query}`)
  }

  async inviteStaff(member: {
    email: string
    role: CadRole
    tenantId: string
    licenceNumber?: string
  }): Promise<StaffInviteResponse> {
    try {
      const data = await this.requestJson<{
        success: boolean
        invite_id?: string
        member?: TenantMember
      }>(`/v1/staff/invite`, {
        method: 'POST',
        body: JSON.stringify(member),
      })
      return {
        success: true,
        inviteId: data.invite_id || data.member?.user_id,
        member: data.member,
      }
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Staff provisioning request failed.',
      }
    }
  }

  async updateStaffMember(
    userId: string,
    patch: { status?: TenantMember['status']; licence_verified?: boolean; tenantId?: string },
  ): Promise<{ success: boolean; member: TenantMember }> {
    return this.requestJson(`/v1/staff/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
  }

  async attestStaffLicence(
    userId: string,
    payload: { kmpdc_number?: string; tenantId?: string },
  ): Promise<{ success: boolean; member: TenantMember }> {
    return this.requestJson(`/v1/staff/${encodeURIComponent(userId)}/attest-licence`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  }

  async approveStaffInvitation(
    userId: string,
    payload: { tenantId?: string } = {},
  ): Promise<{ success: boolean; member: TenantMember }> {
    return this.requestJson(`/v1/staff/${encodeURIComponent(userId)}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  }

  async getTargets(subject?: string): Promise<NutrientTarget[]> {
    return this.requestJson<NutrientTarget[]>('/v1/targets', {
      headers: subject ? { 'X-NS-Subject': subject } : {},
      cache: 'no-store',
    })
  }

  async createTarget(payload: {
    scope: NutrientTarget['scope']
    subject_ref: string
    nutrient_code: string
    unit: NutrientTarget['unit']
    basis: NutrientTarget['basis']
    comparator: NutrientTarget['comparator']
    value: number
    severity: NutrientTarget['severity']
    reason: string
  }): Promise<NutrientTarget> {
    return this.requestJson<NutrientTarget>(`/v1/targets`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  }

  async cosignTarget(targetId: string): Promise<NutrientTarget> {
    return this.requestJson<NutrientTarget>(
      `/v1/targets/${encodeURIComponent(targetId)}/cosign`,
      { method: 'POST', body: JSON.stringify({}) },
    )
  }

  async getHealthModes<T = unknown>(): Promise<T[]> {
    return this.requestJson<T[]>(`/v1/health-modes`)
  }

  async createHealthMode<T = unknown>(mode: Record<string, unknown>): Promise<T> {
    return this.requestJson<T>(`/v1/health-modes`, {
      method: 'POST',
      body: JSON.stringify(mode),
    })
  }

  async updateHealthMode<T = unknown>(id: string, mode: Record<string, unknown>): Promise<T> {
    return this.requestJson<T>(`/v1/health-modes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(mode),
    })
  }

  async getPatientLinksAndConsents(): Promise<{
    links: PatientLinkRecord[]
    consents: ConsentRecord[]
  }> {
    return this.requestJson(`/v1/patient-links`)
  }

  async generateLinkCode(patientRef: string): Promise<LinkCodeResponse> {
    try {
      const data = await this.requestJson<{ code: string; expires_at: string }>(
        `/v1/patient-links/generate`,
        {
          method: 'POST',
          body: JSON.stringify({ patientRef }),
        },
      )
      return {
        success: true,
        code: data.code,
        expiresAt: data.expires_at,
      }
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Patient linking endpoint error.',
      }
    }
  }

  async revokeConsent(payload: {
    patientRef: string
    purpose: string
    reason?: string
    consent_ref?: string
  }): Promise<{ success: boolean; consent: ConsentRecord | null }> {
    return this.requestJson(`/v1/consents/revoke`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  }

  async cryptoShredPatient(patientRef: string, reason: string): Promise<ShredResponse> {
    try {
      const data = await this.requestJson<{ shred_token: string }>(
        `/v1/patients/crypto-shred`,
        {
          method: 'POST',
          body: JSON.stringify({ patientRef, reason }),
        },
      )
      return {
        success: true,
        shredToken: data.shred_token,
      }
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Server cryptographic shredding endpoint error.',
      }
    }
  }

  async getPatientDirectory(): Promise<
    Array<{
      id: string
      patient_ref: string
      display_name?: string
      consent_status?: string
      active_targets?: NutrientTarget[]
    }>
  > {
    const res = await this.requestJson<{ data: any[] }>(`/v1/patients`)
    return res.data || []
  }

  async getBillingSummary(): Promise<BillingSummary> {
    return this.requestJson<BillingSummary>(`/v1/billing/subscription`)
  }

  async initiateBillingStk(plan: string, phone: string): Promise<{
    ok: boolean
    invoice: BillingInvoice
    subscription: BillingSummary['subscription']
  }> {
    return this.requestJson(`/v1/billing/stk-push`, {
      method: 'POST',
      body: JSON.stringify({ plan, phone }),
    })
  }

  async getOverviewMetrics(): Promise<OverviewMetrics> {
    return this.requestJson<OverviewMetrics>(`/v1/overview`)
  }

  async getCommercialInsights(): Promise<{
    programmes: Array<{ label: string; adherencePct: number; cohortCount: number }>
    small_cell_k: number
  }> {
    return this.requestJson(`/v1/insights/commercial`)
  }

  async getDieticianInsights(): Promise<{ cohortTrend: TrendPoint[] }> {
    return this.requestJson(`/v1/insights/dietician`)
  }
}

export const cadApi = new CadApiClient()
