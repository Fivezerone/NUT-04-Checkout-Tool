// AUTO-GENERATED from config/rbac/registry.json by scripts/generate-rbac-artifacts.mjs
// DO NOT EDIT BY HAND — CI drift check (npm run check:rbac) enforces parity.

export const RBAC_REGISTRY_VERSION = 'nutriscore-rbac@2026-12-10' as const

export const HUMAN_ROLES = [
  'role:patient',
  'role:writing_clinician',
  'role:clinical_staff_dietitian',
  'role:hospital_compliance_admin',
  'role:hospital_billing_admin',
  'role:insurer_enclave_consumer',
  'role:retailer_enclave_consumer',
  'role:cpg_brand_sponsor',
  'role:independent_evaluator',
  'role:safety_ethics_board_member',
  'role:cto',
  'role:lead_data_scientist',
  'role:clinical_lead',
  'role:catalogue_reviewer',
  'role:security_privacy_lead',
  'role:platform_operator',
  'role:key_custodian',
  'role:general_counsel',
] as const
export type HumanRole = (typeof HUMAN_ROLES)[number]

export const SERVICE_IDENTITIES = [
  'svc:token_exchange',
  'svc:profile_signer',
  'svc:telemetry_gateway',
  'svc:scoring',
  'svc:enclave_hospital',
  'svc:enclave_payer',
  'svc:enclave_retail',
  'svc:audit_writer',
  'svc:audit_anchor',
  'svc:consent_pdp',
  'svc:catalogue_signer',
] as const
export type ServiceIdentity = (typeof SERVICE_IDENTITIES)[number]

export const CANONICAL_ROLES = [...HUMAN_ROLES, ...SERVICE_IDENTITIES] as const
export type CanonicalRole = (typeof CANONICAL_ROLES)[number]

export const ORG_KINDS = [
  'hospital',
  'insurer',
  'retailer',
  'cpg',
  'evaluator',
  'independent',
  'platform',
] as const
export type OrgKind = (typeof ORG_KINDS)[number]

export const RETIRED_NO_SHIM_ROLES = ['super_admin', 'tenant_admin'] as const

export const LEGACY_1TO1_ROLE_MAP: Readonly<Record<string, HumanRole>> = {
  patient: 'role:patient',
  writing_clinician: 'role:writing_clinician',
  viewing_dietician: 'role:clinical_staff_dietitian',
  compliance_auditor: 'role:hospital_compliance_admin',
  commercial_stakeholder: 'role:retailer_enclave_consumer',
}

export const ORG_KIND_BY_ROLE: Readonly<Record<CanonicalRole, OrgKind>> = {
  'role:patient': 'hospital',
  'role:writing_clinician': 'hospital',
  'role:clinical_staff_dietitian': 'hospital',
  'role:hospital_compliance_admin': 'hospital',
  'role:hospital_billing_admin': 'hospital',
  'role:insurer_enclave_consumer': 'insurer',
  'role:retailer_enclave_consumer': 'retailer',
  'role:cpg_brand_sponsor': 'cpg',
  'role:independent_evaluator': 'evaluator',
  'role:safety_ethics_board_member': 'independent',
  'role:cto': 'platform',
  'role:lead_data_scientist': 'platform',
  'role:clinical_lead': 'platform',
  'role:catalogue_reviewer': 'platform',
  'role:security_privacy_lead': 'platform',
  'role:platform_operator': 'platform',
  'role:key_custodian': 'independent',
  'role:general_counsel': 'platform',
  'svc:token_exchange': 'platform',
  'svc:profile_signer': 'platform',
  'svc:telemetry_gateway': 'platform',
  'svc:scoring': 'platform',
  'svc:enclave_hospital': 'platform',
  'svc:enclave_payer': 'platform',
  'svc:enclave_retail': 'platform',
  'svc:audit_writer': 'platform',
  'svc:audit_anchor': 'platform',
  'svc:consent_pdp': 'platform',
  'svc:catalogue_signer': 'platform',
}

export const SOD_CONFLICT_PAIRS: ReadonlyArray<readonly [HumanRole, HumanRole]> = [
  ['role:catalogue_reviewer', 'role:cpg_brand_sponsor'],
  ['role:catalogue_reviewer', 'role:retailer_enclave_consumer'],
  ['role:catalogue_reviewer', 'role:insurer_enclave_consumer'],
  ['role:cpg_brand_sponsor', 'role:clinical_lead'],
  ['role:cpg_brand_sponsor', 'role:safety_ethics_board_member'],
  ['role:writing_clinician', 'role:hospital_billing_admin'],
  ['role:clinical_staff_dietitian', 'role:hospital_billing_admin'],
  ['role:hospital_compliance_admin', 'role:writing_clinician'],
  ['role:hospital_compliance_admin', 'role:hospital_billing_admin'],
  ['role:platform_operator', 'role:key_custodian'],
  ['role:platform_operator', 'role:cto'],
  ['role:cto', 'role:key_custodian'],
  ['role:safety_ethics_board_member', 'role:writing_clinician'],
  ['role:safety_ethics_board_member', 'role:clinical_lead'],
  ['role:independent_evaluator', 'role:insurer_enclave_consumer'],
  ['role:independent_evaluator', 'role:cto'],
  ['role:independent_evaluator', 'role:lead_data_scientist'],
  ['role:independent_evaluator', 'role:clinical_lead'],
]

export const ROLE_NAV_ITEMS: Readonly<Record<HumanRole, readonly string[]>> = {
  'role:patient': ['overview', 'targets', 'consent', 'settings'],
  'role:writing_clinician': ['overview', 'targets', 'modes', 'consent', 'settings'],
  'role:clinical_staff_dietitian': ['overview', 'targets', 'modes', 'consent', 'settings'],
  'role:hospital_compliance_admin': ['overview', 'users', 'consent', 'audit', 'settings'],
  'role:hospital_billing_admin': ['overview', 'billing', 'settings'],
  'role:insurer_enclave_consumer': ['overview', 'settings'],
  'role:retailer_enclave_consumer': ['overview', 'settings'],
  'role:cpg_brand_sponsor': ['overview', 'settings'],
  'role:independent_evaluator': ['overview', 'audit', 'settings'],
  'role:safety_ethics_board_member': ['overview', 'audit', 'settings'],
  'role:cto': ['overview', 'platform', 'audit', 'settings'],
  'role:lead_data_scientist': ['overview', 'modes', 'settings'],
  'role:clinical_lead': ['overview', 'targets', 'modes', 'users', 'audit', 'settings'],
  'role:catalogue_reviewer': ['overview', 'audit', 'settings'],
  'role:security_privacy_lead': ['overview', 'platform', 'consent', 'audit', 'settings'],
  'role:platform_operator': ['overview', 'platform', 'users', 'audit', 'settings'],
  'role:key_custodian': ['overview', 'audit', 'settings'],
  'role:general_counsel': ['overview', 'consent', 'audit', 'settings'],
}
