/**
 * src/ui/src/app/__tests__/wave3-ssot-identity-w7.test.ts
 *
 * Wave 3 Security, SSOT Registry, DD-7 Split & W7 Provisioning Suite (RB-08, RB-11, DD-1..DD-7, S5).
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import {
  HUMAN_ROLES,
  SERVICE_IDENTITIES,
  SOD_CONFLICT_PAIRS,
  ORG_KIND_BY_ROLE,
} from '../../../../shared/rbac-generated'

const ROOT = process.cwd().replace(/[/\\]src[/\\]ui$/, '')

async function startWave3Harness() {
  const store = new TelemetryStore()
  const actors: Record<string, any> = {
    retiredSuperAdmin: {
      sub: 'sa-retired-01',
      email: 'retired-sa@example.test',
      app_role: 'super_admin',
      tenant_id: 'tenant-test-01',
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-sa',
    },
    retiredTenantAdmin: {
      sub: 'ta-retired-01',
      email: 'retired-ta@example.test',
      app_role: 'tenant_admin',
      tenant_id: 'tenant-test-01',
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-ta',
    },
    retiredPlatformAuditor: {
      sub: 'aud-plat-01',
      email: 'retired-paud@example.test',
      app_role: 'compliance_auditor',
      auditor_scope: 'platform',
      tenant_id: 'tenant-test-01',
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-paud',
    },
    complianceAdmin: {
      sub: 'comp-w3-01',
      email: 'compliance1@example.test',
      app_role: 'role:hospital_compliance_admin',
      org_kind: 'hospital',
      tenant_id: 'tenant-test-01',
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-comp',
    },
    billingAdmin: {
      sub: 'bill-w3-01',
      email: 'billing1@example.test',
      app_role: 'role:hospital_billing_admin',
      org_kind: 'hospital',
      tenant_id: 'tenant-test-01',
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-bill',
    },
    clinicalLead: {
      sub: 'clead-w3-01',
      email: 'clinical-lead@example.test',
      app_role: 'role:clinical_lead',
      org_kind: 'platform',
      tenant_id: 'tenant-test-01',
      lic_ok: true,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-clead',
    },
    platformOperator: {
      sub: 'platop-w3-01',
      email: 'platform-op1@example.test',
      app_role: 'role:platform_operator',
      org_kind: 'platform',
      tenant_id: 'tenant-test-01',
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-platop',
    },
  }

  for (const role of HUMAN_ROLES) {
    const slugKey = `canon_${role.replace('role:', '')}`
    actors[slugKey] = {
      sub: `user-${role.replace('role:', '')}`,
      email: `${role.replace('role:', '')}@example.test`,
      app_role: role,
      org_kind: ORG_KIND_BY_ROLE[role],
      tenant_id: 'tenant-test-01',
      lic_ok: role === 'role:writing_clinician' || role === 'role:clinical_lead',
      acr: role === 'role:patient' ? '1' : '2',
      amr: role === 'role:patient' ? ['pwd'] : ['pwd', 'otp'],
      sid: `sid-${role}`,
    }
  }

  const { server } = createApiApp({
    store,
    codeExchanger: async ({ code }) => ({ access_token: code }),
    jwtVerifier: async (token) => {
      if (!actors[token]) throw new Error('Unknown token')
      return actors[token]
    },
  })

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()))
  const { port } = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`

  async function login(key: string) {
    const res = await fetch(`${baseUrl}/v1/auth/pkce-callback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ code: key, code_verifier: 'v', redirect_uri: 'http://localhost/cb' }),
    })
    const body = await res.json().catch(() => ({}))
    const cookie = (res.headers.get('set-cookie') || '').split(';')[0]
    return { status: res.status, body, cookie, csrf: body.csrf_token as string }
  }

  return {
    baseUrl,
    store,
    login,
    async close() {
      server.closeAllConnections?.()
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    },
  }
}

describe('Wave 3 T-3.1..T-3.3: SSOT Registry, DD-7 Split & W7 Onboarding (RB-08, RB-11)', () => {
  it('enforces exact 18 human roles, 11 svc:* accounts, and 18 SoD conflict pairs in SSOT registry', () => {
    expect(HUMAN_ROLES.length).toBe(18)
    expect(SERVICE_IDENTITIES.length).toBe(11)
    expect(SOD_CONFLICT_PAIRS.length).toBe(18)

    const realm = JSON.parse(readFileSync(resolve(ROOT, 'infra/keycloak-realm.json'), 'utf8'))
    const realmNames = new Set((realm.roles?.realm || []).map((r: any) => r.name))
    for (const r of HUMAN_ROLES) {
      expect(realmNames.has(r)).toBe(true)
    }
  })

  it('rejects un-shimmed legacy roles (super_admin, tenant_admin, platform compliance_auditor) at PKCE callback (RB-08, DD-7)', async () => {
    const h = await startWave3Harness()
    try {
      for (const retired of ['retiredSuperAdmin', 'retiredTenantAdmin', 'retiredPlatformAuditor']) {
        const res = await h.login(retired)
        expect(res.status).toBe(401)
        expect(JSON.stringify(res.body)).toMatch(/UNKNOWN_ROLE|RETIRED_ROLE_REPROVISION_REQUIRED/)
      }
    } finally {
      await h.close()
    }
  })

  it('enforces DD-7 split across hospital_compliance_admin and hospital_billing_admin and blocks health-modes mutations', async () => {
    const h = await startWave3Harness()
    try {
      const comp = await h.login('complianceAdmin')
      const bill = await h.login('billingAdmin')
      expect(comp.status).toBe(200)
      expect(bill.status).toBe(200)

      // Compliance admin: can read staff/audit, CANNOT initiate billing STK or mutate health modes or read patient directory
      const compStaff = await fetch(`${h.baseUrl}/v1/staff`, {
        headers: { Cookie: comp.cookie, Connection: 'close' },
      })
      expect(compStaff.status).toBe(200)

      const compStk = await fetch(`${h.baseUrl}/v1/billing/stk-push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: comp.cookie,
          'x-ns-csrf': comp.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ plan: 'clinic_monthly', phone: '0000000000' }),
      })
      expect(compStk.status).toBe(403)

      const compModes = await fetch(`${h.baseUrl}/v1/health-modes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: comp.cookie,
          'x-ns-csrf': comp.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ code: 'HTN', name: 'Hypertension' }),
      })
      expect(compModes.status).toBe(403)

      const compPatients = await fetch(`${h.baseUrl}/v1/patients`, {
        headers: { Cookie: comp.cookie, Connection: 'close' },
      })
      expect(compPatients.status).toBe(403)

      // Billing admin: can read & update billing, CANNOT list clinical staff or patients
      const billSub = await fetch(`${h.baseUrl}/v1/billing/subscription`, {
        headers: { Cookie: bill.cookie, Connection: 'close' },
      })
      expect(billSub.status).toBe(200)

      const billStaff = await fetch(`${h.baseUrl}/v1/staff`, {
        headers: { Cookie: bill.cookie, Connection: 'close' },
      })
      expect(billStaff.status).toBe(403)
    } finally {
      await h.close()
    }
  })

  it('enforces W7 onboarding (compliance propose -> Clinical Lead KMPDC attest -> Platform Operator approve) & SoD conflicts (RB-11, DD-1, DD-2)', async () => {
    const h = await startWave3Harness()
    try {
      const comp = await h.login('complianceAdmin')
      const clead = await h.login('clinicalLead')
      const plat = await h.login('platformOperator')

      // Compliance admin cannot propose commercial roles
      const badExternalInvite = await fetch(`${h.baseUrl}/v1/staff/invite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: comp.cookie,
          'x-ns-csrf': comp.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          email: 'retailer-new@example.test',
          role: 'role:retailer_enclave_consumer',
        }),
      })
      expect(badExternalInvite.status).toBe(403)

      // Compliance admin proposes a writing_clinician
      const inviteRes = await fetch(`${h.baseUrl}/v1/staff/invite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: comp.cookie,
          'x-ns-csrf': comp.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          email: 'clinician-w7@example.test',
          role: 'role:writing_clinician',
          licenceNumber: 'REG-TEST-007',
        }),
      })
      expect(inviteRes.status).toBe(201)
      const invited = await inviteRes.json()
      const userId = invited.invite_id as string
      expect(invited.member.licence_verified).toBe(false)
      expect(invited.member.status).toBe('invited')

      // SoD conflict: cannot invite same email with conflicting role:hospital_billing_admin
      const sodInvite = await fetch(`${h.baseUrl}/v1/staff/invite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: comp.cookie,
          'x-ns-csrf': comp.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          email: 'clinician-w7@example.test',
          role: 'role:hospital_billing_admin',
        }),
      })
      expect(sodInvite.status).toBe(409)

      // RB-11: Admin PATCH cannot verify medical licence
      const adminAttestAttempt = await fetch(`${h.baseUrl}/v1/staff/${userId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: comp.cookie,
          'x-ns-csrf': comp.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ licence_verified: true }),
      })
      expect(adminAttestAttempt.status).toBe(403)

      // DD-2: Platform operator cannot activate writing_clinician before Clinical Lead attestation
      const prematureApprove = await fetch(`${h.baseUrl}/v1/staff/${userId}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: plat.cookie,
          'x-ns-csrf': plat.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({}),
      })
      expect(prematureApprove.status).toBe(403)

      // Clinical Lead attests KMPDC licence
      const attestRes = await fetch(`${h.baseUrl}/v1/staff/${userId}/attest-licence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: clead.cookie,
          'x-ns-csrf': clead.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ kmpdc_number: 'REG-TEST-007' }),
      })
      expect(attestRes.status).toBe(200)
      const attested = await attestRes.json()
      expect(attested.member.licence_verified).toBe(true)

      // Platform operator dual-control activates the member
      const approveRes = await fetch(`${h.baseUrl}/v1/staff/${userId}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: plat.cookie,
          'x-ns-csrf': plat.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({}),
      })
      expect(approveRes.status).toBe(200)
      const approved = await approveRes.json()
      expect(approved.member.status).toBe('active')
    } finally {
      await h.close()
    }
  })

  it('S5: all 18 canonical human roles authenticate cleanly via OIDC PKCE and fetch role-scoped capabilities', async () => {
    const h = await startWave3Harness()
    try {
      for (const role of HUMAN_ROLES) {
        const slugKey = `canon_${role.replace('role:', '')}`
        const session = await h.login(slugKey)
        expect(session.status).toBe(200)
        const capsRes = await fetch(`${h.baseUrl}/v1/capabilities`, {
          headers: { Cookie: session.cookie, Connection: 'close' },
        })
        expect(capsRes.status).toBe(200)
        const caps = await capsRes.json()
        expect(caps.user.role).toBe(role)
        expect(Array.isArray(caps.nav)).toBe(true)
        expect(caps.nav.length).toBeGreaterThanOrEqual(1)
      }
    } finally {
      await h.close()
    }
  })
})
