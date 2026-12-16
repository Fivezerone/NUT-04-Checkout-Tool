import { inTenant } from '../clinical-repository.mjs'
import { evaluateDailyDqGates } from './dq-gates.mjs'

const identifier = (v) => typeof v === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(v)
const positive = (v) => Number.isSafeInteger(v) && v > 0

export function orderLine(line, product, scoring) {
  if (
    !identifier(line.sku) ||
    !positive(line.qty) ||
    line.qty > 10000 ||
    !positive(line.unit_minor) ||
    !positive(line.qty * line.unit_minor)
  )
    throw new Error('INVALID_LINE')
  const base = {
    sku_id: line.sku,
    quantity: line.qty,
    price_minor: line.unit_minor,
    matched: false,
  }
  if (
    !product ||
    !['g', 'ml'].includes(product.unit) ||
    !Number.isFinite(product.amount) ||
    product.amount <= 0
  )
    return base
  const density = product.unit === 'g' ? 1 : product.density_g_ml
  if (!Number.isFinite(density) || density <= 0 || !Number.isFinite(product.amount * density))
    return base
  const record = {
    Nutrition: product.nutrition,
    Classification: { NutritionCategory: product.category },
    Packaging: { PackSizeUnit: product.unit },
    Validation: { ReviewState: product.review_state },
  }
  const vec = scoring.canonicalise(record)
  const grade = scoring.computeGradeFromProduct(record)
  if (grade.status !== 'computed' || !Number.isFinite(grade.score)) return base
  const values = {
    sodium_mg: vec.sodiumMg,
    sugars_g: vec.sugarsG,
    sat_fat_g: vec.satFatG,
    potassium_mg: vec.potassiumMg,
    fibre_g: vec.fibreG,
    phosphorus_mg: vec.phosphorusMg,
    energy_kcal: vec.energyKcal,
    protein_g: vec.proteinG,
    carbs_g: vec.carbsG,
  }
  // A label per 100 ml needs an attested density for both mass and concentration.
  const nutrients = Object.fromEntries(
    Object.entries(values)
      .filter(([, v]) => Number.isFinite(v) && v >= 0 && Number.isFinite(v / density))
      .map(([k, v]) => [k, v / density]),
  )
  return {
    ...base,
    matched: true,
    fsa_points: grade.score,
    pack_mass_g: product.amount * density,
    nutrients_per_100g: nutrients,
    evidence_sha256: product.evidence_sha256,
    version: product.version,
    confidence_tier: product.review_state,
  }
}

async function saveProduct(db, tenant, p) {
  const key = [tenant, p.retailer, p.sku, p.version]
  await db.query(
    `INSERT INTO commercial.product_versions
    (tenant_id,retailer,sku,version,evidence_sha256,product) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT DO NOTHING`,
    [...key, p.evidence_sha256, p],
  )
  const same = await db.query(
    `SELECT 1 FROM commercial.product_versions
    WHERE tenant_id=$1 AND retailer=$2 AND sku=$3 AND version=$4 AND product=$5::jsonb`,
    [...key, p],
  )
  if (!same.rowCount) throw new Error('MUTATED_PRODUCT_VERSION')
  const price = p.price
  if (price)
    await db.query(
      `INSERT INTO commercial.price_observations
    (tenant_id,retailer,sku,version,observed_at,expires_at,source_ref,currency,amount_minor)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'KES',$8) ON CONFLICT DO NOTHING`,
      [...key, price.observed_at, price.expires_at, price.source_ref, price.amount_minor],
    )
}

export async function importOrders(pool, batch, products, scoring, now = Date.now()) {
  const { tenant_id: tenant, orders, watermark } = batch
  if (
    !tenant ||
    !Array.isArray(orders) ||
    !orders.length ||
    orders.length > 10000 ||
    !(Date.parse(watermark) <= now) ||
    !products.size
  )
    throw new Error('INVALID_BATCH')
  return inTenant(pool, tenant, async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('orders:' || $1,0))", [tenant])
    const saved = new Set()
    const samples = []
    let inserted = 0
    let attempted = 0
    let failed = 0
    for (const o of orders) {
      const at = Date.parse(o.purchased_at)
      if (
        !['naivas', 'quickmart', 'carrefour'].includes(o.retailer) ||
        o.currency !== 'KES' ||
        !/^[a-f0-9]{64}$/.test(o.order_key) ||
        !positive(o.revision) ||
        !identifier(o.event_id) ||
        !identifier(o.source_ref) ||
        !identifier(o.consent_ref) ||
        !(at <= Date.parse(watermark) && at >= now - 90 * 86400000) ||
        typeof o.cancelled !== 'boolean' ||
        !Array.isArray(o.lines) ||
        o.lines.length > 250 ||
        o.cancelled !== (o.lines.length === 0)
      )
        throw new Error('INVALID_ORDER')
      const link = await db.query(
        `SELECT d.subject_ref,d.profile_version
        FROM exchange.cart_events e JOIN exchange.device_grants d USING(tenant_id,jti)
        JOIN public.consent_register c ON c.consent_ref=d.c2 AND c.patient_ref=d.subject_ref
          AND c.tenant_id=d.tenant_id::text AND c.purpose='C2'
        WHERE e.tenant_id=$1 AND e.event_id=$2 AND d.retailer=$3 AND d.c2=$4
          AND e.occurred_at BETWEEN $5::timestamptz - interval '24 hours' AND $5::timestamptz + interval '24 hours'
          AND c.state='active' AND c.revoked_at IS NULL AND c.granted_at <= $5::timestamptz
          AND (c.expires_at IS NULL OR c.expires_at>now()) FOR SHARE OF c`,
        [tenant, o.event_id, o.retailer, o.consent_ref, o.purchased_at],
      )
      if (link.rowCount !== 1) throw new Error('ORDER_BINDING_REQUIRED')
      const { subject_ref: subject, profile_version: profile } = link.rows[0]
      const key = o.retailer + '/' + o.order_key
      const prior = await db.query(
        `SELECT revision,subject_ref,purchased_at,consent_ref,profile_version
        FROM clinical.purchase_revisions WHERE tenant_id=$1 AND order_key=$2 ORDER BY revision DESC LIMIT 1`,
        [tenant, key],
      )
      const latest = prior.rows[0]
      if (
        o.revision > (latest?.revision ?? 0) + 1 ||
        (latest &&
          (latest.subject_ref !== subject ||
            latest.consent_ref !== o.consent_ref ||
            latest.profile_version !== profile ||
            +latest.purchased_at !== at))
      )
        throw new Error('ORDER_CONFLICT')
      const items = []
      for (const line of o.lines) {
        const id = o.retailer + '/' + line.sku
        const p = products.get(id)
        if (p && p.version !== o.catalogue_version) throw new Error('CATALOGUE_VERSION')
        if (p && !saved.has(id)) {
          await saveProduct(db, tenant, p)
          saved.add(id)
        }
        const item = orderLine(line, p, scoring)
        items.push(item)
      }
      const params = [
        tenant,
        key,
        o.revision,
        subject,
        o.purchased_at,
        o.cancelled,
        o.source_ref,
        o.consent_ref,
        profile,
        JSON.stringify(items),
        o.event_id,
      ]
      const result = await db.query(
        `INSERT INTO clinical.purchase_revisions
        (tenant_id,order_key,revision,subject_ref,purchased_at,cancelled,source_ref,consent_ref,profile_version,items,event_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
        params,
      )
      if (!result.rowCount) {
        const same = await db.query(
          `SELECT 1 FROM clinical.purchase_revisions WHERE tenant_id=$1
          AND order_key=$2 AND revision=$3 AND subject_ref=$4 AND purchased_at=$5 AND cancelled=$6
          AND source_ref=$7 AND consent_ref=$8 AND profile_version=$9 AND items=$10::jsonb AND event_id=$11`,
          params,
        )
        if (!same.rowCount) throw new Error('MUTATED_ORDER_REVISION')
        continue
      }
      inserted++
      samples.push((now - at) / 3600000)
      attempted += items.length
      failed += items.filter((i) => !i.matched).length
    }
    if (!inserted) return { inserted: 0, repeated: true }
    const quality = evaluateDailyDqGates({
      runDate: new Date(now).toISOString().slice(0, 10),
      totalEventsReceived: inserted,
      schemaValidEvents: inserted,
      eventsWithActiveConsent: inserted,
      latenessHoursSamples: samples,
      catalogueTotalSkus: attempted,
      catalogueCoreCompleteSkus: attempted - failed,
      unitConversionsAttempted: attempted,
      unitConversionFailures: failed,
      goldRecordsTotal: inserted,
      goldRecordsWithFullLineage: inserted,
    })
    // Corrections and cancellations must invalidate obsolete facts even on a red day.
    await db.query(
      `INSERT INTO clinical.pipeline_runs (tenant_id,watermark,quality,passed)
      VALUES ($1,$2,$3,$4)`,
      [tenant, watermark, { ...quality, scope: 'order_batch' }, quality.all_passed],
    )
    return { inserted, quality }
  })
}
