// services/api/src/bff/capabilities.mjs
// Capability Catalog & Engine for CAD Views (Blueprint §3.5, §4.1)

import { createHash } from 'node:crypto'
import { LEGACY_1TO1_ROLE_MAP, ROLE_NAV_ITEMS } from './rbac-generated.mjs'

export const CAPABILITY_CATALOG = [
  {
    name: 'patients.directory.read',
    action: 'read',
    resource: 'patient_directory',
    class: 'PHI1',
    roles: ['role:writing_clinician', 'role:clinical_staff_dietitian', 'role:clinical_lead'],
    stepUp: false,
  },
  {
    name: 'patients.targets.read',
    action: 'read',
    resource: 'target_bundles',
    class: 'PHI2',
    roles: [
      'role:writing_clinician',
      'role:clinical_staff_dietitian',
      'role:clinical_lead',
      'role:patient',
    ],
    stepUp: false,
  },
  {
    name: 'patients.targets.write',
    action: 'update',
    resource: 'target_bundles',
    class: 'PHI2',
    roles: ['role:writing_clinician'],
    stepUp: true,
  },
  {
    name: 'modes.read',
    action: 'read',
    resource: 'health_modes',
    class: 'ADMIN',
    roles: [
      'role:writing_clinician',
      'role:clinical_staff_dietitian',
      'role:clinical_lead',
      'role:lead_data_scientist',
    ],
    stepUp: false,
  },
  {
    name: 'modes.propose',
    action: 'propose',
    resource: 'health_modes',
    class: 'ADMIN',
    roles: ['role:writing_clinician', 'role:lead_data_scientist'],
    stepUp: true,
  },
  {
    name: 'modes.approve',
    action: 'approve',
    resource: 'health_modes',
    class: 'ADMIN',
    roles: ['role:clinical_lead'],
    stepUp: true,
  },
  {
    name: 'consent.status.read',
    action: 'read',
    resource: 'consent_register',
    class: 'PHI1',
    roles: [
      'role:writing_clinician',
      'role:clinical_staff_dietitian',
      'role:hospital_compliance_admin',
      'role:security_privacy_lead',
      'role:general_counsel',
      'role:patient',
    ],
    stepUp: false,
  },
  {
    name: 'consent.record',
    action: 'update',
    resource: 'consent_register',
    class: 'PHI1',
    roles: ['role:writing_clinician', 'role:patient'],
    stepUp: true,
  },
  {
    name: 'audit.verify',
    action: 'read',
    resource: 'audit_ledger',
    class: 'AUDIT',
    roles: [
      'role:hospital_compliance_admin',
      'role:security_privacy_lead',
      'role:general_counsel',
      'role:platform_operator',
      'role:cto',
      'role:clinical_lead',
      'role:safety_ethics_board_member',
      'role:independent_evaluator',
      'role:catalogue_reviewer',
      'role:key_custodian',
    ],
    stepUp: false,
  },
  {
    name: 'platform.tenants.read',
    action: 'read',
    resource: 'tenants',
    class: 'ADMIN',
    roles: ['role:platform_operator', 'role:cto', 'role:security_privacy_lead'],
    stepUp: false,
  },
  {
    name: 'staff.manage',
    action: 'update',
    resource: 'tenant_members',
    class: 'ADMIN',
    roles: ['role:hospital_compliance_admin', 'role:platform_operator'],
    stepUp: true,
  },
  {
    name: 'staff.licence.attest',
    action: 'approve',
    resource: 'stage1_policy',
    class: 'ADMIN',
    roles: ['role:clinical_lead'],
    stepUp: true,
  },
  {
    name: 'billing.read',
    action: 'read',
    resource: 'billing',
    class: 'ADMIN',
    roles: ['role:hospital_billing_admin', 'role:hospital_compliance_admin'],
    stepUp: false,
  },
  {
    name: 'billing.write',
    action: 'update',
    resource: 'billing',
    class: 'ADMIN',
    roles: ['role:hospital_billing_admin'],
    stepUp: true,
  },
  {
    name: 'tenant.settings.write',
    action: 'update',
    resource: 'tenant_settings',
    class: 'ADMIN',
    roles: ['role:hospital_compliance_admin', 'role:platform_operator', 'role:cto'],
    stepUp: true,
  },
  {
    name: 'commercial.aggregates.read',
    action: 'read',
    resource: 'commercial_aggregates',
    class: 'AGGREGATE',
    roles: [
      'role:retailer_enclave_consumer',
      'role:insurer_enclave_consumer',
      'role:lead_data_scientist',
      'role:security_privacy_lead',
      'role:independent_evaluator',
    ],
    stepUp: false,
  },
  {
    name: 'patient.links.write',
    action: 'create',
    resource: 'patient_links',
    class: 'PHI1',
    roles: ['role:writing_clinician'],
    stepUp: true,
  },
  {
    name: 'patient.erasure.execute',
    action: 'delete',
    resource: 'patient_records',
    class: 'PHI2',
    roles: ['role:writing_clinician'],
    stepUp: true,
  },
  {
    name: 'hsm.key.rotate',
    action: 'rotate',
    resource: 'hsm_key',
    class: 'ADMIN',
    roles: ['role:platform_operator'],
    stepUp: true,
  },
  {
    name: 'hsm.key.approve',
    action: 'approve',
    resource: 'hsm_key',
    class: 'ADMIN',
    roles: ['role:key_custodian'],
    stepUp: true,
  },
]

export function computeCapabilitiesForSubject(subject) {
  const rawRole = subject.role || subject.app_role
  // SHIM-01: only 5 1:1 legacy slugs translate; tenant_admin / super_admin produce empty caps
  const role = Object.prototype.hasOwnProperty.call(LEGACY_1TO1_ROLE_MAP, rawRole)
    ? LEGACY_1TO1_ROLE_MAP[rawRole]
    : rawRole
  const acr = Number(subject.acr || 1)
  const allowedCaps = []
  const stepUpRequired = []

  for (const cap of CAPABILITY_CATALOG) {
    if (cap.roles.includes(role)) {
      if (cap.stepUp && acr < 2 && role !== 'role:patient') {
        stepUpRequired.push(cap.name)
      } else {
        allowedCaps.push(cap.name)
      }
    }
  }

  allowedCaps.sort()
  stepUpRequired.sort()

  const capsHash = createHash('sha256').update(allowedCaps.join(',')).digest('hex')

  return {
    caps: allowedCaps,
    caps_hash: capsHash,
    step_up_required: stepUpRequired,
    nav: ROLE_NAV_ITEMS[role] || ['overview', 'settings'],
    tenant: {
      id: subject.tenantId || subject.tenant_id || 'unknown-tenant',
      label: subject.tenantLabel || 'Primary Health Organization',
    },
  }
}
