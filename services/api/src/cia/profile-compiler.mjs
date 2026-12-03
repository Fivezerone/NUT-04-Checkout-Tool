// services/api/src/cia/profile-compiler.mjs
// Zone 1 Profile Compiler & Guideline Library v1 Proposal Engine.
// Outputs: (1) Clinical_Nutrition_Profile (stays in Zone 1), (2) scrubbed DPT constraints (for Zone 2).
// References: Spec §1.2, Principle P2 & P3, AGENTS.md Rule 4.

import { createHash } from 'node:crypto'

export const GUIDELINE_LIBRARY_VERSION = 'gl1@2026-10'
export const COMPILER_VERSION = 'profile-compiler@2.4.0'

export const GUIDELINE_RULES_V1 = [
  {
    rule: 'GL1-HTN-01',
    conditionPrefix: 'I10',
    nutrient: 'sodium_mg',
    basis: 'per_day',
    max: 2000,
    strictMax: 1500,
    mode: 'soft',
    weight: 0.5,
    requiresClinicianOnly: false,
  },
  {
    rule: 'GL1-T2D-01',
    conditionPrefix: 'E11',
    nutrient: 'free_sugars_g',
    basis: 'per_day',
    max: 36, // < 10% energy on 2000 kcal (~50g max; 36g conservative)
    mode: 'soft',
    weight: 0.25,
    requiresClinicianOnly: false,
  },
  {
    rule: 'GL1-T2D-03',
    conditionPrefix: 'E11',
    nutrient: 'fibre_g',
    basis: 'per_day',
    min: 25,
    mode: 'target',
    weight: 0.25,
    requiresClinicianOnly: false,
  },
  {
    rule: 'GL1-OB-01',
    conditionPrefix: 'E66',
    nutrient: 'sat_fat_g',
    basis: 'per_day',
    max: 22, // < 10% energy on 2000 kcal
    mode: 'soft',
    weight: 0.25,
    requiresClinicianOnly: false,
  },
  {
    rule: 'GL1-CKD-01',
    conditionPrefix: 'N18',
    nutrient: 'potassium_mg',
    basis: 'per_day',
    mode: 'soft',
    weight: 0.35,
    requiresClinicianOnly: true, // No default allowed for CKD
  },
]

export function proposeGuidelineConstraints(canonicalClinical) {
  const conditions = canonicalClinical?.conditions || []
  const stale = new Set(canonicalClinical?.stale || [])
  const proposals = []
  const clinicalReviewRequired = []

  for (const rule of GUIDELINE_RULES_V1) {
    if (!conditions.some((c) => c.startsWith(rule.conditionPrefix))) continue
    if (rule.requiresClinicianOnly) {
      clinicalReviewRequired.push({
        rule: rule.rule,
        nutrient: rule.nutrient,
        reason:
          'CKD/renal electrolyte and protein limits require explicit clinician specification (no default)',
      })
      continue
    }
    proposals.push({
      nutrient: rule.nutrient,
      basis: rule.basis,
      ...(rule.max !== undefined ? { max: rule.max } : {}),
      ...(rule.min !== undefined ? { min: rule.min } : {}),
      mode: rule.mode,
      weight: rule.weight,
      rule: rule.rule,
      override: false,
      stale_biomarker_warning: stale.size > 0,
    })
  }

  for (const med of canonicalClinical?.medication_interactions || []) {
    if (med.status !== 'confirmed') {
      clinicalReviewRequired.push({
        type: 'medication_interaction',
        med_class: med.med_class,
        nutrient_caution: med.nutrient_caution,
        guidance: med.guidance,
      })
    }
  }

  return { proposals, clinicalReviewRequired }
}

/**
 * Compiles and signs a Clinical_Nutrition_Profile (Zone 1) and extracts
 * strictly non-identifying, diagnosis-free semantic constraints for Zone 2 Token Exchange.
 */
export async function compileClinicalProfile({
  patientUuid,
  previousVersion = 0,
  canonicalClinical,
  clinicianConstraints = [],
  authoredBy,
  householdAdultEq = 1.0,
  blockMode = 'confirm',
  sponsored = true,
  inputRefs = [],
  signer,
  now = new Date(),
}) {
  if (!patientUuid) throw new Error('patientUuid is required')
  if (!authoredBy?.practitioner_id || !authoredBy?.timestamp) {
    throw new Error(
      'UNSIGNED_REFUSED: Clinician identity and timestamp are required to compile/sign profile changes',
    )
  }
  if (!signer) {
    throw new Error('HSM signer is required to sign Clinical_Nutrition_Profile')
  }
  if (!Array.isArray(clinicianConstraints) || clinicianConstraints.length === 0) {
    throw new Error('Clinician-confirmed constraints are required (Principle P2)')
  }

  // Principle P2: stale biomarkers cannot auto-tighten limits
  const staleList = canonicalClinical?.stale || []
  for (const c of clinicianConstraints) {
    if (c.auto_tightened && staleList.length > 0) {
      throw new Error(
        'STALE_BIOMARKER_AUTO_TIGHTEN_FORBIDDEN: Stale lab cannot tighten a clinical limit automatically',
      )
    }
  }

  const version = Number(previousVersion) + 1
  const effectiveFrom = now.toISOString()
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
  const profileId = `pf_${createHash('sha256').update(`${patientUuid}:${version}`).digest('hex').slice(0, 8)}`

  // Normalize weights to sum 1.0
  const rawWeightSum = clinicianConstraints.reduce((s, c) => s + Number(c.weight || 0), 0) || 1
  const normalizedConstraints = clinicianConstraints.map((c) => ({
    nutrient: c.nutrient,
    basis: c.basis || 'per_day',
    ...(c.max !== undefined ? { max: Number(c.max) } : {}),
    ...(c.min !== undefined ? { min: Number(c.min) } : {}),
    ...(c.tolerance !== undefined ? { tolerance: Number(c.tolerance) } : {}),
    mode: c.mode || 'soft',
    weight: Number((Number(c.weight || 0) / rawWeightSum).toFixed(4)),
    rule: c.rule || 'CLINICIAN-CUSTOM',
    override: Boolean(c.override),
  }))

  const clinicalProfile = {
    schema: 'nutriscore.clinical_profile/1.2',
    profile_id: profileId,
    patient_uuid: patientUuid,
    version,
    supersedes: previousVersion > 0 ? previousVersion : null,
    effective_from: effectiveFrom,
    expires_at: expiresAt,
    authored_by: authoredBy,
    clinical_context: {
      conditions: canonicalClinical?.conditions || [],
      latest: canonicalClinical?.latest || {},
      stale: staleList,
    },
    constraints: normalizedConstraints,
    exclusions: canonicalClinical?.allergies || [],
    provenance: {
      inputs: inputRefs,
      engine: COMPILER_VERSION,
      guideline_library: GUIDELINE_LIBRARY_VERSION,
    },
  }

  const jwsSig = await signer.signJwt(clinicalProfile, 'ns-clinical-profile+jwt')
  clinicalProfile.signature = {
    alg: 'EdDSA',
    kid: signer.kid,
    jws: jwsSig,
  }

  // Projection for Zone 2 (ZERO patient PII, ZERO diagnoses, ZERO lab values)
  const semanticProjection = {
    profile_ver: version,
    effective_from: effectiveFrom,
    expires_at: expiresAt,
    ctr: {
      per_day: normalizedConstraints.map((c) => ({
        n: c.nutrient,
        ...(c.max !== undefined ? { max: c.max } : {}),
        ...(c.min !== undefined ? { min: c.min } : {}),
        ...(c.tolerance !== undefined ? { tol: c.tolerance } : {}),
        mode: c.mode,
        w: c.weight,
      })),
      per_100g_flags: normalizedConstraints
        .filter(
          (c) =>
            c.nutrient === 'sodium_mg' ||
            c.nutrient === 'free_sugars_g' ||
            c.nutrient === 'sugars_g',
        )
        .map((c) => ({
          n: c.nutrient,
          gt: c.nutrient === 'sodium_mg' ? Math.min(600, Math.round((c.max || 2000) * 0.3)) : 10,
          action: 'warn',
        })),
      exclude: (canonicalClinical?.allergies || []).map((a) => ({
        t: a.type || 'allergen',
        c: a.code,
        mode: 'hard',
      })),
      nova4_cap_pct: 30,
    },
    household: { adult_eq: Number(householdAdultEq || 1.0) },
    policy: {
      block_mode: blockMode === 'hide' ? 'confirm' : blockMode,
      min_conf: 'verified',
      sponsored: Boolean(sponsored),
    },
  }

  return { clinicalProfile, semanticProjection }
}
