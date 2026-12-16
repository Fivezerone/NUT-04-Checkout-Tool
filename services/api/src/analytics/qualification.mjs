import { computePsi, computeCalibrationEce } from './predictive.mjs'
import { createHmac } from 'node:crypto'

const tiers = [
  ['A', [1, 5000, 1500, 250000, 50, 50000], 240, 15],
  ['B', [20, 100000, 30000, 5000000, 1000, 500000], 60, 5],
  ['C', [150, 1000000, 300000, 50000000, 10000, 5000000], 15, 1],
]

export function qualifyCapacity(plan, evidence = {}) {
  const load = ['sites', 'shoppers', 'patients', 'eventsPerDay', 'peakPerSecond', 'listings'].map(
    (field) => plan[field],
  )
  if (load.some((n) => !Number.isSafeInteger(n) || n < 0) || !load[0])
    throw new Error('INVALID_LOAD')
  const tier = tiers.find(([, limits]) => limits.every((limit, i) => load[i] <= limit))
  if (!tier) return { tier: 'D', ready: false, action: 'qualify_new_cell' }
  const [name, , rto, rpo] = tier
  const checks = {
    capacity:
      plan.peakPerSecond > 0 &&
      Number.isFinite(evidence.sustainedPerSecond) &&
      evidence.sustainedPerSecond >= 2 * plan.peakPerSecond,
    restore:
      [evidence.rtoMinutes, evidence.rpoMinutes].every((n) => Number.isFinite(n) && n >= 0) &&
      evidence.rtoMinutes <= rto &&
      evidence.rpoMinutes <= rpo,
    integrity:
      evidence.lostWithdrawals === 0 &&
      evidence.lostAudit === 0 &&
      evidence.mismatches === 0 &&
      Number.isSafeInteger(evidence.reconciledRows) &&
      evidence.reconciledRows > 0,
    cutover:
      evidence.singleWriter === true &&
      evidence.reverseReplay === true &&
      evidence.failover === true,
    healthy:
      Array.isArray(evidence.windows) &&
      evidence.windows.length >= 2 &&
      evidence.windows
        .slice(-2)
        .every(
          (w) =>
            Number.isSafeInteger(w.requests) &&
            [w.errorRate, w.p95Ratio, w.lagSeconds].every(Number.isFinite) &&
            w.requests > 0 &&
            w.errorRate >= 0 &&
            w.errorRate <= 0.005 &&
            w.p95Ratio > 0 &&
            w.p95Ratio <= 1.2 &&
            w.lagSeconds >= 0 &&
            w.lagSeconds <= 30,
        ),
  }
  return { tier: name, checks, ready: Object.values(checks).every(Boolean), rto, rpo }
}

export function assignHoldout(alias, protocol, secret) {
  if (
    !alias ||
    !protocol.version ||
    !protocol.approval ||
    !secret ||
    !Number.isFinite(protocol.fraction) ||
    protocol.fraction <= 0 ||
    protocol.fraction >= 1
  ) {
    throw new Error('PROTOCOL_REQUIRED')
  }
  const digest = createHmac('sha256', secret)
    .update(JSON.stringify([protocol.version, alias]))
    .digest()
  return digest.readUInt32BE() / 2 ** 32 < protocol.fraction
}

function ratio(n, d) {
  return Number.isFinite(n) && n >= 0 && Number.isFinite(d) && d > 0 ? n / d : null
}

export function pilotScorecard(x) {
  const shares = [
    ratio(x.installs, x.invited),
    ratio(x.weekly, x.enrolled),
    ratio(x.graded, x.listings),
    ratio(x.accepted, x.offers),
    ratio(x.retained, x.enrolled),
    ratio(x.atTarget, x.evaluable),
    ratio(x.falseBlocks, x.adjudicated),
  ]
  const [install, weekly, coverage, acceptance, retention, target, falseBlocks] = shares
  const minutes = ratio(x.minutes, x.patientMonths)
  const cost = ratio(x.costMinor, x.enrolled)
  const orderRatio = ratio(x.orderValue, x.holdoutValue)
  const safety =
    x.safetyEvents === 0 &&
    x.privacyIncidents === 0 &&
    x.overdue === 0 &&
    falseBlocks !== null &&
    falseBlocks <= 0.01 &&
    x.withdrawalsAudited === true
  const entry = Boolean(
    x.protocol &&
    x.signoff &&
    x.launchVerified === true &&
    Number.isFinite(x.priorityCoverage) &&
    x.priorityCoverage >= 0.8 &&
    x.priorityCoverage <= 1,
  )
  const day30 = entry && safety && coverage >= 0.8 && coverage <= 1
  const day60 =
    day30 &&
    [install, weekly, acceptance].every((v) => v !== null && v <= 1) &&
    install >= 0.32 &&
    weekly >= 0.4 &&
    acceptance >= 0.16
  const growth = [
    install >= 0.4,
    weekly >= 0.5,
    acceptance >= 0.2,
    x.bhiDelta >= 8,
    x.medianAdherence >= 70 && target >= 0.5,
    retention >= 0.6,
  ]
  const day90 =
    day60 &&
    shares.every((s) => s !== null && s <= 1) &&
    minutes !== null &&
    minutes <= 10 &&
    orderRatio >= 0.95 &&
    orderRatio <= 1.05 &&
    Number.isFinite(x.marginDelta) &&
    x.marginDelta >= 0 &&
    growth.filter(Boolean).length >= 3
  return {
    entry,
    day30,
    day60,
    day90,
    install,
    weekly,
    coverage,
    acceptance,
    retention,
    target,
    falseBlocks,
    minutes,
    costPerEnrollmentMinor: cost,
    orderRatio,
    attrition: retention == null ? null : 1 - retention,
    quote: ['accepted', 'declined'].includes(x.quote) ? x.quote : 'unknown',
    revenueRecognized: false,
  }
}

export function shadowEvaluation(x) {
  const { predictions = [], reference = [], observed = [] } = x
  const distribution = (v) =>
    v.length > 0 &&
    v.every((n) => Number.isFinite(n) && n >= 0) &&
    Math.abs(v.reduce((a, b) => a + b, 0) - 1) < 1e-6
  if (
    !predictions.length ||
    !distribution(reference) ||
    !distribution(observed) ||
    reference.length !== observed.length ||
    predictions.some(
      (p) =>
        ![0, 1].includes(p.outcome) ||
        [p.prob, p.baseline].some((n) => !Number.isFinite(n) || n < 0 || n > 1),
    )
  ) {
    return { status: 'hold', reason: 'INVALID_EVIDENCE', serving: false }
  }
  const brier = (k) =>
    predictions.reduce((s, p) => s + (p[k] - p.outcome) ** 2, 0) / predictions.length
  const drift = computePsi(reference, observed)
  const calibration = computeCalibrationEce(predictions)
  const passes =
    predictions.length >= 500 &&
    x.predictors > 0 &&
    predictions.filter((p) => p.outcome === 1).length >= 10 * x.predictors &&
    x.siteHoldout === true &&
    x.temporalHoldout === true &&
    x.unresolvedHarm === 0 &&
    x.shadowWeeks >= 8 &&
    drift < 0.2 &&
    Number.isFinite(x.maxEce) &&
    calibration <= x.maxEce &&
    brier('prob') < brier('baseline')
  return {
    status: passes ? 'review' : 'hold',
    serving: false,
    drift,
    calibration,
    brier: brier('prob'),
    baseline: brier('baseline'),
    segmentReview: x.silhouette >= 0.25 && x.jaccard >= 0.75 && x.smallestGroup >= 50,
  }
}
