// services/api/src/routes/cad-routes.mjs
// CAD Domain Route Dispatcher: Tenants, Staff, Targets, Health Modes,
// Linking & Consents, Billing, Crypto-Shredding, Audit, and Role Insights.

import { sendProblem } from '../bff/errors.mjs'
import { DEFAULT_POLICY_VER, recordPolicyAudit } from '../bff/audit-pep.mjs'
import { maskObject } from '../bff/masks.mjs'
import {
  LEGACY_1TO1_ROLE_MAP,
  SOD_CONFLICT_PAIRS,
  VALID_HUMAN_ROLE_SET,
} from '../bff/rbac-generated.mjs'

function normalizeRoleSlug(role) {
  return Object.prototype.hasOwnProperty.call(LEGACY_1TO1_ROLE_MAP, role)
    ? LEGACY_1TO1_ROLE_MAP[role]
    : role
}

function hasSodConflict(existingRoles, candidateRole) {
  for (const [a, b] of SOD_CONFLICT_PAIRS) {
    if (a === candidateRole && existingRoles.includes(b)) return [a, b]
    if (b === candidateRole && existingRoles.includes(a)) return [a, b]
  }
  return null
}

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

    const normalizedRole = normalizeRoleSlug(actor.app_role)

    const legacyCheck = async () => {
      if (roles && !roles.some((r) => r === actor.app_role || r === normalizedRole)) {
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
      if (requireLicence && normalizedRole === 'role:writing_clinician' && !actor.lic_ok) {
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
        rule: `allow_${normalizedRole}_${resource}_${action}`,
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
    const actor = await enforceActor({
      resource: 'org_admin',
      action: 'read',
      roles: [
        'role:platform_operator',
        'role:cto',
        'role:security_privacy_lead',
        'role:hospital_compliance_admin',
        'role:hospital_billing_admin',
      ],
    })
    if (!actor) return true
    if (
      ['role:platform_operator', 'role:cto', 'role:security_privacy_lead'].includes(
        normalizeRoleSlug(actor.app_role),
      )
    ) {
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
      roles: isPatch
        ? ['role:platform_operator', 'role:cto']
        : [
            'role:platform_operator',
            'role:cto',
            'role:hospital_compliance_admin',
            'role:hospital_billing_admin',
          ],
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

  // --- Staff Management & W7 Provisioning (DD-1, DD-2, DD-7, RB-11) ---
  if (path === '/v1/staff' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'org_admin',
      action: 'read',
      roles: [
        'role:platform_operator',
        'role:hospital_compliance_admin',
        'role:clinical_lead',
        'role:security_privacy_lead',
      ],
    })
    if (!actor) return true
    const reqTenant = url.searchParams.get('tenantId')
    const norm = normalizeRoleSlug(actor.app_role)
    const targetTenant =
      ['role:platform_operator', 'role:clinical_lead', 'role:security_privacy_lead'].includes(
        norm,
      ) && reqTenant
        ? reqTenant
        : actor.tenant_id
    sendJson(res, 200, await store.listMembers(targetTenant))
    return true
  }

  if (path === '/v1/staff/invite' && method === 'POST') {
    const actor = await enforceActor({
      resource: 'org_admin',
      action: 'propose',
      roles: ['role:hospital_compliance_admin', 'role:platform_operator'],
      requireMfa: true,
    })
    if (!actor) return true
    const body = await readJsonBody(req)
    const candidateRole = normalizeRoleSlug(body.role)
    if (!body.email || !candidateRole || !VALID_HUMAN_ROLE_SET.has(candidateRole)) {
      sendProblem(res, {
        status: 400,
        code: 'INVALID_INVITE',
        detail: 'Valid email and canonical role:* are required',
      })
      return true
    }
    const normActor = normalizeRoleSlug(actor.app_role)
    const HOSPITAL_SCOPED_ROLES = new Set([
      'role:writing_clinician',
      'role:clinical_staff_dietitian',
      'role:hospital_compliance_admin',
      'role:hospital_billing_admin',
    ])
    if (
      normActor === 'role:hospital_compliance_admin' &&
      !HOSPITAL_SCOPED_ROLES.has(candidateRole)
    ) {
      sendProblem(res, {
        status: 403,
        code: 'ROLE_PROVISION_DENIED',
        detail: 'Hospital compliance admin can propose hospital-scoped roles only (DD-1/RB-07)',
      })
      return true
    }
    const targetTenant =
      normActor === 'role:platform_operator' && body.tenantId ? body.tenantId : actor.tenant_id
    const existingSameEmail = (await store.listMembers(targetTenant)).filter(
      (m) =>
        String(m.email || '').toLowerCase() === String(body.email).trim().toLowerCase() &&
        m.status !== 'revoked',
    )
    const sodConflict = hasSodConflict(
      existingSameEmail.map((m) => normalizeRoleSlug(m.role)),
      candidateRole,
    )
    if (sodConflict) {
      sendProblem(res, {
        status: 409,
        code: 'SOD_CONFLICT',
        detail: `Separation of duties prevents assigning ${sodConflict[0]} alongside ${sodConflict[1]}`,
      })
      return true
    }
    const member = await store.inviteMember(targetTenant, {
      ...body,
      role: candidateRole,
      proposedBy: actor.user_id,
    })
    await store.appendCadAudit(targetTenant, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'INVITE_STAFF',
      mutation_type: 'create',
      resource_type: 'tenant_members',
      resource_id: member.user_id,
      reason: `Proposed W7 staff invitation for ${candidateRole}`,
      purpose: 'admin',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_invite_staff',
      policy_decision: 'allow',
    })
    sendJson(res, 201, { success: true, invite_id: member.user_id, member })
    return true
  }

  // W7 Step 2 (DD-2, RB-11): Clinical Lead attests KMPDC licence (replaces admin self-attestation)
  if (path.startsWith('/v1/staff/') && path.endsWith('/attest-licence') && method === 'POST') {
    const actor = await enforceActor({
      resource: 'stage1_policy',
      action: 'approve',
      roles: ['role:clinical_lead'],
      requireMfa: true,
    })
    if (!actor) return true
    const userId = decodeURIComponent(path.slice('/v1/staff/'.length, -'/attest-licence'.length))
    const body = await readJsonBody(req)
    const targetTenant = body.tenantId || actor.tenant_id
    const existing = (await store.listMembers(targetTenant)).find((m) => m.user_id === userId)
    if (!existing) {
      sendProblem(res, { status: 404, code: 'MEMBER_NOT_FOUND', detail: 'Staff member not found' })
      return true
    }
    if (existing.user_id === actor.user_id) {
      sendProblem(res, {
        status: 403,
        code: 'SELF_ATTESTATION_FORBIDDEN',
        detail: 'Clinician cannot self-attest own medical licence (RB-11)',
      })
      return true
    }
    const kmpdc = String(body.kmpdc_number || existing.licence_number || '').trim()
    if (!kmpdc) {
      sendProblem(res, {
        status: 400,
        code: 'MISSING_LICENCE_NUMBER',
        detail: 'Practitioner registration number is required for clinical licence attestation',
      })
      return true
    }
    const updated = await store.updateMember(targetTenant, userId, {
      licence_verified: true,
      licence_number: kmpdc,
      licence_attested_by: actor.user_id,
    })
    await store.appendCadAudit(targetTenant, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'ATTEST_LICENCE_KMPDC',
      mutation_type: 'update',
      resource_type: 'tenant_members',
      resource_id: userId,
      reason: `Clinical Lead attested practitioner licence (${kmpdc})`,
      purpose: 'admin',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_clinical_lead_attest_licence',
      policy_decision: 'allow',
    })
    sendJson(res, 200, { success: true, member: updated })
    return true
  }

  // W7 Step 3 (DD-1): Dual-control Platform Operator activates approved invitation
  if (path.startsWith('/v1/staff/') && path.endsWith('/approve') && method === 'POST') {
    const actor = await enforceActor({
      resource: 'org_admin',
      action: 'update',
      roles: ['role:platform_operator'],
      requireMfa: true,
    })
    if (!actor) return true
    const userId = decodeURIComponent(path.slice('/v1/staff/'.length, -'/approve'.length))
    const body = await readJsonBody(req)
    const targetTenant = body.tenantId || actor.tenant_id
    const existing = (await store.listMembers(targetTenant)).find((m) => m.user_id === userId)
    if (!existing) {
      sendProblem(res, { status: 404, code: 'MEMBER_NOT_FOUND', detail: 'Staff member not found' })
      return true
    }
    if (existing.proposed_by && existing.proposed_by === actor.user_id) {
      sendProblem(res, {
        status: 403,
        code: 'FOUR_EYES_VIOLATION',
        detail: 'W7 dual control requires approver to differ from proposer',
      })
      return true
    }
    if (
      normalizeRoleSlug(existing.role) === 'role:writing_clinician' &&
      !existing.licence_verified
    ) {
      sendProblem(res, {
        status: 403,
        code: 'LICENCE_ATTESTATION_REQUIRED',
        detail:
          'Clinical Lead KMPDC licence attestation is required before activating writing_clinician (DD-2)',
      })
      return true
    }
    const updated = await store.updateMember(targetTenant, userId, {
      status: 'active',
      approved_by: actor.user_id,
    })
    await store.appendCadAudit(targetTenant, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'APPROVE_STAFF_W7',
      mutation_type: 'update',
      resource_type: 'tenant_members',
      resource_id: userId,
      reason: `Dual-control platform operator activated ${existing.role}`,
      purpose: 'admin',
      policy_ver: DEFAULT_POLICY_VER,
      policy_rule: 'allow_w7_operator_approve',
      policy_decision: 'allow',
    })
    sendJson(res, 200, { success: true, member: updated })
    return true
  }

  if (path.startsWith('/v1/staff/') && method === 'PATCH') {
    const actor = await enforceActor({
      resource: 'org_admin',
      action: 'update',
      roles: ['role:platform_operator', 'role:hospital_compliance_admin'],
      requireMfa: true,
    })
    if (!actor) return true
    const userId = decodeURIComponent(path.slice('/v1/staff/'.length))
    const body = await readJsonBody(req)
    const normActor = normalizeRoleSlug(actor.app_role)
    if (typeof body.licence_verified === 'boolean' && normActor !== 'role:clinical_lead') {
      await recordPolicyAudit(store, actor.tenant_id, {
        actor_id: actor.user_id,
        actor_role: actor.app_role,
        session_id: actor.sid,
        action: 'DENY:licence_self_attestation',
        mutation_type: 'update',
        resource_type: 'tenant_members',
        resource_id: userId,
        reason: 'Only role:clinical_lead may attest medical licences via W7',
        purpose: 'admin',
        policy_ver: DEFAULT_POLICY_VER,
        policy_rule: 'deny_admin_licence_attestation_rb11',
        policy_decision: 'deny',
      })
      sendProblem(res, {
        status: 403,
        code: 'LICENCE_ATTESTATION_CLINICAL_LEAD_ONLY',
        detail:
          'Licence verification must be attested by Clinical Lead via /attest-licence (RB-11)',
      })
      return true
    }
    const targetTenant =
      normActor === 'role:platform_operator' && body.tenantId ? body.tenantId : actor.tenant_id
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
        'role:writing_clinician',
        'role:clinical_staff_dietitian',
        'role:clinical_lead',
        'role:patient',
      ],
      failClosedOnAuditErr: true,
    })
    if (!actor) return true
    const allTargets = await store.listTargets(actor.tenant_id)
    if (normalizeRoleSlug(actor.app_role) === 'role:patient') {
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
      roles: ['role:writing_clinician'],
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
      roles: ['role:writing_clinician'],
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

  // --- Health Modes (RB-05: admins cannot modify Stage 1 health modes) ---
  if (path === '/v1/health-modes' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'stage1_policy',
      action: 'read',
      roles: [
        'role:writing_clinician',
        'role:clinical_staff_dietitian',
        'role:clinical_lead',
        'role:lead_data_scientist',
      ],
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
      roles: ['role:writing_clinician', 'role:clinical_lead'],
      requireMfa: true,
      requireLicence: true,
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
      roles: [
        'role:writing_clinician',
        'role:clinical_staff_dietitian',
        'role:hospital_compliance_admin',
      ],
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
      roles: ['role:writing_clinician'],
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
      roles: ['role:writing_clinician', 'role:hospital_compliance_admin', 'role:patient'],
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
      roles: ['role:writing_clinician'],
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
      roles: [
        'role:platform_operator',
        'role:security_privacy_lead',
        'role:general_counsel',
        'role:hospital_compliance_admin',
        'role:writing_clinician',
        'role:clinical_lead',
        'role:cto',
      ],
    })
    if (!actor) return true
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 100)))
    const reqTenant = url.searchParams.get('tenantId')
    const normActor = normalizeRoleSlug(actor.app_role)
    const effectiveTenant = [
      'role:platform_operator',
      'role:security_privacy_lead',
      'role:general_counsel',
      'role:cto',
    ].includes(normActor)
      ? reqTenant || actor.tenant_id
      : actor.tenant_id
    sendJson(res, 200, await store.listCadAudit(effectiveTenant, limit))
    return true
  }

  // --- Billing & Overview & Role Insights (DD-7 Billing Split) ---
  if (path === '/v1/billing/subscription' && method === 'GET') {
    const actor = await enforceActor({
      resource: 'billing_account',
      action: 'read',
      roles: ['role:hospital_billing_admin', 'role:hospital_compliance_admin'],
    })
    if (!actor) return true
    sendJson(res, 200, await store.getBillingSummary(actor.tenant_id))
    return true
  }

  if (path === '/v1/billing/stk-push' && method === 'POST') {
    const actor = await enforceActor({
      resource: 'billing_account',
      action: 'update',
      roles: ['role:hospital_billing_admin'],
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
      roles: [
        'role:retailer_enclave_consumer',
        'role:insurer_enclave_consumer',
        'role:lead_data_scientist',
        'role:security_privacy_lead',
        'role:independent_evaluator',
      ],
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
      roles: ['role:clinical_staff_dietitian', 'role:writing_clinician'],
    })
    if (!actor) return true
    sendJson(res, 200, { cohortTrend: await store.getDieticianInsights(actor.tenant_id) })
    return true
  }

  return false
}
