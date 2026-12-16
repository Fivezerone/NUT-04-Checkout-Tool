// services/api/src/scoring/adherence-engine.mjs
// Gold-Layer Dietary Exposure, Uncertainty-Propagated Adherence Score (AS),
// Composite Overshoot (VS), Item Attribution (c_ik), and Basket Health Index (BHI).
// References: Spec §3.1, §3.2, §3.4; Acceptance Test T-12.

export const ADHERENCE_ENGINE_VERSION = 'adherence-engine/1.0.0'
export const DEFAULT_CHECKOUT_INTERVAL_DAYS = 7
export const MIN_CHECKOUT_INTERVAL_DAYS = 3
export const MAX_CHECKOUT_INTERVAL_DAYS = 14
export const DEFAULT_OMEGA_INTAKE_FACTOR = 0.6
export const MIN_SPEND_COVERAGE_C = 0.7
export const HARD_EXCLUSION_SCORE_CAP = 50
export const EMA_ALPHA = 0.3

export const HALVING_CONSTANTS = Object.freeze({
  critical: 0.25,
  hard: 0.25,
  moderate: 0.3,
  soft: 0.5,
  lifestyle: 0.5,
})

const Z_80 = 1.28155

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function round(v, dp = 4) {
  const f = 10 ** dp
  return Math.round(v * f) / f
}

export function median(values) {
  const sorted = [...values].filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

/**
 * Computes bounded median inter-checkout interval D in [3, 14] days (default 7).
 */
export function computeInterCheckoutIntervalD(checkoutTimestampsMs = []) {
  const sorted = [...checkoutTimestampsMs]
    .map((t) => (typeof t === 'number' ? t : new Date(t).getTime()))
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => a - b)
  if (sorted.length < 2) return DEFAULT_CHECKOUT_INTERVAL_DAYS

  const diffsDays = []
  for (let i = 1; i < sorted.length; i++) {
    const d = (sorted[i] - sorted[i - 1]) / 86400000
    if (d > 0) diffsDays.push(d)
  }
  const med = median(diffsDays)
  if (med == null) return DEFAULT_CHECKOUT_INTERVAL_DAYS
  return round(clamp(med, MIN_CHECKOUT_INTERVAL_DAYS, MAX_CHECKOUT_INTERVAL_DAYS), 2)
}

function confidenceUncertaintyUi(tier) {
  const t = String(tier || '').toUpperCase()
  if (t === 'VERIFIED' || t === 'HIGH_CONFIDENCE') return 0
  if (t === 'ESTIMATED') return 0.1
  return 0.3 // CATEGORY_FALLBACK / UNVERIFIED
}

function resolveHalvingConstant(constraint) {
  if (Number.isFinite(Number(constraint.h_k)) && Number(constraint.h_k) > 0) {
    return Number(constraint.h_k)
  }
  const tier = String(
    constraint.tier || constraint.severity || constraint.mode || 'moderate',
  ).toLowerCase()
  return HALVING_CONSTANTS[tier] ?? HALVING_CONSTANTS.moderate
}

/**
 * Computes signed relative variance V_k for a nutrient constraint.
 * Positive V_k indicates adverse deviation (overshoot on max, shortfall on min).
 */
export function computeRelativeVarianceVk(exposureEk, constraint) {
  const mode =
    constraint.mode ||
    (constraint.min !== undefined && constraint.max === undefined ? 'min' : 'max')
  if (mode === 'band') {
    const center = Number(constraint.target ?? constraint.center ?? constraint.max ?? 0)
    const delta = Number(constraint.delta ?? 0.15)
    if (center <= 0) return { vk: 0, mode: 'band', target: center }
    const upper = center * (1 + delta)
    const lower = center * (1 - delta)
    const vk =
      exposureEk > upper
        ? (exposureEk - upper) / upper
        : exposureEk < lower
          ? (lower - exposureEk) / lower
          : 0
    return { vk, mode: 'band', target: center }
  }

  if (mode === 'min') {
    const target = Number(constraint.min ?? constraint.target ?? 0)
    if (target <= 0) return { vk: 0, mode: 'min', target: 0 }
    return { vk: (target - exposureEk) / target, mode: 'min', target }
  }

  const limit = Number(constraint.max ?? constraint.limit ?? 0)
  if (limit <= 0) return { vk: 0, mode: 'max', target: 0 }
  return { vk: (exposureEk - limit) / limit, mode: 'max', target: limit }
}

/**
 * Computes Spend-Weighted Basket Health Index (BHI) in [0, 100] from FSA-NPS points.
 * Spec §3.2: (40 - points) / 55 * 100 per item weighted by spend.
 */
export function computeBasketHealthIndexBhi(items = []) {
  let spendSum = 0
  let weightedScore = 0
  for (const item of items) {
    if (!Number.isFinite(item.fsa_points)) continue
    const spend = Math.max(
      0,
      Number(item.spend_minor ?? (item.price_minor || 0) * (item.quantity || 1)),
    )
    if (spend <= 0) continue
    // Beverage scale (-15..40 equivalents map identically on (40 - pts)/55*100 bounded [0,100])
    const itemScore = clamp(((40 - Number(item.fsa_points)) / 55) * 100, 0, 100)
    weightedScore += spend * itemScore
    spendSum += spend
  }
  if (spendSum <= 0) return null
  return round(weightedScore / spendSum, 2)
}

/**
 * Evaluates full Gold Weekly Adherence metrics for a shopper window.
 */
export function computeWeeklyAdherence({
  items = [],
  constraints = [],
  householdAdultEq = 1.0,
  checkoutTimestampsMs = [],
  intervalDaysD = null,
  omegaIntakeFactor = DEFAULT_OMEGA_INTAKE_FACTOR,
  hardExclusionPurchasedAfterWarning = false,
  previousEmaScore = null,
  priorWeeklyScores = [],
  nutrientVariancesOverride = null, // Optional direct V_k testing hook
}) {
  const A = Math.max(0.5, Number(householdAdultEq || 1.0))
  const D =
    intervalDaysD != null
      ? clamp(Number(intervalDaysD), MIN_CHECKOUT_INTERVAL_DAYS, MAX_CHECKOUT_INTERVAL_DAYS)
      : computeInterCheckoutIntervalD(checkoutTimestampsMs)

  const usable = (item) =>
    item.matched !== false &&
    item.pack_mass_g > 0 &&
    Number.isFinite(item.pack_mass_g) &&
    constraints.every(
      ({ nutrient }) =>
        Number.isFinite(item.nutrients_per_100g?.[nutrient]) &&
        item.nutrients_per_100g[nutrient] >= 0,
    )
  let unknownSpend = false
  let totalSpend = 0
  let matchedSpend = 0
  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity ?? 1))
    const lineSpend = Math.max(0, Number(item.spend_minor ?? Number(item.price_minor || 0) * qty))
    if (!Number.isFinite(lineSpend) || lineSpend <= 0) {
      unknownSpend = true
      continue
    }
    const weight = lineSpend
    totalSpend += weight
    if (usable(item)) {
      matchedSpend += weight
    }
  }
  const spendCoverageC = totalSpend > 0 && !unknownSpend ? round(matchedSpend / totalSpend, 4) : 0
  const intakeConfidence = round(
    spendCoverageC * Number(omegaIntakeFactor || DEFAULT_OMEGA_INTAKE_FACTOR),
    4,
  )

  if (
    !nutrientVariancesOverride &&
    (!constraints.length || spendCoverageC < MIN_SPEND_COVERAGE_C)
  ) {
    return {
      status: 'insufficient_data',
      reason: `Spend coverage C=${spendCoverageC} below minimum threshold ${MIN_SPEND_COVERAGE_C}`,
      spend_coverage_c: spendCoverageC,
      intake_confidence: intakeConfidence,
      household_adult_eq: A,
      interval_days_d: D,
      adherence_score_raw: null,
      adherence_score_ema: previousEmaScore,
      adherence_median_4w: median(priorWeeklyScores.slice(-4)),
      adherence_ci80_low: null,
      adherence_ci80_high: null,
      composite_vs: null,
      bhi_score: computeBasketHealthIndexBhi(items),
      safety_capped: false,
      nutrient_variances: [],
      item_contributions: [],
      code_version: ADHERENCE_ENGINE_VERSION,
    }
  }

  // Normalize weights to sum 1.0
  const weightSum = constraints.reduce((s, c) => s + Math.max(0, Number(c.weight ?? 0)), 0) || 1
  const normConstraints = constraints.map((c) => ({
    ...c,
    weight_wk: Math.max(0, Number(c.weight ?? 0)) / weightSum,
    halving_hk: resolveHalvingConstant(c),
  }))

  const nutrientVariances = []
  const itemContributions = []
  let weightedDecaySum = 0
  let weightedDecayLow = 0
  let weightedDecayHigh = 0
  let compositeVs = 0

  for (const c of normConstraints) {
    let exposureEk = 0
    const uncertaintyBySource = new Map()
    const itemAmountMap = []

    if (nutrientVariancesOverride && nutrientVariancesOverride[c.nutrient] !== undefined) {
      const vk = Number(nutrientVariancesOverride[c.nutrient])
      const target = Number(c.max ?? c.min ?? c.target ?? 100)
      exposureEk = target * (1 + vk)
      const sk = Math.pow(2, -Math.max(0, vk) / c.halving_hk)
      weightedDecaySum += c.weight_wk * sk
      weightedDecayLow += c.weight_wk * sk
      weightedDecayHigh += c.weight_wk * sk
      compositeVs += c.weight_wk * Math.max(0, vk)
      nutrientVariances.push({
        nutrient: c.nutrient,
        exposure_ek: round(exposureEk, 4),
        exposure_ci_low: round(exposureEk, 4),
        exposure_ci_high: round(exposureEk, 4),
        target_value: target,
        target_mode: c.mode || 'max',
        rel_variance_vk: round(vk, 4),
        decay_score_sk: round(sk, 4),
        weight_wk: round(c.weight_wk, 4),
        halving_hk: c.halving_hk,
      })
      continue
    }

    for (const item of items) {
      if (!usable(item)) continue
      const qty = Math.max(0, Number(item.quantity ?? 1))
      const massG = item.pack_mass_g
      const edible = clamp(Number(item.edible_fraction ?? 1.0), 0.1, 1.0)
      const per100g = item.nutrients_per_100g[c.nutrient]
      if (!Number.isFinite(per100g) || per100g < 0) continue

      const itemNutrientTotal = qty * (per100g * (massG / 100)) * edible
      const ui = Math.max(
        confidenceUncertaintyUi(item.confidence_tier),
        item.relative_uncertainty ?? 0,
      )
      const source = item.evidence_sha256 || item.sku_id || item
      exposureEk += itemNutrientTotal / (A * D)
      uncertaintyBySource.set(
        source,
        (uncertaintyBySource.get(source) ?? 0) + (itemNutrientTotal * ui) / (A * D),
      )
      itemAmountMap.push({ sku_id: item.sku_id || 'unknown', amount: itemNutrientTotal })
    }

    const varianceSum = [...uncertaintyBySource.values()].reduce((s, v) => s + v ** 2, 0)
    const seEk = Math.sqrt(varianceSum)
    const ciLowEk = Math.max(0, exposureEk - Z_80 * seEk)
    const ciHighEk = exposureEk + Z_80 * seEk

    const { vk, mode, target } = computeRelativeVarianceVk(exposureEk, c)
    const { vk: vkLow } = computeRelativeVarianceVk(ciLowEk, c)
    const { vk: vkHigh } = computeRelativeVarianceVk(ciHighEk, c)

    const sk = Math.pow(2, -Math.max(0, vk) / c.halving_hk)
    const skBoundA = Math.pow(2, -Math.max(0, vkLow) / c.halving_hk)
    const skBoundB = Math.pow(2, -Math.max(0, vkHigh) / c.halving_hk)

    weightedDecaySum += c.weight_wk * sk
    weightedDecayLow += c.weight_wk * Math.min(skBoundA, skBoundB)
    weightedDecayHigh += c.weight_wk * Math.max(skBoundA, skBoundB)
    compositeVs += c.weight_wk * Math.max(0, vk)

    nutrientVariances.push({
      nutrient: c.nutrient,
      exposure_ek: round(exposureEk, 4),
      exposure_variance: round(varianceSum, 6),
      exposure_ci_low: round(ciLowEk, 4),
      exposure_ci_high: round(ciHighEk, 4),
      target_value: target,
      target_mode: mode,
      rel_variance_vk: round(vk, 4),
      decay_score_sk: round(sk, 4),
      weight_wk: round(c.weight_wk, 4),
      halving_hk: c.halving_hk,
    })

    // Item attribution c_ik
    const totalNutrientExposure = itemAmountMap.reduce((s, x) => s + x.amount, 0)
    if (totalNutrientExposure > 0 && Math.max(0, vk) > 0) {
      for (const entry of itemAmountMap) {
        const share = entry.amount / totalNutrientExposure
        itemContributions.push({
          sku_id: entry.sku_id,
          nutrient: c.nutrient,
          contribution_cik: round(c.weight_wk * Math.max(0, vk) * share, 4),
          share_of_overshoot: round(share, 4),
        })
      }
    }
  }

  let adherenceRaw = 100 * weightedDecaySum
  let adherenceCiLow = 100 * weightedDecayLow
  let adherenceCiHigh = 100 * weightedDecayHigh
  let safetyCapped = false

  if (hardExclusionPurchasedAfterWarning) {
    safetyCapped = true
    adherenceRaw = Math.min(adherenceRaw, HARD_EXCLUSION_SCORE_CAP)
    adherenceCiLow = Math.min(adherenceCiLow, HARD_EXCLUSION_SCORE_CAP)
    adherenceCiHigh = Math.min(adherenceCiHigh, HARD_EXCLUSION_SCORE_CAP)
  }

  adherenceRaw = round(adherenceRaw, 2)
  adherenceCiLow = round(adherenceCiLow, 2)
  adherenceCiHigh = round(adherenceCiHigh, 2)

  const emaScore =
    previousEmaScore != null && Number.isFinite(Number(previousEmaScore))
      ? round(EMA_ALPHA * adherenceRaw + (1 - EMA_ALPHA) * Number(previousEmaScore), 2)
      : adherenceRaw

  const median4w = median([...priorWeeklyScores.slice(-3), adherenceRaw])

  return {
    status: 'scored',
    spend_coverage_c: spendCoverageC,
    intake_confidence: intakeConfidence,
    household_adult_eq: A,
    interval_days_d: D,
    adherence_score_raw: adherenceRaw,
    adherence_score_ema: emaScore,
    adherence_median_4w: median4w != null ? round(median4w, 2) : null,
    adherence_ci80_low: adherenceCiLow,
    adherence_ci80_high: adherenceCiHigh,
    composite_vs: round(compositeVs, 4),
    bhi_score: computeBasketHealthIndexBhi(items),
    safety_capped: safetyCapped,
    nutrient_variances: nutrientVariances,
    item_contributions: itemContributions.sort((a, b) => b.contribution_cik - a.contribution_cik),
    code_version: ADHERENCE_ENGINE_VERSION,
  }
}
