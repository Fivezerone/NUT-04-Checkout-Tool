// services/api/src/bff/policy-middleware.mjs
// Unified Policy Enforcement Point (PEP) for Zone 0–4 routes.
// Supports SHIM-02 per-route-group rollout:
//   - shadow: runs legacy check + OPA decision in parallel, logs diffs to L11 callback, executes legacy decision.
//   - enforce: OPA decision is authoritative; unreachable/missing OPA fails closed (deny/503).
// T0 reads always fail closed if audit entry cannot be persisted (P-17).

export const ZONE_OF = Object.freeze({
  identity_vault: 1,
  patient_directory: 1,
  clinical_profile: 1,
  clinical_ingestion: 1,
  outcome_record: 1,
  stage1_policy: 1,
  health_mode: 1,
  target: 1,
  care_timelog: 1,
  care_log: 1,
  adaptation_proposal: 1,
  safety_event: 1,
  dietary_profile_token: 2,
  token_exchange: 2,
  hsm_key: 2,
  consent_registry: 2,
  consent: 2,
  dsr: 2,
  patient_link: 2,
  audit_log: 2,
  audit: 2,
  audit_meta: 2,
  nutrition_catalogue: 3,
  telemetry_event: 3,
  telemetry_viewer: 3,
  hospital_digest: 4,
  clinical_digest: 4,
  payer_report: 4,
  enclave_payer: 4,
  retail_report: 4,
  enclave_retail: 4,
  sponsorship_slot: 4,
  shadow_revenue_ledger: 4,
  org_admin: 0,
  tenant: 0,
  staff: 0,
  billing_account: 0,
  billing: 0,
  canary: 0,
  platform: 0,
})

const CLINICAL_STAFF = new Set([
  'role:writing_clinician',
  'role:clinical_staff_dietitian',
  'writing_clinician',
  'viewing_dietician',
])

const T0_RESOURCES = new Set([
  'identity_vault',
  'patient_directory',
  'clinical_profile',
  'clinical_ingestion',
  'outcome_record',
  'target',
  'care_timelog',
  'care_log',
  'adaptation_proposal',
  'hospital_digest',
  'clinical_digest',
])

const LEGACY_TO_CANONICAL_FOR_SHADOW = Object.freeze({
  patient: 'role:patient',
  writing_clinician: 'role:writing_clinician',
  viewing_dietician: 'role:clinical_staff_dietitian',
  compliance_auditor: 'role:hospital_compliance_admin',
  commercial_stakeholder: 'role:retailer_enclave_consumer',
})

const LEGACY_RESOURCE_TO_CANONICAL = Object.freeze({
  patient_directory: 'identity_vault',
  target: 'clinical_profile',
  clinical_ingestion: 'outcome_record',
  clinical_digest: 'hospital_digest',
  care_log: 'care_timelog',
  adaptation_proposal: 'clinical_profile',
  health_mode: 'stage1_policy',
  consent: 'consent_registry',
  dsr: 'consent_registry',
  patient_link: 'consent_registry',
  audit: 'audit_log',
  audit_meta: 'audit_log',
  enclave_retail: 'retail_report',
  enclave_payer: 'payer_report',
  tenant: 'org_admin',
  staff: 'org_admin',
  billing: 'billing_account',
  telemetry_viewer: 'telemetry_event',
  token_exchange: 'dietary_profile_token',
})

export function resolveRouteGroup(path = '', resource = '') {
  const p = String(path || '').replace(/^\/api/, '')
  if (p.startsWith('/v1/auth/') || p.startsWith('/bff/auth/')) return 'AUTH'
  if (p.startsWith('/bff/consent/') || p.startsWith('/v1/consent')) return 'CONSENT'
  if (p.startsWith('/bff/edge/') || p.startsWith('/v1/telemetry')) return 'EXCHANGE'
  if (
    p.startsWith('/bff/clinical/') ||
    p.startsWith('/v1/targets') ||
    p.startsWith('/v1/health-modes') ||
    p.startsWith('/v1/patients') ||
    p.startsWith('/v1/patient-links')
  ) {
    return 'CLINICAL'
  }
  if (
    p.startsWith('/bff/enclave/') ||
    p.startsWith('/bff/catalogue/') ||
    p.startsWith('/bff/sponsorship/') ||
    p.startsWith('/v1/insights/')
  )
    return 'ENCLAVE'
  if (
    p.startsWith('/bff/admin/') ||
    p.startsWith('/v1/tenants') ||
    p.startsWith('/v1/tenant') ||
    p.startsWith('/v1/staff') ||
    p.startsWith('/v1/billing') ||
    p.startsWith('/v1/audit') ||
    p.startsWith('/v1/canary') ||
    p.startsWith('/v1/metrics') ||
    p.startsWith('/v1/capabilities') ||
    p.startsWith('/v1/overview')
  ) {
    return 'ADMIN'
  }
  if (resource === 'consent_registry' || resource === 'consent') return 'CONSENT'
  if (T0_RESOURCES.has(resource)) return 'CLINICAL'
  return 'V1_LEGACY'
}

export class PolicyDeniedError extends Error {
  constructor(decision) {
    super(decision?.reason || 'denied')
    this.name = 'PolicyDeniedError'
    this.status = decision?.status || 403
    this.statusCode = this.status
    this.code = decision?.code || 'PDP_DENY'
    this.decision = decision
  }
}

export class AuditUnavailableError extends Error {
  constructor(message) {
    super(message || 'T0 access fails closed when audit cannot be written')
    this.name = 'AuditUnavailableError'
    this.status = 500
    this.statusCode = 500
    this.code = 'AUDIT_UNAVAILABLE'
  }
}

function requiredPurpose(resource, level) {
  if (['clinical_profile', 'dietary_profile_token', 'care_timelog'].includes(resource)) return 'C1'
  if (resource === 'telemetry_event') return 'C2'
  if (resource === 'payer_report') return level === 'member' ? 'C3' : 'C4'
  if (resource === 'retail_report') return 'C4'
  return null
}

function defaultOrgKind(role) {
  if (!role) return 'hospital'
  if (
    role.startsWith('svc:') ||
    [
      'role:cto',
      'role:platform_operator',
      'role:security_privacy_lead',
      'role:clinical_lead',
      'role:catalogue_reviewer',
      'role:lead_data_scientist',
      'role:general_counsel',
      'super_admin',
    ].includes(role)
  ) {
    return 'platform'
  }
  if (['role:retailer_enclave_consumer', 'commercial_stakeholder'].includes(role)) return 'retailer'
  if (role === 'role:insurer_enclave_consumer') return 'insurer'
  if (role === 'role:cpg_brand_sponsor') return 'cpg'
  if (role === 'role:independent_evaluator') return 'evaluator'
  if (['role:key_custodian', 'role:safety_ethics_board_member'].includes(role)) return 'independent'
  return 'hospital'
}

/**
 * OPA HTTP client.
 * POST {OPA_URL}/v1/data/nutriscore/authz => { result: { allow, rule, reason, policy_ver, obligations } }
 */
export function createOpaClient({ url, timeoutMs = 800, fetchImpl = fetch } = {}) {
  if (!url) throw new Error('OPA_URL is required')
  return {
    async decide(input) {
      const res = await fetchImpl(`${url.replace(/\/+$/, '')}/v1/data/nutriscore/authz`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) throw new Error(`OPA_${res.status}`)
      const { result } = await res.json()
      if (!result || typeof result.allow !== 'boolean') throw new Error('OPA_BAD_RESULT')
      return {
        ...result,
        obligations: Array.isArray(result.obligations) ? result.obligations : [],
      }
    },
  }
}

function resolveGroupMode(group, enforceGroups = {}) {
  const override = enforceGroups[group] || process.env[`OPA_ENFORCE_${group}`]
  if (override === 'enforce' || override === 'true' || override === '1') return 'enforce'
  return 'shadow'
}

/**
 * Creates the single PEP enforcer function (`enforce(ctx)`).
 */
export function createEnforcer({
  opa = null,
  store = null,
  legacyPdp = null,
  relationships = { get: async () => ({ active: true, can_write: true }) },
  consents = { recordsFor: async () => [] },
  grants = { activeFor: async () => null },
  enforceGroups = {},
  onShadowDiff = null,
  region = 'KE',
} = {}) {
  return async function enforce(ctx) {
    const {
      actor,
      resource,
      action = 'read',
      path = '',
      patientRef = null,
      tenantId = null,
      orgId = null,
      level = undefined,
      release = undefined,
      contact = undefined,
      approvals = [],
      view = undefined,
      purpose = 'care',
      consentRef = null,
      requiredPurpose: explicitPurpose = null,
      requireLicence = false,
      cohortEligibilityDecision = false,
      authorId = undefined,
      changeScope = undefined,
      autoWeights = undefined,
      newState = undefined,
      causePurpose = undefined,
      recipient = undefined,
      decision: ctxDecision = undefined,
      protocol = undefined,
      req = null,
      auditAllow = false,
      failClosedOnAuditErr = false,
      legacyEvaluator = null,
    } = ctx

    const group = resolveRouteGroup(path, resource)
    const mode = resolveGroupMode(group, enforceGroups)

    const canonicalResource = LEGACY_RESOURCE_TO_CANONICAL[resource] || resource
    const rawRole = actor?.app_role || ''
    const canonicalRole =
      mode === 'enforce' ? rawRole : LEGACY_TO_CANONICAL_FOR_SHADOW[rawRole] || rawRole
    const roles = actor?.roles?.length ? actor.roles : canonicalRole ? [canonicalRole] : []
    const isClinical = roles.some((r) => CLINICAL_STAFF.has(r))

    const effectiveTenant = tenantId ?? actor?.tenant_id ?? '00000000-0000-0000-0000-000000000000'
    const effSubjectRef =
      patientRef ||
      (canonicalRole === 'role:patient' && ['audit_log', 'org_admin'].includes(canonicalResource)
        ? actor?.user_id
        : null)

    const opaInput = {
      actor: {
        user_id: actor?.user_id || actor?.sub || '',
        app_role: canonicalRole,
        roles,
        tenant_id: actor?.tenant_id || '',
        org_id: actor?.org_id || '',
        org_kind: actor?.org_kind || defaultOrgKind(canonicalRole),
        acr: Number(actor?.acr || 0),
        amr: Array.isArray(actor?.amr) ? actor.amr : [],
        lic_ok: actor?.lic_ok === true,
      },
      resource: canonicalResource,
      action,
      zone: ZONE_OF[canonicalResource] ?? ZONE_OF[resource] ?? 2,
      resource_scope: {
        tenant_id: tenantId ?? actor?.tenant_id ?? undefined,
        org_id: orgId ?? actor?.org_id ?? undefined,
      },
      patient_ref: effSubjectRef || '',
      subject_is_actor:
        Boolean(effSubjectRef && actor?.user_id && effSubjectRef === actor.user_id) ||
        (!effSubjectRef && canonicalRole === 'role:patient'),
      level,
      release,
      contact,
      approvals,
      view,
      purpose,
      author_id: authorId,
      change_scope: changeScope,
      auto_weights: autoWeights,
      new_state: newState,
      cause_purpose: causePurpose,
      recipient,
      decision: ctxDecision,
      protocol,
      network: {
        region: req?.headers?.['x-ns-region'] || region,
        remote_support: req?.headers?.['x-ns-remote-support'] === '1',
      },
      now: new Date().toISOString(),
    }

    if (patientRef && isClinical && tenantId) {
      opaInput.relationship = (await relationships.get(tenantId, actor.user_id, patientRef)) ?? {
        active: false,
        can_write: false,
      }
    }
    const need = explicitPurpose || requiredPurpose(canonicalResource, level)
    if (need && patientRef) {
      opaInput.consent = { records: await consents.recordsFor(patientRef, need, consentRef) }
    }
    if (actor?.user_id) {
      opaInput.break_glass = (await grants.activeFor(actor.user_id, patientRef)) ?? undefined
    }

    let finalDecision
    if (mode === 'enforce') {
      if (!opa) {
        finalDecision = {
          allow: false,
          rule: 'PDP_UNAVAILABLE',
          reason: 'Policy engine required in enforce mode (fail closed)',
          policy_ver: 'n/a',
          obligations: ['AUDIT_DECISION'],
        }
      } else {
        try {
          finalDecision = await opa.decide(opaInput)
        } catch (err) {
          console.warn('[PEP enforce] OPA unreachable (failing closed):', err?.message)
          finalDecision = {
            allow: false,
            rule: 'PDP_UNAVAILABLE',
            reason: `Policy engine unreachable: ${err?.message || 'error'}`,
            policy_ver: 'n/a',
            obligations: ['AUDIT_DECISION'],
          }
        }
      }
    } else {
      // Shadow mode: legacy guard decides while OPA evaluates in parallel for L11 shadow diff log
      if (typeof legacyEvaluator === 'function') {
        finalDecision = await legacyEvaluator()
      } else if (legacyPdp) {
        finalDecision = await legacyPdp.evaluate({
          actor,
          resource,
          action,
          tenantId,
          consentRef,
          requiredPurpose: explicitPurpose,
          subjectRef: patientRef,
          requireLicence,
          cohortEligibilityDecision,
        })
      } else {
        finalDecision = {
          allow: false,
          rule: 'LEGACY_PDP_MISSING',
          policy_ver: 'n/a',
          reason: 'No legacy evaluator configured',
        }
      }

      if (opa) {
        try {
          const opaDecision = await opa.decide(opaInput)
          if (Boolean(opaDecision.allow) !== Boolean(finalDecision.allow)) {
            const diffEntry = {
              group,
              path: path || resource,
              resource: canonicalResource,
              action,
              role: actor?.app_role || 'anonymous',
              legacyAllow: Boolean(finalDecision.allow),
              legacyRule: finalDecision.rule || 'legacy',
              opaAllow: Boolean(opaDecision.allow),
              opaRule: opaDecision.rule || 'opa',
              opaReason: opaDecision.reason || '',
              recordedAt: new Date().toISOString(),
            }
            if (typeof onShadowDiff === 'function') {
              await onShadowDiff(diffEntry)
            }
          }
        } catch (err) {
          console.warn('[PEP shadow] OPA shadow check error:', err?.message)
        }
      }
    }

    const isT0 =
      T0_RESOURCES.has(resource) ||
      T0_RESOURCES.has(canonicalResource) ||
      failClosedOnAuditErr ||
      finalDecision.obligations?.includes('AUDIT_T0_READ_FAIL_CLOSED')

    const shouldAudit = !finalDecision.allow || auditAllow || (isT0 && action === 'read')
    if (shouldAudit && typeof store?.appendCadAudit === 'function') {
      try {
        await store.appendCadAudit(effectiveTenant, {
          actor_id: actor?.user_id || actor?.sub || 'anonymous',
          actor_role: actor?.app_role || 'anonymous',
          session_id: actor?.sid || null,
          action: `${finalDecision.allow ? 'ALLOW' : 'DENY'}:${resource}:${action}`,
          mutation_type: action === 'read' ? 'read' : action,
          resource_type: resource,
          subject_ref: patientRef || null,
          reason: finalDecision.reason || 'policy_evaluation',
          purpose: purpose || (need === 'C2' ? 'telemetry' : 'care'),
          policy_ver: finalDecision.policy_ver || 'nutriscore-rbac@2026-12-09',
          policy_rule: finalDecision.rule || (finalDecision.allow ? 'allow' : 'deny'),
          policy_decision: finalDecision.allow ? 'allow' : 'deny',
        })
      } catch (err) {
        if (finalDecision.allow && isT0) {
          throw new AuditUnavailableError(`T0 access failed closed: ${err.message}`)
        }
        console.warn('[PEP] Non-fatal audit write failure on denial path:', err?.message)
      }
    }

    if (!finalDecision.allow) {
      throw new PolicyDeniedError(finalDecision)
    }
    return finalDecision
  }
}
