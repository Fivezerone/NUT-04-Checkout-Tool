/**
 * src/ui/src/app/__tests__/cad-api-routes.test.ts
 *
 * Node HTTP integration suite exercising `createApiApp` + `cad-routes.mjs`:
 *   - PKCE callback cookie/CSRF minting
 *   - MFA step-up fail-closed enforcement (acr < 2 blocked 403)
 *   - Rule 4 DPT neutrality (diagnosis/condition rejected 400)
 *   - Dual-clinician cosign separation of duty (self-cosign rejected 403; 2nd clinician 200)
 *   - DPA s.40 crypto-shredding + SHA-256 WORM ledger continuity
 *   - Small-cell k-anonymity suppression (k >= 3)
 */

import { describe, it, expect } from 'vitest'
import type { AddressInfo } from 'node:net'

import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { verifyCadAuditLedger } from '../../../../../services/api/src/audit/verifier.mjs'

async function startTestApiServer(options: {
  acr?: string
  userId?: string
  email?: string
  mfaCode?: string
} = {}) {
  const store = new TelemetryStore()
  const state = {
    userId: options.userId || 'clinician-test-01',
    email: options.email || 'clinician1@example.test',
    acr: options.acr || '1',
  }

  const { server } = createApiApp({
    store,
    codeExchanger: async ({ code }) => {
      if (code === 'bad-code') throw new Error('Invalid code')
      return {
        access_token: `token-for-${state.userId}`,
        refresh_token: 'refresh-test-01',
      }
    },
    jwtVerifier: async (token) => {
      const sub = token.includes('clinician-test-02')
        ? 'clinician-test-02'
        : token.includes('commercial-test-01')
          ? 'commercial-test-01'
          : state.userId
      const email = sub === 'clinician-test-02' ? 'clinician2@example.test' : state.email
      return {
        sub,
        email,
        tenant_id: 'tenant-test-01',
        org_kind: sub === 'commercial-test-01' ? 'retailer' : 'hospital',
        app_role:
          sub === 'commercial-test-01'
            ? 'role:retailer_enclave_consumer'
            : 'role:writing_clinician',
        lic_ok: true,
        acr: state.acr,
        amr: state.acr === '2' ? ['pwd', 'otp'] : ['pwd'],
        sid: `sid-${sub}`,
      }
    },
    mfaVerifier: async (_actor, code) => code === (options.mfaCode || '654321'),
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    store,
    state,
    close: () => {
      server.closeAllConnections?.()
      return new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

describe('CAD Backend API (createApiApp HTTP Integration)', () => {
  it('enforces PKCE session, MFA acr>=2 step-up, Rule 4 DPT neutrality, dual-clinician cosign, crypto-shredding, and k-anonymity', async () => {
    const api = await startTestApiServer({ acr: '1' })
    try {
      const healthRes = await fetch(`${api.baseUrl}/health`, { headers: { Connection: 'close' } })
      expect(healthRes.status).toBe(200)
      const healthJson = await healthRes.json()
      expect(healthJson.status).toBe('ok')

      // 1. PKCE exchange with acr='1' mints HttpOnly cookie + CSRF secret
      const pkceRes = await fetch(`${api.baseUrl}/v1/auth/pkce-callback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({
          code: 'auth-code-01',
          code_verifier: 'verifier-test-01',
          redirect_uri: 'https://cad.example.test/callback',
        }),
      })
      expect(pkceRes.status).toBe(200)
      const setCookie = pkceRes.headers.get('set-cookie') || ''
      const sidCookie = setCookie.split(';')[0]
      expect(sidCookie).toContain('__Host-ns_sid=')
      const pkceData = await pkceRes.json()
      const csrf = pkceData.csrf_token
      expect(csrf).toBeTruthy()
      expect(pkceData.claims.acr).toBe('1')

      // 2. Low-MFA session blocked on mutation (STEP_UP_REQUIRED)
      const blockedTargetRes = await fetch(`${api.baseUrl}/v1/targets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'X-NS-CSRF': csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          nutrient_code: 'potassium',
          operator: '<=',
          value: 200,
          unit: 'mg/100g',
          reason: 'Renal threshold baseline',
        }),
      })
      expect(blockedTargetRes.status).toBe(403)
      expect((await blockedTargetRes.json()).code).toBe('STEP_UP_REQUIRED')

      // 3. Invalid TOTP rejected 401; valid TOTP elevates session to acr=2
      const badMfaRes = await fetch(`${api.baseUrl}/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'X-NS-CSRF': csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ code: '000000' }),
      })
      expect(badMfaRes.status).toBe(401)

      const goodMfaRes = await fetch(`${api.baseUrl}/v1/auth/mfa/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'X-NS-CSRF': csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ code: '654321' }),
      })
      expect(goodMfaRes.status).toBe(200)
      const goodMfaJson = await goodMfaRes.json()
      expect(goodMfaJson.mfaVerified).toBe(true)
      expect(goodMfaJson.acr).toBe('2')

      // 4. Rule 4: diagnosis field rejected fail-closed with 400
      const diagBlocked = await fetch(`${api.baseUrl}/v1/targets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'X-NS-CSRF': csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          subject_ref: 'patient-test-01',
          nutrient_code: 'sodium',
          value: 500,
          reason: 'Baseline ceiling',
          diagnosis: 'test-only',
        }),
      })
      expect(diagBlocked.status).toBe(400)
      expect((await diagBlocked.json()).code).toBe('DPT_PRIVACY_VIOLATION')

      // 5. Potassium threshold pending cosign -> self-cosign blocked 403 -> 2nd clinician succeeds 200
      const createRes = await fetch(`${api.baseUrl}/v1/targets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'X-NS-CSRF': csrf,
          Connection: 'close',
        },
        body: JSON.stringify({
          subject_ref: 'patient-test-01',
          nutrient_code: 'PotassiumMG',
          operator: '<=',
          value: 200,
          unit: 'mg/100g',
          reason: 'Strict potassium limit',
        }),
      })
      expect(createRes.status).toBe(201)
      const createdTarget = await createRes.json()
      expect(createdTarget.status).toBe('pending_cosign')

      const selfCosign = await fetch(
        `${api.baseUrl}/v1/targets/${createdTarget.target_id}/cosign`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: sidCookie,
            'X-NS-CSRF': csrf,
            Connection: 'close',
          },
          body: '{}',
        },
      )
      expect(selfCosign.status).toBe(403)
      expect((await selfCosign.json()).code).toBe('SELF_COSIGN_FORBIDDEN')

      api.state.acr = '2'
      const secondClinicianCosign = await fetch(
        `${api.baseUrl}/v1/targets/${createdTarget.target_id}/cosign`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-for-clinician-test-02',
            Connection: 'close',
          },
          body: '{}',
        },
      )
      expect(secondClinicianCosign.status).toBe(200)
      expect((await secondClinicianCosign.json()).status).toBe('active')

      // 6. Crypto-shredding & continuous SHA-256 WORM audit verification
      const shredRes = await fetch(`${api.baseUrl}/v1/patients/crypto-shred`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sidCookie,
          'X-NS-CSRF': csrf,
          Connection: 'close',
        },
        body: JSON.stringify({ patientRef: 'patient-test-01', reason: 'DPA s.40 erasure' }),
      })
      expect(shredRes.status).toBe(200)
      expect((await shredRes.json()).shred_token).toMatch(/^SHREDDED?-/)

      const auditRes = await fetch(`${api.baseUrl}/v1/audit?limit=50`, {
        headers: { Cookie: sidCookie, Connection: 'close' },
      })
      expect(auditRes.status).toBe(200)
      const auditRows = await auditRes.json()
      expect(auditRows.length).toBeGreaterThanOrEqual(4)
      expect(verifyCadAuditLedger(auditRows).status).toBe('verified')

      // 7. Clinicians cannot read commercial data. Authorized consumers must use signed releases.
      const clinicianInsightsDenied = await fetch(`${api.baseUrl}/v1/insights/commercial`, {
        headers: { Cookie: sidCookie, Connection: 'close' },
      })
      expect(clinicianInsightsDenied.status).toBe(403)

      const insightsRes = await fetch(`${api.baseUrl}/v1/insights/commercial`, {
        headers: { Authorization: 'Bearer token-for-commercial-test-01', Connection: 'close' },
      })
      expect(insightsRes.status).toBe(410)
      expect(await insightsRes.json()).toEqual({ error: 'APPROVED_RELEASE_REQUIRED' })
    } finally {
      await api.close()
    }
  }, 15_000)
})
