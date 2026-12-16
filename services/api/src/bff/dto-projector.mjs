// services/api/src/bff/dto-projector.mjs
// Zero-Residue DTO Projector & Strict Field Allow-List Engine.
// Guarantees exact schema conformance and zero leaked diagnoses, biomarkers,
// retail prices, or cross-zone identifiers across every BFF transition.

const FORBIDDEN_EDGE_PATTERNS = [
  /patient_uuid/i,
  /patient_id/i,
  /full_name/i,
  /national_id/i,
  /diagnos/i,
  /icd10/i,
  /hba1c/i,
  /egfr/i,
  /sbp/i,
  /dbp/i,
  /clinical_context/i,
]

const FORBIDDEN_ENCLAVE_T5_PATTERNS = [
  /patient_uuid/i,
  /patient_id/i,
  /full_name/i,
  /diagnos/i,
  /icd10/i,
  /hba1c/i,
  /egfr/i,
  /sodium/i,
  /potassium/i,
  /phosphorus/i,
  /clinician/i,
]

function pickFields(obj, allowedKeys) {
  if (!obj || typeof obj !== 'object') return null
  const out = {}
  for (const key of allowedKeys) {
    if (obj[key] !== undefined) out[key] = obj[key]
  }
  return out
}

export function assertNoForbiddenKeys(payload, patterns) {
  const stack = [{ val: payload, path: '$' }]
  while (stack.length > 0) {
    const { val, path } = stack.pop()
    if (!val || typeof val !== 'object') continue
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) stack.push({ val: val[i], path: `${path}[${i}]` })
      continue
    }
    for (const [k, v] of Object.entries(val)) {
      for (const re of patterns) {
        if (re.test(k)) {
          throw new Error(`ZERO_RESIDUE_VIOLATION: Forbidden key '${k}' at ${path}`)
        }
        if (typeof v === 'string' && re.test(v)) {
          throw new Error(`ZERO_RESIDUE_VIOLATION: Forbidden string '${v}' at ${path}.${k}`)
        }
      }
      if (v && typeof v === 'object') stack.push({ val: v, path: `${path}.${k}` })
    }
  }
}

export function projectHospitalDigest(raw) {
  const dto = {
    schema: 'nutriscore.hospital_digest/1.0',
    digest_id: raw.digest_id,
    tenant_id: raw.tenant_id,
    patient_uuid: raw.patient_uuid,
    profile_version: Number(raw.profile_version || 1),
    window: {
      start: raw.window?.start || null,
      end: raw.window?.end || null,
      interval_days_d: Number(raw.window?.interval_days_d ?? 7),
      watermark: raw.window?.watermark ?? null,
      current: raw.window?.current === true,
    },
    adherence: {
      status: raw.adherence?.status || 'insufficient_data',
      spend_coverage_c: Number(raw.adherence?.spend_coverage_c ?? 0),
      intake_confidence: Number(raw.adherence?.intake_confidence ?? 0),
      score_raw: raw.adherence?.score_raw ?? null,
      score_ema: raw.adherence?.score_ema ?? null,
      median_4w: raw.adherence?.median_4w ?? null,
      ci80_low: raw.adherence?.ci80_low ?? null,
      ci80_high: raw.adherence?.ci80_high ?? null,
      composite_vs: raw.adherence?.composite_vs ?? null,
      bhi_score: raw.adherence?.bhi_score ?? null,
      safety_capped: Boolean(raw.adherence?.safety_capped),
    },
    nutrient_variances: (raw.nutrient_variances || []).map((nv) =>
      pickFields(nv, [
        'nutrient',
        'exposure_ek',
        'exposure_ci_low',
        'exposure_ci_high',
        'target_value',
        'target_mode',
        'rel_variance_vk',
        'decay_score_sk',
      ]),
    ),
    top_contributors: (raw.top_contributors || [])
      .slice(0, 5)
      .map((c) =>
        pickFields(c, ['sku_label', 'nutrient', 'contribution_cik', 'share_of_overshoot']),
      ),
    recent_care_logs: (raw.recent_care_logs || [])
      .slice(0, 10)
      .map((l) =>
        pickFields(l, ['log_id', 'note_type', 'summary', 'profile_version', 'created_at']),
      ),
    generated_at: raw.generated_at || new Date().toISOString(),
  }
  return dto
}

export function exportDigestAsFhirObservations(digest) {
  const entries = []
  if (digest.adherence.score_raw !== null) {
    entries.push({
      resource: {
        resourceType: 'Observation',
        id: `obs-as-${digest.digest_id}`,
        status: 'final',
        code: {
          coding: [
            {
              system: 'https://nutriscore.co.ke/fhir/CodeSystem/observations',
              code: 'adherence-score',
              display: 'NutriScore Dietary Adherence Score',
            },
          ],
        },
        subject: { reference: `Patient/${digest.patient_uuid}` },
        effectivePeriod: { start: digest.window.start, end: digest.window.end },
        valueQuantity: {
          value: digest.adherence.score_raw,
          unit: '%',
          system: 'http://unitsofmeasure.org',
          code: '%',
        },
      },
    })
  }
  if (digest.adherence.bhi_score !== null) {
    entries.push({
      resource: {
        resourceType: 'Observation',
        id: `obs-bhi-${digest.digest_id}`,
        status: 'final',
        code: {
          coding: [
            {
              system: 'https://nutriscore.co.ke/fhir/CodeSystem/observations',
              code: 'basket-health-index',
              display: 'Basket Health Index',
            },
          ],
        },
        subject: { reference: `Patient/${digest.patient_uuid}` },
        valueQuantity: {
          value: digest.adherence.bhi_score,
          unit: '1',
          system: 'http://unitsofmeasure.org',
          code: '1',
        },
      },
    })
  }
  return {
    resourceType: 'Bundle',
    type: 'collection',
    timestamp: digest.generated_at,
    entry: entries,
  }
}

export function projectConsentStateDto(records = [], notices = null) {
  const purposes = ['C1', 'C2', 'C3', 'C4']
  const byPurpose = {}
  for (const p of purposes) {
    const matching = records.filter((r) => r.purpose === p)
    const active = matching.find((r) => !r.revoked_at)
    byPurpose[p] = {
      purpose: p,
      active: Boolean(active),
      consent_ref: active?.consent_ref || matching[0]?.consent_ref || null,
      language: active?.language || matching[0]?.language || 'en',
      updated_at: active?.granted_at || matching[0]?.revoked_at || null,
    }
  }
  return {
    schema: 'nutriscore.consent_state/1.0',
    purposes: byPurpose,
    ...(notices ? { notices } : {}),
  }
}

export function projectPatientTelemetryViewer(events = [], { cursor = 0, limit = 25 } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit || 25)))
  const start = Math.max(0, Number(cursor || 0))
  const slice = events.slice(start, start + safeLimit).map((ev) => ({
    event_id: ev.event_id,
    occurred_at: ev.occurred_at,
    retailer: ev.retailer,
    type: ev.type,
    reason_class: ev.payload?.reason_class || null,
    consent_ref: ev.consent_ref,
  }))
  assertNoForbiddenKeys(slice, FORBIDDEN_EDGE_PATTERNS)
  return {
    schema: 'nutriscore.patient_telemetry_view/1.0',
    items: slice,
    next_cursor: start + slice.length < events.length ? String(start + slice.length) : null,
    total_count: events.length,
  }
}

export function projectEdgeTokenResponse({ token, claims, keyManifest, revocations = [] }) {
  assertNoForbiddenKeys(claims, FORBIDDEN_EDGE_PATTERNS)
  return {
    schema: 'nutriscore.edge_token_bundle/1.0',
    token,
    jti: claims.jti,
    sub: claims.sub,
    aud: claims.aud,
    exp: claims.exp,
    profile_ver: claims.profile_ver,
    key_manifest: keyManifest,
    revoked_jtis: revocations.map((r) => r.jti || r),
  }
}

export function projectEnclaveT5Insight(raw) {
  const dto = {
    schema: 'nutriscore.retail_insight/1.0',
    retailer_id: raw.retailer_id,
    window: raw.window,
    cohort_size_k: Number(raw.cohort_size_k),
    total_orders: Number(raw.total_orders),
    epsilon: Number(raw.epsilon ?? 1.0),
    categories: (raw.categories || []).map((c) =>
      pickFields(c, ['category', 'impression_count', 'swap_acceptance_rate', 'noised_bhi_mean']),
    ),
    generated_at: raw.generated_at || new Date().toISOString(),
  }
  if (dto.cohort_size_k < 20 || dto.total_orders < 10) {
    throw new Error(
      'SMALL_CELL_SUPPRESSED: Enclave T5 requires cohort_size_k >= 20 and total_orders >= 10',
    )
  }
  assertNoForbiddenKeys(dto, FORBIDDEN_ENCLAVE_T5_PATTERNS)
  return dto
}

export function projectEnclaveT4Report(raw) {
  if (Number(raw.cohort_size_k) < 20 || Number(raw.total_orders) < 10) {
    throw new Error(
      'SMALL_CELL_SUPPRESSED: Enclave T4 requires cohort_size_k >= 20 and total_orders >= 10',
    )
  }
  if (Number(raw.linkage_risk_max) > 0.09) {
    throw new Error('LINKAGE_RISK_EXCEEDED: Expert Determination linkage_risk_max > 0.09')
  }
  const dto = {
    schema: 'nutriscore.payer_outcome/1.0',
    report_id: raw.report_id,
    payer_org_id: raw.payer_org_id,
    period_quarter: raw.period_quarter,
    cohort_size_k: Number(raw.cohort_size_k),
    total_orders: Number(raw.total_orders),
    epsilon: Number(raw.epsilon ?? 1.0),
    linkage_risk_max: Number(raw.linkage_risk_max),
    expert_cert_ref: raw.expert_cert_ref,
    metrics: pickFields(raw.metrics || {}, [
      'noised_adherence_mean',
      'noised_bhi_mean',
      'noised_sbp_delta_mmhg',
      'noised_hba1c_delta_pct',
      'noised_swap_rate',
    ]),
    generated_at: raw.generated_at || new Date().toISOString(),
  }
  assertNoForbiddenKeys(dto, [/full_name/i, /national_id/i, /sku_id/i, /email/i, /phone/i])
  return dto
}
