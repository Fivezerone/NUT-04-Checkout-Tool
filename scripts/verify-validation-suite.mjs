#!/usr/bin/env node
/**
 * scripts/verify-validation-suite.mjs
 *
 * Phase P3 Verification & Benchmarks:
 *  - Internal unit conversions and BHI from supplied points. Independent grades are pending.
 *  - First 500 rows of each pinned retailer snapshot, including unresolved listings.
 *  - Agreement utility for paired observations.
 */

import { catalogueRetailers, readPinnedCatalogue } from './catalogue-v2.mjs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { computeBasketHealthIndexBhi } from '../services/api/src/scoring/adherence-engine.mjs'
import { normalizeCatalogueRecord } from '../services/api/src/pipelines/etl-worker.mjs'

const require = createRequire(import.meta.url)
require('../src/extension/db.js')
const NutriScoreDB = globalThis.NutriScoreDB

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

// 1. Internal regression fixtures
export function run20ProductReferenceWorkbook() {
  const samples = [
    { id: 'ke-01', kj: 418.4, expected_kcal: 100, salt_g: 1.0, expected_sodium_mg: 393.4, fsa: 2 },
    { id: 'ke-02', kj: 1000, expected_kcal: 239, salt_g: 0.5, expected_sodium_mg: 196.7, fsa: 8 },
    { id: 'ke-03', kj: 800, expected_kcal: 191.2, salt_g: 2.0, expected_sodium_mg: 786.8, fsa: 14 },
    { id: 'ke-04', kj: 200, expected_kcal: 47.8, salt_g: 0.1, expected_sodium_mg: 39.34, fsa: -2 },
    {
      id: 'ke-05',
      kj: 1500,
      expected_kcal: 358.5,
      salt_g: 1.5,
      expected_sodium_mg: 590.1,
      fsa: 19,
    },
    { id: 'ke-06', kj: 500, expected_kcal: 119.5, salt_g: 0.25, expected_sodium_mg: 98.35, fsa: 0 },
    { id: 'ke-07', kj: 2000, expected_kcal: 478, salt_g: 0.8, expected_sodium_mg: 314.72, fsa: 22 },
    { id: 'ke-08', kj: 300, expected_kcal: 71.7, salt_g: 0.05, expected_sodium_mg: 19.67, fsa: -4 },
    {
      id: 'ke-09',
      kj: 1200,
      expected_kcal: 286.8,
      salt_g: 1.2,
      expected_sodium_mg: 472.08,
      fsa: 11,
    },
    { id: 'ke-10', kj: 600, expected_kcal: 143.4, salt_g: 0.4, expected_sodium_mg: 157.36, fsa: 3 },
    {
      id: 'ke-11',
      kj: 900,
      expected_kcal: 215.1,
      salt_g: 1.8,
      expected_sodium_mg: 708.12,
      fsa: 15,
    },
    { id: 'ke-12', kj: 150, expected_kcal: 35.85, salt_g: 0.02, expected_sodium_mg: 7.87, fsa: -5 },
    {
      id: 'ke-13',
      kj: 1750,
      expected_kcal: 418.25,
      salt_g: 0.9,
      expected_sodium_mg: 354.06,
      fsa: 21,
    },
    {
      id: 'ke-14',
      kj: 450,
      expected_kcal: 107.55,
      salt_g: 0.3,
      expected_sodium_mg: 118.02,
      fsa: 1,
    },
    {
      id: 'ke-15',
      kj: 1100,
      expected_kcal: 262.9,
      salt_g: 0.6,
      expected_sodium_mg: 236.04,
      fsa: 9,
    },
    {
      id: 'ke-16',
      kj: 700,
      expected_kcal: 167.3,
      salt_g: 1.1,
      expected_sodium_mg: 432.74,
      fsa: 12,
    },
    {
      id: 'ke-17',
      kj: 250,
      expected_kcal: 59.75,
      salt_g: 0.15,
      expected_sodium_mg: 59.01,
      fsa: -1,
    },
    {
      id: 'ke-18',
      kj: 1600,
      expected_kcal: 382.4,
      salt_g: 2.5,
      expected_sodium_mg: 983.5,
      fsa: 24,
    },
    { id: 'ke-19', kj: 350, expected_kcal: 83.65, salt_g: 0.2, expected_sodium_mg: 78.68, fsa: 0 },
    {
      id: 'ke-20',
      kj: 1350,
      expected_kcal: 322.65,
      salt_g: 0.75,
      expected_sodium_mg: 295.05,
      fsa: 16,
    },
  ]

  let mismatches = 0
  for (const s of samples) {
    const norm = normalizeCatalogueRecord({ energy_kj: s.kj, salt_g: s.salt_g })
    if (
      Math.abs(norm.energy_kcal - s.expected_kcal) > 0.1 ||
      Math.abs(norm.sodium_mg - s.expected_sodium_mg) > 0.1
    ) {
      mismatches++
    }
  }
  const bhi = computeBasketHealthIndexBhi(
    samples.map((s) => ({ fsa_points: s.fsa, spend_minor: 100, quantity: 1 })),
  )
  return { count: samples.length, mismatches, bhi }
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

// 3. Top-500 SKUs per Retailer Regression (T-04) & Fairness Slices
export function runTop500RetailerRegression() {
  const summary = {}
  for (const retailer of catalogueRetailers) {
    const catalogue = readPinnedCatalogue(retailer, resolve(ROOT, 'src/extension/data'))
    const counts = new Map()
    for (const row of catalogue) {
      const id = String(row.Identity?.ProductID ?? '')
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    const items = catalogue.slice(0, 500)
    let evaluated = 0
    let graded = 0
    let confirmed = 0
    let lowPackCount = 0
    let largePackCount = 0
    for (const p of items) {
      const res = NutriScoreDB.evaluateItem(p, null, { scoringVersion: 'v5', bypassCache: true })
      if (res?.error_code) throw new Error('SCORING_ERROR ' + retailer)
      if (res?.status) evaluated++
      const id = String(p.Identity?.ProductID ?? '')
      if (
        id &&
        counts.get(id) === 1 &&
        res.grade &&
        NutriScoreDB.interpretProduct(p).canDisplayGrade
      ) {
        graded++
        if (res.status === 'COMPUTED_CONFIRMED') confirmed++
      }
      const grams =
        p.pack_size_g ?? (p.Packaging?.PackSizeUnit === 'g' ? p.Packaging.PackSize : null)
      if (Number.isFinite(grams) && grams > 0) {
        if (grams <= 250) lowPackCount++
        else largePackCount++
      }
    }
    if (items.length !== 500 || evaluated !== items.length) {
      throw new Error('INCOMPLETE_TOP_500 ' + retailer)
    }
    summary[retailer] = {
      sampled: items.length,
      evaluated,
      graded,
      confirmed,
      ungraded: items.length - graded,
      coverage: graded / items.length,
      quarantined_ids: [...counts].filter(([, n]) => n > 1).map(([id]) => id),
      fairness_slices: {
        small_pack: lowPackCount,
        standard_large_pack: largePackCount,
        unknown_mass: items.length - lowPackCount - largePackCount,
      },
    }
  }
  return summary
}

const isMain = process.argv[1] && process.argv[1].endsWith('verify-validation-suite.mjs')
if (isMain) {
  const wb = run20ProductReferenceWorkbook()
  const top500 = runTop500RetailerRegression()
  console.log('[Validation] 20 internal conversion cases:', JSON.stringify(wb))
  console.log('[Validation] Top-500 per retailer:', JSON.stringify(top500))
  if (wb.mismatches > 0) process.exit(1)
}
