// services/api/src/cia/fhir-mapper.mjs
// Clinical Ingestion Adapter (CIA): Path A (FHIR R4 Bundle) & Path B (Structured Form)
// converging on one canonical clinical model with < 2s validation.
// References: Spec §1.2, §2.4 (Stream C Outcome_Record).

const PLAUSIBILITY_RANGES = {
  hba1c_pct: { min: 3, max: 20, unit: '%' },
  sbp_mmhg: { min: 60, max: 260, unit: 'mm[Hg]' },
  dbp_mmhg: { min: 30, max: 160, unit: 'mm[Hg]' },
  weight_kg: { min: 20, max: 400, unit: 'kg' },
  height_cm: { min: 50, max: 250, unit: 'cm' },
  bmi: { min: 10, max: 80, unit: 'kg/m2' },
  fasting_glucose_mg_dl: { min: 20, max: 600, unit: 'mg/dL' },
  egfr: { min: 1, max: 200, unit: 'mL/min/1.73m2' },
  potassium_mmol_l: { min: 2.0, max: 8.0, unit: 'mmol/L' },
}

export const DEFAULT_STALENESS_DAYS = {
  hba1c_pct: 120,
  sbp_mmhg: 90,
  dbp_mmhg: 90,
  weight_kg: 90,
  egfr: 180,
}

export const SOURCE_PRECEDENCE = {
  clinician_override: 4,
  structured_form: 3,
  fhir_feed: 2,
  clinic: 3,
  lab: 2,
  home_device: 1,
  patient_entered: 1,
}

const ALLERGEN_VOCABULARY = new Set([
  'peanut',
  'tree_nut',
  'milk',
  'egg',
  'fish',
  'crustacean',
  'soy',
  'wheat',
  'gluten',
  'sesame',
  'mustard',
  'celery',
  'lupin',
  'sulphites',
])

const MEDICATION_INTERACTION_RULES = [
  {
    pattern:
      /ace.?inhibitor|lisinopril|enalapril|ramipril|losartan|valsartan|arb\b|spironolactone|eplerenone|amiloride/i,
    med_class: 'RAAS_or_K_sparing',
    nutrient_caution: 'potassium_mg',
    guidance:
      'ACEi/ARB/K-sparing diuretic: confirm potassium ceiling before enabling high-K advisories.',
  },
  {
    pattern: /warfarin|coumadin/i,
    med_class: 'vitamin_k_antagonist',
    nutrient_caution: 'vitamin_k_consistency',
    guidance:
      'Warfarin therapy: confirm consistent vitamin K intake guidance (avoid sudden green-leafy swings).',
  },
  {
    pattern: /insulin|glimepiride|glibenclamide|gliclazide|glipizide|sulfonylurea/i,
    med_class: 'hypoglycaemic_agent',
    nutrient_caution: 'carbohydrate_timing',
    guidance: 'Insulin/sulfonylurea: confirm carbohydrate timing and hypoglycaemia safety review.',
  },
]

const ICD10_RE = /^[A-TV-Z][0-9]{2}(?:\.[0-9A-TV-Z]{1,4})?$/

export function convertHbA1cToNgspPct(value, unit = '%') {
  const num = Number(value)
  if (!Number.isFinite(num)) return null
  const u = String(unit || '%').toLowerCase()
  if (u === 'mmol/mol' || u === 'ifcc') {
    return Number((0.09148 * num + 2.152).toFixed(2))
  }
  return num
}

export function convertGlucoseToMgDl(value, unit = 'mg/dL') {
  const num = Number(value)
  if (!Number.isFinite(num)) return null
  const u = String(unit || 'mg/dL').toLowerCase()
  if (u === 'mmol/l') {
    return Number((num * 18.016).toFixed(1))
  }
  return num
}

function checkPlausible(metric, val) {
  const range = PLAUSIBILITY_RANGES[metric]
  if (!range) return true
  return Number.isFinite(val) && val >= range.min && val <= range.max
}

function isStale(metric, effectiveDtIso, nowMs, limits = DEFAULT_STALENESS_DAYS) {
  const maxDays = limits[metric]
  if (!maxDays || !effectiveDtIso) return false
  const dtMs = new Date(effectiveDtIso).getTime()
  if (!Number.isFinite(dtMs)) return true
  return nowMs - dtMs > maxDays * 24 * 60 * 60 * 1000
}

function pickHigherPrecedence(existing, candidate) {
  if (!existing) return candidate
  const pExisting = SOURCE_PRECEDENCE[existing.source] || 0
  const pCand = SOURCE_PRECEDENCE[candidate.source] || 0
  if (pCand > pExisting) return candidate
  if (pCand === pExisting) {
    return new Date(candidate.effective_dt).getTime() >= new Date(existing.effective_dt).getTime()
      ? candidate
      : existing
  }
  return existing
}

/**
 * Extracts and validates canonical observations, conditions, medications, allergies,
 * nutrition orders, and consent from either a FHIR R4 Bundle or structured dashboard form.
 */
export function ingestCanonicalClinicalData(input, options = {}) {
  const startedAt = performance.now()
  const nowMs = options.nowMs || Date.now()
  const stalenessLimits = { ...DEFAULT_STALENESS_DAYS, ...(options.stalenessDays || {}) }
  const errors = []
  const warnings = []
  const outcomesByMetric = new Map()
  const conditions = []
  const allergies = []
  const medicationInteractions = []
  const nutritionOrders = []
  let activeConsent = null

  const pushOutcome = (metric, rawValue, unit, effectiveDt, source, context = {}) => {
    let val = Number(rawValue)
    let normUnit = PLAUSIBILITY_RANGES[metric]?.unit || unit
    if (metric === 'hba1c_pct') {
      val = convertHbA1cToNgspPct(rawValue, unit)
      normUnit = '%'
    } else if (metric === 'fasting_glucose_mg_dl') {
      val = convertGlucoseToMgDl(rawValue, unit)
      normUnit = 'mg/dL'
    } else if (metric === 'height_cm' && String(unit || '').toLowerCase() === 'm') {
      val = val * 100
      normUnit = 'cm'
    }

    if (!checkPlausible(metric, val)) {
      errors.push({ code: 'IMPLAUSIBLE_VALUE', metric, value: rawValue, unit })
      return
    }
    const stale = isStale(metric, effectiveDt, nowMs, stalenessLimits)
    if (stale) {
      warnings.push({ code: 'STALE_BIOMARKER', metric, effective_dt: effectiveDt })
    }
    const candidate = {
      metric,
      value_norm: val,
      unit: normUnit,
      effective_dt: effectiveDt || new Date(nowMs).toISOString(),
      source: source || 'fhir_feed',
      context,
      quality: stale ? 'stale' : source === 'patient_entered' ? 'unverified' : 'verified',
      stale,
    }
    outcomesByMetric.set(metric, pickHigherPrecedence(outcomesByMetric.get(metric), candidate))
  }

  // Path A: FHIR R4 Bundle
  if (input?.resourceType === 'Bundle' && Array.isArray(input.entry)) {
    for (const entry of input.entry) {
      const res = entry?.resource
      if (!res || !res.resourceType) {
        errors.push({ code: 'INVALID_FHIR_STRUCTURE', detail: 'Bundle entry missing resourceType' })
        continue
      }

      if (res.resourceType === 'Observation') {
        const dt = res.effectiveDateTime || res.issued || new Date(nowMs).toISOString()
        const codings = res.code?.coding || []
        const codes = new Set(codings.map((c) => String(c.code || '')))

        if (codes.has('4548-4')) {
          pushOutcome(
            'hba1c_pct',
            res.valueQuantity?.value,
            res.valueQuantity?.unit || '%',
            dt,
            'fhir_feed',
          )
        } else if (codes.has('85354-9')) {
          let sbp = null
          let dbp = null
          for (const comp of res.component || []) {
            const cCodes = new Set((comp.code?.coding || []).map((c) => String(c.code || '')))
            if (cCodes.has('8480-6')) sbp = comp.valueQuantity?.value
            if (cCodes.has('8462-4')) dbp = comp.valueQuantity?.value
          }
          if (sbp !== null && dbp !== null && Number(sbp) <= Number(dbp)) {
            errors.push({
              code: 'INVALID_BP_PANEL',
              detail: 'SBP must be strictly greater than DBP',
            })
          } else {
            if (sbp !== null)
              pushOutcome('sbp_mmhg', sbp, 'mm[Hg]', dt, 'fhir_feed', { seated: true })
            if (dbp !== null)
              pushOutcome('dbp_mmhg', dbp, 'mm[Hg]', dt, 'fhir_feed', { seated: true })
          }
        } else if (codes.has('8480-6')) {
          pushOutcome('sbp_mmhg', res.valueQuantity?.value, 'mm[Hg]', dt, 'fhir_feed')
        } else if (codes.has('8462-4')) {
          pushOutcome('dbp_mmhg', res.valueQuantity?.value, 'mm[Hg]', dt, 'fhir_feed')
        } else if (codes.has('29463-7')) {
          pushOutcome('weight_kg', res.valueQuantity?.value, 'kg', dt, 'fhir_feed')
        } else if (codes.has('8302-2')) {
          pushOutcome(
            'height_cm',
            res.valueQuantity?.value,
            res.valueQuantity?.unit || 'cm',
            dt,
            'fhir_feed',
          )
        } else if (codes.has('39156-5')) {
          pushOutcome('bmi', res.valueQuantity?.value, 'kg/m2', dt, 'fhir_feed')
        } else if (codes.has('1558-6')) {
          pushOutcome(
            'fasting_glucose_mg_dl',
            res.valueQuantity?.value,
            res.valueQuantity?.unit || 'mg/dL',
            dt,
            'fhir_feed',
            { fasting: true },
          )
        } else if (codes.has('62238-1')) {
          pushOutcome('egfr', res.valueQuantity?.value, 'mL/min/1.73m2', dt, 'fhir_feed')
        } else if (codes.has('2823-3')) {
          pushOutcome('potassium_mmol_l', res.valueQuantity?.value, 'mmol/L', dt, 'fhir_feed')
        }
      } else if (res.resourceType === 'Condition') {
        for (const c of res.code?.coding || []) {
          const code = String(c.code || '')
            .toUpperCase()
            .trim()
          if (!ICD10_RE.test(code)) {
            errors.push({ code: 'INVALID_ICD10_CODE', value: code })
          } else {
            conditions.push(code)
          }
        }
      } else if (
        res.resourceType === 'MedicationRequest' ||
        res.resourceType === 'MedicationStatement'
      ) {
        const text =
          res.medicationCodeableConcept?.text ||
          (res.medicationCodeableConcept?.coding || [])
            .map((c) => `${c.code || ''} ${c.display || ''}`)
            .join(' ')
        for (const rule of MEDICATION_INTERACTION_RULES) {
          if (rule.pattern.test(text)) {
            medicationInteractions.push({
              med_class: rule.med_class,
              medication_code: res.medicationCodeableConcept?.coding?.[0]?.code || text.trim(),
              nutrient_caution: rule.nutrient_caution,
              guidance: rule.guidance,
              status: 'proposed',
            })
          }
        }
      } else if (res.resourceType === 'AllergyIntolerance') {
        const rawAllergen = res.code?.coding?.[0]?.code || res.code?.text || ''
        const norm = String(rawAllergen).toLowerCase().trim().replace(/\s+/g, '_')
        if (!ALLERGEN_VOCABULARY.has(norm)) {
          errors.push({ code: 'UNMAPPED_ALLERGEN', value: rawAllergen })
        } else {
          allergies.push({ type: 'allergen', code: norm, mode: 'hard' })
        }
      } else if (res.resourceType === 'NutritionOrder') {
        for (const nut of res.oralDiet?.nutrient || []) {
          nutritionOrders.push({
            nutrient: nut.modifier?.coding?.[0]?.code || nut.modifier?.text || 'unknown',
            amount: nut.amount?.value ?? null,
            unit: nut.amount?.unit || null,
          })
        }
      } else if (res.resourceType === 'Consent') {
        activeConsent = {
          status: res.status,
          active: res.status === 'active',
          purposes: (res.provision?.purpose || []).map((p) => p.code),
        }
      }
    }
  } else {
    // Path B: Structured Dashboard Form
    const source = input?.source || 'structured_form'
    const dt = input?.effective_dt || new Date(nowMs).toISOString()
    const obs = input?.observations || input || {}

    if (
      obs.sbp_mmhg !== undefined &&
      obs.dbp_mmhg !== undefined &&
      Number(obs.sbp_mmhg) <= Number(obs.dbp_mmhg)
    ) {
      errors.push({ code: 'INVALID_BP_PANEL', detail: 'SBP must be strictly greater than DBP' })
    } else {
      if (obs.sbp_mmhg !== undefined) pushOutcome('sbp_mmhg', obs.sbp_mmhg, 'mm[Hg]', dt, source)
      if (obs.dbp_mmhg !== undefined) pushOutcome('dbp_mmhg', obs.dbp_mmhg, 'mm[Hg]', dt, source)
    }
    const hba1cVal = obs.hba1c ?? obs.hba1c_pct
    if (hba1cVal !== undefined)
      pushOutcome('hba1c_pct', hba1cVal, obs.hba1c_unit || '%', dt, source)
    if (obs.weight_kg !== undefined) pushOutcome('weight_kg', obs.weight_kg, 'kg', dt, source)
    if (obs.height_cm !== undefined) pushOutcome('height_cm', obs.height_cm, 'cm', dt, source)
    if (obs.bmi !== undefined) pushOutcome('bmi', obs.bmi, 'kg/m2', dt, source)
    if (obs.fasting_glucose !== undefined) {
      pushOutcome(
        'fasting_glucose_mg_dl',
        obs.fasting_glucose,
        obs.glucose_unit || 'mg/dL',
        dt,
        source,
      )
    }
    if (obs.egfr !== undefined) pushOutcome('egfr', obs.egfr, 'mL/min/1.73m2', dt, source)
    if (obs.potassium_mmol_l !== undefined)
      pushOutcome('potassium_mmol_l', obs.potassium_mmol_l, 'mmol/L', dt, source)

    for (const c of input?.conditions || []) {
      const code = String(c).toUpperCase().trim()
      if (!ICD10_RE.test(code)) errors.push({ code: 'INVALID_ICD10_CODE', value: code })
      else conditions.push(code)
    }
    for (const a of input?.allergies || []) {
      const norm = String(a).toLowerCase().trim().replace(/\s+/g, '_')
      if (!ALLERGEN_VOCABULARY.has(norm)) errors.push({ code: 'UNMAPPED_ALLERGEN', value: a })
      else allergies.push({ type: 'allergen', code: norm, mode: 'hard' })
    }
    for (const med of input?.medications || []) {
      for (const rule of MEDICATION_INTERACTION_RULES) {
        if (rule.pattern.test(String(med))) {
          medicationInteractions.push({
            med_class: rule.med_class,
            medication_code: String(med),
            nutrient_caution: rule.nutrient_caution,
            guidance: rule.guidance,
            status: 'proposed',
          })
        }
      }
    }
    if (input?.consent) {
      activeConsent = {
        status: input.consent.active ? 'active' : 'inactive',
        active: Boolean(input.consent.active),
        purposes: input.consent.purposes || ['C1'],
      }
    }
  }

  // Derive BMI if absent and both weight + height are valid
  if (
    !outcomesByMetric.has('bmi') &&
    outcomesByMetric.has('weight_kg') &&
    outcomesByMetric.has('height_cm')
  ) {
    const w = outcomesByMetric.get('weight_kg').value_norm
    const hM = outcomesByMetric.get('height_cm').value_norm / 100
    if (hM > 0) {
      const bmiVal = Number((w / (hM * hM)).toFixed(1))
      if (checkPlausible('bmi', bmiVal)) {
        outcomesByMetric.set('bmi', {
          metric: 'bmi',
          value_norm: bmiVal,
          unit: 'kg/m2',
          effective_dt: outcomesByMetric.get('weight_kg').effective_dt,
          source: outcomesByMetric.get('weight_kg').source,
          context: { derived: true },
          quality: outcomesByMetric.get('weight_kg').quality,
          stale: outcomesByMetric.get('weight_kg').stale,
        })
      }
    }
  }

  const outcomes = Array.from(outcomesByMetric.values())
  const latest = {}
  const staleMetrics = []
  for (const o of outcomes) {
    latest[o.metric] = o.value_norm
    if (o.stale) staleMetrics.push(o.metric)
  }

  return {
    valid: errors.length === 0,
    validation_ms: Number((performance.now() - startedAt).toFixed(2)),
    errors,
    warnings,
    canonical: {
      conditions: Array.from(new Set(conditions)),
      latest,
      stale: staleMetrics,
      outcomes,
      allergies,
      medication_interactions: medicationInteractions,
      nutrition_orders: nutritionOrders,
      consent: activeConsent,
    },
  }
}
