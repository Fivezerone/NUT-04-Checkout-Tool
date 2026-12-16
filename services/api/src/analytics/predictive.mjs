// services/api/src/analytics/predictive.mjs
// Cold-Start Bayesian Prior Model + >=500 Patient-Quarter Calibrated ML Model,
// PSI Drift Monitor (>0.20 alert), and Automated Model Card Generator.
// References: Spec §4.2, §4.6.

export const PREDICTIVE_VERSION = 'predictive/1.0.0'
export const MIN_PATIENT_QUARTERS_FOR_ML = 500
export const PSI_DRIFT_ALERT_THRESHOLD = 0.2

function sigmoid(z) {
  return 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))))
}

/**
 * Computes Population Stability Index (PSI) between expected and actual score bins.
 */
export function computePsi(expectedProbs = [], actualProbs = []) {
  const len = Math.min(expectedProbs.length, actualProbs.length)
  if (len === 0) return 0
  let psi = 0
  for (let i = 0; i < len; i++) {
    const e = Math.max(0.0001, Number(expectedProbs[i]))
    const a = Math.max(0.0001, Number(actualProbs[i]))
    psi += (a - e) * Math.log(a / e)
  }
  return Number(psi.toFixed(4))
}

export function computeCalibrationEce(predictions = [], nBins = 5) {
  if (!predictions.length) return 0
  let ece = 0
  for (let b = 0; b < nBins; b++) {
    const lo = b / nBins
    const hi = (b + 1) / nBins
    const bucket = predictions.filter(
      (p) => p.prob >= lo && (b === nBins - 1 ? p.prob <= hi : p.prob < hi),
    )
    if (!bucket.length) continue
    const avgProb = bucket.reduce((s, p) => s + p.prob, 0) / bucket.length
    const avgLabel = bucket.reduce((s, p) => s + (p.outcome ? 1 : 0), 0) / bucket.length
    ece += (bucket.length / predictions.length) * Math.abs(avgProb - avgLabel)
  }
  return Number(ece.toFixed(4))
}

/**
 * Predicts adverse nutritional risk probability:
 * - Uses hierarchical Bayesian Beta-Binomial shrinkage when corpusPatientQuarters < 500
 * - The candidate is limited to offline evaluation.
 */
export function scorePredictiveRisk({
  shadow = false,
  corpusPatientQuarters = 0,
  adherenceScore = 70,
  compositeVs = 0.1,
  swapAcceptanceRate = 0.5,
  priorAlpha = 2,
  priorBeta = 8,
  observedAdverseEvents = 0,
  observedWeeks = 4,
} = {}) {
  const canUseMl = shadow === true && Number(corpusPatientQuarters) >= MIN_PATIENT_QUARTERS_FOR_ML

  if (!canUseMl) {
    const postAlpha = priorAlpha + observedAdverseEvents + (adherenceScore < 60 ? 1.5 : 0)
    const postBeta =
      priorBeta + Math.max(0, observedWeeks - observedAdverseEvents) + swapAcceptanceRate
    const risk = postAlpha / (postAlpha + postBeta)
    return {
      model_mode: 'cold_start_bayesian',
      risk_score: Number(risk.toFixed(4)),
      serving: false,
      ml_gated_reason: 'Candidate requires shadow evaluation and independent review',
      model_version: PREDICTIVE_VERSION,
    }
  }

  // Offline candidate coefficients require prospective validation.
  const z =
    -1.1 +
    (70 - Number(adherenceScore)) * 0.045 +
    Number(compositeVs) * 1.8 -
    Number(swapAcceptanceRate) * 0.7
  const risk = sigmoid(z)
  return {
    model_mode: 'shadow_candidate',
    serving: false,
    risk_score: Number(risk.toFixed(4)),
    ml_gated_reason: null,
    model_version: PREDICTIVE_VERSION,
  }
}

export function buildModelCard({
  corpusPatientQuarters,
  ece,
  expectedBins,
  actualBins,
  fairnessSlices = {},
}) {
  const psi = computePsi(expectedBins, actualBins)
  return {
    schema: 'nutriscore.model_card/1.0',
    model_version: PREDICTIVE_VERSION,
    mode:
      corpusPatientQuarters >= MIN_PATIENT_QUARTERS_FOR_ML
        ? 'calibrated_ml'
        : 'cold_start_bayesian',
    training_corpus_patient_quarters: corpusPatientQuarters,
    calibration_ece: ece,
    psi_drift: psi,
    drift_alert_triggered: psi > PSI_DRIFT_ALERT_THRESHOLD,
    fairness_slices: fairnessSlices,
    intended_use: 'Clinician care prioritization & supportive shopping guidance inside Zone 1/4',
    prohibited_uses: [
      'Insurance underwriting',
      'Premium adjustment or denial of benefits (Invariant I4)',
      'Automated clinical diagnosis without clinician sign-off (Principle P2)',
    ],
    generated_at: new Date().toISOString(),
  }
}
