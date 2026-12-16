// services/api/src/analytics/recommender.mjs
// Clinical eligibility precedes neutral ranking. Advertising is disabled in the pilot.
// References: Spec §4.3; Principle P7; AGENTS.md Rule 4.

export const MIN_CLINICAL_WEIGHT_WC = 0.4
export const THOMPSON_CG_FLOOR = 0.9
export const MAX_SPONSORED_PER_3 = 1
export const MAX_SPONSORED_RANK_DELTA = 0

const VERIFIED_STATES = new Set(['VERIFIED', 'HIGH_CONFIDENCE'])

export function recommendSwaps({
  originItem,
  candidates = [],
  hardExclusions = [],
  clinicalPenaltyFn,
  budgetMinor,
  strictBudget = false,
  inflation28d = 0,
  limit = 3,
  now = Date.now(),
} = {}) {
  const validAllergens = (values) =>
    Array.isArray(values) && values.every((a) => typeof a === 'string' && a.trim().length > 0)
  if (!validAllergens(hardExclusions)) return []
  const valid = (p) =>
    p &&
    p.sku_id &&
    p.category &&
    p.retailer &&
    p.currency === 'KES' &&
    Number.isSafeInteger(p.price_minor) &&
    p.price_minor > 0 &&
    Number.isFinite(p.pack_amount) &&
    p.pack_amount > 0 &&
    ['g', 'ml'].includes(p.pack_unit) &&
    Date.parse(p.price_observed_at) <= now &&
    Date.parse(p.price_expires_at) > now &&
    VERIFIED_STATES.has(p.review_state) &&
    Number.isFinite(p.fsa_points) &&
    validAllergens(p.allergens) &&
    p.ingredients_verified === true &&
    p.match_verified === true
  if (!valid(originItem) || !Number.isSafeInteger(budgetMinor) || budgetMinor <= 0) return []
  const penalty = clinicalPenaltyFn ?? ((p) => p.fsa_points)
  const baseline = penalty(originItem)
  if (!Number.isFinite(baseline)) return []
  const normalize = (s) => s.trim().toLowerCase()
  const blocked = new Set(hardExclusions.map(normalize))
  const pressure = strictBudget || inflation28d >= 0.05
  const maxRatio = strictBudget ? 1 : 1.1
  const seen = new Set([originItem.sku_id])
  const results = []
  for (const item of candidates) {
    if (
      !valid(item) ||
      seen.has(item.sku_id) ||
      item.category !== originItem.category ||
      item.retailer !== originItem.retailer ||
      item.pack_unit !== originItem.pack_unit ||
      item.in_stock !== true ||
      item.hard_constraints_passed !== true ||
      item.allergens.some((a) => blocked.has(normalize(a)))
    )
      continue
    const pack = item.price_minor / originItem.price_minor
    const unit = (pack * originItem.pack_amount) / item.pack_amount
    if (!Number.isFinite(unit) || Math.max(pack, unit) > maxRatio || item.price_minor > budgetMinor)
      continue
    const candidate = penalty(item)
    if (!Number.isFinite(candidate) || candidate >= baseline) continue
    const gain = Math.min(1, (baseline - candidate) / Math.max(1, Math.abs(baseline)))
    const affordability = 1 - Math.max(0, Math.min(1, (Math.max(pack, unit) - 1.05) / 0.2))
    const preference = Number.isFinite(item.preference)
      ? Math.max(0, Math.min(1, item.preference))
      : 0
    const utility =
      0.55 * gain +
      (pressure ? 0.35 : 0.25) * affordability +
      (pressure ? 0.05 : 0.15) * preference +
      0.05
    results.push({
      sku_id: item.sku_id,
      title: item.title,
      review_state: item.review_state,
      price_minor: item.price_minor,
      delta_minor: item.price_minor - originItem.price_minor,
      comparable_delta_minor: Math.round((unit - 1) * originItem.price_minor),
      clinical_gain_ratio: gain,
      final_utility: utility,
      base_utility: utility,
      sponsored: false,
    })
    seen.add(item.sku_id)
  }
  return results
    .sort(
      (a, b) =>
        b.final_utility - a.final_utility || String(a.sku_id).localeCompare(String(b.sku_id)),
    )
    .slice(0, Math.max(0, Math.min(3, limit)))
}

// Only packaged, signed-feed rows enter this function. A basket supplies identity and observed cost.
export function compareBasketLine(row, products, lease, now = Date.now()) {
  const store = row.retailer?.toLowerCase()
  if (
    !store ||
    !row.retailerProductId ||
    !Number.isSafeInteger(row.unitPriceMinor) ||
    !Number.isSafeInteger(lease?.lease_until) ||
    lease.lease_until * 1000 <= now ||
    lease.aud !== 'ext:' + store ||
    !lease.bounds ||
    !Object.keys(lease.bounds).length
  )
    return null
  const originItem = products.find(
    (p) => p.retailer === store && p.sku_id === String(row.retailerProductId),
  )
  if (
    !originItem ||
    originItem.pack_unit !== 'g' ||
    originItem.price_minor !== row.unitPriceMinor ||
    originItem.title !== row.name
  )
    return null
  const candidates = products
    .filter(
      (p) =>
        p.retailer === store &&
        p.category === originItem.category &&
        ['A', 'B'].includes(p.grade) &&
        Array.isArray(p.allergens) &&
        p.allergens.length === 0 &&
        Object.entries(lease.bounds).every(([key, ceiling]) => {
          const nutrient = key.replace(/_per_100g_max$/, '')
          const value = p.nutrients?.[nutrient]
          return (
            Number.isFinite(value) && value >= 0 && Number.isFinite(ceiling) && value <= ceiling
          )
        }),
    )
    .map((p) => ({ ...p, hard_constraints_passed: true }))
  const [best] = recommendSwaps({
    originItem,
    candidates,
    strictBudget: true,
    budgetMinor: originItem.price_minor,
    limit: 1,
    now,
  })
  if (!best) return null
  const selected = candidates.find((p) => p.sku_id === best.sku_id)
  return {
    name: selected.title,
    grade: selected.grade,
    priceMinor: best.price_minor,
    packGrams: selected.pack_amount,
    savingMinor: -best.delta_minor,
    until: Math.min(
      lease.lease_until * 1000,
      Date.parse(originItem.price_expires_at),
      Date.parse(selected.price_expires_at),
    ),
  }
}
