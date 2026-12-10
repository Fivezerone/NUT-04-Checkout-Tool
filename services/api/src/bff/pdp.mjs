// services/api/src/bff/pdp.mjs
// Policy Decision Point (PDP) integrating OPA HTTP evaluation with fail-closed local Rego-equivalent fallback.
// References: Spec §5.4 (Default-deny PEPs), §4.1 (I4 anti-discrimination).

const ROLE_ACTION_ALLOW_MATRIX = {
  super_admin: {
    tenant: new Set(['read', 'write', 'create', 'update']),
    staff: new Set(['read', 'write', 'invite', 'update']),
    audit_meta: new Set(['read']),
    canary: new Set(['read', 'write']),
    platform: new Set(['read', 'write']),
  },
  compliance_auditor: {
    audit: new Set(['read']),
    audit_meta: new Set(['read']),
    consent: new Set(['read']),
    dsr: new Set(['read', 'write']),
    staff: new Set(['read', 'invite', 'propose']),
  },
  'role:hospital_compliance_admin': {
    audit: new Set(['read']),
    audit_meta: new Set(['read']),
    consent: new Set(['read']),
    dsr: new Set(['read', 'write']),
    staff: new Set(['read', 'invite', 'propose']),
    billing: new Set(['read']),
    tenant: new Set(['read', 'update']),
  },
  'role:hospital_billing_admin': {
    billing: new Set(['read', 'write', 'update', 'export']),
    billing_account: new Set(['read', 'write', 'update', 'export']),
    care_timelog: new Set(['read', 'export']),
  },
  'role:platform_operator': {
    tenant: new Set(['read', 'write', 'create', 'update']),
    org_admin: new Set(['read', 'update']),
    staff: new Set(['read', 'write', 'update']),
    audit_meta: new Set(['read']),
    audit: new Set(['read']),
    canary: new Set(['read', 'write']),
    platform: new Set(['read', 'write']),
    hsm_key: new Set(['rotate']),
  },
  'role:cto': {
    tenant: new Set(['read', 'update']),
    org_admin: new Set(['read', 'update']),
    audit: new Set(['read']),
    audit_meta: new Set(['read']),
    stage1_policy: new Set(['read']),
    hsm_key: new Set(['read']),
  },
  'role:security_privacy_lead': {
    tenant: new Set(['read']),
    org_admin: new Set(['read']),
    audit: new Set(['read', 'export']),
    audit_meta: new Set(['read']),
    consent: new Set(['read']),
    dsr: new Set(['read']),
    enclave_retail: new Set(['approve']),
    enclave_payer: new Set(['approve']),
  },
  'role:clinical_lead': {
    patient_directory: new Set(['read']),
    clinical_profile: new Set(['read']),
    stage1_policy: new Set(['read', 'write', 'approve', 'sign']),
    health_mode: new Set(['read', 'write', 'approve']),
    sponsorship_slot: new Set(['read', 'veto']),
    nutrition_catalogue: new Set(['read']),
    audit: new Set(['read']),
    staff: new Set(['read', 'approve']),
  },
  'role:catalogue_reviewer': {
    nutrition_catalogue: new Set(['create', 'read', 'update', 'approve']),
    audit: new Set(['read']),
  },
  'role:cpg_brand_sponsor': {
    nutrition_catalogue: new Set(['create', 'read']),
    sponsorship_slot: new Set(['create', 'read', 'update']),
  },
  'role:key_custodian': {
    hsm_key: new Set(['approve']),
    audit: new Set(['read']),
  },
  'role:safety_ethics_board_member': {
    stage1_policy: new Set(['read']),
    safety_event: new Set(['read', 'approve']),
    audit: new Set(['read']),
  },
  'role:independent_evaluator': {
    enclave_retail: new Set(['read']),
    enclave_payer: new Set(['read']),
    nutrition_catalogue: new Set(['read']),
    audit: new Set(['read']),
  },
  'role:general_counsel': {
    consent: new Set(['read']),
    audit: new Set(['read']),
    enclave_payer: new Set(['read']),
  },
  tenant_admin: {
    tenant: new Set(['read', 'write', 'update']),
    staff: new Set(['read', 'invite', 'update']),
    billing: new Set(['read', 'write', 'update']),
    audit: new Set(['read']),
    consent: new Set(['read']),
    health_mode: new Set(['read']),
  },
  writing_clinician: {
    clinical_profile: new Set([
      'read',
      'write',
      'sign',
      'compile',
      'create',
      'update',
      'approve',
      'propose',
    ]),
    clinical_ingestion: new Set(['read', 'write']),
    clinical_digest: new Set(['read', 'export']),
    patient_directory: new Set(['read']),
    target: new Set(['read', 'write', 'create', 'cosign', 'approve']),
    health_mode: new Set(['read', 'write']),
    patient_link: new Set(['read', 'write', 'create']),
    consent: new Set(['read', 'create', 'revoke']),
    dsr: new Set(['read', 'write']),
    adaptation_proposal: new Set(['read', 'write', 'propose', 'approve']),
    care_log: new Set(['read', 'write']),
  },
  'role:writing_clinician': {
    clinical_profile: new Set([
      'read',
      'write',
      'sign',
      'compile',
      'create',
      'update',
      'approve',
      'propose',
    ]),
    clinical_ingestion: new Set(['read', 'write']),
    clinical_digest: new Set(['read', 'export']),
    patient_directory: new Set(['read']),
    target: new Set(['read', 'write', 'create', 'cosign', 'approve']),
    health_mode: new Set(['read', 'write']),
    patient_link: new Set(['read', 'write', 'create']),
    consent: new Set(['read', 'create', 'revoke']),
    dsr: new Set(['read', 'write']),
    adaptation_proposal: new Set(['read', 'write', 'propose', 'approve']),
    care_log: new Set(['read', 'write']),
  },
  viewing_dietician: {
    clinical_profile: new Set(['read', 'propose']),
    clinical_digest: new Set(['read', 'export']),
    patient_directory: new Set(['read']),
    target: new Set(['read']),
    health_mode: new Set(['read']),
    patient_link: new Set(['read']),
    consent: new Set(['read']),
    care_log: new Set(['read', 'write']),
    adaptation_proposal: new Set(['read', 'propose']),
  },
  'role:clinical_staff_dietitian': {
    clinical_profile: new Set(['read', 'propose']),
    clinical_digest: new Set(['read', 'export']),
    patient_directory: new Set(['read']),
    target: new Set(['read']),
    health_mode: new Set(['read']),
    patient_link: new Set(['read']),
    consent: new Set(['read']),
    care_log: new Set(['read', 'write']),
    adaptation_proposal: new Set(['read', 'propose']),
  },
  commercial_stakeholder: {
    enclave_retail: new Set(['read']),
    enclave_payer: new Set(['read']),
  },
  'role:retailer_enclave_consumer': {
    enclave_retail: new Set(['read']),
  },
  'role:insurer_enclave_consumer': {
    enclave_payer: new Set(['read']),
  },
  'role:lead_data_scientist': {
    stage1_policy: new Set(['read', 'propose']),
    health_mode: new Set(['read', 'propose']),
  },
  patient: {
    consent: new Set(['read', 'create', 'revoke']),
    dsr: new Set(['read', 'write']),
    telemetry_viewer: new Set(['read']),
    token_exchange: new Set(['write']),
    patient_self: new Set(['read']),
  },
  'role:patient': {
    consent: new Set(['read', 'create', 'revoke']),
    dsr: new Set(['read', 'write']),
    telemetry_viewer: new Set(['read']),
    token_exchange: new Set(['write']),
    patient_self: new Set(['read']),
  },
  service: {
    telemetry_ingest: new Set(['write']),
    token_exchange: new Set(['write']),
    pipeline_etl: new Set(['read', 'write']),
    audit_anchor: new Set(['read', 'write']),
  },
}

const STEP_UP_REQUIRED_ACTIONS = new Set([
  'write',
  'sign',
  'approve',
  'cosign',
  'revoke',
  'erasure',
  'crypto_shred',
  'switch_tenant',
  'invite',
  'compile',
  'export',
])

const CLINICAL_WRITE_RESOURCES = new Set([
  'clinical_profile',
  'clinical_ingestion',
  'target',
  'adaptation_proposal',
])
const CLINICAL_WRITE_ACTIONS = new Set(['write', 'sign', 'compile', 'cosign', 'approve', 'create'])

export class PolicyDecisionPoint {
  constructor(options = {}) {
    this.opaUrl = options.opaUrl || process.env.OPA_URL || ''
    this.policyVersion = options.policyVersion || 'opa@2026-12'
    this.consentService = options.consentService || null
    this.sessionManager = options.sessionManager || null
    this.allowLocalFallbackInTest = Boolean(options.allowLocalFallbackInTest)
  }

  /**
   * Evaluates an authorization decision (default deny).
   * Returns { allow, rule, policy_ver, reason }.
   */
  async evaluate(input) {
    const {
      actor,
      resource,
      action = 'read',
      tenantId = null,
      consentRef = null,
      requiredPurpose = null,
      subjectRef = null,
      requireLicence = false,
      cohortEligibilityDecision = false,
    } = input || {}

    // Invariant I4: cohorts never determine individual eligibility/pricing/denial
    if (cohortEligibilityDecision) {
      return {
        allow: false,
        rule: 'deny_invariant_i4_cohort_eligibility',
        policy_ver: this.policyVersion,
        reason:
          'Cohort labels must never be used for individual eligibility, pricing, or denial decisions',
      }
    }

    if (!actor || !actor.app_role) {
      return {
        allow: false,
        rule: 'deny_unauthenticated',
        policy_ver: this.policyVersion,
        reason: 'Missing authenticated actor context',
      }
    }

    // Denylist check
    if (actor.sid && this.sessionManager?.isDenylisted?.(actor.sid)) {
      return {
        allow: false,
        rule: 'deny_revoked_session',
        policy_ver: this.policyVersion,
        reason: 'Session has been revoked',
      }
    }

    // Optional external OPA sidecar call (Kenya-hosted Docker service)
    if (this.opaUrl) {
      try {
        const res = await fetch(`${this.opaUrl.replace(/\/+$/, '')}/v1/data/nutriscore/authz`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input }),
          signal: AbortSignal.timeout(1500),
        })
        if (!res.ok) {
          return {
            allow: false,
            rule: 'deny_opa_http_error',
            policy_ver: this.policyVersion,
            reason: `OPA returned HTTP ${res.status}`,
          }
        }
        const data = await res.json()
        const decision = data?.result
        if (!decision || typeof decision.allow !== 'boolean') {
          return {
            allow: false,
            rule: 'deny_opa_malformed',
            policy_ver: this.policyVersion,
            reason: 'Malformed OPA decision response (fail-closed)',
          }
        }
        return {
          allow: decision.allow,
          rule: decision.rule || 'opa_policy',
          policy_ver: decision.policy_ver || this.policyVersion,
          reason: decision.reason || (decision.allow ? 'Allowed by OPA' : 'Denied by OPA'),
        }
      } catch (err) {
        return {
          allow: false,
          rule: 'deny_opa_unreachable',
          policy_ver: this.policyVersion,
          reason: `OPA unreachable (fail-closed): ${err.message}`,
        }
      }
    }

    // Fail closed in production if external OPA sidecar is not configured
    if (!this.opaUrl) {
      if (process.env.NODE_ENV === 'production' && !this.allowLocalFallbackInTest) {
        const err = new Error(
          'OPA_REQUIRED_IN_PROD: External OPA policy engine (OPA_URL) is required in production',
        )
        err.code = 'OPA_REQUIRED_IN_PROD'
        err.statusCode = 503
        throw err
      }
    }

    // Deterministic built-in Rego-equivalent action-aware policy (default deny; dev/test fallback)
    const roleResources = ROLE_ACTION_ALLOW_MATRIX[actor.app_role]
    const allowedActions = roleResources ? roleResources[resource] : null
    if (!roleResources) {
      return {
        allow: false,
        rule: 'deny_rbac_unknown_role',
        policy_ver: this.policyVersion,
        reason: `Role ${actor.app_role} is not permitted`,
      }
    }
    if (!allowedActions || !allowedActions.has(action)) {
      return {
        allow: false,
        rule: 'deny_rbac_resource_action',
        policy_ver: this.policyVersion,
        reason: `Role ${actor.app_role} is not permitted on ${resource}:${action}`,
      }
    }

    // Zone isolation: super_admin has zero clinical visibility
    if (
      actor.app_role === 'super_admin' &&
      [
        'clinical_profile',
        'clinical_ingestion',
        'clinical_digest',
        'patient_directory',
        'target',
      ].includes(resource)
    ) {
      return {
        allow: false,
        rule: 'deny_super_admin_clinical_isolation',
        policy_ver: this.policyVersion,
        reason: 'Platform super_admin cannot access clinical records',
      }
    }

    // Tenant isolation
    if (
      tenantId &&
      actor.tenant_id &&
      actor.app_role !== 'super_admin' &&
      actor.app_role !== 'service' &&
      String(tenantId) !== String(actor.tenant_id)
    ) {
      return {
        allow: false,
        rule: 'deny_tenant_mismatch',
        policy_ver: this.policyVersion,
        reason: 'Cross-tenant access prohibited',
      }
    }

    // MFA step-up for privileged non-patient actions
    if (
      actor.app_role !== 'patient' &&
      actor.app_role !== 'role:patient' &&
      actor.app_role !== 'service' &&
      !String(actor.app_role).startsWith('svc:') &&
      STEP_UP_REQUIRED_ACTIONS.has(action)
    ) {
      const acr = Number(actor.acr || 0)
      const amr = Array.isArray(actor.amr) ? actor.amr : []
      if (
        acr < 2 ||
        !amr.some((m) => ['otp', 'webauthn', 'mfa'].includes(String(m).toLowerCase()))
      ) {
        return {
          allow: false,
          rule: 'deny_step_up_mfa_required',
          policy_ver: this.policyVersion,
          reason: 'MFA step-up (acr >= 2) required for this operation',
        }
      }
    }

    // Writing clinician licence verification (mandatory for clinical writes/signing)
    const needsClinicalLicence =
      requireLicence ||
      (CLINICAL_WRITE_RESOURCES.has(resource) && CLINICAL_WRITE_ACTIONS.has(action))
    if (
      needsClinicalLicence &&
      (actor.app_role === 'writing_clinician' || actor.app_role === 'role:writing_clinician') &&
      !actor.lic_ok
    ) {
      return {
        allow: false,
        rule: 'deny_unverified_licence',
        policy_ver: this.policyVersion,
        reason: 'Active verified clinical licence required',
      }
    }

    // Purpose-specific consent verification (fail-closed)
    if (requiredPurpose && this.consentService) {
      if (!consentRef) {
        return {
          allow: false,
          rule: 'deny_missing_consent_ref',
          policy_ver: this.policyVersion,
          reason: `Active consent for ${requiredPurpose} required`,
        }
      }
      const active = await this.consentService.hasActiveConsent(
        consentRef,
        requiredPurpose,
        Date.now(),
        subjectRef ? { subjectRef } : {},
      )
      if (!active) {
        return {
          allow: false,
          rule: 'deny_inactive_consent',
          policy_ver: this.policyVersion,
          reason: `Consent ${consentRef} is not active for purpose ${requiredPurpose}`,
        }
      }
    }

    return {
      allow: true,
      rule: `allow_${actor.app_role}_${resource}_${action}`,
      policy_ver: this.policyVersion,
      reason: 'Permitted',
    }
  }
}
