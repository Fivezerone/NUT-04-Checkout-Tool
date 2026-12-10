// services/api/src/bff/pdp.mjs
// Policy Decision Point (PDP) integrating OPA HTTP evaluation with fail-closed local Rego-equivalent fallback.
// References: Spec §5.4 (Default-deny PEPs), §4.1 (I4 anti-discrimination).

const ROLE_ALLOW_MATRIX = {
  super_admin: new Set(['tenant', 'staff', 'audit_meta', 'canary', 'platform']),
  compliance_auditor: new Set(['audit', 'audit_meta', 'consent', 'dsr', 'staff']),
  tenant_admin: new Set(['tenant', 'staff', 'billing', 'audit', 'consent', 'health_mode']),
  writing_clinician: new Set([
    'clinical_profile',
    'clinical_ingestion',
    'clinical_digest',
    'patient_directory',
    'target',
    'health_mode',
    'patient_link',
    'consent',
    'dsr',
    'adaptation_proposal',
    'care_log',
  ]),
  viewing_dietician: new Set([
    'clinical_profile',
    'clinical_digest',
    'patient_directory',
    'target',
    'health_mode',
    'patient_link',
    'consent',
    'care_log',
  ]),
  commercial_stakeholder: new Set(['enclave_retail', 'enclave_payer']),
  patient: new Set(['consent', 'dsr', 'telemetry_viewer', 'token_exchange', 'patient_self']),
  service: new Set(['telemetry_ingest', 'token_exchange', 'pipeline_etl', 'audit_anchor']),
}

const STEP_UP_REQUIRED_ACTIONS = new Set([
  'write',
  'cosign',
  'revoke',
  'erasure',
  'crypto_shred',
  'switch_tenant',
  'invite',
  'compile',
  'export',
])

export class PolicyDecisionPoint {
  constructor(options = {}) {
    this.opaUrl = options.opaUrl || process.env.OPA_URL || ''
    this.policyVersion = options.policyVersion || 'opa@2026-12'
    this.consentService = options.consentService || null
    this.sessionManager = options.sessionManager || null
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

    // Deterministic built-in Rego-equivalent policy (default deny)
    const allowedResources = ROLE_ALLOW_MATRIX[actor.app_role]
    if (!allowedResources || !allowedResources.has(resource)) {
      return {
        allow: false,
        rule: 'deny_rbac_resource',
        policy_ver: this.policyVersion,
        reason: `Role ${actor.app_role} is not permitted on resource ${resource}`,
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
      actor.app_role !== 'service' &&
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

    // Writing clinician licence verification
    if (requireLicence && actor.app_role === 'writing_clinician' && !actor.lic_ok) {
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
