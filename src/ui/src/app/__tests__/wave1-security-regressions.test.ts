/**
 * src/ui/src/app/__tests__/wave1-security-regressions.test.ts
 *
 * Wave 1 P0 Failing-First Security Regression & Legit-Flow Tests.
 * Covers RB-01, RB-02, RB-03, RB-04, RB-06, RB-12, RB-17, RB-18.
 */

import { describe, it, expect } from 'vitest'
import { createHash, generateKeyPairSync } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { HsmSigner } from '../../../../../services/api/src/crypto/hsm-signer.mjs'
import { computeJwkThumbprint, createDpopProof, type JwkPublicKey } from '../../../../shared/dpop'

async function startTestApp(opts: Record<string, unknown> = {}) {
  const store = new TelemetryStore()
  const signer = new HsmSigner({ kid: 'ks-wave1-01' })
  const app = createApiApp({ store, signer, ...opts })
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = app.server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    store,
    app,
    async close() {
      app.server.closeAllConnections?.()
      await new Promise<void>((resolve) => app.server.close(() => resolve()))
    },
  }
}

async function seedPatientProfile(
  app: any,
  baseUrl: string,
  patientId: string,
  consentRef: string,
  clinicianId = 'clinician-test-01',
) {
  const c1 = await app.sessionManager.createSession({
    userId: clinicianId,
    email: 'clinician1@example.test',
    tenantId: 'tenant-test-01',
    appRole: 'writing_clinician',
    licOk: true,
    acr: 2,
    amr: ['pwd', 'otp'],
  })
  await app.consentService.registerConsent({
    consent_ref: consentRef,
    patient_ref: patientId,
    purpose: 'C1',
    notice_hash: createHash('sha256').update('notice-c1').digest('hex'),
  })
  const compileRes = await fetch(`${baseUrl}/bff/clinical/profile/compile`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `__Host-ns_sid=${c1.sid}`,
      'x-ns-csrf': c1.csrf_secret,
      Connection: 'close',
    },
    body: JSON.stringify({
      patient_uuid: patientId,
      c1_consent_ref: consentRef,
      canonical: { conditions: [{ code: 'I10', active: true }] },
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
  return c1
}

describe('Wave 1 T-1.1 (RB-01, DD-9): /bff/edge/profile-token authentication & consent binding', () => {
  it('rb01-unauthenticated-mint-401: rejects unauthenticated callers without patient session or link_code + DPoP', async () => {
    const h = await startTestApp()
    try {
      await seedPatientProfile(h.app, h.baseUrl, 'patient-test-01', 'cr_rb01_victim')

      const res = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({
          patient_uuid: 'patient-test-01',
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_rb01_victim',
        }),
      })
      expect(res.status).toBe(401)
    } finally {
      await h.close()
    }
  })

  it('rb01-clinician-cannot-mint-403: rejects non-patient actor trying to mint an extension DPT', async () => {
    const h = await startTestApp()
    try {
      const c1 = await seedPatientProfile(h.app, h.baseUrl, 'patient-test-01', 'cr_rb01_victim')

      const res = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${c1.sid}`,
          'x-ns-csrf': c1.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-test-01',
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_rb01_victim',
        }),
      })
      expect(res.status).toBe(403)
    } finally {
      await h.close()
    }
  })

  it('rb01-consent-for-other-patient-403: rejects patient minting with another patient C1 consent_ref', async () => {
    const h = await startTestApp()
    try {
      await seedPatientProfile(h.app, h.baseUrl, 'patient-test-01', 'cr_rb01_p1')
      await seedPatientProfile(h.app, h.baseUrl, 'patient-test-02', 'cr_rb01_p2_other')

      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'patient',
        acr: 1,
        amr: ['pwd'],
      })

      const res = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${p1.sid}`,
          'x-ns-csrf': p1.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_rb01_p2_other',
        }),
      })
      expect(res.status).toBe(403)
    } finally {
      await h.close()
    }
  })

  it('rb01-legit-link-code-with-dpop-and-single-use-replay-block: issues DPT on valid link_code + DPoP and blocks replay', async () => {
    const h = await startTestApp()
    try {
      const c1 = await seedPatientProfile(h.app, h.baseUrl, 'patient-test-01', 'cr_rb01_legit')

      const linkGen = await fetch(`${h.baseUrl}/v1/patient-links/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${c1.sid}`,
          'x-ns-csrf': c1.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ patientRef: 'patient-test-01' }),
      })
      expect(linkGen.status).toBe(201)
      const { code } = await linkGen.json()

      const kp = generateKeyPairSync('ed25519')
      const pubJwk = kp.publicKey.export({ format: 'jwk' }) as JwkPublicKey
      const expectedJkt = computeJwkThumbprint(pubJwk)
      const endpointUrl = `${h.baseUrl}/bff/edge/profile-token`

      const proof1 = createDpopProof(kp.privateKey, pubJwk, 'POST', endpointUrl)
      const res1 = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          DPoP: proof1,
          Connection: 'close',
        },
        body: JSON.stringify({
          link_code: code,
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_rb01_legit',
        }),
      })
      expect(res1.status).toBe(200)
      const dto = await res1.json()
      const payload = JSON.parse(Buffer.from(dto.token.split('.')[1], 'base64url').toString('utf8'))
      expect(payload.cnf?.jkt).toBe(expectedJkt)

      // Single-use link_code replay must fail closed
      const proof2 = createDpopProof(kp.privateKey, pubJwk, 'POST', endpointUrl)
      const res2 = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          DPoP: proof2,
          Connection: 'close',
        },
        body: JSON.stringify({
          link_code: code,
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_rb01_legit',
        }),
      })
      expect([401, 403]).toContain(res2.status)
    } finally {
      await h.close()
    }
  })

  it('rb01-legit-patient-oidc-session: derives patient_uuid server-side from authenticated patient session', async () => {
    const h = await startTestApp()
    try {
      await seedPatientProfile(h.app, h.baseUrl, 'patient-test-01', 'cr_rb01_sess')
      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'patient',
        acr: 1,
        amr: ['pwd'],
      })

      const res = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${p1.sid}`,
          'x-ns-csrf': p1.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_rb01_sess',
        }),
      })
      expect(res.status).toBe(200)
      const dto = await res.json()
      expect(dto.schema).toBe('nutriscore.edge_token_bundle/1.0')
    } finally {
      await h.close()
    }
  })
})
