import { createHash, createPublicKey } from 'node:crypto'
import { verifiedDocument } from './signed-input.mjs'
import {
  pilotScorecard,
  qualifyCapacity,
  shadowEvaluation,
} from '../services/api/src/analytics/qualification.mjs'

const fingerprint = (pem) => createPublicKey(pem).export({ type: 'spki', format: 'der' })
const id = (v) => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)
const named = (v) => typeof v === 'string' && v.trim().length > 0 && v === v.trim()

export function validateEvidence(envelope, env, now = Date.now()) {
  const { document, signature, countersignature } = envelope
  const schema = JSON.parse(document).schema
  const key = new Map([
    ['Evaluation/2', env.NUT_EVALUATOR_PUBLIC_KEY],
    ['ReleaseApproval/2', env.NUT_RELEASE_PUBLIC_KEY],
    ['Statement/2', env.NUT_FINANCE_PUBLIC_KEY],
  ]).get(schema)
  if (!key) throw new Error('UNSUPPORTED_EVIDENCE')
  const value = verifiedDocument({ document, signature }, key, schema, now)
  if (!id(value.tenant_id) || value.tenant_id !== env.NUT_IMPORT_TENANT)
    throw new Error('TENANT_MISMATCH')
  const digest = createHash('sha256').update(document).digest('hex')
  if (schema === 'Evaluation/2') {
    const { kind, run_id, measures } = value
    if (!id(run_id) || !measures || !['pilot', 'capacity', 'model'].includes(kind)) {
      throw new Error('INVALID_EVALUATION')
    }
    const summary =
      kind === 'pilot'
        ? pilotScorecard(measures)
        : kind === 'capacity'
          ? qualifyCapacity(value.plan, measures)
          : shadowEvaluation(measures)
    const review =
      summary.reviewReady === true || summary.ready === true || summary.status === 'review'
    return {
      value,
      digest,
      evidence: { digest, signature, summary },
      decision: review ? 'review' : 'hold',
    }
  }
  if (!id(value.release_id) || !named(value.recipient)) throw new Error('INVALID_RELEASE')
  if (schema === 'ReleaseApproval/2') {
    if (
      !['T4', 'T5'].includes(value.tier) ||
      !/^20\d{2}-Q[1-4]$/.test(value.period) ||
      !/^[a-f0-9]{64}$/.test(value.input_sha256) ||
      !named(value.approver) ||
      !named(value.preparer) ||
      value.approver === value.preparer ||
      !named(value.evaluator_ref) ||
      value.template_fixed !== true ||
      value.contributions_bounded !== true ||
      !Number.isSafeInteger(value.min_cell_orders) ||
      value.min_cell_orders < 10 ||
      !Number.isSafeInteger(value.min_cell_shoppers) ||
      value.min_cell_shoppers < 20 ||
      !Array.isArray(value.receipts) ||
      value.receipts.length < value.min_cell_shoppers ||
      !value.receipts.every(named) ||
      new Set(value.receipts).size !== value.receipts.length ||
      (value.tier === 'T4' &&
        (!named(value.expert_cert_ref) ||
          !Number.isFinite(value.linkage_risk) ||
          value.linkage_risk < 0 ||
          value.linkage_risk > 0.09))
    )
      throw new Error('INVALID_APPROVAL')
    return { value, digest, evidence: { document, signature } }
  }
  const second = env.NUT_COUNTERSIGN_PUBLIC_KEY
  if (!second || fingerprint(key).equals(fingerprint(second)))
    throw new Error('SEPARATE_KEYS_REQUIRED')
  verifiedDocument({ document, signature: countersignature }, second, schema, now)
  if (
    !id(value.entry_id) ||
    !Number.isSafeInteger(value.amount_minor) ||
    !value.amount_minor ||
    value.currency !== 'KES' ||
    (value.amount_minor < 0 ? !id(value.reversal_of) : value.reversal_of != null)
  ) {
    throw new Error('INVALID_STATEMENT')
  }
  return { value, digest, evidence: { digest, signature, countersignature } }
}

export async function recordEvidence(db, { value: v, evidence, decision }) {
  const tenant = v.tenant_id
  let result
  if (v.schema === 'Evaluation/2') {
    result = await db.query(
      `INSERT INTO commercial.evaluation_runs (tenant_id,run_id,kind,evidence,decision)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,run_id) DO NOTHING`,
      [tenant, v.run_id, v.kind, evidence, decision],
    )
  } else if (v.schema === 'ReleaseApproval/2') {
    result = await db.query(
      `INSERT INTO commercial.release_approvals
       (tenant_id,release_id,recipient,tier,period,expires_at,evidence)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant_id,release_id) DO NOTHING`,
      [tenant, v.release_id, v.recipient, v.tier, v.period, v.expires_at, evidence],
    )
  } else if (v.schema === 'Statement/2') {
    result = await db.query(
      `INSERT INTO commercial.statement_entries
       (tenant_id,entry_id,release_id,amount_minor,currency,reversal_of,signature)
       SELECT a.tenant_id,$2,a.release_id,$4,'KES',$5,$6
       FROM commercial.release_artifacts a JOIN commercial.release_approvals r USING (tenant_id,release_id)
       WHERE a.tenant_id=$1 AND a.release_id=$3 AND r.recipient=$7 AND
         ($5::uuid IS NULL OR EXISTS (
           SELECT 1 FROM commercial.statement_entries prev
           WHERE prev.tenant_id=a.tenant_id AND prev.release_id=a.release_id AND prev.entry_id=$5
             AND prev.amount_minor > 0 AND prev.amount_minor = -($4::bigint)))
       ON CONFLICT (tenant_id,entry_id) DO NOTHING`,
      [
        tenant,
        v.entry_id,
        v.release_id,
        v.amount_minor,
        v.reversal_of ?? null,
        JSON.stringify(evidence),
        v.recipient,
      ],
    )
  }
  if (result?.rowCount === 1) return decision ?? 'recorded'
  const lookup = {
    'Evaluation/2': ['evaluation_runs', 'run_id', 'evidence', v.run_id],
    'ReleaseApproval/2': ['release_approvals', 'release_id', 'evidence', v.release_id],
    'Statement/2': ['statement_entries', 'entry_id', 'signature::jsonb', v.entry_id],
  }[v.schema]
  if (!lookup) throw new Error('UNSUPPORTED_EVIDENCE')
  const [table, column, field, key] = lookup
  const replay = await db.query(
    `SELECT 1 FROM commercial.${table} WHERE tenant_id=$1 AND ${column}=$2 AND ${field}=$3::jsonb`,
    [tenant, key, JSON.stringify(evidence)],
  )
  if (replay.rowCount !== 1) throw new Error('CONFLICT_OR_MISSING_LINEAGE')
  return 'unchanged'
}
