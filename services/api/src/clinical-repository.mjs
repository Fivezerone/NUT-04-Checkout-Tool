import { createHash } from 'node:crypto'

export async function inTenant(pool, tenant, work, subject = null, appRole = null) {
  if (!tenant) throw new Error('TENANT_REQUIRED')
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query("SELECT set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({
        tenant_id: tenant,
        ...(subject ? { sub: subject } : {}),
        ...(appRole ? { app_role: appRole } : {}),
      }),
    ])
    const value = await work(db)
    await db.query('COMMIT')
    return value
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
}

async function latest(db, tenant, subject) {
  const { rows } = await db.query(
    `SELECT compiled FROM clinical.profile_revisions
     WHERE tenant_id=$1 AND subject_ref=$2 ORDER BY version DESC LIMIT 1`,
    [tenant, subject],
  )
  return rows[0]?.compiled
}

export function loadProfile(store, tenant, subject) {
  return inTenant(store.pool, tenant, (db) => latest(db, tenant, subject))
}

export async function appendRevision(db, tenant, subject, kind, payload, id) {
  if (!subject || !kind || !payload) throw new Error('INCOMPLETE_REVISION')
  const source = id || createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  await db.query(
    `INSERT INTO clinical.revision_outbox (tenant_id,subject_ref,kind,source_id,payload)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,kind,subject_ref,source_id) DO NOTHING`,
    [tenant, subject, kind, source, payload],
  )
}

const targetFields = new Map([
  ['SodiumMG', 'sodium_mg'],
  ['PotassiumMG', 'potassium_mg'],
  ['PhosphorusMG', 'phosphorus_mg'],
  ['SugarsG', 'sugars_g'],
  ['SaturatedFatG', 'sat_fat_g'],
  ['ProteinG', 'protein_g'],
  ['FibreG', 'fibre_g'],
  ['potassium_mg', 'potassium_mg'],
  ['phosphorus_mg', 'phosphorus_mg'],
])

export function projectTargets(rows, selected) {
  if (
    !selected.length ||
    rows.length !== selected.length ||
    new Set(selected.map((t) => t.id)).size !== selected.length
  )
    throw new Error('TARGET_SET_CHANGED')
  const constraints = []
  const bounds = {}
  const seen = new Set()
  for (const { id, weight } of selected) {
    const row = rows.find((t) => t.target_id === id)
    const nutrient = targetFields.get(row?.nutrient_code)
    const key = nutrient + ':' + row?.basis
    if (
      !row ||
      !nutrient ||
      seen.has(key) ||
      row.status !== 'active' ||
      row.unit !== (nutrient.endsWith('_mg') ? 'mg' : 'g') ||
      !Number.isFinite(row.value) ||
      row.value < 0
    )
      throw new Error('INVALID_TARGET')
    if (
      ['potassium_mg', 'phosphorus_mg'].includes(nutrient) &&
      (!row.cosigned_by || row.set_by === row.cosigned_by)
    )
      throw new Error('SECOND_SIGNER_REQUIRED')
    seen.add(key)
    if (row.basis === 'per_100g' && row.comparator === 'lte') {
      bounds[nutrient + '_per_100g_max'] = row.value
    } else if (
      row.basis === 'per_day' &&
      ['lte', 'gte'].includes(row.comparator) &&
      Number.isFinite(weight) &&
      weight > 0
    ) {
      constraints.push({
        nutrient,
        weight,
        basis: 'per_day',
        [row.comparator === 'lte' ? 'max' : 'min']: row.value,
      })
    } else throw new Error('UNSUPPORTED_BASIS_OR_COMPARATOR')
  }
  if (!constraints.length) throw new Error('DAILY_TARGET_REQUIRED')
  return { constraints, bounds, refs: selected.map((t) => t.id) }
}

export async function confirmedTargets(db, tenant, subject, selected) {
  if (!Array.isArray(selected) || !selected.length || selected.length > 32)
    throw new Error('INVALID_SELECTION')
  const { rows } = await db.query(
    `SELECT * FROM public.patient_targets WHERE tenant_id=$1 AND subject_ref=$2 AND scope='patient'
     AND target_id=ANY($3::uuid[]) AND status='active' AND valid_from<=current_date
     AND (valid_to IS NULL OR valid_to>=current_date) FOR SHARE`,
    [tenant, subject, selected.map((t) => t.id)],
  )
  return projectTargets(rows, selected)
}

export function publishProfile(store, tenant, subject, compile) {
  return inTenant(store.pool, tenant, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [tenant + '/' + subject])
    const previous = await latest(db, tenant, subject)
    const version = previous?.clinicalProfile.version ?? 0
    const { rows } = await db.query(
      `SELECT payload FROM clinical.revision_outbox WHERE tenant_id=$1 AND subject_ref=$2
       AND kind='outcome' ORDER BY created_at DESC, revision_id DESC LIMIT 1`,
      [tenant, subject],
    )
    if (!rows[0]) throw new Error('ENCOUNTER_REQUIRED')
    const compiled = await compile(version, rows[0].payload, db)
    if (compiled.clinicalProfile.version !== version + 1) throw new Error('PROFILE_CONFLICT')
    await db.query(
      `INSERT INTO clinical.profile_revisions (tenant_id,subject_ref,version,compiled)
       VALUES ($1,$2,$3,$4)`,
      [tenant, subject, version + 1, compiled],
    )
    await appendRevision(
      db,
      tenant,
      subject,
      'profile',
      { version: version + 1 },
      String(version + 1),
    )
    return compiled
  })
}

export async function weeklyFacts(db, tenant, subject, end = new Date()) {
  const compiled = await latest(db, tenant, subject)
  const profile = compiled?.clinicalProfile
  if (!profile || !(Date.parse(profile.expires_at) > end.getTime()))
    throw new Error('PROFILE_REQUIRED')
  const start = new Date(end.getTime() - 7 * 86400000)
  const {
    rows: [run],
  } = await db.query(
    `SELECT passed, watermark FROM clinical.pipeline_runs
     WHERE tenant_id=$1 AND quality->>'scope'='order_batch'
     ORDER BY created_at DESC, run_id DESC LIMIT 1`,
    [tenant],
  )
  const fresh = run?.passed === true && run.watermark <= end && end - run.watermark < 86400000
  const result = await db.query(
    `WITH current_orders AS (
       SELECT DISTINCT ON (order_key) * FROM clinical.purchase_revisions
       WHERE tenant_id=$1 AND subject_ref=$2 ORDER BY order_key, revision DESC
     )
     SELECT o.items,o.purchased_at FROM current_orders o
     JOIN public.consent_register c ON c.consent_ref=o.consent_ref AND c.purpose='C2'
       AND c.patient_ref=o.subject_ref AND c.tenant_id=o.tenant_id::text
     WHERE NOT o.cancelled AND o.purchased_at >= $3 AND o.purchased_at < $4
       AND o.profile_version=$5 AND c.revoked_at IS NULL AND c.granted_at<=o.purchased_at
       AND (c.expires_at IS NULL OR c.expires_at>now()) AND c.state='active'
     ORDER BY o.purchased_at FOR SHARE OF c`,
    [tenant, subject, start, end, profile.version],
  )
  const clinical = await db.query(
    `SELECT payload FROM clinical.revision_outbox WHERE tenant_id=$1 AND subject_ref=$2
     AND kind='outcome' ORDER BY created_at DESC LIMIT 52`,
    [tenant, subject],
  )
  const logs = await db.query(
    `SELECT staff_id, channel, duration_minutes, logged_at AS created_at, notes AS summary
     FROM clinical.care_logs WHERE tenant_id=$1 AND patient_uuid::text=$2 ORDER BY logged_at DESC LIMIT 20`,
    [tenant, subject],
  )
  return {
    profile,
    careLogs: logs.rows,
    outcomes: clinical.rows.flatMap((r) => r.payload.outcomes ?? []),
    reviewRequired: Boolean(clinical.rows[0]?.payload.medication_interactions?.length),
    start,
    end,
    watermark: run?.watermark?.toISOString() ?? null,
    current: fresh,
    items: fresh ? result.rows.flatMap((row) => row.items) : [],
    constraints: profile.constraints.filter((c) => c.basis === 'per_day'),
    householdAdultEq: profile.household_adult_eq,
    intervalDaysD: 7,
    checkoutTimestampsMs: result.rows.map((row) => new Date(row.purchased_at).getTime()),
  }
}

export function saveReview(store, tenant, subject, proposal, stage) {
  if (!subject) throw new Error('SUBJECT_REQUIRED')
  return inTenant(store.pool, tenant, (db) =>
    db.query(
      `INSERT INTO clinical.policy_reviews (tenant_id,subject_ref,proposal_id,stage,document)
       VALUES ($1,$2,$3,$4,$5)`,
      [tenant, subject, proposal.proposal_id, stage, proposal],
    ),
  )
}

export function pendingReview(store, tenant, id) {
  return inTenant(store.pool, tenant, async (db) => {
    const { rows } = await db.query(
      `SELECT document FROM clinical.policy_reviews WHERE tenant_id=$1 AND proposal_id=$2
       ORDER BY created_at DESC, stage ASC LIMIT 1`,
      [tenant, id],
    )
    return rows[0]?.document
  })
}
