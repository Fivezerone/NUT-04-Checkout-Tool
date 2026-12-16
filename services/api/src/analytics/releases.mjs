import { createHash, createPublicKey, verify } from 'node:crypto'
import { inTenant } from '../clinical-repository.mjs'
import { projectEnclaveT4Report, projectEnclaveT5Insight } from '../bff/dto-projector.mjs'
import { buildEnclaveT4PayerReport, buildEnclaveT5RetailReport } from './enclave-reports.mjs'

function approved(actor, tier, body) {
  const field = tier === 'T4' ? 'period_quarter' : 'window'
  const role = tier === 'T4' ? 'role:insurer_enclave_consumer' : 'role:retailer_enclave_consumer'
  if (
    process.env.NUT_RELEASES !== 'approved' ||
    !actor.org_id ||
    !actor.tenant_id ||
    actor.app_role !== role ||
    Object.keys(body).join() !== field ||
    !/^20\d{2}-Q[1-4]$/.test(body[field])
  )
    throw new Error('RELEASE_DISABLED')
  return body[field]
}

async function readApproval(db, actor, tier, period) {
  const { rows } = await db.query(
    `SELECT * FROM commercial.release_approvals
     WHERE tenant_id=$1 AND recipient=$2 AND tier=$3 AND period=$4 AND expires_at>now()
     FOR SHARE`,
    [actor.tenant_id, actor.org_id, tier, period],
  )
  const row = rows[0]
  if (!row) throw new Error('APPROVAL_REQUIRED')
  const { document, signature } = row.evidence
  const key = createPublicKey(process.env.NUT_RELEASE_PUBLIC_KEY)
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, Buffer.from(document), key, Buffer.from(signature, 'base64url'))
  ) {
    throw new Error('UNSIGNED_APPROVAL')
  }
  const e = JSON.parse(document)
  if (
    e.schema !== 'ReleaseApproval/2' ||
    !(Date.parse(e.issued_at) <= Date.now() && Date.parse(e.expires_at) > Date.now()) ||
    e.release_id !== row.release_id ||
    e.tenant_id !== actor.tenant_id ||
    e.recipient !== actor.org_id ||
    e.tier !== tier ||
    e.period !== period ||
    Date.parse(e.expires_at) !== row.expires_at.getTime() ||
    !e.approver ||
    !e.preparer ||
    e.approver === e.preparer ||
    !e.evaluator_ref ||
    e.template_fixed !== true ||
    e.contributions_bounded !== true ||
    !Number.isInteger(e.min_cell_shoppers) ||
    e.min_cell_shoppers < 20 ||
    !Number.isInteger(e.min_cell_orders) ||
    e.min_cell_orders < 10 ||
    (tier === 'T4' &&
      (!e.expert_cert_ref ||
        !Number.isFinite(e.linkage_risk) ||
        e.linkage_risk < 0 ||
        e.linkage_risk > 0.09))
  )
    throw new Error('RELEASE_GATE')
  if (
    !Array.isArray(e.receipts) ||
    e.receipts.length < e.min_cell_shoppers ||
    new Set(e.receipts).size !== e.receipts.length
  )
    throw new Error('NO_LINEAGE')
  const active = await db.query(
    `SELECT patient_ref FROM public.consent_register WHERE tenant_id=$1 AND purpose='C4'
       AND consent_ref=ANY($2::text[]) AND state='active' AND revoked_at IS NULL
       AND granted_at<=now() AND (expires_at IS NULL OR expires_at>now()) FOR SHARE`,
    [actor.tenant_id, e.receipts],
  )
  if (
    active.rows.length !== e.receipts.length ||
    active.rows.some((c) => !c.patient_ref) ||
    new Set(active.rows.map((c) => c.patient_ref)).size !== e.receipts.length
  )
    throw new Error('C4_STALE')
  return e
}

export async function releasePolicy(store, actor, tier, body) {
  try {
    const period = approved(actor, tier, body)
    const e = await inTenant(store.pool, actor.tenant_id, (db) =>
      readApproval(db, actor, tier, period),
    )
    return {
      orgId: actor.org_id,
      level: 'cohort',
      release: {
        org_id: actor.org_id,
        template_fixed: true,
        consent_verified: true,
        expert_cert_ref: e.expert_cert_ref,
        linkage_risk: e.linkage_risk,
        min_cell_shoppers: e.min_cell_shoppers,
        min_cell_orders: e.min_cell_orders,
      },
    }
  } catch {
    return { release: {}, level: 'cohort' }
  }
}

export function releaseFor(store, actor, tier, body) {
  const period = approved(actor, tier, body)
  return inTenant(store.pool, actor.tenant_id, async (db) => {
    const tenant = actor.tenant_id
    const budget = period.slice(0, 4)
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [tenant + budget])
    const e = await readApproval(db, actor, tier, period)
    const existing = await db.query(
      'SELECT artifact FROM commercial.release_artifacts WHERE tenant_id=$1 AND release_id=$2',
      [tenant, e.release_id],
    )
    if (existing.rows[0]) return existing.rows[0].artifact
    const spent = await db.query(
      'SELECT COALESCE(sum(epsilon),0) AS used FROM commercial.release_artifacts WHERE tenant_id=$1 AND budget_period=$2',
      [tenant, budget],
    )
    const epsilon = 0.25
    if (Number(spent.rows[0].used) + epsilon > 1) throw new Error('BUDGET_EXHAUSTED')
    const input =
      tier === 'T4'
        ? await store.getEnclaveT4Cohorts(actor.org_id, period, db)
        : await store.getEnclaveT5CategoryStats(actor.org_id, period, db)
    const values = tier === 'T4' ? input?.records : input?.category_stats
    if (
      !Array.isArray(values) ||
      !values.length ||
      (tier === 'T4' ? input.payer_org_id : input.retailer_id) !== actor.org_id ||
      (tier === 'T4' ? input.period_quarter : input.window) !== period ||
      input.approved_by !== e.approver ||
      input.prepared_by !== e.preparer ||
      createHash('sha256').update(JSON.stringify(values)).digest('hex') !== e.input_sha256
    ) {
      throw new Error('INPUT_MISMATCH')
    }
    if (tier === 'T4' && values.length !== e.receipts.length) throw new Error('LINEAGE_MISMATCH')
    if (
      tier === 'T5' &&
      values.some(
        (cell) =>
          !Number.isSafeInteger(cell.shopper_count) ||
          cell.shopper_count > e.receipts.length ||
          cell.shopper_count < e.min_cell_shoppers ||
          !Number.isSafeInteger(cell.order_count) ||
          cell.order_count < e.min_cell_orders,
      )
    )
      throw new Error('LINEAGE_MISMATCH')
    const dto =
      tier === 'T4'
        ? projectEnclaveT4Report(
            buildEnclaveT4PayerReport({
              payerOrgId: actor.org_id,
              periodQuarter: period,
              cohortRecords: values,
              expertCertRef: e.expert_cert_ref,
              epsilon,
            }),
          )
        : projectEnclaveT5Insight(
            buildEnclaveT5RetailReport({
              retailerId: actor.org_id,
              window: period,
              categoryStats: values,
              epsilon,
            }),
          )
    const artifact = {
      schema: 'StakeholderRelease/1',
      release_id: e.release_id,
      tier,
      period,
      epsilon,
      ...(tier === 'T4' ? { metrics: dto.metrics } : { categories: dto.categories }),
    }
    await db.query(
      `INSERT INTO commercial.release_artifacts (tenant_id,release_id,budget_period,epsilon,artifact)
       VALUES ($1,$2,$3,$4,$5)`,
      [tenant, e.release_id, budget, epsilon, artifact],
    )
    return artifact
  })
}
