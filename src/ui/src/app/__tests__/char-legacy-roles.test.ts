/**
 * src/ui/src/app/__tests__/char-legacy-roles.test.ts
 *
 * Wave 0 / A7 Golden-Master Characterization Suite for all 7 legacy roles on unchanged code.
 * Preserves legitimate business flows across Waves 1-5; explicitly marks legacy privileges
 * slated for removal or split under RB-01..RB-20 (logged in L12 tests.md).
 */

import { describe, it, expect } from 'vitest'
import type { AddressInfo } from 'node:net'
import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { ConsentRegisterService } from '../../../../../services/api/src/consent-register.mjs'
import { ORG_KIND_BY_ROLE } from '../../../../shared/rbac-generated'
import { clinicalFixture } from './support/clinical'
import { releaseFixture } from './support/release'

type RoleFixture = {
  sub: string
  email: string
  role: string
  licOk?: boolean
  acr?: string
  auditorScope?: string
}

async function createMultiActorHarness() {
  const store = clinicalFixture(new TelemetryStore())
  const consentService = new ConsentRegisterService(store)

  await consentService.registerConsent({
    consent_ref: 'cr_char_c1',
    patient_ref: 'patient-test-01',
    tenant_id: 'tenant-test-01',
    purpose: 'C1',
    notice_hash: 'char-h1',
  })

  const actors: Record<string, RoleFixture> = {
    clinician1: {
      sub: 'clinician-test-01',
      email: 'clinician1@example.test',
      role: 'role:writing_clinician',
      licOk: true,
      acr: '2',
    },
    clinician2: {
      sub: 'clinician-test-02',
      email: 'clinician2@example.test',
      role: 'role:writing_clinician',
      licOk: true,
      acr: '2',
    },
    dietitian1: {
      sub: 'dietitian-test-01',
      email: 'dietitian1@example.test',
      role: 'role:clinical_staff_dietitian',
      licOk: true,
      acr: '2',
    },
    patient1: {
      sub: 'patient-test-01',
      email: 'patient1@example.test',
      role: 'role:patient',
      licOk: false,
      acr: '1',
    },
    auditor1: {
      sub: 'auditor-test-01',
      email: 'auditor1@example.test',
      role: 'role:hospital_compliance_admin',
      licOk: false,
      acr: '2',
      auditorScope: 'tenant',
    },
    commercial1: {
      sub: 'commercial-test-01',
      email: 'commercial1@example.test',
      role: 'role:retailer_enclave_consumer',
      licOk: false,
      acr: '2',
    },
    tenantAdmin1: {
      sub: 'tadmin-test-01',
      email: 'tadmin1@example.test',
      role: 'tenant_admin',
      licOk: false,
      acr: '2',
    },
    superAdmin1: {
      sub: 'sadmin-test-01',
      email: 'sadmin1@example.test',
      role: 'super_admin',
      licOk: false,
      acr: '2',
    },
    complianceAdmin1: {
      sub: 'comp-test-01',
      email: 'comp1@example.test',
      role: 'role:hospital_compliance_admin',
      licOk: false,
      acr: '2',
    },
    billingAdmin1: {
      sub: 'bill-test-01',
      email: 'bill1@example.test',
      role: 'role:hospital_billing_admin',
      licOk: false,
      acr: '2',
    },
    platformOp1: {
      sub: 'plat-test-01',
      email: 'plat1@example.test',
      role: 'role:platform_operator',
      licOk: false,
      acr: '2',
    },
  }

  for (const key of ['clinician1', 'clinician2', 'dietitian1']) {
    store.assignClinician('tenant-test-01', actors[key].sub, 'patient-test-01')
  }
  const { server } = createApiApp({
    store,
    consentService,
    codeExchanger: async ({ code }) => ({ access_token: code, refresh_token: `ref-${code}` }),
    jwtVerifier: async (token) => {
      const a = actors[token]
      if (!a) throw new Error('Unknown actor token')
      return {
        sub: a.sub,
        email: a.email,
        tenant_id: 'tenant-test-01',
        org_kind: ORG_KIND_BY_ROLE[a.role as keyof typeof ORG_KIND_BY_ROLE] || 'hospital',
        org_id: a.role === 'role:retailer_enclave_consumer' ? 'naivas' : undefined,
        app_role: a.role,
        lic_ok: Boolean(a.licOk),
        auditor_scope: a.auditorScope,
        acr: a.acr || '2',
        amr: a.acr === '2' ? ['pwd', 'otp'] : ['pwd'],
        sid: `sid-${a.sub}`,
      }
    },
    mfaVerifier: async () => true,
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`

  async function signInAs(actorKey: keyof typeof actors) {
    const res = await fetch(`${baseUrl}/v1/auth/pkce-callback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({
        code: actorKey,
        code_verifier: 'v1',
        redirect_uri: 'http://localhost/cb',
      }),
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    const cookie = (res.headers.get('set-cookie') || '').split(';')[0]
    return {
      cookie,
      csrf: body.csrf_token as string,
    }
  }

  return {
    baseUrl,
    store,
    signInAs,
    close: () => {
      server.closeAllConnections?.()
      return new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

describe('Characterization Suite: Legacy 7 Roles Golden Masters (Baseline)', () => {
  it('writing_clinician: prescribes target, second clinician co-signs K/P & compiles profile', async () => {
    const h = await createMultiActorHarness()
    try {
      const c1 = await h.signInAs('clinician1')
      const c2 = await h.signInAs('clinician2')

      const createRes = await fetch(`${h.baseUrl}/v1/targets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: c1.cookie,
          'x-ns-csrf': c1.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          subject_ref: 'patient-test-01',
          nutrient_code: 'PotassiumMG',
          value: 2000,
          unit: 'mg',
          basis: 'per_day',
          comparator: 'lte',
          severity: 'critical',
          reason: 'Baseline characterization target',
        }),
      })
      expect(createRes.status).toBe(201)
      const created = await createRes.json()
      expect(created.status).toBe('pending_cosign')

      const selfCosign = await fetch(`${h.baseUrl}/v1/targets/${created.target_id}/cosign`, {
        method: 'POST',
        headers: { Cookie: c1.cookie, 'x-ns-csrf': c1.csrf, Connection: 'close' },
      })
      expect(selfCosign.status).toBe(403)

      const peerCosign = await fetch(`${h.baseUrl}/v1/targets/${created.target_id}/cosign`, {
        method: 'POST',
        headers: { Cookie: c2.cookie, 'x-ns-csrf': c2.csrf, Connection: 'close' },
      })
      expect(peerCosign.status).toBe(200)

      const ingest = await fetch(h.baseUrl + '/bff/clinical/cia/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: c1.cookie, 'x-ns-csrf': c1.csrf },
        body: JSON.stringify({ patient_uuid: 'patient-test-01', c1_consent_ref: 'cr_char_c1',
          mode: 'structured_form', form: { patient_uuid: 'patient-test-01', conditions: ['I10'],
            sbp_mmhg: 145, observed_at: new Date().toISOString() } }),
      })
      expect(ingest.status).toBe(200)
      const compileRes = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: c1.cookie,
          'x-ns-csrf': c1.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-test-01',
          c1_consent_ref: 'cr_char_c1',
          approved_bounds: { sodium_mg_per_100g_max: 400 },
          clinician_constraints: [
            {
              nutrient: 'sodium_mg',
              basis: 'per_day',
              max: 1500,
              mode: 'hard',
              weight: 1.0,
              rule: 'GL1-HTN-01',
            },
          ],
        }),
      })
      expect(compileRes.status).toBe(200)
    } finally {
      await h.close()
    }
  })

  it('viewing_dietician: reads clinical targets/health modes and creates/reads care logs', async () => {
    const h = await createMultiActorHarness()
    try {
      const d = await h.signInAs('dietitian1')
      const targetsRes = await fetch(`${h.baseUrl}/v1/targets`, {
        headers: { Cookie: d.cookie, 'x-ns-subject': 'patient-test-01', Connection: 'close' },
      })
      expect(targetsRes.status).toBe(200)

      const modesRes = await fetch(`${h.baseUrl}/v1/health-modes`, {
        headers: { Cookie: d.cookie, Connection: 'close' },
      })
      expect(modesRes.status).toBe(200)

      const logPost = await fetch(`${h.baseUrl}/bff/clinical/care-logs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: d.cookie,
          'x-ns-csrf': d.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-test-01',
          c1_consent_ref: 'cr_char_c1',
          note_type: 'dietary_review',
          channel: 'in_person',
          duration_minutes: 20,
          realtime_ts: new Date().toISOString(),
          summary: 'Reviewed sodium intake guidance',
        }),
      })
      expect(logPost.status).toBe(201)
    } finally {
      await h.close()
    }
  })

  it('patient: reads consent notices, grants consent, and submits DSR request', async () => {
    const h = await createMultiActorHarness()
    try {
      const p = await h.signInAs('patient1')
      const noticesRes = await fetch(`${h.baseUrl}/bff/consent/notices?lang=en`, {
        headers: { Cookie: p.cookie, Connection: 'close' },
      })
      expect(noticesRes.status).toBe(200)

      const grantRes = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: p.cookie,
          'x-ns-csrf': p.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ purpose: 'C2' }),
      })
      expect(grantRes.status).toBe(201)

      const dsrRes = await fetch(`${h.baseUrl}/bff/consent/dsr`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: p.cookie,
          'x-ns-csrf': p.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ request_type: 'access' }),
      })
      expect(dsrRes.status).toBe(201)
    } finally {
      await h.close()
    }
  })

  it('compliance_auditor: reads audit ledger & verifies hash chain integrity', async () => {
    const h = await createMultiActorHarness()
    try {
      const c1 = await h.signInAs('clinician1')
      await fetch(`${h.baseUrl}/v1/targets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: c1.cookie,
          'x-ns-csrf': c1.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          subject_ref: 'patient-test-01',
          nutrient_code: 'sodium_mg',
          value: 1500,
          unit: 'mg',
          basis: 'per_day',
          comparator: 'lte',
          severity: 'critical',
          reason: 'Audit generation event',
        }),
      })

      const a = await h.signInAs('auditor1')
      const auditRes = await fetch(`${h.baseUrl}/v1/audit`, {
        headers: { Cookie: a.cookie, Connection: 'close' },
      })
      expect(auditRes.status).toBe(200)

      const verifyRes = await fetch(`${h.baseUrl}/v1/audit/verify`, {
        headers: { Cookie: a.cookie, Connection: 'close' },
      })
      expect(verifyRes.status).toBe(200)
    } finally {
      await h.close()
    }
  })

  it('commercial_stakeholder: reads k>=20 T5 retail enclave report', async () => {
    const h = await createMultiActorHarness()
    try {
      const sign = releaseFixture(h.store, 'tenant-test-01')
      sign('T5', 'naivas', '2026-Q4', [
        {
          category: 'beverages',
          shopper_count: 20,
          order_count: 15,
          impression_count: 100,
          swap_acceptance_rate: 0.25,
          bhi_mean: 75,
        },
      ])
      const m = await h.signInAs('commercial1')
      const enclaveRes = await fetch(`${h.baseUrl}/bff/enclave/t5/retail-insights`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: m.cookie,
          'x-ns-csrf': m.csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ window: '2026-Q4' }),
      })
      expect(enclaveRes.status).toBe(200)
    } finally {
      await h.close()
    }
  })

  it('tenant_admin & super_admin fail closed while split compliance/billing/platform_operator perform legitimate admin flows (DD-7, RB-08)', async () => {
    const h = await createMultiActorHarness()
    try {
      for (const retiredKey of ['tenantAdmin1', 'superAdmin1'] as const) {
        const denyRes = await fetch(`${h.baseUrl}/v1/auth/pkce-callback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Connection: 'close' },
          body: JSON.stringify({
            code: retiredKey,
            code_verifier: 'v1',
            redirect_uri: 'http://localhost/cb',
          }),
        })
        expect(denyRes.status).toBe(401)
      }

      const comp = await h.signInAs('complianceAdmin1')
      const staffRes = await fetch(`${h.baseUrl}/v1/staff`, {
        headers: { Cookie: comp.cookie, Connection: 'close' },
      })
      expect(staffRes.status).toBe(200)

      const bill = await h.signInAs('billingAdmin1')
      const billingRes = await fetch(`${h.baseUrl}/v1/billing/subscription`, {
        headers: { Cookie: bill.cookie, Connection: 'close' },
      })
      expect(billingRes.status).toBe(200)

      const plat = await h.signInAs('platformOp1')
      const tenantsRes = await fetch(`${h.baseUrl}/v1/tenants`, {
        headers: { Cookie: plat.cookie, Connection: 'close' },
      })
      expect(tenantsRes.status).toBe(200)
    } finally {
      await h.close()
    }
  })
})
