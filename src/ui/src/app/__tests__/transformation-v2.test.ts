// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { computeGradeFromProduct, canonicalise, evaluateItem, interpretProduct } from '../lib/db/grading'
import { retentionCutoff, getTimeframe } from '../lib/timeframes'
import { ConsentRegisterService } from '../../../../../services/api/src/consent-register.mjs'
import { compileClinicalProfile } from '../../../../../services/api/src/cia/profile-compiler.mjs'
import { Zone2TokenExchangeService } from '../../../../../services/api/src/exchange/token-service.mjs'
import { eventProof } from '../../../../../services/api/src/exchange/event-proof.mjs'
import { computeWeeklyAdherence } from '../../../../../services/api/src/scoring/adherence-engine.mjs'
import { compareBasketLine, recommendSwaps } from '../../../../../services/api/src/analytics/recommender.mjs'
import { validateEvidence } from '../../../../../scripts/evidence.mjs'
import { qualifyCapacity, pilotScorecard, shadowEvaluation } from '../../../../../services/api/src/analytics/qualification.mjs'
import { evaluateDailyDqGates, verifyGate0Streak } from '../../../../../services/api/src/pipelines/dq-gates.mjs'
import { orderLine } from '../../../../../services/api/src/pipelines/order-import.mjs'
import { verifiedDocument } from '../../../../../scripts/signed-input.mjs'
import { verifyLaunch } from '../../../../../scripts/launch-checks.mjs'

const label = { Basis: 'per_100', EnergyKJ: 1200, SugarsG: 4, SaturatedFatG: 0, SodiumMG: 150 }
const record = (Nutrition: object) => ({
  Nutrition, Validation: { ReviewState: 'VERIFIED' },
  Classification: { NutritionCategory: 'Cereals & Grains' },
})
const now = Date.parse('2028-03-01T00:00:00Z')
const iso = (delta: number) => new Date(now + delta).toISOString()
const scope = { subjectRef: randomUUID(), tenantId: randomUUID() }
const consent = (mask: number) => new ConsentRegisterService({
  async getConsent(ref: string) {
    const [purpose, payer] = ref.split('.')
    return { purpose, patient_ref: scope.subjectRef, tenant_id: scope.tenantId,
      recipients: payer ? [payer] : [], granted_at: iso(-10000), expires_at: iso(10000),
      state: (mask & (1 << (Number(purpose.slice(1)) - 1))) ? 'active' : 'revoked' }
  },
})

describe('Evidence and scoring boundaries', () => {
  it('preserves zero but never grades a missing core field or ambiguous basis', () => {
    expect(computeGradeFromProduct(record(label)).status).toBe('computed')
    let falseSafe = 0
    const keys = Object.keys(label)
    for (let i = 0; i < 10000; i++) {
      const nutrition: Record<string, unknown> = { ...label, EnergyKJ: i % 3000 }
      nutrition[keys[i % keys.length]] = [null, undefined, ' ', 'per_serving'][Math.floor(i / keys.length) % 4]
      if (computeGradeFromProduct(record(nutrition)).grade !== 'UNKNOWN') falseSafe++
    }
    expect(falseSafe).toBe(0)
    expect(computeGradeFromProduct(record({ ...label, SaltG: 9 })).grade).toBe('UNKNOWN')
    expect(computeGradeFromProduct({ ...record(label), display_only: true }).grade).toBe('UNKNOWN')
  })

  it('rejects 10,000 labels with incompatible unit wrappers on all grade paths', () => {
    const invalid = [
      { SodiumMG: { ValueG: 1 } }, { SugarsG: { ValueMG: 1 } },
      { EnergyKJ: { ValueKcal: 1 } }, { SaturatedFatG: { value: 1, unit: 'mg' } },
      { SodiumMG: { ValueMG: 1, ValueG: 2 } },
    ]
    for (let i = 0; i < 10000; i++) {
      const row = record({ ...label, EnergyKJ: 100 + Math.floor(i / invalid.length), ...invalid[i % invalid.length] })
      if (computeGradeFromProduct(row).grade !== 'UNKNOWN' || evaluateItem(row).grade !== null ||
          interpretProduct(row).canDisplayGrade) throw new Error('Unsafe unit case ' + i)
    }
    expect(canonicalise(record({ ...label, SodiumMG: { ValueMG: 12 } })).sodiumMg).toBe(12)
    expect(computeGradeFromProduct({ ...record({ ...label, Basis: 'per_100ml' }),
      Packaging: { PackSizeUnit: 'g' } }).grade).toBe('UNKNOWN')
  })

  it('keeps category letter transitions consistent across evaluation and display', () => {
    const solids = [[-1, 'A'], [0, 'B'], [2, 'B'], [3, 'C'], [10, 'C'], [11, 'D'], [18, 'D'], [19, 'E']] as const
    const drinks = [[1, 'B'], [2, 'C'], [5, 'C'], [6, 'D'], [9, 'D'], [10, 'E']] as const
    for (const code of ['GENERAL_FOOD', 'CHEESE', 'RED_MEAT', 'ADDED_FAT', 'BEVERAGE']) {
      for (const [score, grade] of code === 'BEVERAGE' ? drinks : solids) {
        const row = { ...record({ ...label, EnergyKJ: 0, SugarsG: 0, FatG: 1,
          SodiumMG: Math.max(0, score) * 80, FibreG: score < 0 ? 1 : 0 }),
          Classification: { FSACategoryCode: code } }
        expect(computeGradeFromProduct(row)).toMatchObject({ score, grade })
        expect(evaluateItem(row)).toMatchObject({ score, grade })
        expect(interpretProduct(row).canDisplayGrade).toBe(true)
      }
    }
    const water = { ...record({ ...label, EnergyKJ: 0, SugarsG: 0 }), Classification: { NutritionCategory: 'Water' } }
    expect(computeGradeFromProduct(water).grade).toBe('A')
    expect(computeGradeFromProduct({ ...water, Nutrition: label }).grade).toBe('UNKNOWN')
  })

  it('caps history in elapsed milliseconds across leap and month boundaries', () => {
    for (const date of ['2028-03-31T01:00:00Z', '2027-08-31T23:55:00Z']) {
      const at = Date.parse(date)
      expect(retentionCutoff(new Date(at))).toBe(at - 90 * 86400000)
      expect(getTimeframe('3months', at).start).toBe(at - 90 * 86400000)
    }
  })

  it('requires density for volume and preserves the total label amount', () => {
    const p = { nutrition: label, unit: 'ml', amount: 200, category: 'Cereals & Grains', review_state: 'VERIFIED' }
    const line = { sku: 'item', qty: 1, unit_minor: 50 }
    const engine = { canonicalise, computeGradeFromProduct }
    expect(orderLine(line, p, engine).matched).toBe(false)
    for (const change of [{ unit: 'oz' }, { amount: 0 }, { amount: -1 }, { amount: '25' },
      { nutrition: { ...label, Basis: 'per_100g' } }]) {
      expect(orderLine(line, { ...p, density_g_ml: 1, ...change }, engine).matched).toBe(false)
    }
    const item = orderLine(line, { ...p, density_g_ml: 0.8 }, engine)
    expect(item).toMatchObject({ matched: true, pack_mass_g: 160, nutrients_per_100g: { sodium_mg: 187.5 } })
    expect(() => orderLine({ ...line, unit_minor: 0 }, p, engine)).toThrow()
    expect(computeWeeklyAdherence({ items: [{ ...item, price_minor: null }],
      constraints: [{ nutrient: 'sodium_mg', weight: 1, max: 100 }] }).adherence_score_raw).toBeNull()
  })

  it('requires populated, consecutive quality windows', () => {
    expect(evaluateDailyDqGates().all_passed).toBe(false)
    const days = Array.from({ length: 14 }, (_, i) => ({ run_date: iso(i * 86400000), all_passed: true }))
    expect(verifyGate0Streak(days).gate0_passed).toBe(true)
    expect(verifyGate0Streak(days.slice(1)).gate0_passed).toBe(false)
  })
})

describe('Purpose, device and recipient isolation', () => {
  it('checks all 16 consent combinations, named payers, tenants and expiry', async () => {
    for (let mask = 0; mask < 16; mask++) {
      const service = consent(mask)
      for (let bit = 0; bit < 4; bit++) {
        const purpose = 'C' + (bit + 1)
        const ref = purpose === 'C3' ? 'C3.first' : purpose
        const options = purpose === 'C3' ? { ...scope, recipientRef: 'first' } : scope
        expect(await service.hasActiveConsent(ref, purpose, now, options)).toBe(Boolean(mask & (1 << bit)))
        expect(await service.hasActiveConsent(ref, purpose, now + 10000, options)).toBe(false)
        expect(await service.hasActiveConsent(ref, purpose, now, { ...options, tenantId: randomUUID() })).toBe(false)
      }
      expect(await service.hasActiveConsent('C3.first', 'C3', now, { ...scope, recipientRef: 'second' })).toBe(false)
      expect(await service.hasActiveConsent('C3.first', 'C3', now, scope)).toBe(false)
      expect(await service.hasActiveConsent('C3.second', 'C3', now, { ...scope, recipientRef: 'second' })).toBe(Boolean(mask & 4))
    }
  })

  it('checks C3 anniversary and recipient integrity again on stored receipts', async () => {
    const granted_at = '2028-02-29T10:00:00Z'
    const expires_at = '2029-02-28T10:00:00Z'
    const options = { ...scope, recipientRef: 'first' }
    const check = (patch: object) => new ConsentRegisterService({ async getConsent() {
      return { purpose: 'C3', state: 'active', granted_at, expires_at, patient_ref: scope.subjectRef,
        tenant_id: scope.tenantId, recipients: ['first'], ...patch }
    } }).hasActiveConsent('test', 'C3', now, options)
    expect(await check({})).toBe(true)
    for (const patch of [{ expires_at: null }, { expires_at: '2029-02-28T10:00:00.001Z' },
      { state: null }, { recipients: ['first', 'second'] }, { recipient_ref: 'second' }]) {
      expect(await check(patch)).toBe(false)
    }
  })

  it('keeps care independent of telemetry and separates the device aliases', async () => {
    const signer = { masterRetailKey: randomBytes(32), kid: randomUUID(),
      signJwt: async (value: unknown) => JSON.stringify(value) }
    const { semanticProjection } = await compileClinicalProfile({
      patientUuid: scope.subjectRef, signer, now: new Date(now),
      clinicianConstraints: [{ nutrient: 'sodium_mg', weight: 1, max: 1234 }],
      approvedBounds: { sodium_mg_per_100g_max: 123.4 },
      authoredBy: { practitioner_id: randomUUID(), timestamp: iso(0) },
    })
    const svc = new Zone2TokenExchangeService({ signer, consentService: consent(1) })
    const args = { tenantId: scope.tenantId, patientUuid: scope.subjectRef, c1ConsentRef: 'C1',
      semanticProjection, nowSeconds: now / 1000, retailerId: 'naivas', deviceJkt: randomBytes(32).toString('base64url') }
    const a = (await svc.issueDietaryProfileToken(args)).claims
    const b = (await svc.issueDietaryProfileToken({ ...args, surface: 'android',
      deviceJkt: randomBytes(32).toString('base64url') })).claims
    expect(a.lease_until - a.iat).toBe(300)
    expect(a.exp - a.iat).toBe(900)
    expect(a.c2).toBeNull()
    expect(a.bounds).toEqual({ sodium_mg_per_100g_max: 123.4 })
    expect(a.sub).not.toBe(b.sub)
    expect(b.aud).toBe('android:naivas')
    expect(JSON.stringify(a)).not.toContain(scope.subjectRef)
    await expect(svc.issueDietaryProfileToken({ ...args, c2ConsentRef: 'C2' })).rejects.toThrow()
    await expect(svc.issueDietaryProfileToken({ ...args, deviceJkt: null })).rejects.toThrow()
  })

  it('rejects a changed event or additional fields after signing', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const body = { cart_episode_id: randomUUID(), client_seq: 1, consent_ref: randomUUID(),
      event_id: randomUUID(), jti: randomUUID(), occurred_at: iso(0), payload: { action: 'snapshot', lines: [] },
      profile_ver: 1, public_x: publicKey.export({ format: 'jwk' }).x, retailer: 'naivas',
      schema: 'nutriscore.telemetry/2.0', shopper_ref: randomUUID(), type: 'cart_snapshot',
      versions: { catalogue: 'v2', ext: 'v2', scoring: 'v5' } }
    const sig = sign(null, Buffer.from(JSON.stringify(body)), privateKey).toString('base64url')
    expect(eventProof({ ...body, sig })).toBeTruthy()
    expect(eventProof({ ...body, sig, client_seq: 2 })).toBeNull()
    expect(eventProof({ ...body, sig, extra: true })).toBeNull()
  })
})

describe('Pilot and release controls', () => {
  it('ranks only eligible options with no sponsor influence', () => {
    const originItem = { sku_id: 'base', price_minor: 100, pack_amount: 300, pack_unit: 'g',
      price_observed_at: iso(-1), price_expires_at: iso(1), retailer: 'naivas', currency: 'KES',
      review_state: 'VERIFIED', allergens: [], category: 'grain', fsa_points: 10,
      ingredients_verified: true, match_verified: true, hard_constraints_passed: true, in_stock: true }
    const candidates = [1, 2, 3].map((n) => ({ ...originItem, sku_id: String(n), fsa_points: n }))
    const opts = { originItem, now, budgetMinor: 110 }
    for (const allergens of [[' Wheat '], [null], [' ']]) {
      expect(recommendSwaps({ ...opts, hardExclusions: ['wheat'],
        candidates: [{ ...candidates[0], allergens }] })).toEqual([])
    }
    for (let n = 0; n <= 3; n++) {
      const rows = candidates.slice(0, n)
      const expected = recommendSwaps({ ...opts, candidates: rows })
      expect(expected).toHaveLength(n)
      expect(recommendSwaps({ ...opts, candidates: rows.map((r) => ({ ...r, sponsored: true })) })).toEqual(expected)
    }
    expect(recommendSwaps({ ...opts, candidates: [{ ...candidates[0], ingredients_verified: false },
      { ...candidates[1], price_expires_at: iso(0) }, { ...candidates[2], pack_amount: 50 }] })).toEqual([])
  })

  it('binds a pack comparison to its receipt, store, density limits and expiry', () => {
    const base = { sku_id: 'a', title: 'Base', retailer: 'naivas', price_minor: 150,
      pack_amount: 250, pack_unit: 'g', currency: 'KES', category: 'grain', in_stock: true,
      price_observed_at: iso(-100), price_expires_at: iso(100), ingredients_verified: true,
      match_verified: true, review_state: 'VERIFIED', allergens: [], grade: 'C', fsa_points: 12 }
    const next = { ...base, sku_id: 'b', title: 'Second', grade: 'A', fsa_points: 0,
      nutrients: { sodium_mg: 120 }, price_minor: 130 }
    const lease = { aud: 'ext:naivas', lease_until: now / 1000 + 5, bounds: { sodium_mg_per_100g_max: 120 } }
    const item = { retailer: 'NAIVAS', retailerProductId: 'a', unitPriceMinor: 150, name: 'Base' }
    expect(compareBasketLine(item, [base, next], lease, now)).toMatchObject({ savingMinor: 20, until: now + 100 })
    for (const change of [{ nutrients: {} }, { nutrients: { sodium_mg: 121 } }, { pack_amount: 100 },
      { retailer: 'quickmart' }, { allergens: ['wheat'] }, { price_expires_at: iso(0) }]) {
      expect(compareBasketLine(item, [base, { ...next, ...change }], lease, now)).toBeNull()
    }
    expect(compareBasketLine(item, [base, next], { ...lease, aud: 'ext:carrefour' }, now)).toBeNull()
    expect(compareBasketLine(item, [base, next].map(p => ({ ...p, pack_unit: 'ml' })), lease, now)).toBeNull()
  })

  it('requires two distinct signers for a statement and binds the exact tenant and amount', () => {
    const first = generateKeyPairSync('ed25519')
    const second = generateKeyPairSync('ed25519')
    const pem = (key: typeof first) => key.publicKey.export({ type: 'spki', format: 'pem' })
    const env = { NUT_IMPORT_TENANT: scope.tenantId, NUT_FINANCE_PUBLIC_KEY: pem(first),
      NUT_COUNTERSIGN_PUBLIC_KEY: pem(second) }
    const document = JSON.stringify({ schema: 'Statement/2', tenant_id: scope.tenantId,
      issued_at: iso(-100), expires_at: iso(100), entry_id: randomUUID(), release_id: randomUUID(),
      recipient: randomUUID(), currency: 'KES', amount_minor: 1234 })
    const signed = (key: typeof first) => sign(null, Buffer.from(document), key.privateKey).toString('base64url')
    const envelope = { document, signature: signed(first), countersignature: signed(second) }
    expect(validateEvidence(envelope, env, now).value.amount_minor).toBe(1234)
    expect(() => validateEvidence(envelope, { ...env, NUT_COUNTERSIGN_PUBLIC_KEY: pem(first) }, now)).toThrow('SEPARATE_KEYS')
    expect(() => validateEvidence(envelope, { ...env, NUT_IMPORT_TENANT: randomUUID() }, now)).toThrow('TENANT')
    expect(() => validateEvidence({ ...envelope, document: document + ' ' }, env, now)).toThrow('SIGNATURE')
    expect(() => validateEvidence(envelope, env, now + 100)).toThrow('INVALID_DOCUMENT')
  })

  it('keeps missing evidence, empty denominators, and out-of-cell plans on hold', () => {
    const load = { sites: 1, shoppers: 100, patients: 10, eventsPerDay: 100, peakPerSecond: 50, listings: 2500 }
    expect(qualifyCapacity(load)).toMatchObject({ tier: 'A', ready: false })
    expect(qualifyCapacity({ ...load, sites: 2 }).tier).toBe('B')
    expect(qualifyCapacity({ ...load, sites: 151 })).toMatchObject({ tier: 'D', ready: false })
    expect(pilotScorecard({ enrolled: 0 })).toMatchObject({ day90: false, retention: null })
    expect(shadowEvaluation({})).toMatchObject({ status: 'hold', serving: false })
    expect(() => verifyLaunch({ registry: { dpia: {} } })).toThrow('DPIA_NOT_CLEARED')
  })

  it('keeps pilot performance separate from complete evaluator evidence and revenue', () => {
    const metrics = { invited: 100, installs: 40, enrolled: 40, weekly: 20, graded: 80, listings: 100,
      offers: 50, accepted: 10, retained: 24, atTarget: 10, evaluable: 20, adjudicated: 100,
      falseBlocks: 1, minutes: 400, patientMonths: 40, holdoutOrders: 10, orderValue: 95,
      holdoutValue: 100, marginDelta: 0, safetyEvents: 0, privacyIncidents: 0, overdue: 0,
      withdrawalsAudited: true, protocol: 'test', signoff: 'test', launchVerified: true,
      priorityCoverage: 0.8, quote: 'declined', costMinor: 1200,
      subgroups: [{ enrolled: 20, retained: 10 }, { enrolled: 20, retained: 14 }] }
    const score = pilotScorecard(metrics)
    expect(score).toMatchObject({ entry: true, day30: true, day60: true, day90: true, reviewReady: true,
      attrition: 0.4, denominators: { holdoutOrders: 10, enrolled: 40 }, revenueRecognized: false })
    expect(score.retentionGap).toBeCloseTo(0.2)
    for (const change of [{ subgroups: metrics.subgroups.slice(1) }, { costMinor: null }, { quote: '' }]) {
      expect(pilotScorecard({ ...metrics, ...change })).toMatchObject({ day90: true, reviewReady: false })
    }
    for (const change of [{ holdoutOrders: 0 }, { privacyIncidents: 1 }, { retained: 41 }, { installs: 32.5 }]) {
      expect(pilotScorecard({ ...metrics, ...change }).day90).toBe(false)
    }
  })

  it('holds tier B for failed restoration, throughput, reconciliation or reversible cutover', () => {
    const plan = { sites: 2, shoppers: 100, patients: 10, eventsPerDay: 100, peakPerSecond: 50, listings: 2500 }
    const window = { requests: 1, errorRate: 0.005, p95Ratio: 1.2, lagSeconds: 30 }
    const evidence = { sustainedPerSecond: 100, rtoMinutes: 60, rpoMinutes: 5, lostWithdrawals: 0,
      lostAudit: 0, mismatches: 0, reconciledRows: 100, singleWriter: true, reverseReplay: true,
      failover: true, windows: [window, window] }
    expect(qualifyCapacity(plan, evidence)).toMatchObject({ ready: true, tier: 'B' })
    for (const change of [{ sustainedPerSecond: 99 }, { rtoMinutes: 61 }, { rpoMinutes: 6 },
      { lostWithdrawals: 1 }, { lostAudit: 1 }, { mismatches: 1 }, { windows: [window] },
      { singleWriter: false }, { reverseReplay: false }, { failover: false }]) {
      expect(qualifyCapacity(plan, { ...evidence, ...change }).ready).toBe(false)
    }
  })

  it('separates forecast and segment review, keeping both offline under drift or harm', () => {
    const model = { predictions: Array.from({ length: 500 }, (_, i) => ({
      prob: i % 2, outcome: i % 2, baseline: 0.5 })), reference: [0.5, 0.5], observed: [0.5, 0.5],
      shadowWeeks: 8, predictors: 25, siteHoldout: true, temporalHoldout: true, calibrationSlope: 0.8,
      maxEce: 0.1, unresolvedHarm: 0, unknownFeatures: 0, selectionBiasReviewed: true,
      subgroupLoss: { retailer: 0.05, household: 0.01, budget: 0 }, silhouette: 0.25,
      jaccard: 0.75, smallestGroup: 50 }
    expect(shadowEvaluation(model)).toMatchObject({ status: 'review', segmentReview: true, serving: false })
    expect(shadowEvaluation({ ...model, calibrationSlope: 1.21 })).toMatchObject({ status: 'hold', segmentReview: true })
    expect(shadowEvaluation({ ...model, smallestGroup: 49 })).toMatchObject({ status: 'review', segmentReview: false })
    for (const change of [{ unknownFeatures: 1 }, { subgroupLoss: {} }, { unresolvedHarm: 1 },
      { observed: [0.9, 0.1] }, { temporalHoldout: false }, { siteHoldout: false },
      { subgroupLoss: { ...model.subgroupLoss, household: 0.051 } }]) {
      expect(shadowEvaluation({ ...model, ...change })).toMatchObject({ status: 'hold', segmentReview: false, serving: false })
    }
  })

  it('binds signed documents to schema, bytes and expiry', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const key = publicKey.export({ type: 'spki', format: 'pem' })
    const document = JSON.stringify({ schema: 'VerifiedOrders/2', issued_at: iso(-1), expires_at: iso(1) })
    const signature = sign(null, Buffer.from(document), privateKey).toString('base64url')
    const env = { document, signature }
    expect(verifiedDocument(env, key, 'VerifiedOrders/2', now)).toEqual(JSON.parse(document))
    expect(() => verifiedDocument(env, key, 'VerifiedOrders/2', now + 1)).toThrow()
    expect(() => verifiedDocument({ ...env, document: document + ' ' }, key, 'VerifiedOrders/2', now)).toThrow()
  })
})
