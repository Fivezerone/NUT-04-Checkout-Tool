// services/api/src/analytics/recommender.mjs
// Two-Stage Recommender (Clinical Gate + Affordability/Stock Reranking),
// Invariants I1, I3, P7 Sponsorship Separation, and Thompson Sampling >= 90% CG Floor.
// References: Spec §4.3; Principle P7; AGENTS.md Rule 4.

export const MIN_CLINICAL_WEIGHT_WC = 0.4
export const THOMPSON_CG_FLOOR = 0.9
export const MAX_SPONSORED_PER_3 = 1
export const MAX_SPONSORED_RANK_DELTA = 0.03

const VERIFIED_STATES = new Set(['VERIFIED', 'HIGH_CONFIDENCE'])

function deterministicBetaSample(alpha, beta, seed = 0.5) {
  // Deterministic bounded posterior mean + exploration jitter centered around Thompson mean
  const mean = alpha / Math.max(1e-6, alpha + beta)
  const spread = Math.sqrt((alpha * beta) / ((alpha + beta) ** 2 * (alpha + beta + 1)))
  return Math.max(0, Math.min(1, mean + (seed - 0.5) * 2 * spread))
}

/**
 * Recommends safe, verified swap candidates strictly respecting:
 *  - I1/I3: review_state >= VERIFIED, zero hard-exclusion conflicts, price <= 1.35x, lower clinical penalty
 *  - w_c >= 0.40 clinical utility floor
 *  - P7: sponsorship never affects eligibility; capped <=1 in 3 and <=3% score delta.
 */
export function recommendSwaps({
  originItem,
  candidates = [],
  hardExclusions = [], // e.g. ['peanuts', 'gluten']
  clinicalPenaltyFn, // (item) => number >= 0 (lower is healthier)
  weights = { w_c: 0.55, w_p: 0.3, w_s: 0.15 },
  thompsonSeed = 0.5,
  limit = 3,
} = {}) {
  const wc = Number(weights.w_c ?? 0.55)
  if (wc < MIN_CLINICAL_WEIGHT_WC) {
    throw new Error(`CLINICAL_WEIGHT_VIOLATION: w_c=${wc} must be >= ${MIN_CLINICAL_WEIGHT_WC}`)
  }
  const wp = Number(weights.w_p ?? 0.3)
  const ws = Number(weights.w_s ?? 0.15)
  const weightNorm = wc + wp + ws || 1

  const originPenalty = clinicalPenaltyFn
    ? clinicalPenaltyFn(originItem)
    : Number(originItem.fsa_points ?? 10)
  const originPrice = Math.max(1, Number(originItem.price_minor || 100))
  const exclSet = new Set(hardExclusions.map((x) => String(x).toLowerCase()))

  // Stage 1: Strict Clinical Eligibility & Safety Gate (INSENSITIVE TO SPONSORED FLAGS)
  const eligible = []
  for (const cand of candidates) {
    if (!cand || cand.sku_id === originItem.sku_id) continue
    if (!cand.in_stock) continue
    if (!VERIFIED_STATES.has(String(cand.review_state || '').toUpperCase())) continue
    const candAllergens = (cand.allergens || []).map((a) => String(a).toLowerCase())
    if (candAllergens.some((a) => exclSet.has(a))) continue
    if (Number(cand.price_minor || 0) > originPrice * 1.35) continue

    const candPenalty = clinicalPenaltyFn ? clinicalPenaltyFn(cand) : Number(cand.fsa_points ?? 10)
    const cgRatio =
      originPenalty > 0
        ? Math.max(0, (originPenalty - candPenalty) / originPenalty)
        : candPenalty < originPenalty
          ? 1
          : 0
    if (candPenalty >= originPenalty) continue // Must strictly improve clinical profile

    eligible.push({
      cand,
      candPenalty,
      cgRatio,
    })
  }

  if (!eligible.length) return []
  const maxCg = Math.max(...eligible.map((e) => e.cgRatio), 1e-6)

  // Stage 2: Utility Ranking + P7 Sponsorship Caps & Thompson 90% CG Floor
  const scored = eligible.map((entry) => {
    const { cand, cgRatio } = entry
    const normalizedCg = cgRatio / maxCg
    const priceDiffRatio = Math.max(
      0,
      1 - Number(cand.price_minor || originPrice) / (originPrice * 1.35),
    )
    const thompsonBoost =
      normalizedCg >= THOMPSON_CG_FLOOR
        ? deterministicBetaSample(cand.accept_alpha || 2, cand.accept_beta || 4, thompsonSeed) *
          0.05
        : 0

    const baseUtility =
      (wc / weightNorm) * normalizedCg +
      (wp / weightNorm) * priceDiffRatio +
      (ws / weightNorm) * Number(cand.stock_confidence ?? 1.0) +
      thompsonBoost

    // P7: Sponsored score delta capped at <= 3% (0.03), zero effect on Stage 1 eligibility
    const sponsoredDelta = cand.sponsored ? Math.min(MAX_SPONSORED_RANK_DELTA, 0.025) : 0
    return {
      sku_id: cand.sku_id,
      title: cand.title,
      price_minor: cand.price_minor,
      review_state: cand.review_state,
      clinical_gain_ratio: Number(normalizedCg.toFixed(4)),
      base_utility: Number(baseUtility.toFixed(4)),
      final_utility: Number((baseUtility + sponsoredDelta).toFixed(4)),
      sponsored: Boolean(cand.sponsored),
    }
  })

  scored.sort((a, b) => b.final_utility - a.final_utility)

  // Enforce <= 1 sponsored badge per 3 displayed swaps
  const finalSwaps = []
  let sponsoredUsed = 0
  for (const item of scored) {
    if (finalSwaps.length >= limit) break
    if (item.sponsored && sponsoredUsed >= MAX_SPONSORED_PER_3) continue
    if (item.sponsored) sponsoredUsed += 1
    finalSwaps.push(item)
  }

  return finalSwaps
}
