/**
 * src/ui/src/app/__tests__/wave2-audit-and-pep.test.ts
 *
 * Wave 2 Failing-First Security & Audit Integrity Tests (RB-10, RB-15, RB-05).
 */

import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { HsmSigner } from '../../../../../services/api/src/crypto/hsm-signer.mjs'
import { verifyCadAuditLedger } from '../../../../../services/api/src/audit/verifier.mjs'

async function startTestApp(opts: Record<string, unknown> = {}) {
  const store = new TelemetryStore()
  const signer = new HsmSigner({ kid: 'ks-wave2-01' })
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

describe('Wave 2 T-2.1 (RB-10, RB-15): Audit v1/v2 versioning, T0 fail-closed & unified self-cosign', () => {
  it('rb10-missing-policy-attestation-throws: v2 appendCadAudit fails closed when policy fields omitted', () => {
    const store = new TelemetryStore()
    expect(() =>
      store.appendCadAudit('tenant-test-01', {
        actor_id: 'clinician-test-01',
        actor_role: 'writing_clinician',
        action: 'READ_DIGEST',
        mutation_type: 'read',
        resource_type: 'hospital_digest',
        reason: 'Missing policy attestation test',
      }),
    ).toThrow(/AUDIT_MISSING_POLICY_/)
  })

  it('rb10-tamper-policy-decision-fails-verify: mixed v1 + v2 chain verifies cleanly and detects policy_decision/rule tampering', () => {
    const store = new TelemetryStore()
    // Pre-migration legacy row (hash_version: 1)
    store.appendCadAudit('tenant-test-01', {
      hash_version: 1,
      actor_id: 'clinician-test-01',
      actor_role: 'writing_clinician',
      action: 'LEGACY_TARGET_CREATE',
      mutation_type: 'create',
      resource_type: 'patient_targets',
      reason: 'Historical v1 row',
    })
    // Post-migration row (hash_version: 2 with policy attestation)
    store.appendCadAudit('tenant-test-01', {
      hash_version: 2,
      actor_id: 'clinician-test-01',
      actor_role: 'writing_clinician',
      action: 'ALLOW:hospital_digest:read',
      mutation_type: 'read',
      resource_type: 'hospital_digest',
      subject_ref: 'patient-test-01',
      reason: 'Clinical follow-up',
      purpose: 'care',
      policy_ver: 'nutriscore-rbac@2026-12-09',
      policy_rule: 'allow_writing_clinician_clinical_digest_read',
      policy_decision: 'allow',
    })

    const rows = store.listCadAudit('tenant-test-01')
    expect(verifyCadAuditLedger(rows).status).toBe('verified')

    // Tamper policy_decision on the v2 row
    const tampered = rows.map((r: any) => ({ ...r }))
    const v2Row = tampered.find((r: any) => Number(r.hash_version) === 2)
    expect(v2Row).toBeDefined()
    v2Row.policy_decision = 'deny'
    expect(verifyCadAuditLedger(tampered).status).toBe('failed')
  })

  it('rb10-deny-writes-audit-row & rb10-t0-read-fails-closed-on-audit-err', async () => {
    const h = await startTestApp()
    try {
      await h.app.consentService.registerConsent({
        consent_ref: 'cr_w2_c1',
        patient_ref: 'patient-test-01',
        purpose: 'C1',
        notice_hash: createHash('sha256').update('notice-c1').digest('hex'),
      })

      const diet = await h.app.sessionManager.createSession({
        userId: 'diet-test-01',
        email: 'diet1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'viewing_dietician',
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const c1 = await h.app.sessionManager.createSession({
        userId: 'clinician-test-01',
        email: 'clinician1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'writing_clinician',
        licOk: true,
        acr: 2,
        amr: ['pwd', 'otp'],
      })

      // 1. Denied clinical profile compile writes an audit denial entry
      const denyRes = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${diet.sid}`,
          'x-ns-csrf': diet.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-test-01',
          c1_consent_ref: 'cr_w2_c1',
          canonical: { conditions: [{ code: 'I10', active: true }] },
          clinician_constraints: [{ nutrient: 'sodium_mg', basis: 'per_day', max: 1500, mode: 'hard' }],
        }),
      })
      expect(denyRes.status).toBe(403)
      const audits = h.store.listCadAudit('tenant-test-01')
      expect(audits.some((a: any) => a.policy_decision === 'deny' && String(a.actor_id) === 'diet-test-01')).toBe(
        true,
      )

      // 2. T0 read fails closed (HTTP 500) if audit write fails
      h.store.appendCadAudit = () => {
        throw new Error('WORM ledger unreachable')
      }
      const t0Res = await fetch(`${h.baseUrl}/v1/patients`, {
        headers: {
          Cookie: `__Host-ns_sid=${c1.sid}`,
          Connection: 'close',
        },
      })
      expect(t0Res.status).toBe(500)
    } finally {
      await h.close()
    }
  })

  it('rb15-self-cosign-returns-403-and-audits: cosign returns SELF_COSIGN_FORBIDDEN and appends audit denial', async () => {
    const h = await startTestApp()
    try {
      const c1 = await h.app.sessionManager.createSession({
        userId: 'clinician-test-01',
        email: 'clinician1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'writing_clinician',
        licOk: true,
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const createRes = await fetch(`${h.baseUrl}/v1/targets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${c1.sid}`,
          'x-ns-csrf': c1.csrf_secret,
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
          reason: 'CKD limit',
        }),
      })
      expect(createRes.status).toBe(201)
      const created = await createRes.json()

      const selfCosign = await fetch(`${h.baseUrl}/v1/targets/${created.target_id}/cosign`, {
        method: 'POST',
        headers: {
          Cookie: `__Host-ns_sid=${c1.sid}`,
          'x-ns-csrf': c1.csrf_secret,
          Connection: 'close',
        },
      })
      expect(selfCosign.status).toBe(403)
      const body = await selfCosign.json()
      expect(body.code).toBe('SELF_COSIGN_FORBIDDEN')

      const audits = h.store.listCadAudit('tenant-test-01')
      expect(
        audits.some(
          (a: any) =>
            a.action === 'SELF_COSIGN_DENIED' && a.policy_decision === 'deny',
        ),
      ).toBe(true)
    } finally {
      await h.close()
    }
  })
})
