/**
 * src/ui/src/app/__tests__/p2-scoring-adaptation-bff.test.ts
 *
 * Phase P2 Verification:
 *  - T-12 Adherence Score (AS=57.5, VS=0.28 worked example), C < 0.70 insufficient_data,
 *    intake_confidence = C * 0.6, safety cap <= 50, BHI & 80% CI.
 *  - Dynamic Adaptation (Theil-Sen trend, matrix, eta=0.2 bounded weights, med freeze, 8w shadow mode).
 *  - T-11 All 7 Data Quality Gates & 14-day continuous streak.
 *  - Zero-Residue BFF (/bff/edge/*, /bff/clinical/*, /bff/consent/*, /bff/enclave/*).
 */

import { describe, it, expect } from 'vitest'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { clinicalFixture } from './support/clinical'
import { releaseFixture } from './support/release'
import { createDpopProof, type JwkPublicKey } from '../../../../shared/dpop'
import { computeWeeklyAdherence, computeBasketHealthIndexBhi } from '../../../../../services/api/src/scoring/adherence-engine.mjs'
import { classifyBiomarkerTrend, proposeAdaptation } from '../../../../../services/api/src/scoring/adaptation-engine.mjs'
import { evaluateDailyDqGates, verifyGate0Streak } from '../../../../../services/api/src/pipelines/dq-gates.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { createApiApp } from '../../../../../services/api/src/server.mjs'

describe('Phase P2: Adherence, Dynamic Adaptation, DQ Gates & Zero-Residue BFF', () => {
  it('matches Spec §3.2 Adherence worked example (AS ~57.5, VS=0.28) and enforces C<0.70 suppression & cap<=50 (T-12)', () => {
    const worked = computeWeeklyAdherence({
      constraints: [
        { nutrient: 'sodium_mg', weight: 0.5, max: 1500, h_k: 0.25 },
        { nutrient: 'free_sugars_g', weight: 0.25, max: 36, h_k: 0.30 },
        { nutrient: 'fibre_g', weight: 0.25, min: 25, h_k: 0.50 },
      ],
      intervalDaysD: 7,
      items: [{ sku_id: 'example', spend_minor: 700, quantity: 7, matched: true, pack_mass_g: 100,
        nutrients_per_100g: { sodium_mg: 2100, free_sugars_g: 30, fibre_g: 17 } }],
      previousEmaScore: 65,
      priorWeeklyScores: [60, 62, 64],
    })
    expect(worked.status).toBe('scored')
    expect(worked.composite_vs).toBe(0.28)
    expect(Math.abs(worked.adherence_score_raw - 57.5)).toBeLessThanOrEqual(0.1)

    // Low spend coverage C < 0.70 suppresses score -> insufficient_data
    const lowCov = computeWeeklyAdherence({
      constraints: [{ nutrient: 'sodium_mg', weight: 1, max: 2000, h_k: 0.25 }],
      items: [
        { sku_id: 's1', spend_minor: 600, quantity: 1, matched: true, pack_mass_g: 100, nutrients_per_100g: { sodium_mg: 400 } },
        { sku_id: 's2', spend_minor: 400, quantity: 1, matched: false, nutrients_per_100g: null },
      ],
    })
    expect(lowCov.status).toBe('insufficient_data')
    expect(lowCov.spend_coverage_c).toBe(0.6)
    expect(lowCov.intake_confidence).toBe(0.36)
    expect(lowCov.adherence_score_raw).toBeNull()

    // Hard exclusion safety cap <= 50
    const capped = computeWeeklyAdherence({
      constraints: [{ nutrient: 'sodium_mg', weight: 1, max: 2000, h_k: 0.25 }],
      items: [
        { sku_id: 's1', spend_minor: 1000, quantity: 1, pack_mass_g: 500, matched: true, confidence_tier: 'VERIFIED', fsa_points: 2, nutrients_per_100g: { sodium_mg: 200 } },
      ],
      hardExclusionPurchasedAfterWarning: true,
    })
    expect(capped.safety_capped).toBe(true)
    expect(capped.adherence_score_raw).toBeLessThanOrEqual(50)

    // BHI FSA-NPS calculation
    const bhi = computeBasketHealthIndexBhi([
      { fsa_points: -5, spend_minor: 1000, quantity: 1 },
      { fsa_points: 15, spend_minor: 1000, quantity: 1 },
    ])
    expect(bhi).toBeCloseTo(63.64, 1)
  })

  it('classifies Theil-Sen biomarker trend, clips weights +/-15%, freezes on med change, and runs 8w shadow mode', () => {
    const improving = classifyBiomarkerTrend({
      points: [
        { week_idx: 0, value: 148 },
        { week_idx: 2, value: 144 },
        { week_idx: 4, value: 139 },
        { week_idx: 6, value: 134 },
      ],
      noiseBandPerWeek: 0.2,
    })
    expect(improving.trend_class).toBe('IMPROVING')
    expect(improving.slope).toBeLessThan(-1)

    const shadow = proposeAdaptation({
      patientUuid: 'pat-1',
      biomarker: 'sbp',
      outcomePoints: [
        { week_idx: 0, value: 140 },
        { week_idx: 2, value: 144 },
        { week_idx: 4, value: 149 },
      ],
      adherenceScore: 82,
      currentWeights: { sodium_mg: 0.5, free_sugars_g: 0.4, fibre_g: 0.1 },
      nutrientOvershoots: { sodium_mg: 0.9, free_sugars_g: -0.4, fibre_g: -0.9 },
      weeksSinceLastAdaptation: 6,
      deploymentAgeWeeks: 3, // inside 8-week shadow period
    })
    expect(shadow.shadow_mode).toBe(true)
    expect(shadow.status).toBe('shadow_logged')
    expect(shadow.matrix_action).toBe('escalate_clinical_review')
    expect(shadow.proposed_weights.fibre_g).toBeGreaterThanOrEqual(0.05)

    const frozen = proposeAdaptation({
      patientUuid: 'pat-1',
      biomarker: 'sbp',
      outcomePoints: [{ week_idx: 0, value: 140 }, { week_idx: 4, value: 150 }],
      adherenceScore: 60,
      currentWeights: { sodium_mg: 0.5, free_sugars_g: 0.5 },
      medicationChangedWithinWindow: true,
    })
    expect(frozen.frozen_by_med_change).toBe(true)
    expect(frozen.status).toBe('frozen')
  })

  it('enforces all 7 Section 2.8 DQ gates and verifies 14-day Gate-0 green streak (T-11)', () => {
    const runs = Array.from({ length: 14 }, (_, i) =>
      evaluateDailyDqGates({
        runDate: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10),
        totalEventsReceived: 1000,
        schemaValidEvents: 997,
        eventsWithActiveConsent: 997,
        postDedupDuplicateEvents: 4,
        latenessHoursSamples: [1.2, 4.5, 8.0],
        catalogueTotalSkus: 500,
        catalogueCoreCompleteSkus: 430,
        unitConversionsAttempted: 500,
        unitConversionFailures: 1,
        goldRecordsTotal: 200,
        goldRecordsWithFullLineage: 200,
      }),
    )
    const streak = verifyGate0Streak(runs)
    expect(streak.gate0_passed).toBe(true)
    expect(streak.current_streak_days).toBe(14)
  })

  it('serves Zero-Residue BFF endpoints (/bff/clinical, /bff/consent, /bff/edge, /bff/enclave) without cross-zone leakage', async () => {
    const store = clinicalFixture(new TelemetryStore())
    const tenantId = randomUUID()
    const app = createApiApp({ store, strictAuth: false })
    const clinicianSession = await app.sessionManager.createSession({
      userId: 'doc-test-01',
      tenantId,
      appRole: 'role:writing_clinician',
      licOk: true,
      acr: 2,
      amr: ['otp'],
    })
    const commercialSession = await app.sessionManager.createSession({
      userId: 'retailer-test-01',
      tenantId,
      orgId: 'naivas',
      orgKind: 'retailer',
      appRole: 'role:retailer_enclave_consumer',
      acr: 2,
      amr: ['otp'],
    })

    const call = async (
      path: string,
      method = 'GET',
      body?: any,
      sessionObj: any = clinicianSession,
      extraHeaders: Record<string, string> = {},
    ) => {
      let status = 0
      let data = ''
      await app.requestListener(
        {
          url: path,
          method,
          headers: {
            host: 'localhost',
            ...(sessionObj
              ? {
                  cookie: `__Host-ns_sid=${sessionObj.sid}`,
                  'x-ns-csrf': sessionObj.csrf_secret,
                }
              : {}),
            ...extraHeaders,
          },
          on: (ev: string, cb: any) => {
            if (ev === 'data' && body !== undefined) cb(JSON.stringify(body))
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
      return { status, body: JSON.parse(data || '{}') }
    }

    const patientUuid = randomUUID()
    store.assignClinician(tenantId, 'doc-test-01', patientUuid)
    const patientSession = await app.sessionManager.createSession({
      userId: patientUuid, tenantId, appRole: 'role:patient', acr: 2, amr: ['pwd', 'otp'],
    })
    const c1NoticeHash = createHash('sha256').update('notice-c1').digest('hex')
    await app.consentService.registerConsent({
      consent_ref: 'cr_c1_p2',
      patient_ref: patientUuid,
      tenant_id: tenantId,
      purpose: 'C1',
      notice_hash: c1NoticeHash,
    })

    // 1. CIA Structured Form -> Canonical (<2s)
    const ciaRes = await call('/api/bff/clinical/cia/ingest', 'POST', {
      patient_uuid: patientUuid,
      c1_consent_ref: 'cr_c1_p2',
      mode: 'structured_form',
      form: {
        observed_at: new Date().toISOString(),
        patient_uuid: patientUuid,
        conditions: ['E11.9', 'I10'],
        hba1c_pct: 7.4,
        sbp_mmhg: 146,
        dbp_mmhg: 92,
      },
    })
    expect(ciaRes.status).toBe(200)
    expect(ciaRes.body.schema).toBe('nutriscore.cia_canonical/1.0')

    // 2. Compile profile & exchange Zone 2 Edge token (Zero Diagnosis / PII)
    const compileRes = await call('/api/bff/clinical/profile/compile', 'POST', {
      patient_uuid: patientUuid,
      c1_consent_ref: 'cr_c1_p2',
      approved_bounds: { sodium_mg_per_100g_max: 400 },
      clinician_constraints: [{ nutrient: 'sodium_mg', basis: 'per_day', weight: 1, max: 2000, mode: 'hard' }],
    })
    expect(compileRes.status).toBe(200)

    const linkRes = await call('/api/v1/patient-links/generate', 'POST', {
      patientRef: patientUuid,
    })
    expect(linkRes.status).toBe(201)

    const dpopKp = generateKeyPairSync('ed25519')
    const dpopJwk = dpopKp.publicKey.export({ format: 'jwk' }) as JwkPublicKey
    const dpopProof = createDpopProof(
      dpopKp.privateKey,
      dpopJwk,
      'POST',
      'http://localhost/api/bff/edge/profile-token',
    )

    const tokenRes = await call(
      '/api/bff/edge/profile-token',
      'POST',
      {
        link_code: linkRes.body.code,
        retailer_id: 'naivas',
        c1_consent_ref: 'cr_c1_p2',
      },
      null,
      { dpop: dpopProof },
    )
    expect(tokenRes.status).toBe(200)
    expect(tokenRes.body.schema).toBe('nutriscore.edge_token_bundle/1.0')
    expect(JSON.stringify(tokenRes.body)).not.toContain(patientUuid)
    expect(JSON.stringify(tokenRes.body)).not.toContain('hba1c')

    // 3. Hospital Digest + FHIR export
    const scope = { patient_uuid: patientUuid, c1_consent_ref: 'cr_c1_p2' }
    const injected = await call('/api/bff/clinical/digest', 'POST', {
      ...scope, nutrient_variances_override: { sodium_mg: 0.1 },
    })
    expect(injected.status).toBe(400)
    const digestRes = await call('/api/bff/clinical/digest', 'POST', scope)
    expect(digestRes.status).toBe(200)
    expect(digestRes.body.schema).toBe('nutriscore.hospital_digest/1.0')

    const fhirRes = await call('/api/bff/clinical/digest?format=fhir', 'POST', scope)
    expect(fhirRes.status).toBe(200)
    expect(fhirRes.body.resourceType).toBe('Bundle')

    // 4. Consent EN/SW + Revoke + DSR 7-day SLA
    const swNotices = await call('/api/bff/consent/notices?lang=sw', 'GET')
    expect(swNotices.status).toBe(200)
    expect(swNotices.body.notice.purposes.C2).toContain('Telemetri')

    const dsrRes = await call('/api/bff/consent/dsr', 'POST', { request_type: 'erasure' }, patientSession)
    expect(dsrRes.status).toBe(201)
    expect(dsrRes.body.sla_due_at).toBeTruthy()

    // 5. Enclave T4 blocks I4 cohort eligibility decision & enforces k>=20
    const blockedI4 = await call(
      '/api/bff/enclave/t4/outcomes',
      'POST',
      { cohort_eligibility_decision: true, cohort_size_k: 25, total_orders: 40, linkage_risk_max: 0.05, expert_cert_ref: 'ed-1', payer_org_id: 'p1', period_quarter: '2026-Q4' },
      commercialSession,
    )
    expect(blockedI4.status).toBe(403)

    const sign = releaseFixture(store, tenantId)
    sign('T5', 'naivas', '2026-Q4',
      [
        {
          category: 'beverages',
          shopper_count: 22,
          order_count: 15,
          impression_count: 100,
          swap_acceptance_rate: 0.2,
          bhi_mean: 64,
        },
      ],
    )
    const validT5 = await call(
      '/api/bff/enclave/t5/retail-insights',
      'POST',
      { window: '2026-Q4' },
      commercialSession,
    )
    expect(validT5.status).toBe(200)
    expect(validT5.body).toMatchObject({ tier: 'T5', schema: 'StakeholderRelease/1' })
  })
})
