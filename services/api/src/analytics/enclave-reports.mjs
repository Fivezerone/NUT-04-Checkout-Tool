// services/api/src/analytics/enclave-reports.mjs
// Zone 4 Purpose-Isolated Enclave T4 (Payer) & T5 (Retail) Generators,
// Differential Privacy Laplace Noise (epsilon=1.0), k>=20 / >=10 orders Suppression,
// and Re-identification / Linkage-Attack Risk Evaluator (<= 0.09, T-09).

import { randomBytes, randomUUID } from 'node:crypto'

export const ENCLAVE_MIN_K = 20
export const ENCLAVE_MIN_ORDERS = 10
export const DEFAULT_DP_EPSILON = 1.0
export const MAX_LINKAGE_RISK = 0.09

/**
 * Inverse CDF Laplace noise sampled deterministically when unitRandom in (0,1) is supplied.
 */
export function sampleLaplace(
  sensitivity,
  epsilon = DEFAULT_DP_EPSILON,
  unitRandom = (randomBytes(6).readUIntBE(0, 6) + 0.5) / 2 ** 48,
) {
  if (!(epsilon > 0) || !Number.isFinite(epsilon) || !(unitRandom > 0 && unitRandom < 1))
    throw new Error('INVALID_DP_PARAMETERS')
  const b = sensitivity / epsilon
  const u = unitRandom - 0.5
  return -b * Math.sign(u) * Math.log(1 - 2 * Math.abs(u))
}

/**
 * Estimates worst-case Markov/prosecutor linkage attack risk across equivalence classes
 * defined by quasi-identifiers (e.g., county_band, age_band, quarter).
 */
export function evaluateLinkageAttackRisk(
  cohortRecords = [],
  quasiIdentifierKeys = ['county_band', 'age_band', 'quarter'],
) {
  if (!cohortRecords.length) return { linkage_risk_max: 1.0, smallest_eq_class: 0, passed: false }

  const classes = new Map()
  for (const rec of cohortRecords) {
    const key = quasiIdentifierKeys.map((k) => String(rec[k] ?? '*')).join('|')
    classes.set(key, (classes.get(key) || 0) + 1)
  }

  let smallestClass = Infinity
  for (const count of classes.values()) {
    if (count < smallestClass) smallestClass = count
  }

  const maxRisk = Number((1 / Math.max(1, smallestClass)).toFixed(4))
  return {
    linkage_risk_max: maxRisk,
    smallest_eq_class: smallestClass,
    passed: maxRisk <= MAX_LINKAGE_RISK, // 1/12 = 0.0833 <= 0.09
  }
}

export function buildEnclaveT4PayerReport({
  payerOrgId,
  periodQuarter,
  cohortRecords = [], // { payer_id, county_band, age_band, quarter, adherence_score, bhi_score, sbp_delta, hba1c_delta, swap_rate, order_count }
  expertCertRef,
  epsilon = DEFAULT_DP_EPSILON,
} = {}) {
  const uniquePayers = new Set(cohortRecords.map((r) => r.payer_id))
  if (
    !expertCertRef ||
    uniquePayers.size !== cohortRecords.length ||
    cohortRecords.some(
      (r) => !r.payer_id || !Number.isSafeInteger(r.order_count) || r.order_count < 0,
    )
  ) {
    throw new Error('INVALID_COHORT')
  }
  const totalOrders = cohortRecords.reduce((s, r) => s + r.order_count, 0)

  if (uniquePayers.size < ENCLAVE_MIN_K || totalOrders < ENCLAVE_MIN_ORDERS) {
    throw new Error(
      `SMALL_CELL_SUPPRESSED: Need >=${ENCLAVE_MIN_K} payers and >=${ENCLAVE_MIN_ORDERS} orders`,
    )
  }

  const riskCheck = evaluateLinkageAttackRisk(cohortRecords)
  if (!riskCheck.passed) {
    throw new Error(
      `LINKAGE_RISK_EXCEEDED: max risk ${riskCheck.linkage_risk_max} > ${MAX_LINKAGE_RISK}`,
    )
  }

  const ranges = {
    adherence_score: [0, 100],
    bhi_score: [0, 100],
    sbp_delta: [-10, 10],
    hba1c_delta: [-1, 1],
    swap_rate: [0, 1],
  }
  const avg = (k) =>
    cohortRecords.reduce((s, r) => {
      if (!Number.isFinite(r[k])) throw new Error('MISSING_MEASURE')
      return s + Math.max(ranges[k][0], Math.min(ranges[k][1], r[k]))
    }, 0) / cohortRecords.length
  const r2 = (v) => Number(v.toFixed(2))

  return {
    report_id: randomUUID(),
    payer_org_id: payerOrgId,
    period_quarter: periodQuarter,
    cohort_size_k: uniquePayers.size,
    total_orders: totalOrders,
    epsilon,
    linkage_risk_max: riskCheck.linkage_risk_max,
    expert_cert_ref: expertCertRef,
    metrics: {
      noised_adherence_mean: r2(
        Math.max(
          0,
          Math.min(
            100,
            avg('adherence_score') + sampleLaplace(100 / uniquePayers.size, epsilon / 5),
          ),
        ),
      ),
      noised_bhi_mean: r2(
        Math.max(
          0,
          Math.min(100, avg('bhi_score') + sampleLaplace(100 / uniquePayers.size, epsilon / 5)),
        ),
      ),
      noised_sbp_delta_mmhg: r2(
        avg('sbp_delta') + sampleLaplace(20 / uniquePayers.size, epsilon / 5),
      ),
      noised_hba1c_delta_pct: r2(
        avg('hba1c_delta') + sampleLaplace(2 / uniquePayers.size, epsilon / 5),
      ),
      noised_swap_rate: r2(
        Math.max(
          0,
          Math.min(1, avg('swap_rate') + sampleLaplace(1 / uniquePayers.size, epsilon / 5)),
        ),
      ),
    },
    generated_at: new Date().toISOString(),
  }
}

export function buildEnclaveT5RetailReport({
  retailerId,
  window,
  categoryStats = [], // [{ category, shopper_count, order_count, impression_count, swap_acceptance_rate, bhi_mean }]
  epsilon = DEFAULT_DP_EPSILON,
} = {}) {
  const safeCategories = categoryStats.filter(
    (c) =>
      Number.isSafeInteger(c.shopper_count) &&
      c.shopper_count >= ENCLAVE_MIN_K &&
      Number.isSafeInteger(c.order_count) &&
      c.order_count >= ENCLAVE_MIN_ORDERS &&
      Number.isSafeInteger(c.impression_count) &&
      c.impression_count >= 0 &&
      c.impression_count <= 5 * c.shopper_count &&
      Number.isFinite(c.swap_acceptance_rate) &&
      c.swap_acceptance_rate >= 0 &&
      c.swap_acceptance_rate <= 1 &&
      Number.isFinite(c.bhi_mean) &&
      c.bhi_mean >= 0 &&
      c.bhi_mean <= 100,
  )
  if (!safeCategories.length) {
    throw new Error(
      `SMALL_CELL_SUPPRESSED: No category meets k>=${ENCLAVE_MIN_K} & orders>=${ENCLAVE_MIN_ORDERS}`,
    )
  }

  const totalK = Math.max(...safeCategories.map((c) => Number(c.shopper_count)))
  const totalOrders = safeCategories.reduce((s, c) => s + Number(c.order_count), 0)

  return {
    schema: 'nutriscore.retail_insight/1.0',
    retailer_id: retailerId,
    window,
    cohort_size_k: totalK,
    total_orders: totalOrders,
    epsilon,
    categories: safeCategories.map((c) => ({
      category: c.category,
      impression_count: Math.max(
        0,
        Math.round(
          Number(c.impression_count) + sampleLaplace(5, epsilon / (3 * safeCategories.length)),
        ),
      ),
      swap_acceptance_rate: Number(
        Math.max(
          0,
          Math.min(
            1,
            Number(c.swap_acceptance_rate) +
              sampleLaplace(1 / Number(c.shopper_count), epsilon / (3 * safeCategories.length)),
          ),
        ).toFixed(3),
      ),
      noised_bhi_mean: Number(
        Math.max(
          0,
          Math.min(
            100,
            Number(c.bhi_mean) +
              sampleLaplace(100 / Number(c.shopper_count), epsilon / (3 * safeCategories.length)),
          ),
        ).toFixed(2),
      ),
    })),
    generated_at: new Date().toISOString(),
  }
}
