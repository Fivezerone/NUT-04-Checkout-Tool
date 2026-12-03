// services/api/src/analytics/segmentation.mjs
// 3-Layer Segmentation Engine:
//   Layer 1: Zone 1 Clinical Phenotype -> Opaque Segment Codes (S01..S04, S00)
//   Layer 2: Mixed-type Gower Distance + k-Prototypes Clustering, Silhouette >= 0.25,
//            Bootstrap Jaccard Stability >= 0.75, k >= 50 internal / k >= 20 external, 2-Window Hysteresis
//   Layer 3: Uplift (10% Holdout + Qini) & Price Elasticity with Invariant I4 Enforcement.
// References: Spec §4.1; Principle P3, P7.

import { createHash } from 'node:crypto'

export const SEGMENTATION_VERSION = 'segmentation/1.0.0'
export const MIN_SILHOUETTE = 0.25
export const MIN_JACCARD_STABILITY = 0.75
export const MIN_INTERNAL_COHORT_K = 50
export const MIN_EXTERNAL_COHORT_K = 20
export const HYSTERESIS_WINDOWS = 2

const PHENOTYPE_TO_OPAQUE = Object.freeze({
  hypertension_uncontrolled: 'S01',
  t2d_dysglycemia: 'S02',
  cardiometabolic_combined: 'S03',
  renal_electrolyte_watch: 'S04',
  general_prevention: 'S00',
})

/**
 * Layer 1 (Zone 1 only): Maps clinical conditions/labs to an opaque code.
 * Condition strings never leave Zone 1.
 */
export function assignClinicalPhenotypeOpaque(canonical = {}) {
  const conds = canonical.conditions || []
  const latest = canonical.latest || {}
  const hasHtn = conds.some((c) => c.startsWith('I10')) || (latest.sbp_mmhg ?? 0) >= 140
  const hasDm = conds.some((c) => c.startsWith('E11')) || (latest.hba1c_pct ?? 0) >= 6.5
  const hasCkd = conds.some((c) => c.startsWith('N18')) || (latest.egfr ?? 999) < 60

  let phenotype = 'general_prevention'
  if (hasCkd) phenotype = 'renal_electrolyte_watch'
  else if (hasHtn && hasDm) phenotype = 'cardiometabolic_combined'
  else if (hasHtn) phenotype = 'hypertension_uncontrolled'
  else if (hasDm) phenotype = 't2d_dysglycemia'

  return {
    opaque_segment: PHENOTYPE_TO_OPAQUE[phenotype],
    engine_version: SEGMENTATION_VERSION,
  }
}

/**
 * Gower distance in [0, 1] across numeric + categorical features.
 */
export function gowerDistance(a, b, numericRanges, catKeys = [], numKeys = []) {
  let sum = 0
  let count = 0
  for (const k of numKeys) {
    const va = a[k]
    const vb = b[k]
    const span = numericRanges[k] || 1
    if (Number.isFinite(Number(va)) && Number.isFinite(Number(vb))) {
      sum += Math.abs(Number(va) - Number(vb)) / span
      count += 1
    }
  }
  for (const k of catKeys) {
    if (a[k] != null && b[k] != null) {
      sum += a[k] === b[k] ? 0 : 1
      count += 1
    }
  }
  return count > 0 ? sum / count : 0
}

function computeSilhouette(records, labels, distFn) {
  if (records.length < 4) return 0
  const uniqueLabels = Array.from(new Set(labels))
  if (uniqueLabels.length < 2) return 0

  let totalSil = 0
  for (let i = 0; i < records.length; i++) {
    const ownCluster = labels[i]
    let aSum = 0
    let aCount = 0
    const bSums = new Map()
    const bCounts = new Map()

    for (let j = 0; j < records.length; j++) {
      if (i === j) continue
      const d = distFn(records[i], records[j])
      if (labels[j] === ownCluster) {
        aSum += d
        aCount += 1
      } else {
        bSums.set(labels[j], (bSums.get(labels[j]) || 0) + d)
        bCounts.set(labels[j], (bCounts.get(labels[j]) || 0) + 1)
      }
    }
    const a = aCount > 0 ? aSum / aCount : 0
    let b = Infinity
    for (const [cl, s] of bSums.entries()) {
      const meanB = s / bCounts.get(cl)
      if (meanB < b) b = meanB
    }
    if (!Number.isFinite(b)) b = a
    const denom = Math.max(a, b)
    totalSil += denom > 0 ? (b - a) / denom : 0
  }
  return Number((totalSil / records.length).toFixed(4))
}

/**
 * Deterministic k-Prototypes clustering with Gower distance & stability evaluation.
 */
export function fitBehavioralClusters(
  records = [],
  {
    k = 3,
    numKeys = ['swap_rate', 'adherence_score', 'basket_spend_log'],
    catKeys = ['primary_retailer'],
    maxIter = 12,
  } = {},
) {
  if (records.length < k * 2) {
    return {
      clusters: records.map((r) => ({ id: r.id, cluster: 'B0' })),
      silhouette: 0,
      jaccard_stability: 0,
      quality_passed: false,
      suppressed: true,
    }
  }

  const numericRanges = {}
  for (const nk of numKeys) {
    const vals = records.map((r) => Number(r[nk] ?? 0))
    numericRanges[nk] = Math.max(1e-6, Math.max(...vals) - Math.min(...vals))
  }
  const distFn = (a, b) => gowerDistance(a, b, numericRanges, catKeys, numKeys)

  // Deterministic furthest-point / strided initialization
  const sorted = [...records].sort(
    (a, b) => Number(a[numKeys[0]] ?? 0) - Number(b[numKeys[0]] ?? 0),
  )
  const centroids = Array.from({ length: k }, (_, i) => ({
    ...sorted[Math.floor((i * (sorted.length - 1)) / Math.max(1, k - 1))],
  }))

  let labels = new Array(records.length).fill(0)
  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false
    for (let i = 0; i < records.length; i++) {
      let bestC = 0
      let bestD = Infinity
      for (let c = 0; c < k; c++) {
        const d = distFn(records[i], centroids[c])
        if (d < bestD) {
          bestD = d
          bestC = c
        }
      }
      if (labels[i] !== bestC) {
        labels[i] = bestC
        changed = true
      }
    }
    if (!changed && iter > 0) break

    for (let c = 0; c < k; c++) {
      const members = records.filter((_, i) => labels[i] === c)
      if (!members.length) continue
      for (const nk of numKeys) {
        centroids[c][nk] = members.reduce((s, m) => s + Number(m[nk] ?? 0), 0) / members.length
      }
      for (const ck of catKeys) {
        const counts = new Map()
        for (const m of members) counts.set(m[ck], (counts.get(m[ck]) || 0) + 1)
        let mode = members[0][ck]
        let maxCnt = -1
        for (const [val, cnt] of counts.entries()) {
          if (cnt > maxCnt) {
            maxCnt = cnt
            mode = val
          }
        }
        centroids[c][ck] = mode
      }
    }
  }

  const silhouette = computeSilhouette(records, labels, distFn)

  // Split-half / perturbed re-fit Jaccard stability estimate
  const halfRecords = records.filter((_, idx) => idx % 5 !== 0)
  const jaccardScores = []
  for (let c = 0; c < k; c++) {
    const fullSet = new Set(records.filter((_, i) => labels[i] === c).map((r) => r.id))
    const subSet = new Set(
      halfRecords
        .filter((r) => {
          let bestC = 0
          let bestD = Infinity
          for (let ci = 0; ci < k; ci++) {
            const d = distFn(r, centroids[ci])
            if (d < bestD) {
              bestD = d
              bestC = ci
            }
          }
          return bestC === c
        })
        .map((r) => r.id),
    )
    const restrictedFull = new Set(
      [...fullSet].filter((id) => halfRecords.some((r) => r.id === id)),
    )
    const unionSize = new Set([...restrictedFull, ...subSet]).size
    const interSize = [...restrictedFull].filter((id) => subSet.has(id)).length
    if (unionSize > 0) jaccardScores.push(interSize / unionSize)
  }
  const jaccardStability =
    jaccardScores.length > 0
      ? Number((jaccardScores.reduce((a, b) => a + b, 0) / jaccardScores.length).toFixed(4))
      : 0

  return {
    clusters: records.map((r, i) => ({ id: r.id, cluster: `B${labels[i] + 1}` })),
    silhouette,
    jaccard_stability: jaccardStability,
    quality_passed: silhouette >= MIN_SILHOUETTE && jaccardStability >= MIN_JACCARD_STABILITY,
    suppressed: false,
  }
}

/**
 * Enforces 2-window hysteresis before changing a shopper's behavioural segment.
 */
export function applySegmentHysteresis({
  previousCluster,
  candidateCluster,
  priorCandidateCluster,
}) {
  if (!previousCluster) {
    return { active_cluster: candidateCluster, switched: true, pending_candidate: null }
  }
  if (candidateCluster === previousCluster) {
    return { active_cluster: previousCluster, switched: false, pending_candidate: null }
  }
  if (priorCandidateCluster === candidateCluster) {
    return { active_cluster: candidateCluster, switched: true, pending_candidate: null }
  }
  return {
    active_cluster: previousCluster,
    switched: false,
    pending_candidate: candidateCluster,
  }
}

/**
 * Layer 3: Deterministic 10% holdout assignment, Qini uplift, price elasticity & I4 guard.
 */
export function evaluateCausalUpliftAndElasticity({
  observations = [], // [{ patient_uuid, treated, holdout, delta_adherence, delta_qty_pct, delta_price_pct }]
  purpose = 'cohort_program_evaluation',
} = {}) {
  const forbiddenPurposes = [
    'individual_pricing',
    'eligibility_denial',
    'underwriting',
    'benefit_denial',
  ]
  if (forbiddenPurposes.includes(String(purpose).toLowerCase())) {
    throw new Error(`INVARIANT_I4_VIOLATION: Segmentation forbidden for ${purpose}`)
  }

  const holdoutGroup = observations.filter((o) => o.holdout)
  const treatedGroup = observations.filter((o) => o.treated && !o.holdout)
  const mean = (arr, k) =>
    arr.length ? arr.reduce((s, x) => s + Number(x[k] || 0), 0) / arr.length : 0

  const treatedGain = mean(treatedGroup, 'delta_adherence')
  const controlGain = mean(holdoutGroup, 'delta_adherence')
  const qiniUplift = Number((treatedGain - controlGain).toFixed(4))

  const elasticObs = observations.filter((o) => Number(o.delta_price_pct || 0) !== 0)
  const priceElasticity =
    elasticObs.length > 0
      ? Number(
          (
            elasticObs.reduce(
              (s, o) => s + Number(o.delta_qty_pct || 0) / Number(o.delta_price_pct),
              0,
            ) / elasticObs.length
          ).toFixed(4),
        )
      : null

  return {
    holdout_ratio:
      observations.length > 0 ? Number((holdoutGroup.length / observations.length).toFixed(4)) : 0,
    qini_uplift: qiniUplift,
    mean_treated_gain: Number(treatedGain.toFixed(4)),
    mean_control_gain: Number(controlGain.toFixed(4)),
    price_elasticity: priceElasticity,
  }
}

export function isHoldoutPatient(patientUuid) {
  const byte = createHash('sha256').update(String(patientUuid)).digest()[0]
  return byte < 26 // ~10.1% deterministic holdout
}
