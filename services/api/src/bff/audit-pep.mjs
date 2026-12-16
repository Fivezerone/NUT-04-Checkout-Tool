// services/api/src/bff/audit-pep.mjs
// Shared audit-coupled policy enforcement helpers (RB-10 / P-17).

import { sendProblem } from './errors.mjs'

export const DEFAULT_POLICY_VER = 'nutriscore-rbac@2026-12-09'

const T0_RESOURCES = new Set([
  'identity_vault',
  'clinical_profile',
  'outcome_record',
  'care_timelog',
  'hospital_digest',
  'clinical_digest',
  'clinical_ingestion',
  'patient_directory',
  'target',
  'care_log',
  'adaptation_proposal',
])

export async function recordPolicyAudit(store, tenantId, entry, { failClosed = false } = {}) {
  if (typeof store?.appendCadAudit !== 'function') return null
  try {
    return await store.appendCadAudit(tenantId || '00000000-0000-0000-0000-000000000000', {
      hash_version: entry.hash_version ?? 2,
      actor_id: entry.actor_id || 'anonymous',
      actor_role: entry.actor_role || 'anonymous',
      session_id: entry.session_id || null,
      action: entry.action,
      mutation_type: entry.mutation_type || 'read',
      resource_type: entry.resource_type || 'unknown',
      resource_id: entry.resource_id || null,
      subject_ref: entry.subject_ref || null,
      reason: entry.reason || 'policy_evaluation',
      purpose: entry.purpose || 'care',
      policy_ver: entry.policy_ver || DEFAULT_POLICY_VER,
      policy_rule: entry.policy_rule || 'policy_rule',
      policy_decision: entry.policy_decision,
    })
  } catch (err) {
    if (failClosed) throw err
    console.warn('[audit-pep] non-fatal audit write failure on denial path:', err?.message)
    return null
  }
}

export async function enforcePdpWithAudit({
  req = null,
  res,
  pdp,
  enforce = null,
  store,
  actor,
  resource,
  action = 'read',
  path = '',
  tenantId = null,
  consentRef = null,
  requiredPurpose = null,
  subjectRef = null,
  requireLicence = false,
  cohortEligibilityDecision = false,
  purpose = 'care',
  auditAllow = false,
  failClosedOnAuditErr = false,
  release,
  protocol,
  contact,
  orgId,
  level,
  authorId,
}) {
  if (typeof enforce === 'function') {
    try {
      return await enforce({
        req,
        actor,
        resource,
        action,
        path,
        tenantId,
        patientRef: subjectRef,
        consentRef,
        requiredPurpose,
        requireLicence,
        cohortEligibilityDecision,
        purpose,
        auditAllow,
        failClosedOnAuditErr,
        release,
        protocol,
        contact,
        orgId,
        level,
        authorId,
        legacyEvaluator: () =>
          pdp.evaluate({
            actor,
            resource,
            action,
            tenantId,
            consentRef,
            requiredPurpose,
            subjectRef,
            requireLicence,
            cohortEligibilityDecision,
          }),
      })
    } catch (err) {
      if (err?.code === 'AUDIT_UNAVAILABLE' || err?.status === 500) {
        sendProblem(res, {
          status: 500,
          code: 'AUDIT_UNAVAILABLE',
          detail: err.message,
        })
        return null
      }
      sendProblem(res, {
        status: err?.status || 403,
        code: err?.code || 'PDP_DENY',
        detail: err?.message || 'Denied by policy engine',
      })
      return null
    }
  }

  const dec = await pdp.evaluate({
    actor,
    resource,
    action,
    tenantId,
    consentRef,
    requiredPurpose,
    subjectRef,
    requireLicence,
    cohortEligibilityDecision,
  })

  const effectiveTenant = tenantId || actor?.tenant_id || '00000000-0000-0000-0000-000000000000'
  const isT0 = T0_RESOURCES.has(resource) || failClosedOnAuditErr

  if (!dec.allow) {
    await recordPolicyAudit(
      store,
      effectiveTenant,
      {
        actor_id: actor?.user_id || actor?.sub || 'anonymous',
        actor_role: actor?.app_role || 'anonymous',
        session_id: actor?.sid || null,
        action: `DENY:${resource}:${action}`,
        mutation_type: action === 'read' ? 'read' : action,
        resource_type: resource,
        subject_ref: subjectRef,
        reason: dec.reason,
        purpose,
        policy_ver: dec.policy_ver,
        policy_rule: dec.rule,
        policy_decision: 'deny',
      },
      { failClosed: false },
    )
    sendProblem(res, { status: 403, code: 'PDP_DENY', detail: dec.reason })
    return null
  }

  if (auditAllow || (isT0 && action === 'read')) {
    try {
      await recordPolicyAudit(
        store,
        effectiveTenant,
        {
          actor_id: actor?.user_id || actor?.sub || 'anonymous',
          actor_role: actor?.app_role || 'anonymous',
          session_id: actor?.sid || null,
          action: `ALLOW:${resource}:${action}`,
          mutation_type: action === 'read' ? 'read' : action,
          resource_type: resource,
          subject_ref: subjectRef,
          reason: dec.reason,
          purpose,
          policy_ver: dec.policy_ver,
          policy_rule: dec.rule,
          policy_decision: 'allow',
        },
        { failClosed: isT0 },
      )
    } catch (err) {
      sendProblem(res, {
        status: 500,
        code: 'AUDIT_UNAVAILABLE',
        detail: `T0 access failed closed: audit write failed (${err.message})`,
      })
      return null
    }
  }

  return dec
}
