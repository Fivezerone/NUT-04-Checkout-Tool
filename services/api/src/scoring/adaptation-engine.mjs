// services/api/src/scoring/adaptation-engine.mjs
// Dynamic Longitudinal Outcome Classifier (Theil-Sen + 90% CI),
// Adherence x Outcome Matrix, Bounded Weight Updates (eta=0.2, +/-15% clip, 0.05 floor),
// Medication-Change Freeze, Mandatory Clinician Approval, and 8-Week Shadow Mode.
// References: Spec §3.3; Principle P2; Open Decision #8 (OQ-010).

export const ADAPTATION_ENGINE_VERSION = 'adaptation-engine/1.0.0'
export const WEIGHT_STEP_ETA = 0.2
export const MAX_WEIGHT_DELTA_RATIO = 0.15
export const WEIGHT_FLOOR = 0.05
export const SHADOW_MODE_WEEKS = 8

export const CADENCE_MIN_WEEKS = Object.freeze({
  sbp: 4,
  dbp: 4,
  hba1c: 12,
})

function median(arr) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m]
}

function quantile(sorted, q) {
  if (!sorted.length) return 0
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

/**
 * Computes Theil-Sen median pairwise slope & 90% confidence interval,
 * classifying biomarker trajectory into INSUFFICIENT | PLATEAU | IMPROVING | WORSENING.
 * Assumes higher values are clinically worse for sbp, dbp, hba1c.
 */
export function classifyBiomarkerTrend({
  points = [], // [{ week_idx: number, value: number }]
  minPoints = 3,
  minSpanWeeks = 4,
  noiseBandPerWeek = 0.05,
} = {}) {
  const valid = [...points]
    .filter((p) => Number.isFinite(Number(p.week_idx)) && Number.isFinite(Number(p.value)))
    .sort((a, b) => Number(a.week_idx) - Number(b.week_idx))

  if (valid.length < minPoints) {
    return {
      trend_class: 'INSUFFICIENT',
      slope: null,
      ci90_low: null,
      ci90_high: null,
      span_weeks: 0,
    }
  }
  const spanWeeks = Number(valid[valid.length - 1].week_idx) - Number(valid[0].week_idx)
  if (spanWeeks < minSpanWeeks) {
    return {
      trend_class: 'INSUFFICIENT',
      slope: null,
      ci90_low: null,
      ci90_high: null,
      span_weeks: spanWeeks,
    }
  }

  const slopes = []
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const dx = Number(valid[j].week_idx) - Number(valid[i].week_idx)
      if (dx <= 0) continue
      slopes.push((Number(valid[j].value) - Number(valid[i].value)) / dx)
    }
  }
  if (slopes.length === 0) {
    return {
      trend_class: 'INSUFFICIENT',
      slope: null,
      ci90_low: null,
      ci90_high: null,
      span_weeks: spanWeeks,
    }
  }

  slopes.sort((a, b) => a - b)
  const theilSenSlope = median(slopes)
  const ci90Low = quantile(slopes, 0.05)
  const ci90High = quantile(slopes, 0.95)

  let trendClass = 'PLATEAU'
  if (ci90High < -noiseBandPerWeek || (slopes.length === 1 && theilSenSlope < -noiseBandPerWeek)) {
    trendClass = 'IMPROVING'
  } else if (
    ci90Low > noiseBandPerWeek ||
    (slopes.length === 1 && theilSenSlope > noiseBandPerWeek)
  ) {
    trendClass = 'WORSENING'
  }

  return {
    trend_class: trendClass,
    slope: Number(theilSenSlope.toFixed(4)),
    ci90_low: Number(ci90Low.toFixed(4)),
    ci90_high: Number(ci90High.toFixed(4)),
    span_weeks: spanWeeks,
  }
}

export function classifyAdherenceTier(adherenceScore) {
  if (adherenceScore == null || !Number.isFinite(Number(adherenceScore))) return 'INSUFFICIENT'
  const score = Number(adherenceScore)
  if (score >= 75) return 'HIGH'
  if (score >= 55) return 'MODERATE'
  return 'LOW'
}

export function lookupAdaptationMatrixAction(adherenceTier, trendClass) {
  if (adherenceTier === 'INSUFFICIENT' || trendClass === 'INSUFFICIENT') return 'collect_more_data'
  if (adherenceTier === 'HIGH' && trendClass === 'IMPROVING') return 'reinforce_current_targets'
  if (adherenceTier === 'HIGH' && trendClass === 'PLATEAU')
    return 'clinician_review_target_tightening'
  if (adherenceTier === 'HIGH' && trendClass === 'WORSENING') return 'escalate_clinical_review'
  if (adherenceTier === 'MODERATE' && trendClass === 'WORSENING')
    return 'rebalance_weights_and_swaps'
  if (adherenceTier === 'LOW' && (trendClass === 'WORSENING' || trendClass === 'PLATEAU')) {
    return 'behavioral_friction_swap_review'
  }
  return 'monitor_no_change'
}

/**
 * Bounded weight update: step eta=0.2 towards signal, clipped within +/-15% of current weight,
 * floored at 0.05, then re-normalized to sum 1.0.
 */
export function computeBoundedWeightUpdate(currentWeights = {}, signals = {}, locked = []) {
  const keys = Object.keys(currentWeights)
  if (keys.length === 0) return { nextWeights: {}, maxDeltaPct: 0, l1Divergence: 0 }

  const ranges = keys.map((key) => {
    const w = currentWeights[key]
    const signal = signals[key] ?? 0
    if (!Number.isFinite(w) || w < 0 || !Number.isFinite(signal)) throw new Error('INVALID_WEIGHT')
    const fixed = locked.includes(key)
    const lower = fixed ? w : Math.max(WEIGHT_FLOOR, w * (1 - MAX_WEIGHT_DELTA_RATIO))
    const upper = fixed ? w : w * (1 + MAX_WEIGHT_DELTA_RATIO)
    return { lower, upper, raw: w * Math.exp(WEIGHT_STEP_ETA * clamp(signal, -1, 1)) }
  })
  const sum = (field) => ranges.reduce((s, r) => s + r[field], 0)
  if (
    ranges.some((r) => r.lower > r.upper) ||
    sum('lower') > 1 + 1e-10 ||
    sum('upper') < 1 - 1e-10
  ) {
    throw new Error('CLINICIAN_REVIEW_REQUIRED')
  }
  const total = sum('raw')
  const project = (r, shift) => clamp(r.raw / total - shift, r.lower, r.upper)
  let lo = -1
  let hi = 1
  for (let i = 0; i < 60; i++) {
    const shift = (lo + hi) / 2
    if (ranges.reduce((s, r) => s + project(r, shift), 0) > 1) lo = shift
    else hi = shift
  }
  const nextWeights = {}
  let maxDeltaPct = 0
  let l1 = 0
  for (const k of keys) {
    const normed = project(ranges[keys.indexOf(k)], hi)
    nextWeights[k] = normed
    const cur = Number(currentWeights[k] || 0)
    const relDelta = cur > 0 ? Math.abs(normed - cur) / cur : 0
    if (relDelta > maxDeltaPct) maxDeltaPct = relDelta
    l1 += Math.abs(normed - cur)
  }

  return {
    nextWeights,
    maxDeltaPct: Number((maxDeltaPct * 100).toFixed(2)),
    l1Divergence: Number(l1.toFixed(4)),
  }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

/**
 * Generates an adaptation proposal respecting cadence cooldowns, medication-change freeze,
 * 8-week shadow mode, and Principle P2 (clinician approval mandatory for limit changes).
 */
export function proposeAdaptation({
  patientUuid,
  biomarker = 'sbp',
  outcomePoints = [],
  adherenceScore,
  currentWeights = {},
  nutrientOvershoots = {},
  weeksSinceLastAdaptation = 0,
  medicationChangedWithinWindow = false,
  deploymentAgeWeeks = 0,
} = {}) {
  const requiredWeeks = CADENCE_MIN_WEEKS[biomarker] ?? 4
  const adherenceTier = classifyAdherenceTier(adherenceScore)
  const noiseBand = biomarker === 'hba1c' ? 0.02 : 0.1
  const trend = classifyBiomarkerTrend({
    points: outcomePoints,
    minPoints: biomarker === 'hba1c' ? 2 : 3,
    minSpanWeeks: requiredWeeks,
    noiseBandPerWeek: noiseBand,
  })
  const matrixAction = lookupAdaptationMatrixAction(adherenceTier, trend.trend_class)
  const inShadowMode = Number(deploymentAgeWeeks) < SHADOW_MODE_WEEKS

  if (medicationChangedWithinWindow) {
    return {
      patient_uuid: patientUuid,
      biomarker,
      ...trend,
      adherence_tier: adherenceTier,
      matrix_action: matrixAction,
      frozen_by_med_change: true,
      shadow_mode: inShadowMode,
      status: 'frozen',
      current_weights: currentWeights,
      proposed_weights: currentWeights,
      max_step_delta_pct: 0,
      l1_divergence: 0,
      requires_clinician_approval: true,
      code_version: ADAPTATION_ENGINE_VERSION,
    }
  }

  const cadenceEligible = Number(weeksSinceLastAdaptation) >= requiredWeeks
  const { nextWeights, maxDeltaPct, l1Divergence } = cadenceEligible
    ? computeBoundedWeightUpdate(currentWeights, nutrientOvershoots)
    : { nextWeights: currentWeights, maxDeltaPct: 0, l1Divergence: 0 }

  return {
    patient_uuid: patientUuid,
    biomarker,
    ...trend,
    adherence_tier: adherenceTier,
    matrix_action: matrixAction,
    frozen_by_med_change: false,
    shadow_mode: inShadowMode,
    cadence_eligible: cadenceEligible,
    status: inShadowMode ? 'shadow_logged' : 'pending_clinician',
    current_weights: currentWeights,
    proposed_weights: nextWeights,
    max_step_delta_pct: maxDeltaPct,
    l1_divergence: l1Divergence,
    requires_clinician_approval: true,
    code_version: ADAPTATION_ENGINE_VERSION,
  }
}
