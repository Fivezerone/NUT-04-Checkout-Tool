/**
 * src/ui/src/app/__tests__/wave2-audit-and-pep.test.ts
 *
 * Wave 2 Failing-First Security & Audit Integrity Tests (RB-10, RB-15, RB-05).
 */

import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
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

async function getFreePort(): Promise<number> {
  return await new Promise((resolvePort, rejectPort) => {
    const srv = createNetServer()
    srv.unref()
    srv.on('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as AddressInfo
      srv.close(() => resolvePort(addr.port))
    })
  })
}

async function startOpaServer() {
  const port = await getFreePort()
  const policyDir = resolve(process.cwd(), 'policy')
  const proc = spawn('opa', ['run', '--server', `--addr=127.0.0.1:${port}`, policyDir], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const opaUrl = `http://127.0.0.1:${port}`
  let stderr = ''
  proc.stderr?.on('data', (chunk) => {
    stderr += String(chunk)
  })
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${opaUrl}/health`)
      if (r.ok) {
        return {
          opaUrl,
          async close() {
            if (!proc.killed) {
              proc.kill('SIGTERM')
              await new Promise((resExit) => {
                proc.once('exit', () => resExit(undefined))
                setTimeout(() => {
                  try {
                    proc.kill('SIGKILL')
                  } catch {
                    // already exited
                  }
                  resExit(undefined)
                }, 1500)
              })
            }
          },
        }
      }
    } catch {
      // waiting for OPA startup
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  proc.kill('SIGKILL')
  throw new Error(`OPA failed to start on ${opaUrl}: ${stderr}`)
}

describe('Wave 2 T-2.2 & T-2.3 (RB-05, RB-08): Real OPA 1.4.2 PEP shadow->enforce & fail-closed guarantees', () => {
  it('shadow mode preserves legacy mapped roles with 0 unexpected diffs while catching super_admin/tenant_admin RB-08 diffs', async () => {
    const opa = await startOpaServer()
    const h = await startTestApp({ opaUrl: opa.opaUrl, enforceGroups: {} })
    try {
      const patient = await h.app.sessionManager.createSession({
        userId: 'patient-test-01',
        email: 'patient1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'patient',
        acr: 1,
        amr: ['pwd'],
      })
      const clinician = await h.app.sessionManager.createSession({
        userId: 'clinician-test-01',
        email: 'clinician1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'writing_clinician',
        licOk: true,
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const auditor = await h.app.sessionManager.createSession({
        userId: 'auditor-test-01',
        email: 'auditor1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'compliance_auditor',
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const superAdmin = await h.app.sessionManager.createSession({
        userId: 'super-test-01',
        email: 'super1@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'super_admin',
        acr: 2,
        amr: ['pwd', 'otp'],
      })

      // 1. Mapped legitimate flows run cleanly in shadow mode
      const grantRes = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${patient.sid}`,
          'x-ns-csrf': patient.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ purpose: 'C1', consent_ref: 'cr_shadow_c1' }),
      })
      expect(grantRes.status).toBe(201)

      const compileRes = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${clinician.sid}`,
          'x-ns-csrf': clinician.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-test-01',
          c1_consent_ref: 'cr_shadow_c1',
          canonical: { conditions: [{ code: 'I10', active: true }] },
          clinician_constraints: [{ nutrient: 'sodium_mg', basis: 'per_day', max: 1500, mode: 'hard' }],
        }),
      })
      expect(compileRes.status).toBe(200)

      const auditRes = await fetch(`${h.baseUrl}/v1/audit/verify`, {
        headers: { Cookie: `__Host-ns_sid=${auditor.sid}`, Connection: 'close' },
      })
      expect(auditRes.status).toBe(200)

      // No unexpected shadow diffs on patient consent, clinician compile, or compliance audit verify
      const unexpectedDiffs = h.app.shadowDiffs.filter(
        (d: any) =>
          ['/bff/consent/grant', '/bff/clinical/profile/compile', '/v1/audit/verify'].includes(d.path),
      )
      expect(unexpectedDiffs).toEqual([])

      // 2. Legacy super_admin switch-tenant still works in shadow mode, but OPA logs an RB-08 diff
      const swRes = await fetch(`${h.baseUrl}/v1/auth/switch-tenant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${superAdmin.sid}`,
          'x-ns-csrf': superAdmin.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ tenantId: '00000000-0000-0000-0000-000000000000' }),
      })
      expect(swRes.status).toBe(200)
      expect(
        h.app.shadowDiffs.some(
          (d: any) =>
            d.role === 'super_admin' && d.legacyAllow === true && d.opaAllow === false && /NO_PERMISSION/.test(d.opaRule),
        ),
      ).toBe(true)
    } finally {
      await h.close()
      await opa.close()
    }
  }, 20000)

  it('enforce mode enforces real OPA Rego rules (licence, MFA, dietitian compile, KE residency, super_admin block) and fails closed if OPA stops', async () => {
    const opa = await startOpaServer()
    const h = await startTestApp({
      opaUrl: opa.opaUrl,
      enforceGroups: {
        AUTH: 'enforce',
        CONSENT: 'enforce',
        CLINICAL: 'enforce',
        EXCHANGE: 'enforce',
        ADMIN: 'enforce',
        ENCLAVE: 'enforce',
      },
    })
    try {
      const patient = await h.app.sessionManager.createSession({
        userId: 'patient-enf-01',
        email: 'patient-enf@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:patient',
        acr: 1,
        amr: ['pwd'],
      })
      const licensedClinician = await h.app.sessionManager.createSession({
        userId: 'clin-enf-01',
        email: 'clin-enf@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:writing_clinician',
        licOk: true,
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const unlicensedClinician = await h.app.sessionManager.createSession({
        userId: 'clin-unlic-01',
        email: 'clin-unlic@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:writing_clinician',
        licOk: false,
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const noMfaClinician = await h.app.sessionManager.createSession({
        userId: 'clin-nomfa-01',
        email: 'clin-nomfa@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:writing_clinician',
        licOk: true,
        acr: 1,
        amr: ['pwd'],
      })
      const dietitian = await h.app.sessionManager.createSession({
        userId: 'diet-enf-01',
        email: 'diet-enf@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:clinical_staff_dietitian',
        licOk: true,
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const platformOp = await h.app.sessionManager.createSession({
        userId: 'plat-enf-01',
        email: 'plat-enf@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'role:platform_operator',
        orgKind: 'platform',
        acr: 2,
        amr: ['pwd', 'otp'],
      })
      const retiredSuper = await h.app.sessionManager.createSession({
        userId: 'super-enf-01',
        email: 'super-enf@example.test',
        tenantId: 'tenant-test-01',
        appRole: 'super_admin',
        acr: 2,
        amr: ['pwd', 'otp'],
      })

      // 1. Authorized patient consent + clinician compile + edge token exchange succeed under enforce mode
      const c1Res = await fetch(`${h.baseUrl}/bff/consent/grant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${patient.sid}`,
          'x-ns-csrf': patient.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ purpose: 'C1', consent_ref: 'cr_enf_c1' }),
      })
      expect(c1Res.status).toBe(201)

      const okCompile = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${licensedClinician.sid}`,
          'x-ns-csrf': licensedClinician.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-enf-01',
          c1_consent_ref: 'cr_enf_c1',
          canonical: { conditions: [{ code: 'I10', active: true }] },
          clinician_constraints: [{ nutrient: 'sodium_mg', basis: 'per_day', max: 1400, mode: 'hard' }],
        }),
      })
      expect(okCompile.status).toBe(200)

      const tokenRes = await fetch(`${h.baseUrl}/bff/edge/profile-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${patient.sid}`,
          'x-ns-csrf': patient.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          retailer_id: 'naivas',
          c1_consent_ref: 'cr_enf_c1',
          device_jkt: 'jkt-test-01',
        }),
      })
      expect(tokenRes.status).toBe(200)

      // 2. RB-04 / P-03 / P-04 / P-15 denials enforced by real OPA
      const unlicRes = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${unlicensedClinician.sid}`,
          'x-ns-csrf': unlicensedClinician.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-enf-01',
          c1_consent_ref: 'cr_enf_c1',
          canonical: { conditions: [{ code: 'I10', active: true }] },
          clinician_constraints: [{ nutrient: 'sodium_mg', basis: 'per_day', max: 1400, mode: 'hard' }],
        }),
      })
      expect(unlicRes.status).toBe(403)

      const noMfaRes = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${noMfaClinician.sid}`,
          'x-ns-csrf': noMfaClinician.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-enf-01',
          c1_consent_ref: 'cr_enf_c1',
          canonical: { conditions: [{ code: 'I10', active: true }] },
          clinician_constraints: [{ nutrient: 'sodium_mg', basis: 'per_day', max: 1400, mode: 'hard' }],
        }),
      })
      expect(noMfaRes.status).toBe(403)

      const dietCompileRes = await fetch(`${h.baseUrl}/bff/clinical/profile/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${dietitian.sid}`,
          'x-ns-csrf': dietitian.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          patient_uuid: 'patient-enf-01',
          c1_consent_ref: 'cr_enf_c1',
          canonical: { conditions: [{ code: 'I10', active: true }] },
          clinician_constraints: [{ nutrient: 'sodium_mg', basis: 'per_day', max: 1400, mode: 'hard' }],
        }),
      })
      expect(dietCompileRes.status).toBe(403)

      const foreignDigest = await fetch(`${h.baseUrl}/bff/clinical/digest?patient_uuid=patient-enf-01`, {
        headers: {
          Cookie: `__Host-ns_sid=${licensedClinician.sid}`,
          'x-ns-region': 'US',
          Connection: 'close',
        },
      })
      expect(foreignDigest.status).toBe(403)

      // 3. RB-08: super_admin blocked on switch-tenant in enforce mode; platform_operator allowed
      const superSwitch = await fetch(`${h.baseUrl}/v1/auth/switch-tenant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${retiredSuper.sid}`,
          'x-ns-csrf': retiredSuper.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ tenantId: '00000000-0000-0000-0000-000000000000' }),
      })
      expect(superSwitch.status).toBe(403)

      const soloPlatSwitch = await fetch(`${h.baseUrl}/v1/auth/switch-tenant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${platformOp.sid}`,
          'x-ns-csrf': platformOp.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({ tenantId: '00000000-0000-0000-0000-000000000000' }),
      })
      expect(soloPlatSwitch.status).toBe(403)

      const platSwitch = await fetch(`${h.baseUrl}/v1/auth/switch-tenant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `__Host-ns_sid=${platformOp.sid}`,
          'x-ns-csrf': platformOp.csrf_secret,
          Connection: 'close',
        },
        body: JSON.stringify({
          tenantId: '00000000-0000-0000-0000-000000000000',
          approvals: [{ user_id: 'plat-enf-02', role: 'role:platform_operator' }],
        }),
      })
      expect(platSwitch.status).toBe(200)

      // 4. N8 Fail closed when OPA goes down in enforce mode (even for otherwise valid requests)
      await opa.close()
      const closedConsent = await fetch(`${h.baseUrl}/bff/consent/state`, {
        headers: { Cookie: `__Host-ns_sid=${patient.sid}`, Connection: 'close' },
      })
      expect(closedConsent.status).toBe(403)

      const closedDigest = await fetch(`${h.baseUrl}/bff/clinical/digest?patient_uuid=patient-enf-01`, {
        headers: { Cookie: `__Host-ns_sid=${licensedClinician.sid}`, Connection: 'close' },
      })
      expect(closedDigest.status).toBe(403)

      const audits = h.store.listCadAudit('tenant-test-01')
      expect(
        audits.some((a: any) => a.policy_decision === 'deny' && a.policy_rule === 'PDP_UNAVAILABLE'),
      ).toBe(true)
    } finally {
      await h.close()
      await opa.close()
    }
  }, 20000)
})
