// services/api/src/pipelines/dq-gates.mjs
// Section 2.8 Data Quality Gates & Gate-0 14-Day Continuous Green Streak Verifier (T-11).

export const DQ_THRESHOLDS = Object.freeze({
  MIN_SCHEMA_CONF_PCT: 99.5,
  MIN_CONSENT_LINK_PCT: 100.0,
  MAX_POST_DEDUP_DUP_PCT: 1.0,
  MAX_LATENESS_P95_HOURS: 24.0,
  MIN_CATALOGUE_COMP_PCT: 80.0,
  MAX_UNIT_FAIL_PCT: 0.5,
  MIN_LINEAGE_PCT: 100.0,
  REQUIRED_CONSECUTIVE_GREEN_DAYS: 14,
})

function percentile95(values = []) {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const idx = Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)
  return s[idx]
}

/**
 * Evaluates all 7 Section 2.8 Data Quality Gates for a single pipeline day.
 */
export function evaluateDailyDqGates({
  runDate,
  totalEventsReceived = 0,
  schemaValidEvents = 0,
  eventsWithActiveConsent = 0,
  postDedupDuplicateEvents = 0,
  latenessHoursSamples = [],
  catalogueTotalSkus = 0,
  catalogueCoreCompleteSkus = 0, // energy, sugars, sat_fat, sodium present
  unitConversionsAttempted = 0,
  unitConversionFailures = 0,
  goldRecordsTotal = 0,
  goldRecordsWithFullLineage = 0,
} = {}) {
  const pct = (num, den, emptyDefault = 100) =>
    den <= 0 ? emptyDefault : Number(((num / den) * 100).toFixed(4))

  const schemaConfPct = pct(schemaValidEvents, totalEventsReceived, 0)
  const consentLinkPct = pct(eventsWithActiveConsent, schemaValidEvents, 0)
  const postDedupDupPct = pct(postDedupDuplicateEvents, schemaValidEvents, 0)
  const latenessP95Hours = Number(percentile95(latenessHoursSamples).toFixed(4))
  const catalogueCompPct = pct(catalogueCoreCompleteSkus, catalogueTotalSkus, 0)
  const unitFailPct = pct(unitConversionFailures, unitConversionsAttempted, 0)
  const lineagePct = pct(goldRecordsWithFullLineage, goldRecordsTotal, 0)

  const gates = {
    schema_conformance: {
      value: schemaConfPct,
      threshold: `>= ${DQ_THRESHOLDS.MIN_SCHEMA_CONF_PCT}%`,
      passed: schemaConfPct >= DQ_THRESHOLDS.MIN_SCHEMA_CONF_PCT,
    },
    consent_linkage: {
      value: consentLinkPct,
      threshold: `== ${DQ_THRESHOLDS.MIN_CONSENT_LINK_PCT}%`,
      passed: consentLinkPct >= DQ_THRESHOLDS.MIN_CONSENT_LINK_PCT,
    },
    post_dedup_duplicates: {
      value: postDedupDupPct,
      threshold: `< ${DQ_THRESHOLDS.MAX_POST_DEDUP_DUP_PCT}%`,
      passed: postDedupDupPct < DQ_THRESHOLDS.MAX_POST_DEDUP_DUP_PCT,
    },
    event_to_silver_lateness_p95: {
      value: latenessP95Hours,
      threshold: `< ${DQ_THRESHOLDS.MAX_LATENESS_P95_HOURS}h`,
      passed: latenessP95Hours < DQ_THRESHOLDS.MAX_LATENESS_P95_HOURS,
    },
    catalogue_core_completeness: {
      value: catalogueCompPct,
      threshold: `>= ${DQ_THRESHOLDS.MIN_CATALOGUE_COMP_PCT}%`,
      passed: catalogueCompPct >= DQ_THRESHOLDS.MIN_CATALOGUE_COMP_PCT,
    },
    unit_parse_failure_rate: {
      value: unitFailPct,
      threshold: `< ${DQ_THRESHOLDS.MAX_UNIT_FAIL_PCT}%`,
      passed: unitFailPct < DQ_THRESHOLDS.MAX_UNIT_FAIL_PCT,
    },
    lineage_completeness: {
      value: lineagePct,
      threshold: `== ${DQ_THRESHOLDS.MIN_LINEAGE_PCT}%`,
      passed: lineagePct >= DQ_THRESHOLDS.MIN_LINEAGE_PCT,
    },
  }

  const populated =
    [
      totalEventsReceived,
      schemaValidEvents,
      catalogueTotalSkus,
      unitConversionsAttempted,
      goldRecordsTotal,
    ].every((n) => Number.isSafeInteger(n) && n > 0) &&
    latenessHoursSamples.length > 0 &&
    latenessHoursSamples.every((n) => Number.isFinite(n) && n >= 0)
  const allPassed = populated && Object.values(gates).every((g) => g.passed)

  return {
    run_date: runDate || new Date().toISOString().slice(0, 10),
    populated,
    schema_conf_pct: schemaConfPct,
    consent_link_pct: consentLinkPct,
    post_dedup_dup_pct: postDedupDupPct,
    lateness_p95_hours: latenessP95Hours,
    catalogue_comp_pct: catalogueCompPct,
    unit_fail_pct: unitFailPct,
    lineage_pct: lineagePct,
    all_passed: allPassed,
    gates,
  }
}

/**
 * Checks whether an ordered sequence of daily DQ runs achieves the Gate-0
 * 14-day continuous green streak (T-11).
 */
export function verifyGate0Streak(
  dailyRuns = [],
  requiredDays = DQ_THRESHOLDS.REQUIRED_CONSECUTIVE_GREEN_DAYS,
) {
  const sorted = [...dailyRuns].sort((a, b) => String(a.run_date).localeCompare(String(b.run_date)))
  let maxStreak = 0
  let currentStreak = 0
  let prevDayMs = null

  for (const run of sorted) {
    const dayMs = new Date(`${String(run.run_date).slice(0, 10)}T00:00:00Z`).getTime()
    const isConsecutive = prevDayMs == null || dayMs - prevDayMs === 86400000
    if (run.all_passed && isConsecutive) {
      currentStreak += 1
    } else if (run.all_passed) {
      currentStreak = 1
    } else {
      currentStreak = 0
    }
    if (currentStreak > maxStreak) maxStreak = currentStreak
    prevDayMs = dayMs
  }

  return {
    gate0_passed: currentStreak >= requiredDays,
    current_streak_days: currentStreak,
    max_streak_days: maxStreak,
    required_days: requiredDays,
  }
}
