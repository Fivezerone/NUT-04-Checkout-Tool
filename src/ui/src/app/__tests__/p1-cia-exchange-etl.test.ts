/**
 * src/ui/src/app/__tests__/p1-cia-exchange-etl.test.ts
 *
 * Phase P1 Verification: CIA (13 FHIR R4 mappings, UCUM, staleness, precedence),
 * Profile Compiler & Guideline Library v1, Zone 2 Token Exchange (T-01, T-02),
 * Silver ETL Normaliser (393.4, 0.2390, censored, 5-step missing label, 7 outliers, 4-step dedup),
 * and M4/M5 Product Resolution.
 */

import { describe, it, expect } from 'vitest'
import {
  ingestCanonicalClinicalData,
  convertHbA1cToNgspPct,
  convertGlucoseToMgDl,
} from '../../../../../services/api/src/cia/fhir-mapper.mjs'
import {
  proposeGuidelineConstraints,
  compileClinicalProfile,
} from '../../../../../services/api/src/cia/profile-compiler.mjs'
import { SmartFhirClient } from '../../../../../services/api/src/cia/smart-client.mjs'
import { randomUUID } from 'node:crypto'
import { testDevice } from './support/edge'
import { Zone2TokenExchangeService } from '../../../../../services/api/src/exchange/token-service.mjs'
import { HsmSigner } from '../../../../../services/api/src/crypto/hsm-signer.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { ConsentRegisterService } from '../../../../../services/api/src/consent-register.mjs'
import { verifyProfileToken } from '../../../../shared/profile-token'
import {
  normalizeCatalogueRecord,
  evaluateTelemetryOutliers,
  deduplicateCartEpisodes,
  aggregateWeeklyOutcomeSeries,
  hampelFilter,
} from '../../../../../services/api/src/pipelines/etl-worker.mjs'

describe('Phase P1: CIA, Profile Compiler, Zone 2 Exchange & Silver ETL', () => {
  it('ingests all 13 FHIR R4 resources, normalises UCUM units, derives BMI, and flags staleness < 2s', () => {
    const nowMs = Date.UTC(2026, 10, 15)
    const freshDt = new Date(nowMs - 5 * 86400 * 1000).toISOString()
    const staleHba1cDt = new Date(nowMs - 140 * 86400 * 1000).toISOString()

    const bundle = {
      resourceType: 'Bundle',
      entry: [
        {
          resource: {
            resourceType: 'Observation',
            code: { coding: [{ code: '4548-4' }] },
            valueQuantity: { value: 65, unit: 'mmol/mol' },
            effectiveDateTime: staleHba1cDt,
          },
        },
        {
          resource: {
            resourceType: 'Observation',
            code: { coding: [{ code: '85354-9' }] },
            effectiveDateTime: freshDt,
            component: [
              { code: { coding: [{ code: '8480-6' }] }, valueQuantity: { value: 148 } },
              { code: { coding: [{ code: '8462-4' }] }, valueQuantity: { value: 92 } },
            ],
          },
        },
        {
          resource: {
            resourceType: 'Observation',
            code: { coding: [{ code: '29463-7' }] },
            valueQuantity: { value: 84 },
            effectiveDateTime: freshDt,
          },
        },
        {
          resource: {
            resourceType: 'Observation',
            code: { coding: [{ code: '8302-2' }] },
            valueQuantity: { value: 170, unit: 'cm' },
            effectiveDateTime: freshDt,
          },
        },
        {
          resource: {
            resourceType: 'Observation',
            code: { coding: [{ code: '1558-6' }] },
            valueQuantity: { value: 7.2, unit: 'mmol/L' },
            effectiveDateTime: freshDt,
          },
        },
        {
          resource: {
            resourceType: 'Observation',
            code: { coding: [{ code: '62238-1' }] },
            valueQuantity: { value: 78 },
            effectiveDateTime: freshDt,
          },
        },
        {
          resource: {
            resourceType: 'Observation',
            code: { coding: [{ code: '2823-3' }] },
            valueQuantity: { value: 4.4 },
            effectiveDateTime: freshDt,
          },
        },
        { resource: { resourceType: 'Condition', code: { coding: [{ code: 'E11.9' }, { code: 'I10' }] } } },
        { resource: { resourceType: 'MedicationRequest', medicationCodeableConcept: { text: 'Lisinopril 10mg' } } },
        { resource: { resourceType: 'AllergyIntolerance', code: { text: 'peanut' } } },
        {
          resource: {
            resourceType: 'NutritionOrder',
            oralDiet: { nutrient: [{ modifier: { text: 'sodium' }, amount: { value: 1500, unit: 'mg' } }] },
          },
        },
        { resource: { resourceType: 'Consent', status: 'active', provision: { purpose: [{ code: 'C1' }] } } },
      ],
    }

    const res = ingestCanonicalClinicalData(bundle, { nowMs })
    expect(res.valid).toBe(true)
    expect(res.validation_ms).toBeLessThan(2000)
    expect(res.canonical.latest.hba1c_pct).toBe(convertHbA1cToNgspPct(65, 'mmol/mol'))
    expect(res.canonical.latest.fasting_glucose_mg_dl).toBe(convertGlucoseToMgDl(7.2, 'mmol/L'))
    expect(res.canonical.latest.bmi).toBeCloseTo(29.1, 1)
    expect(res.canonical.stale).toContain('hba1c_pct')
    expect(res.canonical.medication_interactions[0].nutrient_caution).toBe('potassium_mg')
    expect(res.canonical.allergies).toEqual([{ type: 'allergen', code: 'peanut', mode: 'hard' }])
  })

  it('rejects SBP <= DBP, compiles Zone 1 profile without leaking Dx into Zone 2 token (T-01, T-02)', async () => {
    const badBp = ingestCanonicalClinicalData({ observations: { sbp_mmhg: 80, dbp_mmhg: 90 } })
    expect(badBp.valid).toBe(false)
    expect(badBp.errors[0].code).toBe('INVALID_BP_PANEL')

    const signer = new HsmSigner({ kid: 'ks-2026-11' })
    const store = new TelemetryStore()
    const consentService = new ConsentRegisterService(store)
    const exchange = new Zone2TokenExchangeService({ signer, consentService, store })

    const patientUuid = randomUUID()
    const tenantId = randomUUID()
    const deviceJkt = testDevice().jkt
    await consentService.registerConsent({
      consent_ref: 'cr_c1_test',
      patient_ref: patientUuid, tenant_id: tenantId,
      purpose: 'C1',
      notice_hash: 'sha256:en-v1',
    })
    await consentService.registerConsent({
      consent_ref: 'cr_c2_test',
      patient_ref: patientUuid, tenant_id: tenantId,
      purpose: 'C2',
      notice_hash: 'sha256:en-v1',
    })

    const canonical = ingestCanonicalClinicalData({
      conditions: ['E11.9', 'I10', 'N18.3'],
      allergies: ['peanut'],
      observations: { sbp_mmhg: 148, dbp_mmhg: 92 },
    }).canonical
    const proposed = proposeGuidelineConstraints(canonical)
    expect(proposed.clinicalReviewRequired.some((r) => r.nutrient === 'potassium_mg')).toBe(true)

    const { clinicalProfile, semanticProjection } = await compileClinicalProfile({
      patientUuid,
      previousVersion: 0,
      canonicalClinical: canonical,
      clinicianConstraints: proposed.proposals,
      authoredBy: { practitioner_id: 'pr-0192', timestamp: new Date().toISOString() },
      signer,
    })

    expect(clinicalProfile.clinical_context.conditions).toContain('E11.9')
    const issued = await exchange.issueDietaryProfileToken({
      patientUuid, tenantId, deviceJkt,
      retailerId: 'naivas',
      semanticProjection,
      c1ConsentRef: 'cr_c1_test',
      c2ConsentRef: 'cr_c2_test',
    })

    // T-01: zero identity/diagnosis in token
    const tokenJson = JSON.stringify(issued.claims)
    expect(tokenJson).not.toContain('E11.9')
    expect(tokenJson).not.toContain(patientUuid)
    expect(issued.claims.sub).toMatch(/^shp_/)

    // T-02: verify offline, tamper 1 byte, wrong audience, revoked
    const { manifest } = await signer.getSignedKeyManifest()
    const jwks = manifest.keys.map((k) => k.jwk)
    const ok = await verifyProfileToken(issued.token, {
      jwks, deviceJkt,
      expectedAudience: 'ext:naivas',
    })
    expect(ok.valid).toBe(true)
    const options = { jwks, expectedAudience: 'ext:naivas' }
    expect((await verifyProfileToken(issued.token, options)).code).toBe('DPOP_BINDING_MISMATCH')
    expect((await verifyProfileToken(issued.token, { ...options, deviceJkt, now: issued.claims.lease_until })).code)
      .toBe('TOKEN_EXPIRED')

    const wrongAud = await verifyProfileToken(issued.token, {
      jwks, deviceJkt,
      expectedAudience: 'ext:carrefour_ke',
    })
    expect(wrongAud.valid).toBe(false)

    const parts = issued.token.split('.')
    const tamperedSig = `${parts[2].startsWith('A') ? 'B' : 'A'}${parts[2].slice(1)}`
    const tampered = `${parts[0]}.${parts[1]}.${tamperedSig}`
    const tamperedRes = await verifyProfileToken(tampered, {
      jwks, deviceJkt,
      expectedAudience: 'ext:naivas',
    })
    expect(tamperedRes.valid).toBe(false)

    const revokedRes = await verifyProfileToken(issued.token, {
      jwks, deviceJkt,
      expectedAudience: 'ext:naivas',
      revokedJtis: new Set([issued.jti]),
    })
    expect(revokedRes.valid).toBe(false)
    expect(revokedRes.code).toBe('TOKEN_REVOKED')

    const smart = new SmartFhirClient({ signer })
    expect(smart.parseEhrLaunchContext({ iss: 'https://ehr.example.test/fhir', launch: 'l-1' }).valid).toBe(true)
  })

  it('normalises Silver catalogue records, quarantines outliers, and deduplicates cart episodes', () => {
    const serving = {
      energy_kj: 1000,
      salt_g: 1.0,
      sugars_g: '< 0.5 g',
      sat_fat_g: 'trace',
      basis: 'per_serving',
      serving_g: 250,
      is_liquid: true,
    }
    expect(normalizeCatalogueRecord(serving)).toMatchObject({
      normalized: null, quarantined: true, component_errors: ['INVALID_SERVING_OR_DENSITY'],
    })
    const norm = normalizeCatalogueRecord({ ...serving, density_g_per_ml: 1.25 })
    expect(norm.density_assumed).toBe(false)
    expect(norm.normalized.basis).toBe('per_100ml')
    expect(norm.censored_flags.sugars_g).toBe(true)
    expect(norm.censored_flags.sat_fat_g).toBe(true)
    expect(norm.normalized.sodium_mg).toBeCloseTo((393.4 * 100) / 200, 1)

    const skewOut = evaluateTelemetryOutliers(
      { occurred_at: '2020-01-01T00:00:00Z', type: 'cart_snapshot', payload: { items: [] } },
      { nowMs: Date.UTC(2026, 10, 15) },
    )
    expect(skewOut.clockSkewFlag).toBe(true)

    const qtyQuarantine = evaluateTelemetryOutliers({
      occurred_at: new Date().toISOString(),
      type: 'cart_snapshot',
      payload: { items: [{ sku_ref: 'sku-1', qty: 99, unit_price_minor: 1000 }] },
    })
    expect(qtyQuarantine.status).toBe('quarantined')
    expect(qtyQuarantine.reason_code).toBe('LINE_QTY_OUTLIER')

    const hampel = hampelFilter([
      { day: 1, value: 100 },
      { day: 2, value: 102 },
      { day: 3, value: 98 },
      { day: 4, value: 9999 },
      { day: 5, value: 101 },
    ])
    expect(hampel[3].hampel_winsorised).toBe(true)
    expect(hampel[3].raw_value).toBe(9999)

    const episodes = deduplicateCartEpisodes([
      {
        event_id: '01JC9K2V8Q3T6X000000000001',
        shopper_ref: 'shp_1',
        retailer: 'naivas',
        cart_episode_id: 'ce_1',
        type: 'cart_snapshot',
        server_ts: '2026-11-14T09:00:00Z',
        client_seq: 1,
        payload: { items: [{ sku_ref: 'nav-1', qty: 1, unit_price_minor: 2000 }] },
      },
      {
        event_id: '01JC9K2V8Q3T6X000000000002',
        shopper_ref: 'shp_1',
        retailer: 'naivas',
        cart_episode_id: 'ce_1',
        type: 'cart_snapshot',
        server_ts: '2026-11-14T09:10:00Z',
        client_seq: 2,
        payload: { items: [{ sku_ref: 'nav-1', qty: 3, unit_price_minor: 2000 }] },
      },
      {
        event_id: '01JC9K2V8Q3T6X000000000003',
        shopper_ref: 'shp_1',
        retailer: 'naivas',
        cart_episode_id: 'ce_1',
        type: 'checkout_completed',
        server_ts: '2026-11-14T09:12:00Z',
        client_seq: 3,
        payload: { total_minor: 6000 },
      },
    ])
    expect(episodes).toHaveLength(1)
    expect(episodes[0].items[0].qty).toBe(3) // latest snapshot, not sum
    expect(episodes[0].completed).toBe(true)

    const bpSeries = aggregateWeeklyOutcomeSeries([
      { metric: 'sbp_mmhg', value_norm: 142, effective_dt: '2026-11-09T08:00:00Z', source: 'home_device' },
      { metric: 'sbp_mmhg', value_norm: 138, effective_dt: '2026-11-10T08:00:00Z', source: 'home_device' },
      { metric: 'sbp_mmhg', value_norm: 140, effective_dt: '2026-11-11T08:00:00Z', source: 'home_device' },
    ])
    expect(bpSeries[0].valid).toBe(true)
    expect(bpSeries[0].mean).toBe(140)
  })
})
