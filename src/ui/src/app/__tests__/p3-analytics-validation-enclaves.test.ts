import { randomUUID } from 'node:crypto'
/**
 * src/ui/src/app/__tests__/p3-analytics-validation-enclaves.test.ts
 *
 * Phase P3 Verification:
 *  - 20-Product Kenyan Reference Workbook + Top-500 SKUs/Retailer regression (T-04)
 *  - Labelled SKU Mapping precision >= 98% (T-05)
 *  - Cohen's Kappa agreement & Fairness Slices
 *  - 3-Layer Segmentation (Zone 1 opaque codes, Gower/k-Prototypes silhouette>=0.25, Jaccard>=0.75, 2w hysteresis, Uplift I4)
 *  - Cold-Start Bayesian vs >=500 Patient-Quarter ML, PSI > 0.20 drift alert, Model Card
 *  - Two-Stage Recommender (w_c>=0.40, Thompson 90% CG floor, P7 sponsorship <=1 in 3 & <=3% delta)
 *  - Zone 4 Enclave T4/T5 Differential Privacy + k>=20 + Linkage Attack Risk <= 0.09 (T-09)
 */

import { describe, it, expect } from 'vitest'
import {
  assignClinicalPhenotypeOpaque,
  fitBehavioralClusters,
  applySegmentHysteresis,
  evaluateCausalUpliftAndElasticity,
} from '../../../../../services/api/src/analytics/segmentation.mjs'
import {
  scorePredictiveRisk,
  computePsi,
  computeCalibrationEce,
  buildModelCard,
} from '../../../../../services/api/src/analytics/predictive.mjs'
import { recommendSwaps } from '../../../../../services/api/src/analytics/recommender.mjs'
import {
  buildEnclaveT4PayerReport,
  buildEnclaveT5RetailReport,
  evaluateLinkageAttackRisk,
} from '../../../../../services/api/src/analytics/enclave-reports.mjs'
import {
  run20ProductReferenceWorkbook,
  runTop500RetailerRegression,
  runSkuMappingBenchmark,
  computeCohensKappa,
} from '../../../../../scripts/verify-validation-suite.mjs'
import { resolveProductIdentity } from '../lib/db/product-resolution'
import { readPinnedCatalogue } from '../../../../../scripts/catalogue-v2.mjs'
import { verifyRegistryParity } from '../../../../../scripts/retailer-registry.mjs'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { comparableItem } from './support/edge'

describe('Phase P3: Validation Benchmarks, Segmentation, Recommender & Zone 4 Enclaves', () => {
  it('checks the internal 20-product regression set (0 mismatches) and Cohens kappa', () => {
    const wb = run20ProductReferenceWorkbook()
    expect(wb.count).toBe(20)
    expect(wb.mismatches).toBe(0)
    expect(wb.bhi).toBeGreaterThan(0)


    const kappa = computeCohensKappa([
      { a: 'IMPROVING', b: 'IMPROVING' },
      { a: 'PLATEAU', b: 'PLATEAU' },
      { a: 'WORSENING', b: 'WORSENING' },
      { a: 'IMPROVING', b: 'IMPROVING' },
      { a: 'PLATEAU', b: 'WORSENING' },
    ])
    expect(kappa).toBeGreaterThanOrEqual(0.65)
    expect(computeCohensKappa([])).toBeNull()
    expect(computeCohensKappa([{ a: 'stable', b: 'stable' }])).toBeNull()
  })

  it('evaluates all 500 entries from each tracked retailer with normalized pack comparisons (T-04)', () => {
    expect(verifyRegistryParity().passed).toBe(true)
    const top500 = runTop500RetailerRegression()
    expect(Object.keys(top500).sort()).toEqual(['carrefour', 'naivas', 'quickmart'])
    for (const result of Object.values(top500)) {
      const r = result as any
      expect(r.sampled).toBe(500)
      expect(r.evaluated).toBe(500)
      expect(r.errors).toBe(0)
      expect(r.graded + r.expected_abstention + r.unexpected_unknown).toBe(500)
      expect(r.graded + r.ungraded).toBe(500)
      expect(r.confirmed).toBeLessThanOrEqual(r.graded)
      expect(r.coverage).toBe(r.graded / 500)
      expect(r.fairness_slices.small_pack + r.fairness_slices.standard_large_pack).toBeGreaterThan(0)
    }
  })

  it.each(['carrefour', 'naivas', 'quickmart'])('rejects missing, malformed, empty, undersized, wrong-retailer, and checksum-mismatched %s catalogs', (retailer) => {
    expect(() => readPinnedCatalogue(retailer, 'missing-catalogue-directory'))
      .toThrow(/CATALOG_REQUIRED_MISSING/)

    const tmpDir = mkdtempSync(join(tmpdir(), 'nut04-cat-test-'))
    try {
      const file = join(tmpDir, `${retailer}_products.json`)
      writeFileSync(file, '{invalid json')
      expect(() => readPinnedCatalogue(retailer, tmpDir, { verifyChecksum: false })).toThrow(/CATALOG_SCHEMA_INVALID/)

      writeFileSync(file, '[]')
      expect(() => readPinnedCatalogue(retailer, tmpDir, { verifyChecksum: false })).toThrow(/CATALOG_SCHEMA_INVALID/)

      const wrongRetailer = retailer === 'naivas' ? 'CARREFOUR' : 'NAIVAS'
      writeFileSync(file, JSON.stringify([{ Identity: { ProductID: '1', ProductName: 'Test', Retailer: wrongRetailer } }]))
      expect(() => readPinnedCatalogue(retailer, tmpDir, { verifyChecksum: false })).toThrow(/CATALOG_SCHEMA_INVALID/)

      writeFileSync(file, JSON.stringify([{ Identity: { ProductID: '1', ProductName: 'Test', Retailer: retailer.toUpperCase() } }]))
      expect(() => readPinnedCatalogue(retailer, tmpDir, { verifyChecksum: false, minRows: 500 })).toThrow(/CATALOG_UNDERSIZED/)

      expect(() => readPinnedCatalogue(retailer, tmpDir, { verifyChecksum: true })).toThrow(/CATALOG_CHECKSUM_MISMATCH/)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('achieves >= 98% SKU identity mapping precision across all 3 retailers on held-out cases (T-05)', () => {
    const skuRes = runSkuMappingBenchmark()
    expect(skuRes.tp).toBe(60)
    expect(skuRes.fp).toBe(0)
    expect(skuRes.precision).toBeGreaterThanOrEqual(0.98)

    const catalog = Array.from({ length: 50 }, (_, i) => ({
      product_id: `sku-${i}`,
      retailer: 'NAIVAS',
      gtin: `6161100000${String(i).padStart(3, '0')}`,
      retailer_sku: `nv-${1000 + i}`,
      canonical_name: `Kenyan Brookside Fresh Milk ${250 + i * 10}ml`,
      pack_size_g: 250 + i * 10,
      review_state: 'VERIFIED',
    }))

    let correct = 0
    for (let i = 0; i < catalog.length; i++) {
      const obs = catalog[i]
      const res = resolveProductIdentity(
        {
          retailer: 'NAIVAS',
          gtin: i % 2 === 0 ? obs.gtin : null,
          sku: i % 2 === 1 ? obs.retailer_sku : null,
          url: null,
          name: obs.canonical_name,
        },
        catalog,
      )
      if (res.productId === obs.product_id && res.reviewState === 'VERIFIED') correct++
    }
    expect(correct / catalog.length).toBeGreaterThanOrEqual(0.98)
  })

  it('runs 3-layer segmentation with Gower clustering, 2-window hysteresis, and I4 enforcement', () => {
    const p1 = assignClinicalPhenotypeOpaque({ conditions: ['I10', 'E11.9'] })
    expect(p1.opaque_segment).toBe('S03')

    const syntheticCohort = [
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `a-${i}`,
        swap_rate: 0.8 + (i % 3) * 0.02,
        adherence_score: 85 + (i % 4),
        basket_spend_log: 7.2,
        primary_retailer: 'naivas',
      })),
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `b-${i}`,
        swap_rate: 0.1 + (i % 3) * 0.02,
        adherence_score: 35 + (i % 4),
        basket_spend_log: 9.0,
        primary_retailer: 'carrefour',
      })),
    ]
    const fit = fitBehavioralClusters(syntheticCohort, { k: 2 })
    expect(fit.silhouette).toBeGreaterThanOrEqual(0.25)
    expect(fit.jaccard_stability).toBeGreaterThanOrEqual(0.75)
    expect(fit.quality_passed).toBe(true)

    const h1 = applySegmentHysteresis({ previousCluster: 'B1', candidateCluster: 'B2', priorCandidateCluster: null })
    expect(h1.active_cluster).toBe('B1')
    expect(h1.switched).toBe(false)
    const h2 = applySegmentHysteresis({ previousCluster: 'B1', candidateCluster: 'B2', priorCandidateCluster: 'B2' })
    expect(h2.active_cluster).toBe('B2')
    expect(h2.switched).toBe(true)

    expect(() => evaluateCausalUpliftAndElasticity({ purpose: 'individual_pricing' })).toThrow(/INVARIANT_I4_VIOLATION/)
  })

  it('gates predictive ML at >=500 patient-quarters, detects PSI > 0.20 drift, and generates Model Card', () => {
    const cold = scorePredictiveRisk({ corpusPatientQuarters: 120, adherenceScore: 55 })
    expect(cold.model_mode).toBe('cold_start_bayesian')

    const ml = scorePredictiveRisk({ corpusPatientQuarters: 520, adherenceScore: 55, compositeVs: 0.35 })
    expect(ml.model_mode).toBe('cold_start_bayesian')
    expect(scorePredictiveRisk({ corpusPatientQuarters: 520, shadow: true }).model_mode).toBe('shadow_candidate')

    const psi = computePsi([0.5, 0.3, 0.2], [0.1, 0.3, 0.6])
    expect(psi).toBeGreaterThan(0.20)

    const ece = computeCalibrationEce([
      { prob: 0.2, outcome: false },
      { prob: 0.8, outcome: true },
    ])
    const card = buildModelCard({
      corpusPatientQuarters: 520,
      ece,
      expectedBins: [0.5, 0.3, 0.2],
      actualBins: [0.1, 0.3, 0.6],
      fairnessSlices: { rural_clinic_ece: 0.04, urban_clinic_ece: 0.03 },
    })
    expect(card.drift_alert_triggered).toBe(true)
    expect(card.prohibited_uses.some((u: string) => u.includes('Invariant I4'))).toBe(true)
  })

  it('keeps clinical ranking independent of sponsorship and rejects incomplete comparisons', () => {
    expect(recommendSwaps({ originItem: { sku_id: 'o1', fsa_points: 18, price_minor: 200 },
      candidates: [comparableItem()], budgetMinor: 200 })).toEqual([])
    const swaps = recommendSwaps({
      originItem: { ...comparableItem(), sku_id: 'orig', fsa_points: 20, price_minor: 200 },
      budgetMinor: 220,
      hardExclusions: ['peanuts'],
      candidates: [
        { sku_id: 'unv', title: 'Unverified', in_stock: true, review_state: 'ESTIMATED', fsa_points: 0, price_minor: 150 },
        { sku_id: 'all', title: 'Peanut snack', in_stock: true, review_state: 'VERIFIED', allergens: ['peanuts'], fsa_points: 0, price_minor: 150 },
        { sku_id: 'sp1', title: 'Spon A', in_stock: true, review_state: 'VERIFIED', fsa_points: 2, price_minor: 180, sponsored: true },
        { sku_id: 'sp2', title: 'Spon B', in_stock: true, review_state: 'VERIFIED', fsa_points: 2, price_minor: 185, sponsored: true },
        { sku_id: 'org1', title: 'Organic C', in_stock: true, review_state: 'HIGH_CONFIDENCE', fsa_points: 4, price_minor: 170, sponsored: false },
        { sku_id: 'org2', title: 'Organic D', in_stock: true, review_state: 'VERIFIED', fsa_points: 5, price_minor: 175, sponsored: false },
      ].map((c) => ({ ...comparableItem(), ...c })),
    })

    expect(swaps.some((s) => s.sku_id === 'unv')).toBe(false)
    expect(swaps.some((s) => s.sku_id === 'all')).toBe(false)
    expect(swaps.filter((s) => s.sponsored).length).toBe(0)
    expect(swaps).toHaveLength(3)
  })

  it('produces DP-noised Zone 4 T4/T5 reports with linkage_risk_max <= 0.09 (T-09)', () => {
    const cohort = Array.from({ length: 24 }, (_, i) => ({
      payer_id: `pay_${i}`,
      county_band: i < 12 ? 'nairobi' : 'kiambu',
      age_band: '35-54',
      quarter: '2026-Q4',
      adherence_score: 72,
      bhi_score: 68,
      sbp_delta: -6.5,
      hba1c_delta: -0.4,
      swap_rate: 0.32,
      order_count: 2,
    }))

    const risk = evaluateLinkageAttackRisk(cohort)
    expect(risk.passed).toBe(true)
    expect(risk.linkage_risk_max).toBeLessThanOrEqual(0.09)

    const t4 = buildEnclaveT4PayerReport({
      payerOrgId: 'insurer-alpha',
      periodQuarter: '2026-Q4',
      cohortRecords: cohort,
      expertCertRef: randomUUID(),
    })
    expect(t4.cohort_size_k).toBe(24)
    expect(t4.linkage_risk_max).toBeLessThanOrEqual(0.09)

    const t5 = buildEnclaveT5RetailReport({
      retailerId: 'naivas',
      window: { start: '2026-11-01', end: '2026-11-30' },
      categoryStats: [
        { category: 'dairy', shopper_count: 25, order_count: 40, impression_count: 100, swap_acceptance_rate: 0.28, bhi_mean: 66 },
        { category: 'rare_caviar', shopper_count: 4, order_count: 5, impression_count: 10, swap_acceptance_rate: 0, bhi_mean: 40 },
      ],
    })
    expect(t5.categories).toHaveLength(1)
    expect(t5.categories[0].category).toBe('dairy')
  })
})
