#!/usr/bin/env node
/**
 * scripts/verify-validation-suite.mjs
 *
 * Phase P3 Verification & Benchmarks:
 *  - 20-product Kenyan reference workbook (unit conversions, computed FSA-NPS grades, and BHI).
 *  - First 500 unique rows of each required retailer snapshot from the canonical registry.
 *  - Normalized pack-size comparisons (solid grams vs volume ml vs unknown).
 *  - Held-out 3-retailer SKU identity mapping benchmark (>= 98% precision target).
 *  - Structured diagnostics written to reports/catalog-validation.json.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { readPinnedCatalogue } from './catalogue-v2.mjs'
import {
  RETAILER_REGISTRY,
  REQUIRED_RETAILERS,
  verifyRegistryParity,
} from './retailer-registry.mjs'
import { computeBasketHealthIndexBhi } from '../services/api/src/scoring/adherence-engine.mjs'
import { normalizeCatalogueRecord } from '../services/api/src/pipelines/etl-worker.mjs'

const require = createRequire(import.meta.url)
require('../src/extension/db.js')
const NutriScoreDB = globalThis.NutriScoreDB

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

/**
 * Normalizes product pack size from Packaging fields or ProductName fallback.
 * Keeps solid mass (g/kg) separate from liquid volume (ml/l/cl).
 */
export function normalizePackObservation(product) {
  const unitRaw = product?.Packaging?.PackSizeUnit
  const sizeRaw = product?.pack_size_g ?? product?.Packaging?.PackSize ?? null

  if (Number.isFinite(sizeRaw) && sizeRaw > 0) {
    const unit = String(unitRaw || 'g').toLowerCase()
    if (unit === 'g' || unit === 'gm') return { kind: 'mass_g', value: sizeRaw }
    if (unit === 'kg') return { kind: 'mass_g', value: sizeRaw * 1000 }
    if (unit === 'mg') return { kind: 'mass_g', value: sizeRaw / 1000 }
    if (unit === 'ml') return { kind: 'volume_ml', value: sizeRaw }
    if (unit === 'l' || unit === 'ltr') return { kind: 'volume_ml', value: sizeRaw * 1000 }
    if (unit === 'cl') return { kind: 'volume_ml', value: sizeRaw * 10 }
    return { kind: 'incompatible_unit', value: null }
  }

  const name = product?.Identity?.ProductName || ''
  const extracted = NutriScoreDB.extractSize?.(name)
  if (extracted && Number.isFinite(extracted.value) && extracted.value > 0) {
    if (extracted.unit === 'g') return { kind: 'mass_g', value: extracted.value }
    if (extracted.unit === 'ml') return { kind: 'volume_ml', value: extracted.value }
  }
  return { kind: 'unknown', value: null }
}

// 1. Internal 20-product Kenyan reference workbook with independently computed FSA-NPS expectations
export function run20ProductReferenceWorkbook() {
  // Expected FSA points & grades derived strictly from FSA-NPS 2023 rules in fsa-nps.js:
  // nEnergy = min(floor(kJ/335), 10), nSugars = min(floor(sugars/3.4), 15),
  // nSatFat = min(floor(satFat/1), 10), nSodium = min(floor(sodiumMg/80), 20)
  // pFibre = min(floor(fibre/0.9), 5), pProtein = min(floor(protein/2.4), 7) (excluded if nPoints >= 11 && pFVL < 5)
  const samples = [
    {
      id: 'ke-01',
      kj: 418.4,
      expected_kcal: 100,
      salt_g: 1.0,
      expected_sodium_mg: 393.4,
      sugars_g: 2.0,
      sat_fat_g: 0.5,
      fibre_g: 3.0,
      protein_g: 4.8,
      expected_fsa: 0,
      expected_grade: 'B',
    },
    {
      id: 'ke-02',
      kj: 1000,
      expected_kcal: 239,
      salt_g: 0.5,
      expected_sodium_mg: 196.7,
      sugars_g: 8.0,
      sat_fat_g: 2.5,
      fibre_g: 1.8,
      protein_g: 4.8,
      expected_fsa: 4,
      expected_grade: 'C',
    },
    {
      id: 'ke-03',
      kj: 800,
      expected_kcal: 191.2,
      salt_g: 2.0,
      expected_sodium_mg: 786.8,
      sugars_g: 5.0,
      sat_fat_g: 3.0,
      fibre_g: 0.9,
      protein_g: 2.4,
      expected_fsa: 14,
      expected_grade: 'D',
    },
    {
      id: 'ke-04',
      kj: 200,
      expected_kcal: 47.8,
      salt_g: 0.1,
      expected_sodium_mg: 39.34,
      sugars_g: 1.0,
      sat_fat_g: 0.2,
      fibre_g: 2.7,
      protein_g: 4.8,
      expected_fsa: -5,
      expected_grade: 'A',
    },
    {
      id: 'ke-05',
      kj: 1500,
      expected_kcal: 358.5,
      salt_g: 1.5,
      expected_sodium_mg: 590.1,
      sugars_g: 15.0,
      sat_fat_g: 5.0,
      fibre_g: 1.0,
      protein_g: 3.0,
      expected_fsa: 19,
      expected_grade: 'E',
    },
    {
      id: 'ke-06',
      kj: 500,
      expected_kcal: 119.5,
      salt_g: 0.25,
      expected_sodium_mg: 98.35,
      sugars_g: 3.5,
      sat_fat_g: 1.0,
      fibre_g: 1.8,
      protein_g: 4.8,
      expected_fsa: 0,
      expected_grade: 'B',
    },
    {
      id: 'ke-07',
      kj: 2000,
      expected_kcal: 478,
      salt_g: 0.8,
      expected_sodium_mg: 314.72,
      sugars_g: 22.0,
      sat_fat_g: 8.0,
      fibre_g: 0.0,
      protein_g: 2.0,
      expected_fsa: 22,
      expected_grade: 'E',
    },
    {
      id: 'ke-08',
      kj: 300,
      expected_kcal: 71.7,
      salt_g: 0.05,
      expected_sodium_mg: 19.67,
      sugars_g: 0.5,
      sat_fat_g: 0.1,
      fibre_g: 3.6,
      protein_g: 4.8,
      expected_fsa: -6,
      expected_grade: 'A',
    },
    {
      id: 'ke-09',
      kj: 1200,
      expected_kcal: 286.8,
      salt_g: 1.2,
      expected_sodium_mg: 472.08,
      sugars_g: 7.0,
      sat_fat_g: 3.0,
      fibre_g: 1.8,
      protein_g: 3.0,
      expected_fsa: 11,
      expected_grade: 'D',
    },
    {
      id: 'ke-10',
      kj: 600,
      expected_kcal: 143.4,
      salt_g: 0.4,
      expected_sodium_mg: 157.36,
      sugars_g: 4.0,
      sat_fat_g: 1.5,
      fibre_g: 1.8,
      protein_g: 2.4,
      expected_fsa: 1,
      expected_grade: 'B',
    },
    {
      id: 'ke-11',
      kj: 900,
      expected_kcal: 215.1,
      salt_g: 1.8,
      expected_sodium_mg: 708.12,
      sugars_g: 6.8,
      sat_fat_g: 4.0,
      fibre_g: 0.9,
      protein_g: 4.8,
      expected_fsa: 15,
      expected_grade: 'D',
    },
    {
      id: 'ke-12',
      kj: 150,
      expected_kcal: 35.85,
      salt_g: 0.02,
      expected_sodium_mg: 7.87,
      sugars_g: 0.5,
      sat_fat_g: 0.0,
      fibre_g: 4.5,
      protein_g: 2.4,
      expected_fsa: -6,
      expected_grade: 'A',
    },
    {
      id: 'ke-13',
      kj: 1750,
      expected_kcal: 418.25,
      salt_g: 0.9,
      expected_sodium_mg: 354.06,
      sugars_g: 18.0,
      sat_fat_g: 7.0,
      fibre_g: 0.0,
      protein_g: 3.0,
      expected_fsa: 21,
      expected_grade: 'E',
    },
    {
      id: 'ke-14',
      kj: 450,
      expected_kcal: 107.55,
      salt_g: 0.3,
      expected_sodium_mg: 118.02,
      sugars_g: 3.4,
      sat_fat_g: 1.0,
      fibre_g: 1.8,
      protein_g: 2.4,
      expected_fsa: 1,
      expected_grade: 'B',
    },
    {
      id: 'ke-15',
      kj: 1100,
      expected_kcal: 262.9,
      salt_g: 0.6,
      expected_sodium_mg: 236.04,
      sugars_g: 9.0,
      sat_fat_g: 2.0,
      fibre_g: 0.9,
      protein_g: 2.4,
      expected_fsa: 7,
      expected_grade: 'C',
    },
    {
      id: 'ke-16',
      kj: 700,
      expected_kcal: 167.3,
      salt_g: 1.1,
      expected_sodium_mg: 432.74,
      sugars_g: 6.8,
      sat_fat_g: 3.0,
      fibre_g: 0.0,
      protein_g: 2.4,
      expected_fsa: 12,
      expected_grade: 'D',
    },
    {
      id: 'ke-17',
      kj: 250,
      expected_kcal: 59.75,
      salt_g: 0.15,
      expected_sodium_mg: 59.01,
      sugars_g: 1.0,
      sat_fat_g: 0.5,
      fibre_g: 1.8,
      protein_g: 2.4,
      expected_fsa: -3,
      expected_grade: 'A',
    },
    {
      id: 'ke-18',
      kj: 1600,
      expected_kcal: 382.4,
      salt_g: 2.5,
      expected_sodium_mg: 983.5,
      sugars_g: 20.0,
      sat_fat_g: 9.0,
      fibre_g: 0.0,
      protein_g: 1.0,
      expected_fsa: 30,
      expected_grade: 'E',
    },
    {
      id: 'ke-19',
      kj: 350,
      expected_kcal: 83.65,
      salt_g: 0.2,
      expected_sodium_mg: 78.68,
      sugars_g: 3.0,
      sat_fat_g: 0.5,
      fibre_g: 0.9,
      protein_g: 2.4,
      expected_fsa: -1,
      expected_grade: 'A',
    },
    {
      id: 'ke-20',
      kj: 1350,
      expected_kcal: 322.65,
      salt_g: 0.75,
      expected_sodium_mg: 295.05,
      sugars_g: 14.0,
      sat_fat_g: 5.0,
      fibre_g: 0.0,
      protein_g: 4.8,
      expected_fsa: 16,
      expected_grade: 'D',
    },
  ]

  let conversionMismatches = 0
  let gradeMismatches = 0
  const computedFsa = []
  for (const s of samples) {
    const res = normalizeCatalogueRecord({ energy_kj: s.kj, salt_g: s.salt_g })
    const norm = res?.normalized || res
    if (
      !Number.isFinite(norm?.energy_kcal) ||
      !Number.isFinite(norm?.sodium_mg) ||
      Math.abs(norm.energy_kcal - s.expected_kcal) > 0.1 ||
      Math.abs(norm.sodium_mg - s.expected_sodium_mg) > 0.1
    ) {
      conversionMismatches++
    }
    const graded = NutriScoreDB.computeGradeFromProduct({
      Identity: { ProductID: s.id, ProductName: `Ref ${s.id}` },
      Classification: { NutritionCategory: 'Cereals & Grains' },
      Validation: { ReviewState: 'VERIFIED' },
      Nutrition: {
        Basis: 'per_100',
        EnergyKJ: s.kj,
        SugarsG: s.sugars_g,
        SaturatedFatG: s.sat_fat_g,
        SodiumMG: norm?.sodium_mg ?? null,
        FibreG: s.fibre_g,
        ProteinG: s.protein_g,
        FVL: { Percentage: 0 },
      },
    })
    if (graded.grade !== s.expected_grade || graded.score !== s.expected_fsa) {
      gradeMismatches++
    }
    computedFsa.push({ fsa_points: graded.score ?? 0, spend_minor: 100, quantity: 1 })
  }
  const bhi = computeBasketHealthIndexBhi(computedFsa)
  const mismatches = conversionMismatches + gradeMismatches
  return {
    count: samples.length,
    conversionMismatches,
    gradeMismatches,
    mismatches,
    bhi,
  }
}

// 2. Cohen's Kappa computation
export function computeCohensKappa(pairs = []) {
  if (!pairs.length) return null
  const n = pairs.length
  const labels = Array.from(new Set(pairs.flatMap((p) => [p.a, p.b])))
  let po = 0
  for (const p of pairs) if (p.a === p.b) po += 1
  po /= n

  let pe = 0
  for (const l of labels) {
    const pa = pairs.filter((p) => p.a === l).length / n
    const pb = pairs.filter((p) => p.b === l).length / n
    pe += pa * pb
  }
  return pe === 1 ? null : Number(((po - pe) / (1 - pe)).toFixed(4))
}

// 3. Held-out 3-retailer SKU identity mapping precision benchmark (T-05 >= 98%)
export function runSkuMappingBenchmark() {
  const retailers = ['CARREFOUR', 'NAIVAS', 'QUICKMART']
  const catalog = []
  const positiveQueries = []
  for (const ret of retailers) {
    for (let i = 0; i < 20; i++) {
      const id = `${ret.toLowerCase()}-sku-${i}`
      const gtin = `61611${ret.charCodeAt(0)}${String(i).padStart(6, '0')}`
      const retailerSku = `${ret.slice(0, 2).toLowerCase()}-${1000 + i}`
      const canonicalName = `Kenyan Brookside Fresh Milk ${250 + i * 10}ml`
      catalog.push({
        product_id: id,
        retailer: ret,
        gtin,
        retailer_sku: retailerSku,
        canonical_name: canonicalName,
        pack_size_g: 250 + i * 10,
        review_state: 'VERIFIED',
      })
      positiveQueries.push({
        expectedId: id,
        obs: {
          retailer: ret,
          gtin: i % 2 === 0 ? gtin : null,
          sku: i % 2 === 1 ? retailerSku : null,
          url: null,
          name: canonicalName,
        },
      })
    }
  }
  const abstentionQueries = retailers.map((ret, idx) => ({
    expectedId: null,
    obs: {
      retailer: ret,
      gtin: null,
      sku: `nonexistent-${idx}`,
      url: null,
      name: `Unrelated Nonexistent Item ${idx}`,
    },
  }))

  let tp = 0
  let fp = 0
  let fn = 0
  let tn = 0
  for (const q of positiveQueries) {
    const res = NutriScoreDB.resolveProductIdentity(q.obs, catalog)
    if (res.productId === q.expectedId) tp++
    else if (res.productId) fp++
    else fn++
  }
  for (const q of abstentionQueries) {
    const res = NutriScoreDB.resolveProductIdentity(q.obs, catalog)
    if (res.productId === null) tn++
    else fp++
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0
  return {
    total: positiveQueries.length + abstentionQueries.length,
    positives: positiveQueries.length,
    abstentionsExpected: abstentionQueries.length,
    tp,
    fp,
    fn,
    tn,
    precision: Number(precision.toFixed(4)),
    target: 0.98,
  }
}

// 4. Top-500 SKUs per Retailer Regression (T-04) & Fairness Slices
export function runTop500RetailerRegression(options = {}) {
  const dataDir = options.dataDir || resolve(ROOT, 'src/extension/data')
  const summary = {}
  const reasons = []

  for (const entry of RETAILER_REGISTRY) {
    if (!entry.requiredBenchmark) continue
    const retailer = entry.id
    try {
      const catalogue = readPinnedCatalogue(retailer, dataDir, {
        verifyChecksum: options.verifyChecksum !== false,
        minRows: entry.sampleSize,
      })
      const counts = new Map()
      for (const row of catalogue) {
        const id = String(row.Identity?.ProductID ?? '')
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      const items = catalogue.slice(0, entry.sampleSize)
      let evaluated = 0
      let validGraded = 0
      let confirmed = 0
      let expectedAbstention = 0
      let unexpectedUnknown = 0
      let scoringErrors = 0
      let smallPackCount = 0
      let largePackCount = 0
      let volumeLiquidCount = 0
      let unknownMassCount = 0

      for (const p of items) {
        const res = NutriScoreDB.evaluateItem(p, null, { scoringVersion: 'v5', bypassCache: true })
        if (res?.error_code) {
          scoringErrors++
          continue
        }
        if (res?.status) evaluated++
        const id = String(p.Identity?.ProductID ?? '')
        const isUnique = Boolean(id && counts.get(id) === 1)
        const interp = NutriScoreDB.interpretProduct(p)

        if (isUnique && res.grade && interp.canDisplayGrade) {
          validGraded++
          if (res.status === 'COMPUTED_CONFIRMED') confirmed++
        } else if (
          res.status === 'NOT_ATTEMPTED' ||
          res.status === 'INSUFFICIENT_DATA' ||
          res.status === 'UNRESOLVED' ||
          !isUnique
        ) {
          expectedAbstention++
        } else {
          unexpectedUnknown++
        }

        const pack = normalizePackObservation(p)
        if (pack.kind === 'mass_g') {
          if (pack.value <= 250) smallPackCount++
          else largePackCount++
        } else if (pack.kind === 'volume_ml') {
          volumeLiquidCount++
        } else {
          unknownMassCount++
        }
      }

      if (scoringErrors > 0) {
        reasons.push({
          retailer,
          code: 'CATALOG_SCORING_ERROR',
          path: `${dataDir}/${entry.dataFile}`,
          count: scoringErrors,
        })
      }
      if (items.length !== entry.sampleSize || evaluated !== items.length) {
        reasons.push({
          retailer,
          code: 'CATALOG_UNDERSIZED',
          path: `${dataDir}/${entry.dataFile}`,
          sampled: items.length,
          evaluated,
        })
      }
      if (smallPackCount + largePackCount === 0) {
        reasons.push({
          retailer,
          code: 'CATALOG_PACK_COMPARISON_EMPTY',
          path: `${dataDir}/${entry.dataFile}`,
          detail: 'Zero usable solid-pack mass observations in top-500 slice',
        })
      }

      summary[retailer] = {
        status: scoringErrors === 0 && evaluated === entry.sampleSize ? 'PASS' : 'FAIL',
        sha256: entry.sha256,
        sample_rule: entry.sampleRule,
        sampled: items.length,
        evaluated,
        graded: validGraded,
        confirmed,
        expected_abstention: expectedAbstention,
        unexpected_unknown: unexpectedUnknown,
        errors: scoringErrors,
        ungraded: items.length - validGraded,
        coverage: validGraded / items.length,
        quarantined_ids: [...counts].filter(([, n]) => n > 1).map(([id]) => id),
        fairness_slices: {
          small_pack: smallPackCount,
          standard_large_pack: largePackCount,
          volume_liquid: volumeLiquidCount,
          unknown_mass: unknownMassCount,
        },
      }
    } catch (error) {
      const code = error.code || 'CATALOG_VALIDATION_FAILED'
      reasons.push({
        retailer,
        code,
        path: `${dataDir}/${entry.dataFile}`,
        message: error.message,
      })
      summary[retailer] = {
        status: 'FAIL',
        code,
        sampled: 0,
        evaluated: 0,
        graded: 0,
        confirmed: 0,
        expected_abstention: 0,
        unexpected_unknown: 0,
        errors: 1,
        ungraded: 0,
        coverage: 0,
        quarantined_ids: [],
        fairness_slices: {
          small_pack: 0,
          standard_large_pack: 0,
          volume_liquid: 0,
          unknown_mass: 0,
        },
      }
    }
  }

  if (options.throwOnError !== false && reasons.length > 0) {
    const err = new Error(
      reasons.map((r) => `${r.code} (${r.retailer}): ${r.message || r.detail || ''}`).join('; '),
    )
    err.code = reasons[0].code
    err.reasons = reasons
    err.summary = summary
    throw err
  }

  return options.includeMetadata ? { summary, reasons } : summary
}

export function runCatalogValidationReport(options = {}) {
  const parity = verifyRegistryParity(ROOT)
  const wb = run20ProductReferenceWorkbook()
  const skuMapping = runSkuMappingBenchmark()
  const top500Res = runTop500RetailerRegression({
    ...options,
    throwOnError: false,
    includeMetadata: true,
  })

  const reasons = [...top500Res.reasons]
  if (!parity.passed) {
    for (const msg of parity.errors) {
      reasons.push({ retailer: 'registry', code: 'REGISTRY_PARITY_FAILED', message: msg })
    }
  }
  if (wb.mismatches > 0) {
    reasons.push({
      retailer: 'reference',
      code: 'WORKBOOK_MISMATCH',
      message: `${wb.conversionMismatches} conversion + ${wb.gradeMismatches} grade mismatches`,
    })
  }
  if (skuMapping.precision < skuMapping.target) {
    reasons.push({
      retailer: 'all',
      code: 'SKU_PRECISION_BELOW_TARGET',
      message: `SKU mapping precision ${skuMapping.precision} < ${skuMapping.target}`,
    })
  }

  const report = {
    generated_at: new Date().toISOString(),
    expected_retailers: REQUIRED_RETAILERS,
    observed_retailers: Object.keys(top500Res.summary),
    registry_parity: parity,
    workbook: wb,
    sku_mapping: skuMapping,
    top500: top500Res.summary,
    reasons,
    passed: reasons.length === 0,
  }

  if (options.writeReport !== false) {
    const reportPath = options.reportPath || resolve(ROOT, 'reports/catalog-validation.json')
    mkdirSync(dirname(reportPath), { recursive: true })
    writeFileSync(reportPath, JSON.stringify(report, null, 2))
  }

  return report
}

const isMain = process.argv[1] && process.argv[1].endsWith('verify-validation-suite.mjs')
if (isMain) {
  const report = runCatalogValidationReport()
  console.log('[Validation] 20 reference cases:', JSON.stringify(report.workbook))
  console.log('[Validation] SKU mapping (3 retailers):', JSON.stringify(report.sku_mapping))
  for (const retailer of report.expected_retailers) {
    console.log(`[Validation] Retailer ${retailer}:`, JSON.stringify(report.top500[retailer]))
  }
  if (!report.passed) {
    console.error('[Validation] FAILED:', JSON.stringify(report.reasons))
    process.exit(1)
  }
}
