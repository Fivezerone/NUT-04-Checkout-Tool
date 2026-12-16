/**
 * src/ui/src/app/__tests__/wave4-enclaves-quorum-breakglass.test.ts
 *
 * Wave 4 Enclave Isolation, Catalogue/Sponsorship Veto, Care-Log Integrity,
 * Partitioned HSM Key Custody (2-of-3 Quorum) & Break-Glass Suite (RB-07, RB-09, RB-13, S9, S10, T-04..T-15).
 */

import { describe, it, expect } from 'vitest'
import type { AddressInfo } from 'node:net'
import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { HsmSigner } from '../../../../../services/api/src/crypto/hsm-signer.mjs'
import { createEnforcer } from '../../../../../services/api/src/bff/policy-middleware.mjs'
import { clinicalFixture } from './support/clinical'
import { releaseFixture } from './support/release'
import { releaseFor } from '../../../../../services/api/src/analytics/releases.mjs'
import { randomUUID } from 'node:crypto'

const TENANT_ID = 'tenant-test-01'

it('rechecks C4 on replay and enforces a shared annual budget across recipients', async () => {
  const store = clinicalFixture(new TelemetryStore())
  const approve = releaseFixture(store, TENANT_ID)
  const actor = { app_role: 'role:retailer_enclave_consumer', tenant_id: TENANT_ID, org_id: 'first' }
  const cell = { category: 'grain', shopper_count: 20, order_count: 10, impression_count: 50,
    swap_acceptance_rate: 0.2, bhi_mean: 60 }
  const read = (window: string, org_id = actor.org_id) =>
    releaseFor(store, { ...actor, org_id }, 'T5', { window })
  const first = approve('T5', 'first', '2026-Q1', [cell])
  const artifact = await read('2026-Q1')
  expect(await read('2026-Q1')).toEqual(artifact)
  expect(artifact.categories[0]).not.toHaveProperty('shopper_count')
  expect(artifact.categories[0]).not.toHaveProperty('order_count')
  await expect(read('2026-Q1', 'second')).rejects.toThrow('APPROVAL_REQUIRED')
  first.withdraw()
  await expect(read('2026-Q1')).rejects.toThrow('C4_STALE')
  for (const period of ['2026-Q2', '2026-Q3', '2026-Q4']) {
    approve('T5', 'first', period, [cell])
    expect((await read(period)).epsilon).toBe(0.25)
  }
  approve('T5', 'second', '2026-Q1', [cell])
  await expect(read('2026-Q1', 'second')).rejects.toThrow('BUDGET_EXHAUSTED')
  approve('T5', 'second', '2027-Q1', [cell])
  expect((await read('2027-Q1', 'second')).period).toBe('2027-Q1')
  approve('T5', 'first', '2027-Q2', [cell, { ...cell, category: 'other', shopper_count: 21 }])
  await expect(read('2027-Q2')).rejects.toThrow('LINEAGE_MISMATCH')
})

async function startWave4Harness() {
  const store = clinicalFixture(new TelemetryStore())
  const actors: Record<string, any> = {
    insurer: {
      sub: 'ins-w4-01',
      email: 'insurer-enclave@example.test',
      app_role: 'role:insurer_enclave_consumer',
      org_kind: 'insurer',
      org_id: 'insurer-org-01',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-ins',
    },
    retailer: {
      sub: 'ret-w4-01',
      email: 'retailer-enclave@example.test',
      app_role: 'role:retailer_enclave_consumer',
      org_kind: 'retailer',
      org_id: 'naivas',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-ret',
    },
    sponsor: {
      sub: 'cpg-w4-01',
      email: 'cpg-sponsor@example.test',
      app_role: 'role:cpg_brand_sponsor',
      org_kind: 'cpg',
      org_id: 'cpg-01',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-cpg',
    },
    reviewer1: {
      sub: 'rev-w4-01',
      email: 'catalogue-rev1@example.test',
      app_role: 'role:catalogue_reviewer',
      org_kind: 'platform',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-rev1',
    },
    reviewer2: {
      sub: 'rev-w4-02',
      email: 'catalogue-rev2@example.test',
      app_role: 'role:catalogue_reviewer',
      org_kind: 'platform',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-rev2',
    },
    clinicalLead: {
      sub: 'clead-w4-01',
      email: 'clinical-lead-w4@example.test',
      app_role: 'role:clinical_lead',
      org_kind: 'platform',
      tenant_id: TENANT_ID,
      lic_ok: true,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-clead',
    },
    clinician: {
      sub: 'doc-w4-01',
      email: 'clinician-w4@example.test',
      app_role: 'role:writing_clinician',
      org_kind: 'hospital',
      tenant_id: TENANT_ID,
      lic_ok: true,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-doc',
    },
    compliance: {
      sub: 'comp-w4-01',
      email: 'compliance-w4@example.test',
      app_role: 'role:hospital_compliance_admin',
      org_kind: 'hospital',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-comp',
    },
    secLead: {
      sub: 'sec-w4-01',
      email: 'sec-lead-w4@example.test',
      app_role: 'role:security_privacy_lead',
      org_kind: 'platform',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-sec',
    },
    platOp: {
      sub: 'plat-w4-01',
      email: 'plat-op-w4@example.test',
      app_role: 'role:platform_operator',
      org_kind: 'platform',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-plat',
    },
    custodian1: {
      sub: 'cust-w4-01',
      email: 'custodian1-w4@example.test',
      app_role: 'role:key_custodian',
      org_kind: 'independent',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-cust1',
    },
    custodian2: {
      sub: 'cust-w4-02',
      email: 'custodian2-w4@example.test',
      app_role: 'role:key_custodian',
      org_kind: 'independent',
      tenant_id: TENANT_ID,
      acr: '2',
      amr: ['pwd', 'otp'],
      sid: 'sid-cust2',
    },
    patient: {
      sub: 'patient-test-01',
      email: 'patient-w4@example.test',
      app_role: 'role:patient',
      org_kind: 'hospital',
      tenant_id: TENANT_ID,
      acr: '1',
      amr: ['pwd'],
      sid: 'sid-pat',
    },
  }

  const hsmSigner = new HsmSigner({
    masterRetailKey: Buffer.from('test-retail-master-key-wave4-unique'),
    masterPayerKey: Buffer.from('test-payer-master-key-wave4-unique'),
  })

  const { server } = createApiApp({
    store,
    signer: hsmSigner,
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
    expect(res.status, key).toBe(200)
    const cookie = (res.headers.get('set-cookie') || '').split(';')[0]
    return { status: res.status, body, cookie, csrf: body.csrf_token as string }
  }

  return {
    baseUrl,
    store,
    hsmSigner,
    login,
    async close() {
      server.closeAllConnections?.()
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    },
  }
}

describe('Wave 4 T-4.1..T-4.3: Enclave Isolation, Catalogue Veto, Care-Logs, Quorum & Break-Glass', () => {
  it('enforces RB-07 enclave isolation and rejects caller-supplied cohort/category stats', async () => {
    const h = await startWave4Harness()
    try {
      const t4Cohorts = Array.from({ length: 22 }, (_, i) => ({
        payer_id: `member-t4-${i}`,
        county_band: 'nairobi',
        age_band: '35-44',
        quarter: '2026-Q4',
        adherence_score: 78,
        bhi_score: 68.4,
        sbp_delta: -4.2,
        hba1c_delta: -0.3,
        swap_rate: 0.28,
        order_count: 2,
      }))
      const sign = releaseFixture(h.store, TENANT_ID)
      sign('T4', 'insurer-org-01', '2026-Q4', t4Cohorts)
      sign('T5', 'naivas', '2026-Q4', [
        { category: 'dairy', shopper_count: 24, order_count: 14, impression_count: 90, swap_acceptance_rate: 0.3, bhi_mean: 71 },
      ])

      const ins = await h.login('insurer')
      const ret = await h.login('retailer')
      const comp = await h.login('compliance')

      // Caller supplying cohort_records or category_stats fails closed (403)
      const spoofT4 = await fetch(`${h.baseUrl}/bff/enclave/t4/outcomes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ins.cookie, 'x-ns-csrf': ins.csrf, Connection: 'close' },
        body: JSON.stringify({
          payer_org_id: 'insurer-org-01',
          period_quarter: '2026-Q4',
          cohort_records: [{ member_count: 999 }],
        }),
      })
      expect(spoofT4.status).toBe(403)

      const spoofT5 = await fetch(`${h.baseUrl}/bff/enclave/t5/retail-insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ret.cookie, 'x-ns-csrf': ret.csrf, Connection: 'close' },
        body: JSON.stringify({
          retailer_id: 'naivas',
          window: '2026-Q4',
          category_stats: [{ category: 'spoof', shopper_count: 50, order_count: 20 }],
        }),
      })
      expect(spoofT5.status).toBe(403)

      // Insurer cannot read T5 retail; retailer cannot read T4 insurer; hospital compliance blocked from enclaves
      const crossT5 = await fetch(`${h.baseUrl}/bff/enclave/t5/retail-insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ins.cookie, 'x-ns-csrf': ins.csrf, Connection: 'close' },
        body: JSON.stringify({ window: '2026-Q4' }),
      })
      expect(crossT5.status).toBe(403)

      const crossT4 = await fetch(`${h.baseUrl}/bff/enclave/t4/outcomes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ret.cookie, 'x-ns-csrf': ret.csrf, Connection: 'close' },
        body: JSON.stringify({ period_quarter: '2026-Q4' }),
      })
      expect(crossT4.status).toBe(403)

      const compT5 = await fetch(`${h.baseUrl}/bff/enclave/t5/retail-insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: comp.cookie, 'x-ns-csrf': comp.csrf, Connection: 'close' },
        body: JSON.stringify({ window: '2026-Q4' }),
      })
      expect(compT5.status).toBe(403)

      // Server-computed valid reads succeed
      const okT4 = await fetch(`${h.baseUrl}/bff/enclave/t4/outcomes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ins.cookie, 'x-ns-csrf': ins.csrf, Connection: 'close' },
        body: JSON.stringify({ period_quarter: '2026-Q4' }),
      })
      expect(okT4.status).toBe(200)

      const okT5 = await fetch(`${h.baseUrl}/bff/enclave/t5/retail-insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ret.cookie, 'x-ns-csrf': ret.csrf, Connection: 'close' },
        body: JSON.stringify({ window: '2026-Q4' }),
      })
      expect(okT5.status).toBe(200)
      const artifact = await okT5.json()
      const replay = await fetch(h.baseUrl + '/bff/enclave/t5/retail-insights', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ret.cookie, 'x-ns-csrf': ret.csrf },
        body: JSON.stringify({ window: '2026-Q4' }),
      })
      expect(await replay.json()).toEqual(artifact)
      expect(artifact).toMatchObject({ tier: 'T5', schema: 'StakeholderRelease/1' })

      // Below k=20 suppresses report (S9)
      sign('T5', 'naivas', '2026-Q3', [
        { category: 'dairy', shopper_count: 19, order_count: 15, impression_count: 50, swap_acceptance_rate: 0.2, bhi_mean: 60 },
      ])
      const smallT5 = await fetch(`${h.baseUrl}/bff/enclave/t5/retail-insights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ret.cookie, 'x-ns-csrf': ret.csrf, Connection: 'close' },
        body: JSON.stringify({ window: '2026-Q3' }),
      })
      expect(smallT5.status).toBe(403)
    } finally {
      await h.close()
    }
  })

  it('enforces P-12 catalogue wall, DD-8 2-reviewer HIGH_CONFIDENCE, S10 sponsorship fail-closed & DD-3 Clinical Lead veto', async () => {
    const h = await startWave4Harness()
    try {
      const sponsor = await h.login('sponsor')
      const rev1 = await h.login('reviewer1')
      const rev2 = await h.login('reviewer2')
      const cLead = await h.login('clinicalLead')

      // Sponsor cannot bypass UNVERIFIED state (P12_WALL)
      const forgedState = await fetch(`${h.baseUrl}/bff/catalogue/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sponsor.cookie, 'x-ns-csrf': sponsor.csrf, Connection: 'close' },
        body: JSON.stringify({
          sku_id: 'sku-w4-01',
          retailer_id: 'naivas',
          product_name: 'Low-Sodium Porridge',
          review_state: 'HIGH_CONFIDENCE',
          nutrition_fields: { sodium_mg_per_100g: 45 },
        }),
      })
      expect(forgedState.status).toBe(403)

      const created = await fetch(`${h.baseUrl}/bff/catalogue/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sponsor.cookie, 'x-ns-csrf': sponsor.csrf, Connection: 'close' },
        body: JSON.stringify({
          sku_id: 'sku-w4-01',
          retailer_id: 'naivas',
          product_name: 'Low-Sodium Porridge',
          nutrition_fields: { sodium_mg_per_100g: 45 },
        }),
      })
      expect(created.status).toBe(201)

      // Sponsorship blocked while UNVERIFIED (S10)
      const blockedSlot = await fetch(`${h.baseUrl}/bff/sponsorship/slots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sponsor.cookie, 'x-ns-csrf': sponsor.csrf, Connection: 'close' },
        body: JSON.stringify({ sku_id: 'sku-w4-01', placement_type: 'featured_swap' }),
      })
      expect(blockedSlot.status).toBe(403)
      const blockedSlotBody = await blockedSlot.json()
      expect(blockedSlotBody.code).toBe('FAIL_CLOSED_UNVERIFIED_SKU')

      // 1st reviewer promotes to HIGH_CONFIDENCE -> stops at PENDING_SECOND_REVIEW (202)
      const firstRev = await fetch(`${h.baseUrl}/bff/catalogue/products/sku-w4-01/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: rev1.cookie, 'x-ns-csrf': rev1.csrf, Connection: 'close' },
        body: JSON.stringify({ target_state: 'HIGH_CONFIDENCE' }),
      })
      expect(firstRev.status).toBe(202)

      // Same reviewer cannot self-finalize (403 DUAL_REVIEW_REQUIRED)
      const sameRev = await fetch(`${h.baseUrl}/bff/catalogue/products/sku-w4-01/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: rev1.cookie, 'x-ns-csrf': rev1.csrf, Connection: 'close' },
        body: JSON.stringify({ target_state: 'HIGH_CONFIDENCE' }),
      })
      expect(sameRev.status).toBe(403)

      // 2nd distinct reviewer promotes to HIGH_CONFIDENCE (200)
      const secondRev = await fetch(`${h.baseUrl}/bff/catalogue/products/sku-w4-01/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: rev2.cookie, 'x-ns-csrf': rev2.csrf, Connection: 'close' },
        body: JSON.stringify({ target_state: 'HIGH_CONFIDENCE' }),
      })
      expect(secondRev.status).toBe(200)

      // Now sponsor can create sponsorship slot
      const slotRes = await fetch(`${h.baseUrl}/bff/sponsorship/slots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sponsor.cookie, 'x-ns-csrf': sponsor.csrf, Connection: 'close' },
        body: JSON.stringify({ sku_id: 'sku-w4-01', placement_type: 'featured_swap' }),
      })
      expect(slotRes.status).toBe(201)
      const slotBody = await slotRes.json()
      const slotId = slotBody.slot.slot_id

      // Non-Clinical-Lead cannot veto; Clinical Lead can veto (DD-3)
      const sponsorVeto = await fetch(`${h.baseUrl}/bff/sponsorship/slots/${slotId}/veto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sponsor.cookie, 'x-ns-csrf': sponsor.csrf, Connection: 'close' },
        body: JSON.stringify({ reason: 'self veto attempt' }),
      })
      expect(sponsorVeto.status).toBe(403)

      const leadVeto = await fetch(`${h.baseUrl}/bff/sponsorship/slots/${slotId}/veto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cLead.cookie, 'x-ns-csrf': cLead.csrf, Connection: 'close' },
        body: JSON.stringify({ reason: 'Sodium variance exceeded clinical review safety margin' }),
      })
      expect(leadVeto.status).toBe(200)
      const vetoed = await leadVeto.json()
      expect(vetoed.slot.status).toBe('vetoed')
    } finally {
      await h.close()
    }
  })

  it('enforces RB-13 P-16 care-log billing integrity and store-persisted revocations & DSRs', async () => {
    const h = await startWave4Harness()
    try {
      const doc = await h.login('clinician')
      const pat = await h.login('patient')

      const receipt = randomUUID()
      h.store.assignClinician(TENANT_ID, 'doc-w4-01', 'patient-test-01')
      await h.store.saveConsent({ tenant_id: TENANT_ID, patient_ref: 'patient-test-01',
        consent_ref: receipt, purpose: 'C1', notice_hash: randomUUID() })
      // P-16 rejects patient_app_telemetry in care logs
      const passiveLog = await fetch(`${h.baseUrl}/bff/clinical/care-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: doc.cookie, 'x-ns-csrf': doc.csrf, Connection: 'close' },
        body: JSON.stringify({
          c1_consent_ref: receipt,
          patient_uuid: 'patient-test-01',
          channel: 'async_review',
          duration_minutes: 15,
          realtime_ts: new Date().toISOString(),
          source: 'patient_app_telemetry',
          summary: 'Auto telemetry event',
        }),
      })
      expect(passiveLog.status).toBe(403)

      // P-16 rejects missing channel / duration / timestamp
      const incompleteLog = await fetch(`${h.baseUrl}/bff/clinical/care-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: doc.cookie, 'x-ns-csrf': doc.csrf, Connection: 'close' },
        body: JSON.stringify({
          c1_consent_ref: receipt,
          patient_uuid: 'patient-test-01',
          summary: 'Missing billing integrity fields',
        }),
      })
      expect(incompleteLog.status).toBe(400)

      // Valid clinical care log succeeds and persists in store
      const validLog = await fetch(`${h.baseUrl}/bff/clinical/care-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: doc.cookie, 'x-ns-csrf': doc.csrf, Connection: 'close' },
        body: JSON.stringify({
          c1_consent_ref: receipt,
          patient_uuid: 'patient-test-01',
          note_type: 'dietary_review',
          channel: 'video',
          duration_minutes: 25,
          realtime_ts: new Date().toISOString(),
          summary: 'Verified hypertension care consultation',
        }),
      })
      expect(validLog.status).toBe(201)
      expect((await h.store.listCareLogs('patient-test-01')).items.length).toBe(1)

      // Persisted revocation JTI surfaces on /bff/edge/keys
      await h.store.addRevokedJti('jti-persisted-w4-01', {
        subjectRef: 'patient-test-01',
        reason: 'C1',
      })
      const keysRes = await fetch(`${h.baseUrl}/bff/edge/keys`, { headers: { Connection: 'close' } })
      expect(keysRes.status).toBe(200)
      const keysBody = await keysRes.json()
      expect(keysBody.revoked_jtis).toContain('jti-persisted-w4-01')

      // DSR persists in store
      const dsrRes = await fetch(`${h.baseUrl}/bff/consent/dsr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: pat.cookie, 'x-ns-csrf': pat.csrf, Connection: 'close' },
        body: JSON.stringify({ request_type: 'erasure' }),
      })
      expect(dsrRes.status).toBe(201)
      expect((await h.store.listDsrRequestsBySubject('patient-test-01')).length).toBe(1)
    } finally {
      await h.close()
    }
  })

  it('enforces RB-09 key partition isolation, 2-of-3 quorum ceremony & DD-4 break-glass limits + read-only P-18', async () => {
    // Reject colliding retail/payer master keys at construction
    expect(() => new HsmSigner({ masterRetailKey: 'same', masterPayerKey: 'same' })).toThrow(/KEY_PARTITION_COLLISION/)

    const h = await startWave4Harness()
    try {
      const platOp = await h.login('platOp')
      const cust1 = await h.login('custodian1')
      const cust2 = await h.login('custodian2')
      const secLead = await h.login('secLead')

      // Open key ceremony & reject <2 distinct custodian seats
      const openCeremony = await fetch(`${h.baseUrl}/bff/admin/key-ceremonies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: platOp.cookie, 'x-ns-csrf': platOp.csrf, Connection: 'close' },
        body: JSON.stringify({ partition: 'K_ret', epoch: '2026-W50', next_kid: 'dpt-ret-2026-50' }),
      })
      expect(openCeremony.status).toBe(201)
      const openBody = await openCeremony.json()
      const ceremonyId = openBody.ceremony.ceremony_id

      const approve1 = await fetch(`${h.baseUrl}/bff/admin/key-ceremonies/${ceremonyId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cust1.cookie, 'x-ns-csrf': cust1.csrf, Connection: 'close' },
        body: JSON.stringify({ seat: 'platform_security' }),
      })
      expect(approve1.status).toBe(200)

      const tooEarly = await fetch(`${h.baseUrl}/bff/admin/key-ceremonies/${ceremonyId}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: platOp.cookie, 'x-ns-csrf': platOp.csrf, Connection: 'close' },
        body: JSON.stringify({}),
      })
      expect(tooEarly.status).toBe(403)

      // 2nd distinct custodian & seat meets quorum and rotates partition
      const approve2 = await fetch(`${h.baseUrl}/bff/admin/key-ceremonies/${ceremonyId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cust2.cookie, 'x-ns-csrf': cust2.csrf, Connection: 'close' },
        body: JSON.stringify({ seat: 'hospital_dpo' }),
      })
      expect(approve2.status).toBe(200)

      const rotated = await fetch(`${h.baseUrl}/bff/admin/key-ceremonies/${ceremonyId}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: platOp.cookie, 'x-ns-csrf': platOp.csrf, Connection: 'close' },
        body: JSON.stringify({}),
      })
      expect(rotated.status).toBe(200)
      const rotBody = await rotated.json()
      expect(rotBody.rotated.kid).toBe('dpt-ret-2026-50')

      // Break-glass DD-4: TTL > 4h (14400s) rejected
      const tooLongBg = await fetch(`${h.baseUrl}/bff/admin/break-glass/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: secLead.cookie, 'x-ns-csrf': secLead.csrf, Connection: 'close' },
        body: JSON.stringify({
          reason: 'Emergency acute inpatient handoff',
          ttl_seconds: 18000,
          scope: 'zone1_read',
          patient_ref: 'patient-test-01',
        }),
      })
      expect(tooLongBg.status).toBe(400)

      // Valid break-glass request emits DPO/Compliance alert
      const bgReq = await fetch(`${h.baseUrl}/bff/admin/break-glass/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: secLead.cookie, 'x-ns-csrf': secLead.csrf, Connection: 'close' },
        body: JSON.stringify({
          reason: 'Emergency acute inpatient handoff',
          ttl_seconds: 3600,
          scope: 'zone1_read',
          patient_ref: 'patient-test-01',
        }),
      })
      expect(bgReq.status).toBe(201)
      const bgBody = await bgReq.json()
      const grantId = bgBody.grant.grant_id

      // Requester cannot self-approve
      const selfApprove = await fetch(`${h.baseUrl}/bff/admin/break-glass/${grantId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: secLead.cookie, 'x-ns-csrf': secLead.csrf, Connection: 'close' },
        body: JSON.stringify({}),
      })
      expect(selfApprove.status).toBe(403)

      // Distinct second approver activates <=4h read-only grant
      const approveBg = await fetch(`${h.baseUrl}/bff/admin/break-glass/${grantId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: platOp.cookie, 'x-ns-csrf': platOp.csrf, Connection: 'close' },
        body: JSON.stringify({}),
      })
      expect(approveBg.status).toBe(200)
      expect((await approveBg.json()).grant.status).toBe('active')

      // Direct P-18 enforcer check: active break-glass hydrates opaInput.break_glass and blocks clinical writes fail-closed
      const capturedBreakGlass: any[] = []
      const enforce = createEnforcer({
        opa: {
          async decide(inp: any) {
            capturedBreakGlass.push(inp.break_glass)
            if (
              inp.break_glass &&
              ['create', 'update', 'sign', 'approve', 'write'].includes(inp.action)
            ) {
              return {
                allow: false,
                rule: 'P18_BREAK_GLASS_READ_ONLY',
                reason: 'break-glass grants are read-only',
                policy_ver: 'v1',
                obligations: ['AUDIT_DECISION'],
              }
            }
            return {
              allow: true,
              rule: 'allow',
              reason: 'policy_allow',
              policy_ver: 'v1',
              obligations: [],
            }
          },
        },
        store: h.store,
        enforceGroups: { CLINICAL: 'enforce', V1_LEGACY: 'enforce' },
        grants: { activeFor: (id: string) => h.store.getActiveBreakGlassForActor(id) },
      })
      const readAllowed = await enforce({
        actor: {
          user_id: 'sec-w4-01',
          app_role: 'role:security_privacy_lead',
          tenant_id: TENANT_ID,
          org_kind: 'platform',
          lic_ok: true,
          acr: '2',
          amr: ['pwd', 'otp'],
          sid: 'sid-sec',
        },
        resource: 'clinical_summary',
        action: 'read',
        path: '/bff/clinical/summary',
        tenantId: TENANT_ID,
        patientRef: 'patient-test-01',
      })
      expect(readAllowed.allow).toBe(true)
      expect(capturedBreakGlass[0]?.grant_id).toBe(grantId)

      let deniedErr: any = null
      try {
        await enforce({
          actor: {
            user_id: 'sec-w4-01',
            app_role: 'role:security_privacy_lead',
            tenant_id: TENANT_ID,
            org_kind: 'platform',
            lic_ok: true,
            acr: '2',
            amr: ['pwd', 'otp'],
            sid: 'sid-sec',
          },
          resource: 'clinical_profile',
          action: 'sign',
          path: '/bff/clinical/profile/compile',
          tenantId: TENANT_ID,
          patientRef: 'patient-test-01',
        })
      } catch (err) {
        deniedErr = err
      }
      expect(deniedErr?.decision?.rule).toBe('P18_BREAK_GLASS_READ_ONLY')

      // Post-event review (DD-4 <= 24h)
      const revBg = await fetch(`${h.baseUrl}/bff/admin/break-glass/${grantId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: secLead.cookie, 'x-ns-csrf': secLead.csrf, Connection: 'close' },
        body: JSON.stringify({ outcome: 'justified_emergency_access' }),
      })
      expect(revBg.status).toBe(200)
      expect((await revBg.json()).grant.status).toBe('reviewed')
    } finally {
      await h.close()
    }
  })
})
