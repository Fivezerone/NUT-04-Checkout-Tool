// services/api/src/bff/masks.mjs
// Field Masking Engine (Blueprint §3.5, §4.1; Invariants T13, T26)
// Default deny: any property not explicitly listed in the role allowlist is dropped.

import { LEGACY_1TO1_ROLE_MAP } from './rbac-generated.mjs'

export const K_RETAILER_OUTPUT = 20

export const RESOURCE_FIELD_ALLOWLIST = {
  patient_directory: {
    'role:writing_clinician': [
      'id',
      'patient_ref',
      'display_name',
      'created_at',
      'updated_at',
      'active_targets',
      'care_team',
      'consent_status',
    ],
    'role:clinical_staff_dietitian': [
      'id',
      'patient_ref',
      'display_name',
      'created_at',
      'updated_at',
      'active_targets',
      'care_team',
      'consent_status',
    ],
    'role:clinical_lead': ['id', 'patient_ref', 'display_name', 'active_targets', 'consent_status'],
    'role:hospital_compliance_admin': [],
    'role:hospital_billing_admin': [],
    'role:patient': [],
    'role:platform_operator': [],
    'role:security_privacy_lead': [],
    'role:retailer_enclave_consumer': [],
    'role:insurer_enclave_consumer': [],
  },

  clinical_records: {
    'role:writing_clinician': [
      'id',
      'patient_ref',
      'clinician_id',
      'targets',
      'notes',
      'advice',
      'created_at',
      'updated_at',
    ],
    'role:clinical_staff_dietitian': [
      'id',
      'patient_ref',
      'clinician_id',
      'targets',
      'advice',
      'created_at',
    ],
    'role:patient': ['id', 'patient_ref', 'advice', 'targets', 'created_at'],
    'role:hospital_compliance_admin': [],
    'role:hospital_billing_admin': [],
    'role:platform_operator': [],
    'role:security_privacy_lead': [],
    'role:retailer_enclave_consumer': [],
    'role:insurer_enclave_consumer': [],
  },

  commercial_aggregates: {
    'role:retailer_enclave_consumer': [
      'period',
      'retailer',
      'total_orders',
      'aggregate_grade_distribution',
      'unscored_share',
      'k_anonymized',
    ],
    'role:insurer_enclave_consumer': [
      'period',
      'total_orders',
      'aggregate_grade_distribution',
      'k_anonymized',
    ],
    'role:lead_data_scientist': [
      'period',
      'retailer',
      'total_orders',
      'aggregate_grade_distribution',
      'unscored_share',
      'k_anonymized',
    ],
    'role:security_privacy_lead': ['period', 'retailer', 'total_orders', 'k_anonymized'],
    'role:independent_evaluator': ['period', 'retailer', 'total_orders', 'k_anonymized'],
    'role:writing_clinician': [],
    'role:clinical_staff_dietitian': [],
    'role:hospital_compliance_admin': [],
    'role:hospital_billing_admin': [],
    'role:patient': [],
  },
}

/**
 * Masks a single object by role allowlist.
 * Drops all properties not declared in allowlist (default-deny).
 */
export function maskObject(resourceType, role, data) {
  if (!data || typeof data !== 'object') return null
  if (Array.isArray(data)) {
    return data.map((item) => maskObject(resourceType, role, item)).filter(Boolean)
  }

  const effectiveRole = Object.prototype.hasOwnProperty.call(LEGACY_1TO1_ROLE_MAP, role)
    ? LEGACY_1TO1_ROLE_MAP[role]
    : role
  const allowlist = RESOURCE_FIELD_ALLOWLIST[resourceType]?.[effectiveRole]
  if (!allowlist || allowlist.length === 0) {
    return null
  }

  const masked = {}
  for (const field of allowlist) {
    if (Object.prototype.hasOwnProperty.call(data, field) && data[field] !== undefined) {
      masked[field] = data[field]
    }
  }

  // Enforce k >= 20 small-cell suppression on commercial/aggregate data
  if (resourceType === 'commercial_aggregates') {
    const count = Number(data.total_orders ?? data.cohort_size ?? 0)
    if (count < K_RETAILER_OUTPUT) {
      masked.is_suppressed = true
      masked.total_orders = null
      masked.aggregate_grade_distribution = null
      masked.unscored_share = null
      masked.suppression_reason = `Cohort size (${count}) is below privacy threshold (k >= ${K_RETAILER_OUTPUT})`
    } else {
      masked.is_suppressed = false
    }
  }

  return masked
}
