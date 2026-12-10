/**
 * src/ui/src/app/__tests__/p0-foundation.test.ts
 *
 * Phase P0 Verification: HSM Signer, Shamir 2-of-3 Quorum, Split-Key HKDF Derivation,
 * Merkle WORM Anchorer + <=5m Tamper Alerting (T-10), OPA/Default-Deny PDP, and Strict Auth.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  HsmSigner,
  shamirSplit,
  shamirCombine,
  deriveShopperId,
  derivePayerId,
} from '../../../../../services/api/src/crypto/hsm-signer.mjs'
import { AuditMerkleAnchorer } from '../../../../../services/api/src/audit/merkle-anchorer.mjs'
import { PolicyDecisionPoint } from '../../../../../services/api/src/bff/pdp.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { createApiApp } from '../../../../../services/api/src/server.mjs'

describe('Phase P0: HSM, Split Keys, Merkle WORM, PDP & Strict Auth', () => {
  it('performs 2-of-3 Shamir key split and reconstruction accurately', () => {
    const secret = randomBytes(32)
    const shares = shamirSplit(secret, 3, 2)
    expect(shares).toHaveLength(3)
    expect(shamirCombine([shares[0], shares[1]]).equals(secret)).toBe(true)
    expect(shamirCombine([shares[1], shares[2]]).equals(secret)).toBe(true)
    expect(shamirCombine([shares[0], shares[2]]).equals(secret)).toBe(true)
  })

  it('derives distinct 128-bit HKDF Shopper_ID per retailer/epoch and separate Payer_ID', () => {
    const retailMaster = randomBytes(32)
    const payerMaster = randomBytes(32)
    const patientUuid = '5e3c7a10-8d44-4c0e-9b6a-2f1d0c9a7e11'

    const sNaivas = deriveShopperId(retailMaster, patientUuid, 'naivas', 'e90-230')
    const sCarrefour = deriveShopperId(retailMaster, patientUuid, 'carrefour_ke', 'e90-230')
    const sNextEpoch = deriveShopperId(retailMaster, patientUuid, 'naivas', 'e90-231')
    const pId = derivePayerId(payerMaster, patientUuid, 'insurer-alpha', 'y12-2026')

    expect(sNaivas).toMatch(/^shp_[A-Za-z0-9_-]{22}$/)
    expect(sNaivas).not.toBe(sCarrefour)
    expect(sNaivas).not.toBe(sNextEpoch)
    expect(pId).toMatch(/^pay_[A-Za-z0-9_-]{22}$/)
    expect(pId).not.toBe(sNaivas)
  })

  it('signs key manifest with Ed25519 HSM signer and supports 90-day rotation', async () => {
    const signer = new HsmSigner({ kid: 'ks-2026-11' })
    const manifest1 = await signer.getSignedKeyManifest()
    expect(manifest1.manifest.active_kid).toBe('ks-2026-11')
    expect(manifest1.manifest.rotation_days).toBe(90)
    expect(signer.verifyBytes(JSON.stringify(manifest1.manifest), manifest1.signature, 'ks-2026-11')).toBe(true)

    signer.rotateKey('ks-2027-02')
    const manifest2 = await signer.getSignedKeyManifest()
    expect(manifest2.manifest.active_kid).toBe('ks-2027-02')
    expect(manifest2.manifest.keys.find((k) => k.kid === 'ks-2026-11')?.status).toBe('retiring')
    expect(manifest2.manifest.keys.find((k) => k.kid === 'ks-2027-02')?.status).toBe('active')
  })

  it('anchors Merkle checkpoints to WORM and dispatches SEV-1 alert <=5m on tamper (T-10)', async () => {
    const store = new TelemetryStore()
    const signer = new HsmSigner({ kid: 'ks-audit-01' })
    const wormDir = mkdtempSync(join(tmpdir(), 'ns-worm-'))

    try {
      store.appendCadAudit('tenant-01', {
        actor_id: 'clinician-01',
        actor_role: 'writing_clinician',
        action: 'PRESCRIBE_TARGET',
        resource_type: 'patient_targets',
        reason: 'Initial limit',
        purpose: 'care',
        policy_ver: 'nutriscore-rbac@2026-12-09',
        policy_rule: 'allow_clinician_target_create',
        policy_decision: 'allow',
      })
      store.appendCadAudit('tenant-01', {
        actor_id: 'clinician-01',
        actor_role: 'writing_clinician',
        action: 'READ_PROFILE',
        resource_type: 'clinical_records',
        reason: 'Consultation',
        purpose: 'care',
        policy_ver: 'nutriscore-rbac@2026-12-09',
        policy_rule: 'allow_clinician_profile_read',
        policy_decision: 'allow',
      })

      const anchorer = new AuditMerkleAnchorer({ store, signer, wormDir })
      const cp = await anchorer.anchorPendingEntries('platform')
      expect(cp).not.toBeNull()
      expect(cp.leaf_count).toBe(2)
      expect(cp.worm_uri).toContain('worm://kenya-local/platform/')

      const daily = await anchorer.anchorDailyRfc3161('platform')
      expect(daily?.tsa_token_uri).toMatch(/^urn:rfc3161:sha256:/)

      const alerts: any[] = []
      const cleanCheck = await anchorer.runTamperCheck('tenant-01', {
        onAlert: async (a) => alerts.push(a),
      })
      expect(cleanCheck.status).toBe('verified')
      expect(alerts).toHaveLength(0)

      // Tamper with seq 2 row_hash
      const list = store.cadAuditLogs.get('tenant-01')!
      list[1].row_hash = '0'.repeat(64)

      const tamperCheck = await anchorer.runTamperCheck('tenant-01', {
        onAlert: async (a) => alerts.push(a),
      })
      expect(tamperCheck.status).toBe('failed')
      expect(tamperCheck.alert_dispatched).toBe(true)
      expect(alerts).toHaveLength(1)
      expect(alerts[0].severity).toBe('SEV-1')
      expect(alerts[0].latency_ms).toBeLessThan(5 * 60 * 1000)
    } finally {
      rmSync(wormDir, { recursive: true, force: true })
    }
  })

  it('enforces default-deny PDP including I4 anti-discrimination and strictAuth production gates', async () => {
    const pdp = new PolicyDecisionPoint()
    const denyUnauth = await pdp.evaluate({ actor: null, resource: 'clinical_profile' })
    expect(denyUnauth.allow).toBe(false)

    const denyI4 = await pdp.evaluate({
      actor: { app_role: 'role:insurer_enclave_consumer', tenant_id: 't1', acr: 2, amr: ['otp'] },
      resource: 'enclave_payer',
      cohortEligibilityDecision: true,
    })
    expect(denyI4.allow).toBe(false)
    expect(denyI4.rule).toBe('deny_invariant_i4_cohort_eligibility')

    const app = createApiApp({ strictAuth: true })
    const callRoute = async (url: string, method = 'POST', body = '{}') => {
      let status = 0
      let data = ''
      await app.requestListener(
        {
          url,
          method,
          headers: {},
          on: (ev: string, cb: any) => {
            if (ev === 'data') cb(body)
            if (ev === 'end') cb()
          },
        } as any,
        {
          writeHead: (s: number) => {
            status = s
          },
          end: (d: string) => {
            data = d
          },
        } as any,
      )
      return { status, body: JSON.parse(data) }
    }

    const devSess = await callRoute('/v1/auth/session')
    expect(devSess.status).toBe(404)
    expect(devSess.body.code).toBe('ROUTE_NOT_FOUND')

    const canaryEval = await callRoute('/v1/canary/evaluate')
    expect(canaryEval.status).toBe(401)
  })
})
