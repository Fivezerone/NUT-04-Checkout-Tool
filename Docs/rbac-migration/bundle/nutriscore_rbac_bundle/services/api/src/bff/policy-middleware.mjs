// services/api/src/bff/policy-middleware.mjs   (NEW)
// The single Policy Enforcement Point. Every /v1 and /bff route calls enforce(); no route may decide access itself.
// Fails closed: engine unreachable => deny. T0 reads fail closed if the audit entry cannot be written (P-17).

export const ZONE_OF = Object.freeze({
  identity_vault: 1, clinical_profile: 1, outcome_record: 1, stage1_policy: 1, care_timelog: 1, safety_event: 1,
  dietary_profile_token: 2, hsm_key: 2, consent_registry: 2, audit_log: 2,
  nutrition_catalogue: 3, telemetry_event: 3,
  hospital_digest: 4, payer_report: 4, retail_report: 4, sponsorship_slot: 4, shadow_revenue_ledger: 4,
  org_admin: 0, billing_account: 0,
})

const CLINICAL_STAFF = new Set(['role:writing_clinician', 'role:clinical_staff_dietitian'])
const T0_RESOURCES = new Set(['identity_vault', 'clinical_profile', 'outcome_record', 'care_timelog', 'hospital_digest'])

export class PolicyDeniedError extends Error {
  constructor(decision) {
    super(decision.reason || 'denied')
    this.name = 'PolicyDeniedError'
    this.status = 403
    this.decision = decision
  }
}

function requiredPurpose(resource, level) {
  if (['clinical_profile', 'dietary_profile_token', 'care_timelog'].includes(resource)) return 'C1'
  if (resource === 'telemetry_event') return 'C2'
  if (resource === 'payer_report') return level === 'member' ? 'C3' : 'C4'
  if (resource === 'retail_report') return 'C4'
  return null
}

/**
 * @param {object} deps
 * @param {{decide(input: object): Promise<{allow:boolean, rule:string, reason:string, policy_ver:string, obligations?:string[]}>}} deps.opa
 * @param {{appendCadAudit(tenantId: string, entry: object): Promise<unknown>}} deps.store
 * @param {{get(tenantId: string, clinicianId: string, patientRef: string): Promise<{active:boolean, can_write:boolean}|null>}} deps.relationships
 * @param {{recordsFor(patientRef: string, purpose: string): Promise<object[]>}} deps.consents
 * @param {{activeFor(requesterId: string, patientRef: string|null): Promise<object|null>}} deps.grants
 */
export function createEnforcer({ opa, store, relationships, consents, grants, region = 'KE' }) {
  if (!opa) throw new Error('POLICY_ENGINE_REQUIRED: no local fallback matrix is permitted')

  return async function enforce(ctx) {
    const { actor, resource, action, patientRef = null, tenantId = null, orgId = null, level, release, contact, approvals, view, purpose, req } = ctx
    const roles = actor.roles?.length ? actor.roles : [actor.app_role]
    const isClinical = roles.some((r) => CLINICAL_STAFF.has(r))

    const input = {
      actor: {
        user_id: actor.user_id, app_role: actor.app_role, roles,
        tenant_id: actor.tenant_id, org_id: actor.org_id, org_kind: actor.org_kind,
        acr: actor.acr, amr: actor.amr, lic_ok: actor.lic_ok === true,
      },
      resource, action, zone: ZONE_OF[resource],
      resource_scope: { tenant_id: tenantId, org_id: orgId },
      patient_ref: patientRef,
      subject_is_actor: Boolean(patientRef) && patientRef === actor.user_id,
      level, release, contact, approvals: approvals ?? [], view, purpose,
      author_id: ctx.authorId, change_scope: ctx.changeScope, auto_weights: ctx.autoWeights,
      new_state: ctx.newState, cause_purpose: ctx.causePurpose, recipient: ctx.recipient,
      decision: ctx.decision, protocol: ctx.protocol,
      network: { region: req?.headers?.['x-ns-region'] ?? region, remote_support: req?.headers?.['x-ns-remote-support'] === '1' },
      now: new Date().toISOString(),
    }

    // Context the policy needs but must never take from the caller:
    if (patientRef && isClinical && tenantId) input.relationship = (await relationships.get(tenantId, actor.user_id, patientRef)) ?? { active: false, can_write: false }
    const need = requiredPurpose(resource, level)
    if (need && patientRef) input.consent = { records: await consents.recordsFor(patientRef, need) }
    input.break_glass = (await grants.activeFor(actor.user_id, patientRef)) ?? undefined

    let decision
    try {
      decision = await opa.decide(input)
    } catch {
      decision = { allow: false, rule: 'PDP_UNAVAILABLE', reason: 'policy engine unreachable', policy_ver: 'n/a', obligations: ['AUDIT_DECISION'] }
    }

    // P-17: record the REAL decision, allow or deny. Tenant for platform actors falls back to the zero tenant.
    try {
      await store.appendCadAudit(tenantId ?? actor.tenant_id, {
        actor_id: actor.user_id, actor_role: actor.app_role, session_id: actor.sid,
        action: `${decision.allow ? 'ALLOW' : 'DENY'}:${resource}:${action}`,
        mutation_type: action === 'read' ? 'read' : action,
        resource_type: resource, subject_ref: patientRef,
        reason: decision.reason, purpose: purpose ?? need ?? 'care',
        policy_ver: decision.policy_ver, policy_rule: decision.rule, policy_decision: decision.allow ? 'allow' : 'deny',
      })
    } catch (err) {
      if (decision.allow && (T0_RESOURCES.has(resource) || decision.obligations?.includes('AUDIT_T0_READ_FAIL_CLOSED'))) {
        decision = { ...decision, allow: false, rule: 'AUDIT_UNAVAILABLE', reason: 'T0 access fails closed when audit cannot be written' }
      }
    }

    if (!decision.allow) throw new PolicyDeniedError(decision)
    return decision
  }
}

// OPA HTTP client. POST {OPA_URL}/v1/data/nutriscore/authz  => { result: { allow, rule, reason, policy_ver, obligations } }
export function createOpaClient({ url, timeoutMs = 800, fetchImpl = fetch }) {
  if (!url) throw new Error('OPA_URL is required')
  return {
    async decide(input) {
      const res = await fetchImpl(`${url.replace(/\/$/, '')}/v1/data/nutriscore/authz`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) throw new Error(`OPA_${res.status}`)
      const { result } = await res.json()
      if (!result || typeof result.allow !== 'boolean') throw new Error('OPA_BAD_RESULT')
      return { ...result, obligations: Array.isArray(result.obligations) ? result.obligations : [] }
    },
  }
}
