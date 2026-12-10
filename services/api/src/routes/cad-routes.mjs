// services/api/src/routes/cad-routes.mjs
// CAD Domain Route Dispatcher: Tenants, Staff, Targets, Health Modes,
// Linking & Consents, Billing, Crypto-Shredding, Audit, and Role Insights.

import { sendProblem } from '../bff/errors.mjs'
import { DEFAULT_POLICY_VER, recordPolicyAudit } from '../bff/audit-pep.mjs'
import { maskObject } from '../bff/masks.mjs'

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

function normalizeRoute(pathname) {
  return pathname.startsWith('/api/') ? pathname.slice(4) : pathname
}

export async function handleCadRoutes({
  req,
  res,
  url,
  store,
  sessionManager,
  consentService,
  enforce = null,
  resolveActorSession,
  readJsonBody,
}) {
  const path = normalizeRoute(url.pathname)
  const method = (req.method || 'GET').toUpperCase()

  const enforceActor = async ({
    resource = 'org_admin',
    action = method === 'GET' ? 'read' : 'update',
    roles = null,
    requireMfa = false,
    requireLicence = false,
    patientRef = null,
    authorId = undefined,
    failClosedOnAuditErr = false,
  } = {}) => {
    const actor = await resolveActorSession(req, res)
    if (!actor) return null

    const legacyCheck = async () => {
      if (roles && !roles.includes(actor.app_role)) {
        return {
          allow: false,
          status: 403,
          code: 'FORBIDDEN_ROLE',
          rule: 'deny_cad_role',
          policy_ver: DEFAULT_POLICY_VER,
          reason: `Role ${actor.app_role} is not permitted for this operation`,
        }
      }
      if (requireMfa) {
        const mfaCheck = sessionManager.validateMfaAssurance(actor)
        if (!mfaCheck.valid) {
          return {
            allow: false,
            status: 403,
            code: mfaCheck.code || 'STEP_UP_REQUIRED',
            rule: 'deny_mfa_step_up_required',
            policy_ver: DEFAULT_POLICY_VER,
            reason: mfaCheck.reason,
          }
        }
      }
      if (requireLicence && actor.app_role === 'writing_clinician' && !actor.lic_ok) {
        return {
          allow: false,
          status: 403,
          code: 'LICENCE_UNVERIFIED',
          rule: 'deny_unverified_licence',
          policy_ver: DEFAULT_POLICY_VER,
          reason: 'Writing clinician licence verification is required before clinical mutations',
        }
      }
      return {
        allow: true,
        rule: `allow_${actor.app_role}_${resource}_${action}`,
        policy_ver: DEFAULT_POLICY_VER,
        reason: 'Permitted',
      }
    }

    if (typeof enforce === 'function') {
      try {
        await enforce({
          req,
          actor,
          resource,
          action,
          path,
          tenantId: actor.tenant_id,
          patientRef,
          authorId,
          requireLicence,
          failClosedOnAuditErr,
          legacyEvaluator: legacyCheck,
        })
        return actor
      } catch (err) {
        if (err?.code === 'AUDIT_UNAVAILABLE' || err?.status === 500) {
          sendProblem(res, { status: 500, code: 'AUDIT_UNAVAILABLE', detail: err.message })
          return null
        }
        sendProblem(res, {
          status: err?.status || 403,
          code: err?.code || 'FORBIDDEN_ROLE',
          title: 'Forbidden',
          detail: err?.message || 'Access denied by policy engine',
        })
        return null
      }
    }

    const legacyDec = await legacyCheck()
    if (!legacyDec.allow) {
      await recordPolicyAudit(store, actor.tenant_id, {
        actor_id: actor.user_id,
        actor_role: actor.app_role,
        session_id: actor.sid,
        action: `DENY:${path}:${method}`,
        mutation_type: method === 'GET' ? 'read' : 'update',
        resource_type: path,
        reason: legacyDec.reason,
        purpose: requireMfa ? 'auth' : 'care',
        policy_ver: DEFAULT_POLICY_VER,
        policy_rule: legacyDec.rule,
        policy_decision: 'deny',
      })
      sendProblem(res, {
        status: legacyDec.status || 403,
        code: legacyDec.code || 'FORBIDDEN_ROLE',
        title: 'Forbidden',
        detail: legacyDec.reason,
      })
      return null
    }
    return actor
  }

  // --- Tenants & Settings ---
  if (path === '/v1/tenants' && method === 'GET') {
    const actor = await enforceActor({ resource: 'org_admin', action: 'read' })
    if (!actor) return true
    if (actor.app_role === 'super_admin') {
      sendJson(res, 200, await store.listTenants())
      return true
    }
    const own = await store.getTenant(actor.tenant_id)
    sendJson(res, 200, own ? [own] : [])
    return true
  }

  if (path === '/v1/tenant/settings' && (method === 'GET' || method === 'PATCH')) {
    const isPatch = method === 'PATCH'
    const actor = await enforceActor({
      resource: 'org_admin',
      action: isPatch ? 'update' : 'read',
      roles: isPatch ? ['super_admin', 'tenant_admin'] : undefined,
      requireMfa: isPatch,
    })
    if (!actor) return true
    if (method === 'GET') {
      sendJson(res, 200, await store.ensureTenantRecord(actor.tenant_id))
      return true
    }
    const body = await readJsonBody(req)
    const updated = await store.updateTenantSettings(actor.tenant_id, body)
    await store.appendCadAudit(actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'UPDATE_TENANT_SETTINGS',
      mutation_type: 'update',
      resource_type: 'tenants',
      resource_id: actor.tenant_id,
      reason: body.reason || 'Updated tenant configuration and privacy parameters',
      purpose: 'admin',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_tenant_settings_update',
      policy_decision: 'allow',
    })
    sendJson(res, 200, { ok: true, tenant: updated })
    return true
  }

  // --- Staff Management & Provisioning ---
  if (path === '/v1/staff' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'org_admin',
      action: 'read',
      roles: ['super_admin', 'tenant_admin', 'compliance_auditor'],
    })
    if (!actor) return true
    const reqTenant = url.searchParams.get('tenantId')
    const targetTenant = actor.app_role === 'super_admin' && reqTenant ? reqTenant : actor.tenant_id
    sendJson(res, 200, await store.listMembers(targetTenant))
    return true
  }

  if (path === '/v1/staff/invite' && method === 'POST') {
    const actor = await enforceActor({
      resource: 'org_admin',
      action: 'propose',
      roles: ['super_admin', 'tenant_admin'],
      requireMfa: true,
    })
    if (!actor) return true
    const body = await readJsonBody(req)
    if (!body.email || !body.role) {
      sendProblem(res, {
        status: 400,
        code: 'INVALID_INVITE',
        detail: 'email and role are required',
      })
      return true
    }
    if (
      actor.app_role === 'tenant_admin' &&
      !['writing_clinician', 'viewing_dietician', 'commercial_stakeholder'].includes(body.role)
    ) {
      sendProblem(res, {
        status: 403,
        code: 'ROLE_PROVISION_DENIED',
        detail: 'Tenant admins cannot provision platform roles',
      })
      return true
    }
    const targetTenant =
      actor.app_role === 'super_admin' && body.tenantId ? body.tenantId : actor.tenant_id
    const member = await store.inviteMember(targetTenant, body)
    await store.appendCadAudit(targetTenant, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'INVITE_STAFF',
      mutation_type: 'create',
      resource_type: 'tenant_members',
      resource_id: member.user_id,
      reason: `Provisioned ${body.role} invitation`,
      purpose: 'admin',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_invite_staff',
      policy_decision: 'allow',
    })
    sendJson(res, 201, { success: true, invite_id: member.user_id, member })
    return true
  }

  if (path.startsWith('/v1/staff/') && method === 'PATCH') {
    const actor = await enforceActor({
      resource: 'org_admin',
      action: 'update',
      roles: ['super_admin', 'tenant_admin'],
      requireMfa: true,
    })
    if (!actor) return true
    const userId = decodeURIComponent(path.slice('/v1/staff/'.length))
    const body = await readJsonBody(req)
    const targetTenant =
      actor.app_role === 'super_admin' && body.tenantId ? body.tenantId : actor.tenant_id
    const updated = await store.updateMember(targetTenant, userId, body)
    if (!updated) {
      sendProblem(res, { status: 404, code: 'MEMBER_NOT_FOUND', detail: 'Staff member not found' })
      return true
    }
    await store.appendCadAudit(targetTenant, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: typeof body.licence_verified === 'boolean' ? 'VERIFY_LICENCE' : 'UPDATE_STAFF_STATUS',
      mutation_type: 'update',
      resource_type: 'tenant_members',
      resource_id: userId,
      reason: body.reason || `Updated member record (${body.status || 'licence'})`,
      purpose: 'admin',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_update_staff',
      policy_decision: 'allow',
    })
    sendJson(res, 200, { success: true, member: updated })
    return true
  }

  // --- Clinical Targets ---
  if (path === '/v1/targets' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'clinical_profile',
      action: 'read',
      roles: [
        'writing_clinician',
        'viewing_dietician',
        'patient',
        'role:writing_clinician',
        'role:clinical_staff_dietitian',
        'role:patient',
      ],
      failClosedOnAuditErr: true,
    })
    if (!actor) return true
    const allTargets = await store.listTargets(actor.tenant_id)
    if (actor.app_role === 'patient' || actor.app_role === 'role:patient') {
      sendJson(
        res,
        200,
        allTargets.filter((t) => String(t.subject_ref) === String(actor.user_id)),
      )
      return true
    }
    sendJson(res, 200, allTargets)
    return true
  }

  if (path === '/v1/targets' && method === 'POST') {
    const actor = await enforceActor({
      resource: 'clinical_profile',
      action: 'create',
      roles: ['writing_clinician'],
      requireMfa: true,
      requireLicence: true,
    })
    if (!actor) return true
    const body = await readJsonBody(req)
    if (!body.nutrient_code || !body.reason || typeof body.value !== 'number') {
      sendProblem(res, {
        status: 400,
        code: 'INVALID_TARGET',
        detail: 'nutrient_code, numeric value, and clinical reason are required',
      })
      return true
    }
    // Fail-closed privacy invariant (Rule 4): forbid diagnosis strings in targets
    if ('diagnosis' in body || 'condition' in body) {
      sendProblem(res, {
        status: 400,
        code: 'DPT_PRIVACY_VIOLATION',
        detail: 'Targets must contain numerical thresholds only without diagnostic labels',
      })
      return true
    }
    const created = await store.createTarget(actor.tenant_id, body, actor.user_id)
    await store.appendCadAudit(actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'PRESCRIBE_TARGET',
      mutation_type: 'create',
      resource_type: 'patient_targets',
      resource_id: created.target_id,
      subject_ref: created.subject_ref,
      reason: created.reason,
      purpose: 'care',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_clinician_target_create',
      policy_decision: 'allow',
    })
    sendJson(res, 201, created)
    return true
  }

  if (path.startsWith('/v1/targets/') && path.endsWith('/cosign') && method === 'POST') {
    const actor = await enforceActor({
      resource: 'clinical_profile',
      action: 'approve',
      roles: ['writing_clinician'],
      requireMfa: true,
      requireLicence: true,
    })
    if (!actor) return true
    const targetId = path.slice('/v1/targets/'.length, -'/cosign'.length)
    const result = await store.cosignTarget(actor.tenant_id, targetId, actor.user_id)
    if (result.error === 'NOT_FOUND') {
      sendProblem(res, { status: 404, code: 'TARGET_NOT_FOUND', detail: 'Target not found' })
      return true
    }
    if (result.error === 'SELF_COSIGN_FORBIDDEN' || result.error === 'SELF_COSIGN_PROHIBITED') {
      await recordPolicyAudit(store, actor.tenant_id, {
        actor_id: actor.user_id,
        actor_role: actor.app_role,
        session_id: actor.sid,
        action: 'SELF_COSIGN_DENIED',
        mutation_type: 'update',
        resource_type: 'patient_targets',
        resource_id: targetId,
        reason: 'Self co-sign prohibited: second clinician required',
        purpose: 'care',
        policy_ver: DEFAULT_POLICY_VER,
        policy_rule: 'deny_self_cosign_sod',
        policy_decision: 'deny',
      })
      sendProblem(res, {
        status: 403,
        code: 'SELF_COSIGN_FORBIDDEN',
        detail: 'A second verifying clinician must co-sign pending renal/paediatric targets',
      })
      return true
    }
    await store.appendCadAudit(actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'COSIGN_TARGET',
      mutation_type: 'update',
      resource_type: 'patient_targets',
      resource_id: targetId,
      subject_ref: result.target.subject_ref,
      reason: 'Clinical dual cosign verified',
      purpose: 'care',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_peer_clinician_cosign',
      policy_decision: 'allow',
    })
    sendJson(res, 200, result.target)
    return true
  }

  // --- Health Modes ---
  if (path === '/v1/health-modes' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'stage1_policy',
      action: 'read',
      roles: ['writing_clinician', 'viewing_dietician', 'tenant_admin'],
    })
    if (!actor) return true
    sendJson(res, 200, await store.listHealthModes(actor.tenant_id))
    return true
  }

  if (
    (path === '/v1/health-modes' && method === 'POST') ||
    (path.startsWith('/v1/health-modes/') && method === 'PATCH')
  ) {
    const actor = await enforceActor({
      resource: 'stage1_policy',
      action: 'propose',
      roles: ['writing_clinician', 'tenant_admin'],
      requireMfa: true,
    })
    if (!actor) return true
    const body = await readJsonBody(req)
    const modeId = path.startsWith('/v1/health-modes/')
      ? path.slice('/v1/health-modes/'.length)
      : body.id
    const saved = await store.upsertHealthMode(actor.tenant_id, { ...body, id: modeId })
    await store.appendCadAudit(actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'SAVE_HEALTH_MODE',
      mutation_type: method === 'POST' ? 'create' : 'update',
      resource_type: 'health_modes',
      resource_id: saved.id,
      reason: `Updated health mode ${saved.code} v${saved.version}`,
      purpose: 'care',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_save_health_mode',
      policy_decision: 'allow',
    })
    sendJson(res, method === 'POST' ? 201 : 200, saved)
    return true
  }

  // --- Patient Linking, Consents & Crypto-Shredding ---
  if (path === '/v1/patient-links' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'consent_registry',
      action: 'read',
      roles: ['writing_clinician', 'viewing_dietician', 'tenant_admin', 'compliance_auditor'],
    })
    if (!actor) return true
    sendJson(res, 200, {
      links: await store.listPatientLinks(actor.tenant_id),
      consents: await store.listTenantConsents(actor.tenant_id),
    })
    return true
  }

  if (path === '/v1/patient-links/generate' && method === 'POST') {
    const actor = await enforceActor({
      resource: 'consent_registry',
      action: 'create',
      roles: ['writing_clinician'],
      requireMfa: true,
      requireLicence: true,
    })
    if (!actor) return true
    const body = await readJsonBody(req)
    const item = await store.createPatientLink(actor.tenant_id, {
      patientRef: body.patientRef,
      clinicianId: actor.user_id,
      clinicianName: actor.email || actor.user_id,
    })
    await store.appendCadAudit(actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'GENERATE_LINK_CODE',
      mutation_type: 'create',
      resource_type: 'patient_links',
      resource_id: item.code,
      reason: 'Generated single-use clinical patient linking code',
      purpose: 'care',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_generate_patient_link',
      policy_decision: 'allow',
    })
    sendJson(res, 201, { success: true, code: item.code, expires_at: item.expiresAt, link: item })
    return true
  }

  if (path === '/v1/consents/revoke' && method === 'POST') {
    const actor = await enforceActor({
      resource: 'consent_registry',
      action: 'revoke',
      roles: ['writing_clinician', 'tenant_admin', 'patient'],
      requireMfa: true,
    })
    if (!actor) return true
    const body = await readJsonBody(req)
    const revoked = await store.revokeTenantConsent(
      actor.tenant_id,
      body.patientRef || body.id,
      body.purpose,
    )
    if (body.consent_ref) {
      await consentService.revokeConsent(body.consent_ref)
    }
    await store.appendCadAudit(actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'REVOKE_CONSENT',
      mutation_type: 'revoke',
      resource_type: 'consents',
      subject_ref: body.patientRef,
      reason: body.reason || 'Consent withdrawn under DPA s.32/s.40',
      purpose: 'consent',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_revoke_consent',
      policy_decision: 'allow',
    })
    sendJson(res, 200, { success: true, consent: revoked })
    return true
  }

  if (path === '/v1/patients/crypto-shred' && method === 'POST') {
    const actor = await enforceActor({
      resource: 'identity_vault',
      action: 'delete',
      roles: ['writing_clinician', 'tenant_admin'],
      requireMfa: true,
    })
    if (!actor) return true
    const body = await readJsonBody(req)
    if (!body.patientRef) {
      sendProblem(res, {
        status: 400,
        code: 'MISSING_PATIENT_REF',
        detail: 'patientRef is required',
      })
      return true
    }
    const { shredToken } = await store.cryptoShredPatient(actor.tenant_id, body.patientRef)
    await store.appendCadAudit(actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'CRYPTO_SHRED_PATIENT',
      mutation_type: 'revoke',
      resource_type: 'clinical_records',
      subject_ref: shredToken,
      reason: body.reason || 'DPA s.40 right-to-erasure crypto-shredding executed',
      purpose: 'dsr_erasure',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_crypto_shred',
      policy_decision: 'allow',
    })
    sendJson(res, 200, { success: true, shred_token: shredToken })
    return true
  }

  // --- Audit Ledger ---
  if (path === '/v1/audit' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'audit_log',
      action: 'read',
      roles: ['super_admin', 'compliance_auditor', 'tenant_admin', 'writing_clinician'],
    })
    if (!actor) return true
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 100)))
    const reqTenant = url.searchParams.get('tenantId')
    const effectiveTenant =
      actor.app_role === 'super_admin' || actor.app_role === 'compliance_auditor'
        ? reqTenant || actor.tenant_id
        : actor.tenant_id
    sendJson(res, 200, await store.listCadAudit(effectiveTenant, limit))
    return true
  }

  // --- Billing & Overview & Role Insights ---
  if (path === '/v1/billing/subscription' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'billing_account',
      action: 'read',
      roles: ['super_admin', 'tenant_admin', 'compliance_auditor'],
    })
    if (!actor) return true
    sendJson(res, 200, await store.getBillingSummary(actor.tenant_id))
    return true
  }

  if (path === '/v1/billing/stk-push' && method === 'POST') {
    const actor = await enforceActor({
      resource: 'billing_account',
      action: 'update',
      roles: ['super_admin', 'tenant_admin'],
      requireMfa: true,
    })
    if (!actor) return true
    const body = await readJsonBody(req)
    if (!body.phone || !body.plan) {
      sendProblem(res, {
        status: 400,
        code: 'INVALID_BILLING_REQUEST',
        detail: 'plan and phone are required',
      })
      return true
    }
    const result = await store.initiateBillingStk(actor.tenant_id, body)
    await store.appendCadAudit(actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'INITIATE_BILLING_STK',
      mutation_type: 'create',
      resource_type: 'invoices',
      resource_id: result.invoice.id,
      reason: `Subscription renewal ${body.plan} initiated`,
      purpose: 'billing',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_billing_stk',
      policy_decision: 'allow',
    })
    sendJson(res, 200, { ok: true, ...result })
    return true
  }

  if (path === '/v1/overview' && method === 'GET') {
    const actor = await enforceActor({ resource: 'org_admin', action: 'read' })
    if (!actor) return true
    sendJson(res, 200, await store.getOverviewMetrics(actor.tenant_id))
    return true
  }

  if (path === '/v1/insights/commercial' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'retail_report',
      action: 'read',
      roles: ['commercial_stakeholder', 'tenant_admin', 'super_admin'],
    })
    if (!actor) return true
    const raw = await store.getCommercialAggregates(actor.tenant_id)
    const maskedProgrammes = (raw.programmes || []).map((p) =>
      maskObject('commercial_aggregates', actor.app_role, {
        ...p,
        total_orders: p.cohortCount,
      }),
    )
    sendJson(res, 200, {
      ...raw,
      programmes: maskedProgrammes.filter((p) => p && !p.is_suppressed),
    })
    return true
  }

  if (path === '/v1/insights/dietician' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'telemetry_event',
      action: 'read',
      roles: ['viewing_dietician', 'writing_clinician'],
    })
    if (!actor) return true
    sendJson(res, 200, { cohortTrend: await store.getDieticianInsights(actor.tenant_id) })
    return true
  }

  return false
}
