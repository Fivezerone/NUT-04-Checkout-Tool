import { testDevice } from './support/edge'
/**
 * src/ui/src/app/__tests__/wave1-security-regressions.test.ts
 *
 * Wave 1 P0 Failing-First Security Regression & Legit-Flow Tests.
 * Covers RB-01, RB-02, RB-03, RB-04, RB-06, RB-12, RB-17, RB-18.
 */

function patientProof(base: string) {
  const pair = generateKeyPairSync('ed25519')
  return createDpopProof(pair.privateKey, pair.publicKey.export({ format: 'jwk' }) as JwkPublicKey,
    'POST', base + '/bff/edge/profile-token')
}
import { describe, it, expect } from 'vitest'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import type { AddressInfo } from 'node:net'
import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { clinicalFixture } from './support/clinical'
import { ConsentRegisterService } from '../../../../../services/api/src/consent-register.mjs'
import { PolicyDecisionPoint } from '../../../../../services/api/src/bff/pdp.mjs'
import { normalizeVerifiedClaims } from '../../../../../services/api/src/bff/oidc.mjs'
import { HsmSigner } from '../../../../../services/api/src/crypto/hsm-signer.mjs'
import { computeJwkThumbprint, createDpopProof, type JwkPublicKey } from '../../../../shared/dpop'

async function startTestApp(opts: Record<string, unknown> = {}) {
  const store = clinicalFixture(new TelemetryStore())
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
  app.store.assignClinician('tenant-test-01', clinicianId, patientId)
  const c1 = await app.sessionManager.createSession({
    userId: clinicianId,
    email: 'clinician1@example.test',
    tenantId: 'tenant-test-01',
    appRole: 'role:writing_clinician',
    licOk: true,
    acr: 2,
    amr: ['pwd', 'otp'],
  })
  await app.consentService.registerConsent({
    consent_ref: consentRef,
    patient_ref: patientId,
    tenant_id: 'tenant-test-01',
    purpose: 'C1',
    notice_hash: createHash('sha256').update('notice-c1').digest('hex'),
  })
  const ingest = await fetch(`${baseUrl}/bff/clinical/cia/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: `__Host-ns_sid=${c1.sid}`, 'x-ns-csrf': c1.csrf_secret },
    body: JSON.stringify({ mode: 'structured_form', patient_uuid: patientId, c1_consent_ref: consentRef,
      form: { patient_uuid: patientId, conditions: ['I10'], sbp_mmhg: 146, dbp_mmhg: 92,
        observed_at: new Date().toISOString() } }),
  })
  expect(ingest.status).toBe(200)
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
          DPoP: patientProof(h.baseUrl),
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
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })

      const res = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: {
          DPoP: patientProof(h.baseUrl),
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

      const redeem = () => fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          DPoP: createDpopProof(kp.privateKey, pubJwk, 'POST', endpointUrl),
          Connection: 'close',
        },
        body: JSON.stringify({
          link_code: code,
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_rb01_legit',
        }),
      })
      const [res1, refused] = (await Promise.all([redeem(), redeem()])).sort((a, b) => a.status - b.status)
      expect([401, 403]).toContain(refused.status)
      expect(res1.status).toBe(200)
      const dto = await res1.json()
      const payload = JSON.parse(Buffer.from(dto.token.split('.')[1], 'base64url').toString('utf8'))
      expect(payload.cnf?.jkt).toBe(expectedJkt)

      // Single-use link_code replay must fail closed
      const res2 = await redeem()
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
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })

      const res = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          DPoP: patientProof(h.baseUrl),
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

describe('Wave 1 T-1.2 (RB-02): Session-derived subject binding on /bff/consent/*', () => {
  it('rb02-consent-body-override-denied: rejects cross-subject overrides and unauthorized roles across /bff/consent/*', async () => {
    const h = await startTestApp()
    try {
      await h.app.consentService.registerConsent({
        consent_ref: 'cr_rb02_victim',
        patient_ref: 'patient-test-02',
        tenant_id: 'tenant-test-01',
        purpose: 'C1',
        notice_hash: createHash('sha256').update('notice-c1').digest('hex'),
      })

      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })
      const comm = await h.app.sessionManager.createSession({
        userId: 'retail-test-01',
        email: 'retail1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:retailer_enclave_consumer',
        acr: 2,
        amr: ['pwd', 'otp'],
      })

      const p1Headers = {
        'Content-Type': 'application/json',
        Cookie: `__Host-ns_sid=${p1.sid}`,
        'x-ns-csrf': p1.csrf_secret,
        Connection: 'close',
      }

      const stateRes = await fetch(`${h.baseUrl}/bff/consent/state?patient_ref=patient-test-02`, {
        headers: p1Headers,
      })
      expect(stateRes.status).toBe(403)

      const grantRes = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ purpose: 'C2', patient_ref: 'patient-test-02' }),
      })
      expect(grantRes.status).toBe(403)

      const revokeRes = await fetch(`${h.baseUrl}/bff/consent/revoke`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ consent_ref: 'cr_rb02_victim' }),
      })
      expect(revokeRes.status).toBe(403)
      // Ensure victim C1 consent was NOT revoked
      expect(
        await h.app.consentService.hasActiveConsent('cr_rb02_victim', 'C1', Date.now(), {
          subjectRef: 'patient-test-02',
        }),
      ).toBe(true)

      const telRes = await fetch(`${h.baseUrl}/bff/consent/telemetry?shopper_ref=shp_victim_other`, {
        headers: p1Headers,
      })
      expect(telRes.status).toBe(403)

      const dsrPostRes = await fetch(`${h.baseUrl}/bff/consent/dsr`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ request_type: 'access', patient_uuid: 'patient-test-02' }),
      })
      expect(dsrPostRes.status).toBe(403)

      const dsrGetRes = await fetch(`${h.baseUrl}/bff/consent/dsr?patient_uuid=patient-test-02`, {
        headers: p1Headers,
      })
      expect(dsrGetRes.status).toBe(403)

      // Commercial role must be denied consent endpoints via PDP
      const commGrant = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${comm.sid}`,
          'x-ns-csrf': comm.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ purpose: 'C2' }),
      })
      expect(commGrant.status).toBe(403)
    } finally {
      await h.close()
    }
  })

  it('rb02-legit-own-consent-state-and-telemetry: returns only session patient consents and derived telemetry events', async () => {
    const h = await startTestApp()
    try {
      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })
      const p1Headers = {
        'Content-Type': 'application/json',
        Cookie: `__Host-ns_sid=${p1.sid}`,
        'x-ns-csrf': p1.csrf_secret,
        Connection: 'close',
      }

      const grantRes = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ purpose: 'C2' }),
      })
      expect(grantRes.status).toBe(201)
      const { consent } = await grantRes.json()
      expect(consent.patient_ref).toBe('patient-test-01')

      // Register another patient's consent & bronze event
      await h.app.consentService.registerConsent({
        consent_ref: 'cr_rb02_other_c2',
        patient_ref: 'patient-test-02',
        tenant_id: 'tenant-test-01',
        purpose: 'C2',
        notice_hash: createHash('sha256').update('notice-c2').digest('hex'),
      })
      const ownEventId = testDevice().event().event_id
      await h.store.ingestBatch([
        testDevice('shp_own_placeholder', consent.consent_ref).event({ event_id: ownEventId, retailer: 'naivas' }),
        testDevice('shp_other_placeholder', 'cr_rb02_other_c2').event({ retailer: 'naivas' }),
      ])

      const stateRes = await fetch(`${h.baseUrl}/bff/consent/state?lang=en`, {
        headers: p1Headers,
      })
      expect(stateRes.status).toBe(200)
      const stateDto = await stateRes.json()
      expect(stateDto.purposes.C2.active).toBe(true)
      expect(stateDto.purposes.C2.consent_ref).toBe(consent.consent_ref)

      const telRes = await fetch(`${h.baseUrl}/bff/consent/telemetry?limit=15`, {
        headers: p1Headers,
      })
      expect(telRes.status).toBe(200)
      const telDto = await telRes.json()
      expect(telDto.items.map((i: any) => i.event_id)).toEqual([ownEventId])
    } finally {
      await h.close()
    }
  })
})

describe('Wave 1 T-1.3 (RB-03, RB-17, DD-11): C1-C4 taxonomy, I5 revocation & extension handling', () => {
  it('i5-c3-revoke-keeps-token-valid & i5-c4-revoke-keeps-token-valid: revoking C3/C4 never revokes C1 DPT JTIs', async () => {
    const h = await startTestApp()
    try {
      await seedPatientProfile(h.app, h.baseUrl, 'patient-test-01', 'cr_i5_c1')

      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })
      const p1Headers = {
        'Content-Type': 'application/json',
        Cookie: `__Host-ns_sid=${p1.sid}`,
        'x-ns-csrf': p1.csrf_secret,
        Connection: 'close',
      }

      // Issue active C1 DPT
      const tokRes = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: { ...p1Headers, DPoP: patientProof(h.baseUrl) },
        body: JSON.stringify({
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_i5_c1',
        }),
      })
      expect(tokRes.status).toBe(200)
      const { jti } = await tokRes.json()

      // Grant C3 (payer sharing with recipient) and C4 (aggregate improvement)
      const expiresAt = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString()
      const c3Res = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({
          purpose: 'payer_sharing',
          recipient_ref: 'payer-insurer-01',
          recipients: ['payer-insurer-01'],
          expires_at: expiresAt,
        }),
      })
      expect(c3Res.status).toBe(201)
      const { consent: c3Consent } = await c3Res.json()
      expect(c3Consent.purpose).toBe('C3')

      const c4Res = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ purpose: 'aggregate_improvement' }),
      })
      expect(c4Res.status).toBe(201)
      const { consent: c4Consent } = await c4Res.json()
      expect(c4Consent.purpose).toBe('C4')

      // Revoke C3 and C4 -> C1 DPT JTI MUST NOT be revoked
      const revC3 = await fetch(`${h.baseUrl}/bff/consent/revoke`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ consent_ref: c3Consent.consent_ref }),
      })
      expect(revC3.status).toBe(200)
      const revC3Json = await revC3.json()
      expect(revC3Json.revoked_jtis).toEqual([])
      expect(revC3Json.purge_queued_events).toBe(false)

      const revC4 = await fetch(`${h.baseUrl}/bff/consent/revoke`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ consent_ref: c4Consent.consent_ref }),
      })
      expect(revC4.status).toBe(200)
      const revC4Json = await revC4.json()
      expect(revC4Json.revoked_jtis).toEqual([])

      const keysRes = await fetch(`${h.baseUrl}/bff/edge/keys`)
      const keysDto = await keysRes.json()
      expect(keysDto.revoked_jtis).not.toContain(jti)
      expect(
        await h.app.consentService.hasActiveConsent('cr_i5_c1', 'C1', Date.now(), {
          subjectRef: 'patient-test-01',
        }),
      ).toBe(true)
    } finally {
      await h.close()
    }
  })

  it('c2-revoke-immediate-no-30s-cache & I5 C2 preserves C1: C2 revoke keeps C1 DPT active and invalidates secondary replicas immediately', async () => {
    const h = await startTestApp()
    try {
      await seedPatientProfile(h.app, h.baseUrl, 'patient-test-01', 'cr_i5_c1_b')

      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })
      const p1Headers = {
        'Content-Type': 'application/json',
        Cookie: `__Host-ns_sid=${p1.sid}`,
        'x-ns-csrf': p1.csrf_secret,
        Connection: 'close',
      }

      const c2Grant = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ purpose: 'C2' }),
      })
      expect(c2Grant.status).toBe(201)
      const { consent: c2Consent } = await c2Grant.json()

      const tokRes = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: { ...p1Headers, DPoP: patientProof(h.baseUrl) },
        body: JSON.stringify({
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_i5_c1_b',
          c2_consent_ref: c2Consent.consent_ref,
        }),
      })
      expect(tokRes.status).toBe(200)
      const { jti } = await tokRes.json()

      // Simulate a separate Gateway instance reading & checking C2 before revocation
      const replicaConsentSvc = new ConsentRegisterService(h.store)
      expect(await replicaConsentSvc.hasActiveConsent(c2Consent.consent_ref, 'C2')).toBe(true)

      // Revoke C2 via BFF
      const revC2 = await fetch(`${h.baseUrl}/bff/consent/revoke`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ consent_ref: c2Consent.consent_ref }),
      })
      expect(revC2.status).toBe(200)
      const revC2Json = await revC2.json()
      expect(revC2Json.purge_queued_events).toBe(true)
      expect(revC2Json.revoked_jtis).toEqual([])
      expect(revC2Json.dpt_reissue_required).toBe(true)
      expect(revC2Json.telemetry_enabled).toBe(false)

      // Separate replica must reject C2 immediately with ZERO 30s stale cache window
      expect(await replicaConsentSvc.hasActiveConsent(c2Consent.consent_ref, 'C2')).toBe(false)

      // C1 token JTI remains valid (I5) & C1-only DPT reissue succeeds per DD-11
      const keysRes = await fetch(`${h.baseUrl}/bff/edge/keys`)
      const keysDto = await keysRes.json()
      expect(keysDto.revoked_jtis).not.toContain(jti)

      const reissueRes = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: { ...p1Headers, DPoP: patientProof(h.baseUrl) },
        body: JSON.stringify({
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_i5_c1_b',
        }),
      })
      expect(reissueRes.status).toBe(200)
    } finally {
      await h.close()
    }
  })

  it('rb03-retired-purposes-and-c3-validation: rejects retired diary/payer_analytics and requires C3 recipient + <=12m expiry', async () => {
    const h = await startTestApp()
    try {
      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })
      const p1Headers = {
        'Content-Type': 'application/json',
        Cookie: `__Host-ns_sid=${p1.sid}`,
        'x-ns-csrf': p1.csrf_secret,
        Connection: 'close',
      }

      const diaryRes = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ purpose: 'diary' }),
      })
      expect(diaryRes.status).toBe(400)

      const payerLegacyRes = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({ purpose: 'payer_analytics' }),
      })
      expect(payerLegacyRes.status).toBe(400)

      // C3 without named recipient must be rejected
      const c3NoRecip = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({
          purpose: 'payer_sharing',
          expires_at: new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
        }),
      })
      expect(c3NoRecip.status).toBe(400)

      // C3 exceeding 12 months must be rejected
      const c3TooLong = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: p1Headers,
        body: JSON.stringify({
          purpose: 'payer_sharing',
          recipient_ref: 'payer-01',
          expires_at: new Date(Date.now() + 400 * 86400 * 1000).toISOString(),
        }),
      })
      expect(c3TooLong.status).toBe(400)
    } finally {
      await h.close()
    }
  })

  it('rb17-ext-c2-revoke-preserves-c1-dpt: extension C2_REVOKED purges queue & flag without wiping C1 DPT', async () => {
    const bgPath = resolve(__dirname, '../../../../extension/background.js')
    const bgSrc = readFileSync(bgPath, 'utf8')
    let onMessageListener: ((msg: any, sender: any, sendResponse: any) => any) | null = null
    let wipeCount = 0
    let purgeCount = 0
    const storageState: Record<string, any> = {
      active_dpt_bounds: { sodium_mg_per_100g_max: 400 },
      telemetry_consent_c2_active: true,
    }

    const sandbox: any = {
      console,
      setTimeout,
      clearTimeout,
      importScripts: () => {},
      NutriScoreDB: {
        ensureReady: async () => {},
        purgeTelemetryQueue: async () => {
          purgeCount++
        },
      },
      NutriSecureTokenStore: {
        wipeTokenAndKeys: async () => {
          wipeCount++
          delete storageState.active_dpt_bounds
        },
      },
      chrome: {
        runtime: {
          id: 'ext-test-id',
          onInstalled: { addListener: () => {} },
          onStartup: { addListener: () => {} },
          onMessage: {
            addListener: (fn: any) => {
              onMessageListener = fn
            },
          },
          sendMessage: async () => {},
        },
        alarms: { onAlarm: { addListener: () => {} } },
        storage: {
          local: {
            get: async (k: string) => ({ [k]: storageState[k] }),
            set: async (obj: Record<string, any>) => {
              Object.assign(storageState, obj)
            },
            remove: async () => {},
          },
          session: { set: async () => {}, remove: async () => {} },
        },
      },
    }
    sandbox.self = sandbox
    sandbox.globalThis = sandbox

    vm.runInNewContext(readFileSync(resolve(__dirname, '../../../../extension/device-lease.js'), 'utf8'), sandbox)
    vm.runInNewContext(bgSrc, sandbox)
    expect(typeof onMessageListener).toBe('function')

    // Fire C2_REVOKED -> purge queue + disable C2 telemetry ONLY; preserve C1 bounds!
    onMessageListener!({ action: 'C2_REVOKED' }, { id: 'ext-test-id' }, () => {})
    await new Promise((r) => setTimeout(r, 30))

    expect(purgeCount).toBe(1)
    expect(storageState.telemetry_consent_c2_active).toBe(false)
    expect(wipeCount).toBe(0)
    expect(storageState.active_dpt_bounds).toEqual({ sodium_mg_per_100g_max: 400 })

    // Fire C1_REVOKED -> MUST wipe C1 token & bounds
    onMessageListener!({ action: 'C1_REVOKED' }, { id: 'ext-test-id' }, () => {})
    await new Promise((r) => setTimeout(r, 30))

    expect(wipeCount).toBe(1)
    expect(storageState.active_dpt_bounds).toBeUndefined()
  })
})

describe('Wave 1 T-1.4 (RB-04): Action-aware PDP, licensed profile signing, mandatory C1 & fail-closed prod', () => {
  it('rb04-dietitian-cannot-sign-profile & unlicensed clinician denied', async () => {
    const h = await startTestApp()
    try {
      await h.app.consentService.registerConsent({
        consent_ref: 'cr_rb04_c1',
        patient_ref: 'patient-test-01',
        tenant_id: 'tenant-test-01',
        purpose: 'C1',
        notice_hash: createHash('sha256').update('notice-c1').digest('hex'),
      })

      const dietitian = await h.app.sessionManager.createSession({
        userId: 'diet-test-01',
        email: 'diet1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:clinical_staff_dietitian',
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const unlicensedClinician = await h.app.sessionManager.createSession({
        userId: 'doc-unlic-01',
        email: 'unlic@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:writing_clinician',
        licOk: false,
        acr: 2,
        amr: ['pwd', 'otp'],
      })

      const compilePayload = {
        patient_uuid: 'patient-test-01',
        c1_consent_ref: 'cr_rb04_c1',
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
      }

      const dietCompile = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${dietitian.sid}`,
          'x-ns-csrf': dietitian.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify(compilePayload),
      })
      expect(dietCompile.status).toBe(403)

      const unlicCompile = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${unlicensedClinician.sid}`,
          'x-ns-csrf': unlicensedClinician.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify(compilePayload),
      })
      expect(unlicCompile.status).toBe(403)

      // Dietitian also cannot decide/approve adaptations (only propose)
      const c1 = await seedPatientProfile(h.app, h.baseUrl, 'patient-test-01', 'cr_rb04_signed_c1')
      const propRes = await fetch(`${h.baseUrl}/bff/clinical/adaptation/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${c1.sid}`,
          'x-ns-csrf': c1.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-test-01',
          c1_consent_ref: 'cr_rb04_signed_c1',
        }),
      })
      expect(propRes.status).toBe(200)
      const propJson = await propRes.json()
      const dietDecide = await fetch(`${h.baseUrl}/bff/clinical/adaptation/decide`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${dietitian.sid}`,
          'x-ns-csrf': dietitian.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ proposal_id: propJson.proposal_id, patient_uuid: 'patient-test-01',
          c1_consent_ref: 'cr_rb04_signed_c1', reason: 'Review requested', approve: true }),
      })
      expect(dietDecide.status).toBe(403)
    } finally {
      await h.close()
    }
  })

  it('rb04-compile-requires-c1-consent: rejects profile compile if c1_consent_ref omitted, wrong purpose, or wrong patient', async () => {
    const h = await startTestApp()
    try {
      const c1 = await h.app.sessionManager.createSession({
        userId: 'clinician-test-01',
        email: 'clinician1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:writing_clinician',
        licOk: true,
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      await h.app.consentService.registerConsent({
        consent_ref: 'cr_rb04_c2_only',
        patient_ref: 'patient-test-01',
        tenant_id: 'tenant-test-01',
        purpose: 'C2',
        notice_hash: createHash('sha256').update('notice-c2').digest('hex'),
      })
      await h.app.consentService.registerConsent({
        consent_ref: 'cr_rb04_other_p2',
        patient_ref: 'patient-test-02',
        tenant_id: 'tenant-test-01',
        purpose: 'C1',
        notice_hash: createHash('sha256').update('notice-c1').digest('hex'),
      })

      const headers = {
        'Content-Type': 'application/json',
        Cookie: `__Host-ns_sid=${c1.sid}`,
        'x-ns-csrf': c1.csrf_secret,
        Connection: 'close',
      }
      const baseBody = {
        patient_uuid: 'patient-test-01',
        canonical: { conditions: [{ code: 'I10', active: true }] },
        clinician_constraints: [
          { nutrient: 'sodium_mg', basis: 'per_day', max: 1500, mode: 'hard', weight: 1.0 },
        ],
      }

      const missingC1 = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers,
        body: JSON.stringify(baseBody),
      })
      expect(missingC1.status).toBe(403)

      const wrongPurpose = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...baseBody, c1_consent_ref: 'cr_rb04_c2_only' }),
      })
      expect(wrongPurpose.status).toBe(403)

      const wrongSubject = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...baseBody, c1_consent_ref: 'cr_rb04_other_p2' }),
      })
      expect(wrongSubject.status).toBe(403)
    } finally {
      await h.close()
    }
  })

  it('rb04-prod-throws-without-opa-url: production PDP fails closed when OPA_URL is missing', async () => {
    const prevEnv = process.env.NODE_ENV
    const prevOpa = process.env.OPA_URL
    process.env.NODE_ENV = 'production'
    delete process.env.OPA_URL
    try {
      const pdp = new PolicyDecisionPoint({ opaUrl: '' })
      await expect(
        pdp.evaluate({
          actor: { user_id: 'doc-1', app_role: 'role:writing_clinician', lic_ok: true, acr: 2, amr: ['otp'] },
          resource: 'clinical_profile',
          action: 'read',
        }),
      ).rejects.toThrow(/OPA_REQUIRED_IN_PROD/)
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = prevEnv
      if (prevOpa !== undefined) process.env.OPA_URL = prevOpa
    }
  })
})

describe('Wave 1 T-1.5 (RB-06, RB-12, RB-18): Fail-closed claims, remove /v1/auth/session, target/patient scope & /v1/* auth', () => {
  it('rb06-patient-cross-patient-directory-denied & rb06-admin-cannot-read-targets', async () => {
    const h = await startTestApp()
    try {
      const c1 = await h.app.sessionManager.createSession({
        userId: 'clinician-test-01',
        email: 'clinician1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:writing_clinician',
        licOk: true,
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })
      const ta = await h.app.sessionManager.createSession({
        userId: 'admin-test-01',
        email: 'admin1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:hospital_billing_admin',
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const ca = await h.app.sessionManager.createSession({
        userId: 'auditor-test-01',
        email: 'auditor1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:hospital_compliance_admin',
        acr: 2,
        amr: ['pwd', 'otp'],
      })

      // Seed targets for TWO different patients
      await h.store.createTarget(
        'tenant-test-01',
        { subject_ref: 'patient-test-01', nutrient_code: 'SodiumMG', unit: 'mg', comparator: 'lte', value: 1500, reason: 'Own target' },
        'clinician-test-01',
      )
      await h.store.createTarget(
        'tenant-test-01',
        { subject_ref: 'patient-test-02', nutrient_code: 'SodiumMG', unit: 'mg', comparator: 'lte', value: 1200, reason: 'Other patient target' },
        'clinician-test-01',
      )

      // Patient, tenant_admin, and compliance_auditor must NOT read /v1/patients
      for (const s of [p1, ta, ca]) {
        const res = await fetch(`${h.baseUrl}/v1/patients`, {
          headers: { Cookie: `__Host-ns_sid=${s.sid}`, Connection: 'close' },
        })
        expect(res.status).toBe(403)
      }

      // tenant_admin must NOT read /v1/targets
      const taTargets = await fetch(`${h.baseUrl}/v1/targets`, {
        headers: { Cookie: `__Host-ns_sid=${ta.sid}`, Connection: 'close' },
      })
      expect(taTargets.status).toBe(403)

      // Patient reading /v1/targets sees ONLY own targets (patient-test-01), never patient-test-02
      const p1Targets = await fetch(`${h.baseUrl}/v1/targets`, {
        headers: { Cookie: `__Host-ns_sid=${p1.sid}`, Connection: 'close' },
      })
      expect(p1Targets.status).toBe(200)
      const p1List = await p1Targets.json()
      expect(p1List.map((t: any) => t.subject_ref)).toEqual(['patient-test-01'])

      const unscoped = await fetch(`${h.baseUrl}/v1/targets`, {
        headers: { Cookie: `__Host-ns_sid=${c1.sid}`, Connection: 'close' },
      })
      expect(unscoped.status).toBe(403)
      for (const subject of ['patient-test-01', 'patient-test-02']) {
        h.store.assignClinician(c1.tenant_id, c1.user_id, subject)
        const scoped = await fetch(`${h.baseUrl}/v1/targets`, {
          headers: { Cookie: `__Host-ns_sid=${c1.sid}`, 'x-ns-subject': subject, Connection: 'close' },
        })
        expect(scoped.status).toBe(200)
        expect((await scoped.json()).map((target: any) => target.subject_ref)).toEqual([subject])
      }
    } finally {
      await h.close()
    }
  })

  it('rb12-unknown-role-rejected & rb12-dev-session-mint-removed', async () => {
    expect(() =>
      normalizeVerifiedClaims({
        sub: 'usr-unknown-1',
        tenant_id: 'tenant-test-01',
        org_kind: 'hospital',
        app_role: 'unknown_rogue_role',
      }),
    ).toThrow(/UNKNOWN_ROLE/)

    expect(() =>
      normalizeVerifiedClaims({
        sub: 'usr-missing-role',
        tenant_id: 'tenant-test-01',
        org_kind: 'hospital',
      }),
    ).toThrow(/UNKNOWN_ROLE/)

    expect(() =>
      normalizeVerifiedClaims({
        sub: 'usr-missing-orgkind',
        tenant_id: 'tenant-test-01',
        app_role: 'role:writing_clinician',
      }),
    ).toThrow(/MISSING_ORG_KIND/)

    expect(() =>
      normalizeVerifiedClaims({
        sub: 'usr-missing-tenant',
        org_kind: 'hospital',
        app_role: 'role:writing_clinician',
      }),
    ).toThrow(/MISSING_TENANT_ID/)

    const insurerClaims = normalizeVerifiedClaims({
      sub: 'usr-insurer-ok',
      org_kind: 'insurer',
      org_id: 'insurer-dev-01',
      app_role: 'role:insurer_enclave_consumer',
      acr: '2',
      amr: ['pwd', 'otp'],
    })
    expect(insurerClaims.orgKind).toBe('insurer')
    expect(insurerClaims.tenantId).toBe('')

    const kcLoa2Claims = normalizeVerifiedClaims({
      sub: 'usr-kc-aal2',
      tenant_id: 'tenant-test-01',
      org_kind: 'hospital',
      app_role: 'role:writing_clinician',
      acr: 'aal2',
      amr: [],
    })
    expect(kcLoa2Claims.acr).toBe(2)
    expect(kcLoa2Claims.amr).toEqual(['pwd', 'otp'])

    const pwdOnlyClaims = normalizeVerifiedClaims({
      sub: 'usr-pwd-only',
      tenant_id: 'tenant-test-01',
      org_kind: 'hospital',
      app_role: 'role:writing_clinician',
      acr: 'aal2',
      amr: ['pwd'],
    })
    expect(pwdOnlyClaims.amr).toEqual(['pwd'])

    // Even when strictAuth is false (default dev/test), /v1/auth/session must NOT mint cookies
    const h = await startTestApp({ strictAuth: false })
    try {
      const res = await fetch(`${h.baseUrl}/v1/auth/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({
          user_id: 'attacker',
          tenant_id: 'tenant-test-01',
          app_role: 'super_admin',
          acr: 2,
          amr: ['otp'],
        }),
      })
      expect([404, 410]).toContain(res.status)
      expect(res.headers.get('set-cookie')).toBeNull()
    } finally {
      await h.close()
    }
  })

  it('rb18-v1-consent-and-canary-require-auth: /v1/consent/*, /v1/metrics, and /v1/canary/* enforce session + PDP regardless of strictAuth', async () => {
    const h = await startTestApp({ strictAuth: false })
    try {
      const noticeHash = createHash('sha256').update('v1-notice').digest('hex')

      // Unauthenticated /v1/consent/* must fail closed (401)
      const unauthReg = await fetch(`${h.baseUrl}/v1/consent/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({
          consent_ref: 'cr_v1_unauth',
          patient_ref: 'patient-test-01',
          purpose: 'C2',
          notice_hash: noticeHash,
        }),
      })
      expect(unauthReg.status).toBe(401)

      const unauthMetrics = await fetch(`${h.baseUrl}/v1/metrics`, {
        headers: { Connection: 'close' },
      })
      expect(unauthMetrics.status).toBe(401)

      // Unauthenticated /v1/canary/* even with strictAuth=false must return 401
      const unauthCanary = await fetch(`${h.baseUrl}/v1/canary/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({ flag: 'ns.ledger.v2' }),
      })
      expect(unauthCanary.status).toBe(401)

      // Patient cannot trigger canary rollback or register consent for another patient
      const p1 = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })
      const p1Canary = await fetch(`${h.baseUrl}/v1/canary/rollback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${p1.sid}`,
          'x-ns-csrf': p1.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ flag: 'ns.ledger.v2' }),
      })
      expect(p1Canary.status).toBe(403)

      const p1CrossReg = await fetch(`${h.baseUrl}/v1/consent/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${p1.sid}`,
          'x-ns-csrf': p1.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          consent_ref: 'cr_v1_cross',
          patient_ref: 'patient-test-02',
          purpose: 'C2',
          notice_hash: noticeHash,
        }),
      })
      expect(p1CrossReg.status).toBe(403)
    } finally {
      await h.close()
    }
  })
})
