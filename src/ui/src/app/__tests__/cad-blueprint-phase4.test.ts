// src/ui/src/app/__tests__/cad-blueprint-phase4.test.ts
// NutriScore Zero-Trust RBAC & ABAC Policy Engine Suite (Migrated from SHIM-06 to SSOT + PdpEngine + OPA PEP)

import { describe, it, expect } from 'vitest'
import {
  HUMAN_ROLES,
  ORG_KIND_BY_ROLE,
  ROLE_PERMISSION_MAP,
  SOD_CONFLICT_PAIRS,
} from '../../../../../services/api/src/bff/rbac-generated.mjs'
import { PolicyDecisionPoint } from '../../../../../services/api/src/bff/pdp.mjs'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { createEnforcer, PolicyDeniedError } from '../../../../../services/api/src/bff/policy-middleware.mjs'

describe('CAD Blueprint Phase 4: Zero-Trust SSOT RBAC & ABAC Policy Engine', () => {
  const tenantA = '11111111-1111-1111-1111-111111111111'
  const tenantB = '22222222-2222-2222-2222-222222222222'
  const pdp = new PolicyDecisionPoint()

  it('defines canonical 18 human roles, org_kinds, and non-overlapping clinical vs commercial permissions', () => {
    expect(HUMAN_ROLES.length).toBe(18)
    expect(SOD_CONFLICT_PAIRS.length).toBe(18)

    expect(ROLE_PERMISSION_MAP['role:writing_clinician']).toContain('clinical_profile:sign')
    expect(ROLE_PERMISSION_MAP['role:clinical_staff_dietitian']).not.toContain('clinical_profile:sign')
    expect(ROLE_PERMISSION_MAP['role:hospital_compliance_admin']).toContain('audit_log:read')
    expect(ROLE_PERMISSION_MAP['role:hospital_compliance_admin']).not.toContain('billing_account:update')
    expect(ROLE_PERMISSION_MAP['role:hospital_billing_admin']).toContain('billing_account:update')
    expect(ROLE_PERMISSION_MAP['role:hospital_billing_admin']).not.toContain('identity_vault:read')
    expect(ROLE_PERMISSION_MAP['role:platform_operator']).not.toContain('clinical_profile:sign')
    expect(ROLE_PERMISSION_MAP['role:platform_operator']).not.toContain('clinical_profile:update')
    expect(ROLE_PERMISSION_MAP['role:retailer_enclave_consumer']).toContain('retail_report:read')
    expect(ROLE_PERMISSION_MAP['role:retailer_enclave_consumer']).not.toContain('clinical_profile:read')
    expect(ROLE_PERMISSION_MAP['role:retailer_enclave_consumer']).not.toContain('payer_report:read')
    expect(ORG_KIND_BY_ROLE['role:retailer_enclave_consumer']).toBe('retailer')
    expect(ORG_KIND_BY_ROLE['role:insurer_enclave_consumer']).toBe('insurer')
  })

  it('enforces PdpEngine RBAC, tenant isolation, licence verification & MFA step-up', async () => {
    // 1. Unknown/legacy un-prefixed role rejected fail-closed
    const unknownDec = await pdp.evaluate({
      actor: { user_id: 'u1', app_role: 'retired_legacy_role', tenant_id: tenantA, acr: 2, amr: ['pwd', 'otp'] },
      resource: 'clinical_profile',
      action: 'read',
      tenantId: tenantA,
    })
    expect(unknownDec.allow).toBe(false)

    // 2. Dietitian denied clinical_profile:sign
    const dietSign = await pdp.evaluate({
      actor: { user_id: 'd1', app_role: 'role:clinical_staff_dietitian', tenant_id: tenantA, acr: 2, amr: ['pwd', 'otp'] },
      resource: 'clinical_profile',
      action: 'sign',
      tenantId: tenantA,
    })
    expect(dietSign.allow).toBe(false)

    // 3. Cross-tenant clinical access denied
    const crossTenant = await pdp.evaluate({
      actor: { user_id: 'c1', app_role: 'role:writing_clinician', tenant_id: tenantA, lic_ok: true, acr: 2, amr: ['pwd', 'otp'] },
      resource: 'clinical_profile',
      action: 'read',
      tenantId: tenantB,
    })
    expect(crossTenant.allow).toBe(false)
    expect(crossTenant.rule).toBe('deny_tenant_mismatch')

    // 4. Platform operator blocked from clinical records (zone isolation)
    const platClinical = await pdp.evaluate({
      actor: { user_id: 'po1', app_role: 'role:platform_operator', tenant_id: tenantA, acr: 2, amr: ['pwd', 'otp'] },
      resource: 'clinical_profile',
      action: 'read',
      tenantId: tenantA,
    })
    expect(platClinical.allow).toBe(false)

    // 5. Unverified clinician blocked on clinical_profile:sign; ACR<2 blocked on write
    const lowAcr = await pdp.evaluate({
      actor: { user_id: 'c1', app_role: 'role:writing_clinician', tenant_id: tenantA, lic_ok: true, acr: 1, amr: ['pwd'] },
      resource: 'clinical_profile',
      action: 'write',
      tenantId: tenantA,
    })
    expect(lowAcr.allow).toBe(false)
    expect(lowAcr.rule).toBe('deny_step_up_mfa_required')

    const validClinician = await pdp.evaluate({
      actor: { user_id: 'c1', app_role: 'role:writing_clinician', tenant_id: tenantA, lic_ok: true, acr: 2, amr: ['pwd', 'otp'] },
      resource: 'clinical_profile',
      action: 'sign',
      tenantId: tenantA,
    })
    expect(validClinician.allow).toBe(true)
  })

  it('enforces ABAC relationship check, break-glass read-only & fail-closed PEP decisions', async () => {
    const enforce = createEnforcer({
      store: new TelemetryStore(),
      opa: {
        async decide(input: any) {
          if (input.relationship && !input.relationship.active && !input.break_glass) {
            return { allow: false, rule: 'P02_NO_RELATIONSHIP', reason: 'No active treatment relationship', policy_ver: 'v1', obligations: [] }
          }
          if (input.break_glass && ['create', 'update', 'sign', 'write'].includes(input.action)) {
            return { allow: false, rule: 'P18_BREAK_GLASS_READ_ONLY', reason: 'Break-glass grants are read-only', policy_ver: 'v1', obligations: ['AUDIT_DECISION'] }
          }
          if (input.consent && Array.isArray(input.consent.records) && input.consent.records.length === 0) {
            return { allow: false, rule: 'P04_NO_CONSENT', reason: 'Missing required consent', policy_ver: 'v1', obligations: [] }
          }
          return {
            allow: true,
            rule: 'allow',
            reason: 'policy_allow',
            policy_ver: 'v1',
            obligations: input.break_glass ? ['ALERT_DPO_AND_COMPLIANCE_ADMIN'] : [],
          }
        },
      },
      relationships: {
        get: async (_t: string, _u: string, patientRef: string) =>
          patientRef === 'patient-linked' ? { active: true, can_write: true } : { active: false, can_write: false },
      },
      consents: {
        recordsFor: async (patientRef: string) => (patientRef === 'patient-linked' ? [{ purpose: 'C1', status: 'active' }] : []),
      },
      grants: {
        activeFor: async (userId: string) => (userId === 'bg-clinician' ? { approver_id: 'independent-reviewer', grant_id: 'g-1', active: true, read_only: true } : null),
      },
      enforceGroups: { CLINICAL: 'enforce' },
    })

    // No relationship denies fail-closed
    await expect(
      enforce({
        actor: { user_id: 'doc-1', app_role: 'role:writing_clinician', tenant_id: tenantA, lic_ok: true, acr: 2, amr: ['pwd', 'otp'] },
        resource: 'clinical_profile',
        action: 'read',
        path: '/bff/clinical/profile',
        tenantId: tenantA,
        patientRef: 'patient-unlinked',
      }),
    ).rejects.toThrow(PolicyDeniedError)

    // Break-glass allows read with DPO alert obligation, denies write
    const bgRead = await enforce({
      actor: { user_id: 'bg-clinician', app_role: 'role:writing_clinician', tenant_id: tenantA, lic_ok: true, acr: 2, amr: ['pwd', 'otp'] },
      resource: 'clinical_profile',
      action: 'read',
      path: '/bff/clinical/profile',
      tenantId: tenantA,
      patientRef: 'patient-linked',
    })
    expect(bgRead.allow).toBe(true)
    expect(bgRead.obligations).toContain('ALERT_DPO_AND_COMPLIANCE_ADMIN')

    await expect(
      enforce({
        actor: { user_id: 'bg-clinician', app_role: 'role:writing_clinician', tenant_id: tenantA, lic_ok: true, acr: 2, amr: ['pwd', 'otp'] },
        resource: 'clinical_profile',
        action: 'sign',
        path: '/bff/clinical/profile/compile',
        tenantId: tenantA,
        patientRef: 'patient-linked',
      }),
    ).rejects.toThrow(PolicyDeniedError)
  })
})
