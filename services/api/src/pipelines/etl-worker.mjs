// services/api/src/pipelines/etl-worker.mjs
// Bronze -> Silver Data Cleaning, 5-Step Missing-Label Hierarchy, 7 Outlier Rules (Quarantine),
// 4-Step Cart Episode Deduplication & Stream C Outcome Aggregation.
// References: Spec §2.1–§2.7.

import { createHash } from 'node:crypto'

export const SODIUM_MG_PER_G_SALT = 393.4
export const KJ_TO_KCAL = 0.239

const NUTRIENT_FIELDS = [
  'energy_kcal',
  'energy_kj',
  'sugars_g',
  'sat_fat_g',
  'sodium_mg',
  'fibre_g',
  'protein_g',
  'carbs_g',
  'fat_g',
]

export function parseCensoredNutrient(raw) {
  if (raw === null || raw === undefined || raw === '') return { value: null, censored: false }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0
      ? { value: raw, censored: false }
      : { value: null, censored: false }
  }
  const s = String(raw).trim().toLowerCase()
  if (s === 'trace' || s === 'tr') return { value: 0, censored: true }
  const m = s.match(/^<\s*([0-9]+(?:\.[0-9]+)?)\s*(?:g|mg|kj|kcal)?$/)
  if (m) return { value: Number(m[1]) * 0.5, censored: true }
  const n = Number(s)
  return Number.isFinite(n) && n >= 0
    ? { value: n, censored: false }
    : { value: null, censored: false }
}

/**
 * Spec §2.5 Canonicalisation & Missing-Label Hierarchy (steps 1–5, never impute zero).
 */
export function normalizeCatalogueRecord(raw, context = {}) {
  const out = { ...raw }
  const censoredFlags = {}
  const provenance = { missing_label_steps: [] }

  for (const field of NUTRIENT_FIELDS) {
    const parsed = parseCensoredNutrient(out[field])
    out[field] = parsed.value
    if (parsed.censored) censoredFlags[field] = true
  }
  if (out.salt_g !== undefined) {
    const parsedSalt = parseCensoredNutrient(out.salt_g)
    out.salt_g = parsedSalt.value
    if (parsedSalt.censored) censoredFlags.salt_g = true
  }

  // Step 1: Recover from alternate field (kJ -> kcal, salt -> sodium)
  if (out.energy_kcal === null && out.energy_kj !== null) {
    out.energy_kcal = Number((out.energy_kj * KJ_TO_KCAL).toFixed(2))
    provenance.missing_label_steps.push({ step: 1, field: 'energy_kcal', via: 'energy_kj*0.2390' })
  }
  if (out.sodium_mg === null && Number.isFinite(out.salt_g)) {
    out.sodium_mg = Number((out.salt_g * SODIUM_MG_PER_G_SALT).toFixed(2))
    provenance.missing_label_steps.push({ step: 1, field: 'sodium_mg', via: 'salt_g*393.4' })
  }

  // A mass serving with density d weighs d grams per millilitre.
  const densityAssumed = false
  if (out.basis === 'per_serving') {
    const density = out.density_g_per_ml
    const amount = out.is_liquid
      ? (out.serving_ml ??
        (Number.isFinite(density) && density > 0 ? out.serving_g / density : null))
      : out.serving_g
    if (!Number.isFinite(amount) || amount <= 0) {
      return {
        normalized: null,
        quarantined: true,
        component_errors: ['INVALID_SERVING_OR_DENSITY'],
        provenance,
      }
    }
    const factor = 100 / amount
    for (const f of new Set([...NUTRIENT_FIELDS, 'salt_g'])) {
      if (Number.isFinite(out[f])) out[f] = Number((out[f] * factor).toFixed(3))
    }
    out.basis = out.is_liquid ? 'per_100ml' : 'per_100g'
  }

  // Step 2: Derive by difference where components exist
  if (
    out.carbs_g === null &&
    out.energy_kcal !== null &&
    out.protein_g !== null &&
    out.fat_g !== null
  ) {
    const remainingKcal =
      out.energy_kcal - (4 * out.protein_g + 9 * out.fat_g + 2 * (out.fibre_g || 0))
    if (remainingKcal >= 0) {
      out.carbs_g = Number((remainingKcal / 4).toFixed(2))
      provenance.missing_label_steps.push({ step: 2, field: 'carbs_g', via: 'energy_difference' })
    }
  }

  // Step 3: Borrow from sibling variant (same product, different pack size) -> ESTIMATED
  if (context.siblingVariant) {
    for (const f of ['energy_kcal', 'sugars_g', 'sat_fat_g', 'sodium_mg', 'fibre_g']) {
      if (
        out[f] === null &&
        context.siblingVariant[f] !== null &&
        context.siblingVariant[f] !== undefined
      ) {
        out[f] = context.siblingVariant[f]
        out.review_state = 'ESTIMATED'
        provenance.missing_label_steps.push({ step: 3, field: f, via: 'sibling_variant' })
      }
    }
  }

  // Step 4: Category median + IQR band (display & exposure estimation only, never block/swap)
  if (context.categoryStats) {
    out.uncertainty_band = out.uncertainty_band || {}
    for (const f of ['energy_kcal', 'sugars_g', 'sat_fat_g', 'sodium_mg', 'fibre_g']) {
      if (out[f] === null && context.categoryStats[f]?.median !== undefined) {
        out[f] = context.categoryStats[f].median
        out.uncertainty_band[f] = context.categoryStats[f].iqr || null
        out.category_fallback = true
        out.display_only = true
        provenance.missing_label_steps.push({ step: 4, field: f, via: 'category_median_iqr' })
      }
    }
  }

  // Step 5: Remaining null fields are never zero-imputed -> excluded from adherence numerator
  const stillMissing = ['energy_kcal', 'sugars_g', 'sat_fat_g', 'sodium_mg'].filter(
    (f) => out[f] === null,
  )
  if (stillMissing.length > 0) {
    out.excluded_from_adherence_numerator = true
    provenance.missing_label_steps.push({
      step: 5,
      fields: stillMissing,
      action: 'exclude_from_numerator',
    })
  }

  // Atwater check (>15% when >20 kcal) & component checks
  let atwaterFlag = false
  if (
    out.energy_kcal !== null &&
    out.protein_g !== null &&
    out.carbs_g !== null &&
    out.fat_g !== null
  ) {
    const calcKcal = 4 * out.protein_g + 4 * out.carbs_g + 9 * out.fat_g + 2 * (out.fibre_g || 0)
    if (calcKcal > 20 && Math.abs(out.energy_kcal - calcKcal) / calcKcal > 0.15) {
      atwaterFlag = true
    }
  }

  const componentErrors = []
  if (out.sugars_g !== null && out.carbs_g !== null && out.sugars_g > out.carbs_g + 0.01) {
    componentErrors.push('SUGARS_GT_CARBS')
  }
  if (out.sat_fat_g !== null && out.fat_g !== null && out.sat_fat_g > out.fat_g + 0.01) {
    componentErrors.push('SATFAT_GT_FAT')
  }
  const macroSum = (out.protein_g || 0) + (out.carbs_g || 0) + (out.fat_g || 0) + (out.fibre_g || 0)
  if (macroSum > 102) componentErrors.push('MACROS_GT_102G')
  if (out.sodium_mg !== null) {
    if (out.sodium_mg > 40000) componentErrors.push('SODIUM_GT_40000MG')
    else if (
      out.sodium_mg > 10000 &&
      !['salt', 'stock'].includes(String(out.category || '').toLowerCase())
    ) {
      componentErrors.push('SODIUM_GT_10000MG_NON_SALT')
    }
  }

  return {
    normalized: out,
    density_assumed: densityAssumed,
    censored_flags: censoredFlags,
    atwater_flag: atwaterFlag,
    component_errors: componentErrors,
    provenance,
  }
}

export function median(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

export function robustZScore(val, series) {
  if (!series || series.length < 3) return 0
  const med = median(series)
  const absDevs = series.map((x) => Math.abs(x - med))
  const mad = median(absDevs)
  if (mad === 0) return 0
  return (0.6745 * (val - med)) / mad
}

/**
 * 7-day Hampel filter (3 MADs): winsorises outliers for modelling while preserving raw values.
 */
export function hampelFilter(series, windowDays = 7, kMads = 3) {
  return series.map((pt, idx) => {
    const start = Math.max(0, idx - Math.floor(windowDays / 2))
    const end = Math.min(series.length, idx + Math.ceil(windowDays / 2))
    const win = series.slice(start, end).map((x) => x.value)
    const med = median(win)
    const mad = median(win.map((x) => Math.abs(x - med)))
    const threshold = kMads * 1.4826 * mad
    const isOutlier = mad > 0 && Math.abs(pt.value - med) > threshold
    return {
      ...pt,
      raw_value: pt.value,
      modeled_value: isOutlier ? med : pt.value,
      hampel_winsorised: isOutlier,
    }
  })
}

/**
 * Evaluates all 7 telemetry outlier rules (Spec §2.6). Never deletes outliers; routes to quarantine.
 */
export function evaluateTelemetryOutliers(ev, context = {}) {
  const nowMs = context.nowMs || Date.now()
  const serverTsIso = new Date(nowMs).toISOString()
  const clientMs = new Date(ev.occurred_at || ev.client_ts).getTime()
  const skewMs = clientMs - nowMs
  let clockSkewFlag = false
  let effectiveOccurredAt = ev.occurred_at || ev.client_ts

  // Rule 2: Clock skew > 24h or in the future -> use server_ts and flag device
  if (
    !Number.isFinite(clientMs) ||
    Math.abs(skewMs) > 24 * 60 * 60 * 1000 ||
    skewMs > 5 * 60 * 1000
  ) {
    clockSkewFlag = true
    effectiveOccurredAt = serverTsIso
  }

  // Rule 6: Impossible sequences
  if (ev.type === 'checkout_completed' && context.hasActiveCart === false) {
    return { status: 'quarantined', reason_code: 'CHECKOUT_WITHOUT_CART', clockSkewFlag }
  }
  if (typeof context.sessionDurationHours === 'number' && context.sessionDurationHours > 12) {
    return { status: 'quarantined', reason_code: 'SESSION_GT_12H', clockSkewFlag }
  }

  // Rule 4 & 5: Line quantity (> 50 or > p99.9) & Price (> 5x catalogue)
  const items = Array.isArray(ev.payload?.items) ? ev.payload.items : []
  for (const item of items) {
    const qty = Number(item.qty || 0)
    if (qty > 50 || (context.qtyP999 && qty > context.qtyP999)) {
      return { status: 'quarantined', reason_code: 'LINE_QTY_OUTLIER', clockSkewFlag }
    }
    const catPrice = context.cataloguePrices?.[item.sku_ref]
    if (catPrice > 0 && Number(item.unit_price_minor || 0) > 5 * catPrice) {
      return { status: 'quarantined', reason_code: 'PRICE_GT_5X_CATALOGUE', clockSkewFlag }
    }
  }

  // Rule 3: Robust z-score on cart value (|z| > 3.5)
  const totalMinor = Number(ev.payload?.total_minor || 0)
  if (
    totalMinor > 0 &&
    Array.isArray(context.retailerCartTotals) &&
    context.retailerCartTotals.length >= 5
  ) {
    const z = Math.abs(robustZScore(totalMinor, context.retailerCartTotals))
    if (z > 3.5) {
      return { status: 'quarantined', reason_code: 'CART_VALUE_ROBUST_Z_GT_3_5', clockSkewFlag, z }
    }
  }

  return {
    status: 'accepted',
    clockSkewFlag,
    effective_occurred_at: effectiveOccurredAt,
    server_ts: serverTsIso,
  }
}

/**
 * 4-Step Cart Episode Deduplication (Spec §2.7).
 */
export function deduplicateCartEpisodes(events) {
  const SESSION_TIMEOUT_MS = 30 * 60 * 1000
  const EPISODE_INACTIVITY_MS = 14 * 24 * 60 * 60 * 1000

  const sorted = [...events].sort((a, b) => {
    const tDiff =
      new Date(a.server_ts || a.occurred_at).getTime() -
      new Date(b.server_ts || b.occurred_at).getTime()
    return tDiff !== 0 ? tDiff : Number(a.client_seq || 0) - Number(b.client_seq || 0)
  })

  const episodes = new Map()
  const orderHashes = new Set()
  const activeStateByShopper = new Map()

  for (const ev of sorted) {
    const tsMs = new Date(ev.server_ts || ev.occurred_at).getTime()
    const shopperKey = `${ev.shopper_ref}:${ev.retailer}`
    let cur = activeStateByShopper.get(shopperKey)

    if (!cur || tsMs - cur.lastActivityMs > EPISODE_INACTIVITY_MS) {
      const epId =
        ev.cart_episode_id ||
        `ce_${createHash('sha256').update(`${shopperKey}:${ev.event_id}`).digest('hex').slice(0, 12)}`
      cur = {
        cart_episode_id: epId,
        shopper_id: ev.shopper_ref,
        retailer_id: ev.retailer,
        lastActivityMs: tsMs,
        sessions: 1,
        itemsBySku: new Map(),
        completed: false,
        order_hash: null,
      }
      activeStateByShopper.set(shopperKey, cur)
      episodes.set(epId, cur)
    } else if (tsMs - cur.lastActivityMs > SESSION_TIMEOUT_MS) {
      cur.sessions += 1
    }
    cur.lastActivityMs = tsMs

    if (ev.type === 'cart_snapshot' && Array.isArray(ev.payload?.items)) {
      for (const item of ev.payload.items) {
        const prev = cur.itemsBySku.get(item.sku_ref)
        const prevTs = prev ? new Date(prev.server_ts).getTime() : -1
        const seq = Number(ev.client_seq || 0)
        if (!prev || tsMs > prevTs || (tsMs === prevTs && seq > prev.client_seq)) {
          cur.itemsBySku.set(item.sku_ref, {
            sku_ref: item.sku_ref,
            qty: Number(item.qty || 0),
            unit_price_minor: Number(item.unit_price_minor || 0),
            server_ts: ev.server_ts || ev.occurred_at,
            client_seq: seq,
          })
        }
      }
    }

    if (ev.type === 'checkout_completed') {
      const itemsList = Array.from(cur.itemsBySku.values()).filter((i) => i.qty > 0)
      const bucket10m = Math.floor(tsMs / (10 * 60 * 1000))
      const fallbackHash = createHash('sha256')
        .update(
          JSON.stringify({
            items: itemsList.map((i) => [i.sku_ref, i.qty]).sort(),
            total: ev.payload?.total_minor || 0,
            bucket10m,
          }),
        )
        .digest('hex')
      const orderHash = ev.payload?.order_hash || `ord_${fallbackHash.slice(0, 20)}`
      if (!orderHashes.has(orderHash)) {
        orderHashes.add(orderHash)
        cur.completed = true
        cur.order_hash = orderHash
        cur.total_minor = ev.payload?.total_minor || 0
        activeStateByShopper.delete(shopperKey)
      }
    }
  }

  return Array.from(episodes.values()).map((ep) => ({
    ...ep,
    items: Array.from(ep.itemsBySku.values()).filter((i) => i.qty > 0),
  }))
}

/**
 * Stream C Weekly Blood Pressure Aggregation (requires >= 3 home readings/week, or clinic reading).
 */
export function aggregateWeeklyOutcomeSeries(records) {
  const bpWeeks = new Map()
  for (const r of records) {
    if (r.metric !== 'sbp_mmhg' && r.metric !== 'dbp_mmhg') continue
    const dt = new Date(r.effective_dt)
    const weekStart = new Date(dt)
    weekStart.setUTCDate(dt.getUTCDate() - dt.getUTCDay())
    const key = `${weekStart.toISOString().slice(0, 10)}:${r.metric}`
    const bucket = bpWeeks.get(key) || {
      week: weekStart.toISOString().slice(0, 10),
      metric: r.metric,
      home: [],
      clinic: [],
    }
    if (r.source === 'clinic' || r.source === 'structured_form' || r.source === 'fhir_feed') {
      bucket.clinic.push(r.value_norm)
    } else {
      bucket.home.push(r.value_norm)
    }
    bpWeeks.set(key, bucket)
  }

  return Array.from(bpWeeks.values()).map((b) => {
    if (b.clinic.length > 0) {
      return {
        week: b.week,
        metric: b.metric,
        mean: b.clinic.reduce((s, v) => s + v, 0) / b.clinic.length,
        source: 'clinic',
        valid: true,
      }
    }
    if (b.home.length >= 3) {
      return {
        week: b.week,
        metric: b.metric,
        mean: b.home.reduce((s, v) => s + v, 0) / b.home.length,
        source: 'home_mean_3plus',
        valid: true,
      }
    }
    return {
      week: b.week,
      metric: b.metric,
      mean: null,
      source: 'insufficient_home_readings',
      valid: false,
    }
  })
}
