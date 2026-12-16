/**
 * src/ui/src/app/__tests__/smoke-zero-trust.test.ts
 *
 * Wave 0 / A7 Objective Smoke Suite (S2-S10; S1 verified by Docker build + check-dist).
 * Must stay green after EVERY task across Waves 1-5 to guarantee zero product regression.
 */

import { describe, it, expect, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { comparableItem, testDevice } from './support/edge'
import type { AddressInfo } from 'node:net'
import { JSDOM } from 'jsdom'
import { computeGradeFromProduct, interpretProduct } from '../lib/db'
import { verifyProfileToken } from '../../../../shared/profile-token'
import { deriveShopperId, HsmSigner } from '../../../../../services/api/src/crypto/hsm-signer.mjs'
import { Zone2TokenExchangeService } from '../../../../../services/api/src/exchange/token-service.mjs'
import { compileClinicalProfile } from '../../../../../services/api/src/cia/profile-compiler.mjs'
import { ConsentRegisterService } from '../../../../../services/api/src/consent-register.mjs'
import { TelemetryGatewayService } from '../../../../../services/api/src/telemetry-gateway.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { verifyCadAuditLedger } from '../../../../../services/api/src/audit/verifier.mjs'
import { buildEnclaveT5RetailReport } from '../../../../../services/api/src/analytics/enclave-reports.mjs'
import { recommendSwaps } from '../../../../../services/api/src/analytics/recommender.mjs'
import { computeCapabilitiesForSubject } from '../../../../../services/api/src/bff/capabilities.mjs'
import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { generateUlid } from '../../../../../services/api/src/ulid.mjs'

if (typeof (globalThis as any).NutriSharedUI === 'undefined') {
  ;(globalThis as any).NutriSharedUI = {
    parsePrice: (text: string) => {
      const m = String(text || '').match(/\d+(?:,\d{3})*(?:\.\d+)?/)
      return m ? parseFloat(m[0].replace(/,/g, '')) : 0
    },
    generateIdFromName: (name: string) =>
      `synth_${String(name || '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 24)}`,
    escapeHTML: (s: string) => String(s ?? ''),
    injectBadge: () => {},
    fetchWithRetry: async () => ({ ok: false }),
    firstNonEmpty: async (fns: Array<() => Promise<any[]>>) => {
      for (const fn of fns) {
        const res = await fn()
        if (res && res.length > 0) return res
      }
      return []
    },
  }
}

await import('../../../../extension/adapters/carrefour.js')
await import('../../../../extension/adapters/naivas.js')

const { CarrefourAdapter, NaivasAdapter } = globalThis as any

describe('NUT-04 Objective Smoke Suite (S2-S10)', () => {
  it('S2: scores reference products 100% offline with zero network calls', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Offline grading must never issue network calls')
    })
    try {
      const oatCereal = {
        Identity: { ProductID: 'smoke-oat-01', ProductName: 'Wholegrain Rolled Oats' },
        Classification: { NutritionCategory: 'Cereals & Grains' },
        Validation: { ReviewState: 'VERIFIED' },
        NutritionInformation: {
          Basis: 'per_100',
          EnergyKcal: 365,
          SugarsG: 1.2,
          SaturatedFatG: 1.1,
          SodiumMG: 8,
          FibreG: 9.5,
          ProteinG: 12.0,
        },
      }
      const soda = {
        Identity: { ProductID: 'smoke-soda-01', ProductName: 'Cola Drink 500ml' },
        Classification: { NutritionCategory: 'Beverages' },
        Validation: { ReviewState: 'VERIFIED' },
        NutritionInformation: {
          Basis: 'per_100',
          EnergyKcal: 42,
          SugarsG: 10.6,
          SaturatedFatG: 0,
          SodiumMG: 12,
          FibreG: 0,
          ProteinG: 0,
        },
      }
      const oatInterp = interpretProduct(oatCereal)
      const oatGrade = oatInterp.grade_computed_fsa_nps ?? computeGradeFromProduct(oatCereal).grade
      const sodaInterp = interpretProduct(soda)
      const sodaGrade = sodaInterp.grade_computed_fsa_nps ?? computeGradeFromProduct(soda).grade

      expect(['A', 'B']).toContain(oatGrade)
      expect(['D', 'E']).toContain(sodaGrade)
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('S3: Naivas and Carrefour adapters detect candidate product elements on fixture containers', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
      <div id="carrefour-root">
        <div class="product-card" data-testid="product-card">
          <a href="/mafken/en/p/smoke-carrefour-sku-01">Smoke Yogurt 500g</a>
          <span data-testid="price">KES 140</span>
        </div>
      </div>
      <div id="naivas-root">
        <div class="product-item">
          <h3 class="line-clamp-2"><a href="/smoke-naivas-sku-01.html">Smoke Maize Meal 2kg</a></h3>
          <span class="price">KES 210</span>
        </div>
      </div>
    </body></html>`)
    const prevDoc = (globalThis as any).document
    ;(globalThis as any).document = dom.window.document
    try {
      const carrefourContainer = dom.window.document.getElementById('carrefour-root')!
      const naivasContainer = dom.window.document.getElementById('naivas-root')!

      expect(CarrefourAdapter.getRetailerCode()).toBe('CARREFOUR')
      expect(NaivasAdapter.getRetailerCode()).toBe('NAIVAS')
      expect(CarrefourAdapter.candidatesIn(carrefourContainer).length).toBeGreaterThanOrEqual(1)
      expect(NaivasAdapter.candidatesIn(naivasContainer).length).toBeGreaterThanOrEqual(1)
    } finally {
      if (prevDoc === undefined) {
        delete (globalThis as any).document
      } else {
        ;(globalThis as any).document = prevDoc
      }
    }
  })

  it('S4: clinician compiles profile -> Zone 2 issues DPT -> offline extension verifies without condition leakage', async () => {
    const store = new TelemetryStore()
    const signer = new HsmSigner({ kid: 'ks-smoke-01' })
    const consentService = new ConsentRegisterService(store)
    const exchange = new Zone2TokenExchangeService({ signer, consentService, store })
    const patientUuid = randomUUID()
    const tenantId = randomUUID()

    await consentService.registerConsent({
      consent_ref: 'cr_smoke_c1',
      patient_ref: patientUuid, tenant_id: tenantId,
      purpose: 'C1',
      notice_hash: 'notice-smoke-hash',
    })

    const compiled = await compileClinicalProfile({
      patientUuid,
      previousVersion: 0,
      canonicalClinical: { conditions: [{ code: 'I10', active: true }] },
      clinicianConstraints: [
        {
          nutrient: 'sodium_mg',
          basis: 'per_day',
          max: 1500,
          mode: 'hard',
          weight: 1.0,
          rule: 'GL1-HTN-01',
        },
      ],
      authoredBy: { practitioner_id: 'clinician-test-01', timestamp: new Date().toISOString() },
      signer,
    })

    const deviceJkt = testDevice().jkt
    const issued = await exchange.issueDietaryProfileToken({
      patientUuid, tenantId,
      retailerId: 'naivas',
      semanticProjection: compiled.semanticProjection,
      c1ConsentRef: 'cr_smoke_c1',
      deviceJkt,
    })

    const rawClaims = JSON.stringify(issued.claims)
    expect(rawClaims).not.toMatch(/hypertension|diabetes|renal|I10|E11|patient_uuid/i)
    expect(issued.claims.c2).toBeNull()

    const keyEntry = signer.keys.get('ks-smoke-01')
    expect(keyEntry?.publicJwk).toBeDefined()
    const verified = await verifyProfileToken(issued.token, {
      publicKey: keyEntry.publicJwk,
      expectedIssuer: exchange.issuer,
      expectedAudience: 'ext:naivas',
      deviceJkt,
    })
    expect(verified.valid, `${verified.code}: ${verified.error}`).toBe(true)
    expect(verified.claims?.sub).toBe(issued.shopper_id)
    expect(verified.claims?.profile_ver).toBe(compiled.clinicalProfile.version)
  })

  it('S5: synthetic CAD actor isolation separates capabilities and admin endpoints', async () => {
    const patientCaps = computeCapabilitiesForSubject({ app_role: 'role:patient' })
    const commercialCaps = computeCapabilitiesForSubject({ app_role: 'role:retailer_enclave_consumer' })
    expect(patientCaps.caps).not.toContain('staff.manage')
    expect(commercialCaps.caps).not.toContain('patients.targets.write')

    const store = new TelemetryStore()
    const { server } = createApiApp({
      store,
      codeExchanger: async () => ({ access_token: 'tok-patient', refresh_token: 'ref' }),
      jwtVerifier: async () => ({
        sub: 'patient-test-01',
        email: 'patient1@example.test',
        tenant_id: 'tenant-test-01',
        org_kind: 'hospital',
        app_role: 'role:patient',
        lic_ok: false,
        acr: '1',
        amr: ['pwd'],
        sid: 'sid-patient-smoke',
      }),
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`
    try {
      const login = await fetch(`${baseUrl}/v1/auth/pkce-callback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({
          code: 'ok',
          code_verifier: 'ver',
          redirect_uri: 'http://localhost/cb',
        }),
      })
      expect(login.status).toBe(200)
      const cookie = (login.headers.get('set-cookie') || '').split(';')[0]
      const staffAttempt = await fetch(`${baseUrl}/v1/staff`, {
        headers: { Cookie: cookie, Connection: 'close' },
      })
      expect(staffAttempt.status).toBe(403)
    } finally {
      server.closeAllConnections?.()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('S6 & S7: consent grant/revoke and telemetry gateway C2 enforcement', async () => {
    const store = new TelemetryStore()
    const consentService = new ConsentRegisterService(store)
    const gateway = new TelemetryGatewayService(store, consentService)

    await consentService.registerConsent({
      consent_ref: 'cr_smoke_c1_s6',
      patient_ref: 'patient-test-01',
      purpose: 'C1',
      notice_hash: 'h1',
    })
    await consentService.registerConsent({
      consent_ref: 'cr_smoke_c2_s6',
      patient_ref: 'patient-test-01',
      purpose: 'C2',
      notice_hash: 'h2',
    })

    const shopperId = deriveShopperId(Buffer.alloc(32, 7), 'patient-test-01', 'naivas', 'e90-230')
    const device = testDevice(shopperId, 'cr_smoke_c2_s6')
    const validEvent = device.event({ retailer: 'naivas' })
    const okRes = await gateway.handleBatch({ events: [validEvent] })
    expect(okRes.status).toBe(200)
    expect(okRes.body.results[0].status).toBe('accepted')

    await consentService.revokeConsent('cr_smoke_c2_s6', new Date().toISOString())
    const rejRes = await gateway.handleBatch({
      events: [device.event({ retailer: 'naivas' })],
    })
    expect(rejRes.body.results[0].status).toBe('rejected')
    expect(rejRes.body.results[0].code).toBe('CONSENT')
    expect(await consentService.hasActiveConsent('cr_smoke_c1_s6', 'C1')).toBe(true)
  })

  it('S8: audit ledger verifies untampered chain and detects hash mutation (T-10)', () => {
    const store = new TelemetryStore()
    store.appendCadAudit('tenant-test-01', {
      hash_version: 1,
      actor_id: 'clinician-test-01',
      actor_role: 'writing_clinician',
      action: 'CREATE_TARGET',
      resource_type: 'patient_targets',
      reason: 'Smoke baseline entry',
    })
    store.appendCadAudit('tenant-test-01', {
      actor_id: 'clinician-test-01',
      actor_role: 'writing_clinician',
      action: 'READ_DIGEST',
      resource_type: 'hospital_digests',
      reason: 'Clinical follow-up',
      purpose: 'care',
      policy_ver: 'nutriscore-rbac@2026-12-09',
      policy_rule: 'allow_clinician_digest_read',
      policy_decision: 'allow',
    })

    const rows = store.listCadAudit('tenant-test-01')
    expect(verifyCadAuditLedger(rows).status).toBe('verified')

    const tampered = rows.map((r: any) => ({ ...r }))
    tampered[0].reason = 'tampered-reason'
    expect(verifyCadAuditLedger(tampered).status).toBe('failed')
  })

  it('S9: T5 retail report succeeds only with k >= 20 and >= 10 orders per cell', () => {
    const okReport = buildEnclaveT5RetailReport({
      retailerId: 'naivas',
      window: '2026Q4',
      categoryStats: [
        {
          category: 'grains',
          shopper_count: 20,
          order_count: 10,
          impression_count: 100,
          swap_acceptance_rate: 0.25,
          bhi_mean: 78,
        },
      ],
      noiseSeed: 0.5,
    })
    expect(okReport.cohort_size_k).toBe(20)
    expect(okReport.total_orders).toBe(10)

    expect(() =>
      buildEnclaveT5RetailReport({
        retailerId: 'naivas',
        window: '2026Q4',
        categoryStats: [
          {
            category: 'grains',
            shopper_count: 19,
            order_count: 10,
            impression_count: 100,
            swap_acceptance_rate: 0.25,
            bhi_mean: 78,
          },
        ],
        noiseSeed: 0.5,
      }),
    ).toThrow(/SMALL_CELL_SUPPRESSED/)
  })

  it('S10: swap recommender excludes unverified/rejected sponsored items before ranking (I1/I3)', () => {
    const origin = { sku_id: 'orig-1', price_minor: 200, fsa_points: 18 }
    const candidates = [
      {
        sku_id: 'unsafe-sponsored',
        title: 'Sponsored Unverified Item',
        price_minor: 180,
        in_stock: true,
        review_state: 'UNVERIFIED',
        fsa_points: 0,
        sponsored: true,
        allergens: [],
      },
      {
        sku_id: 'rejected-sponsored',
        title: 'Sponsored Rejected Item',
        price_minor: 180,
        in_stock: true,
        review_state: 'REJECTED',
        fsa_points: 0,
        sponsored: true,
        allergens: [],
      },
      {
        sku_id: 'safe-verified',
        title: 'Verified Healthy Swap',
        price_minor: 210,
        in_stock: true,
        review_state: 'VERIFIED',
        fsa_points: 4,
        sponsored: false,
        allergens: [],
      },
    ]

    const swaps = recommendSwaps({ originItem: { ...comparableItem(), ...origin },
      budgetMinor: 210, candidates: candidates.map((c) => ({ ...comparableItem(), ...c })) })
    expect(swaps).toHaveLength(1)
    expect(swaps[0].sku_id).toBe('safe-verified')
    expect(randomUUID()).toBeTruthy()
  })
})
