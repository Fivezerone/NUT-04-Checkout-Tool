/**
 * db/analytics.ts
 *
 * Shopping ledger analytics: timeframe resolution via date-fns calendar boundaries,
 * bucket-slot generation, null-gap-preserving nutrient-trend bucketing,
 * and deduplicated per-item health-alert counting.
 */
import type { Grade } from "../nutriscore";
import { getTimeframe, type TimeframeKey } from "../timeframes";

export interface ResolvedTimeframe {
  windowStart: number;
  windowEnd: number;
  bucketUnit: "hour" | "day" | "week";
  tickLabelFormat: "short";
  tickLabelFn: (ts: number) => string;
}

const VALID_TIMEFRAMES: ReadonlySet<string> = new Set(["today", "week", "month", "3months"]);

export function resolveTimeframe(timeframeKey: string, now = Date.now()): ResolvedTimeframe {
  // 90-day / 3-calendar-month device ceiling (ADR-005): 'year', 'all', or unknown clamp to '3months'
  const normalized: TimeframeKey = VALID_TIMEFRAMES.has(timeframeKey)
    ? (timeframeKey as TimeframeKey)
    : "3months";
  const tf = getTimeframe(normalized, now);

  const tickLabelFn = (ts: number) => {
    const d = new Date(ts);
    if (tf.bucket === "hour") {
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  };

  return {
    windowStart: tf.start,
    windowEnd: tf.end,
    bucketUnit: tf.bucket,
    tickLabelFormat: "short",
    tickLabelFn,
  };
}

function generateBucketSlots(tf: Pick<ResolvedTimeframe, "windowStart" | "windowEnd" | "bucketUnit" | "tickLabelFn">): {
  key: string;
  ts: number;
  label: string;
}[] {
  const { windowStart, windowEnd, bucketUnit, tickLabelFn } = tf;
  const slots: { key: string; ts: number; label: string }[] = [];
  const cursor = new Date(windowStart);

  if (bucketUnit === "hour") {
    cursor.setMinutes(0, 0, 0);
  } else if (bucketUnit === "day") {
    cursor.setHours(0, 0, 0, 0);
  } else {
    cursor.setHours(0, 0, 0, 0);
    cursor.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7));
  }

  let safety = 0;
  while (cursor.getTime() <= windowEnd && safety++ < 500) {
    const ts = cursor.getTime();
    slots.push({ key: `${bucketUnit}-${ts}`, ts, label: tickLabelFn(ts) });
    if (bucketUnit === "hour") cursor.setHours(cursor.getHours() + 1);
    else if (bucketUnit === "day") cursor.setDate(cursor.getDate() + 1);
    else cursor.setDate(cursor.getDate() + 7);
  }
  return slots;
}

function entryBucketKey(ts: number, bu: "hour" | "day" | "week" | string): string {
  const d = new Date(ts);
  if (bu === "hour") {
    const s = new Date(d);
    s.setMinutes(0, 0, 0);
    return `hour-${s.getTime()}`;
  }
  if (bu === "day") {
    const s = new Date(d);
    s.setHours(0, 0, 0, 0);
    return `day-${s.getTime()}`;
  }
  const s = new Date(d);
  s.setHours(0, 0, 0, 0);
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
  return `week-${s.getTime()}`;
}

const GRADE_ORDER: Grade[] = ["A", "B", "C", "D", "E"];

function computeAverageGrade(counts: Record<string, number>): Grade | null {
  const total = GRADE_ORDER.reduce((sum, g) => sum + (counts[g] || 0), 0);
  if (total === 0) return null;
  const gradeValue: Record<string, number> = { A: 1, B: 2, C: 3, D: 4, E: 5 };
  const weighted = GRADE_ORDER.reduce((sum, g) => sum + (gradeValue[g] as number) * (counts[g] || 0), 0);
  const avgValue = Math.round(weighted / total);
  return GRADE_ORDER[Math.min(Math.max(avgValue, 1), 5) - 1];
}

type AccBucket = {
  sodium: number;
  nSodium: number;
  sugar: number;
  nSugar: number;
  satFat: number;
  nSatFat: number;
  n: number;
};
type RiskCounters = {
  diabetes: number;
  hypertension: number;
  kidney: number;
  obesity: number;
  cvd: number;
  flaggedItems: number;
};
type AccMap = Record<string, AccBucket>;

function recordBasketQuality(
  e: any,
  counts: Record<string, number>,
  gradePts: Record<string, number>,
  state: { ptsSum: number },
): void {
  const g = e.gradeSnapshot || e.grade;
  if (g && g !== "UNKNOWN") {
    counts[g] = (counts[g] || 0) + 1;
    state.ptsSum += gradePts[g] || 0;
  }
}

function recordCategorySpend(
  e: any,
  categoryMap: Record<string, { price: number; n: number }>,
): void {
  const rowPrice = e.priceSnapshot ?? 0;
  const rowGrade = e.gradeSnapshot || e.grade || "";
  if (rowPrice > 0 && rowGrade && rowGrade !== "UNKNOWN") {
    const m = categoryMap[e.category] ?? (categoryMap[e.category] = { price: 0, n: 0 });
    m.price += rowPrice;
    m.n += 1;
  }
}

function tallyDiseaseRiskCounters(
  riskFlags: any,
  sugar: number | null,
  sodium: number | null,
  satFat: number | null,
  risk: RiskCounters,
): void {
  let itemFlagged = false;
  if (riskFlags) {
    if (riskFlags.diabetes) {
      risk.diabetes++;
      itemFlagged = true;
    }
    if (riskFlags.hypertension) {
      risk.hypertension++;
      itemFlagged = true;
    }
    if (riskFlags.renal) {
      risk.kidney++;
      itemFlagged = true;
    }
    if (riskFlags.obesity) {
      risk.obesity++;
      itemFlagged = true;
    }
    if (riskFlags.cvd) {
      risk.cvd++;
      itemFlagged = true;
    }
  }
  if (!itemFlagged) {
    if ((sodium !== null && sodium > 600) || (sugar !== null && sugar > 10) || (satFat !== null && satFat > 5)) {
      itemFlagged = true;
    }
  }
  if (itemFlagged) {
    risk.flaggedItems++;
  }
}

function recordNutrientTrendBucket(
  e: any,
  sugar: number | null,
  sodium: number | null,
  satFat: number | null,
  acc: AccMap,
  tf: Pick<ResolvedTimeframe, "bucketUnit">,
  state: { validCount: number; missingCount: number },
): void {
  const hasAny = sugar !== null || sodium !== null || satFat !== null;
  if (!hasAny) {
    state.missingCount++;
    return;
  }
  state.validCount++;
  const key = entryBucketKey(e.addedAt, tf.bucketUnit);
  if (!acc[key]) return;
  acc[key].n += 1;
  if (sodium !== null) {
    acc[key].sodium += Number(sodium);
    acc[key].nSodium += 1;
  }
  if (sugar !== null) {
    acc[key].sugar += Number(sugar);
    acc[key].nSugar += 1;
  }
  if (satFat !== null) {
    acc[key].satFat += Number(satFat);
    acc[key].nSatFat += 1;
  }
}

function accumulateLedgerEntry(
  e: any,
  counts: Record<string, number>,
  gradePts: Record<string, number>,
  ptsState: { ptsSum: number },
  categoryMap: Record<string, { price: number; n: number }>,
  risk: RiskCounters,
  acc: AccMap,
  tf: Pick<ResolvedTimeframe, "bucketUnit">,
  countState: { validCount: number; missingCount: number },
): void {
  recordBasketQuality(e, counts, gradePts, ptsState);
  recordCategorySpend(e, categoryMap);
  const sugar = e.nutritionSnapshot?.sugarsG ?? e.sugarsG ?? null;
  const sodium = e.nutritionSnapshot?.sodiumMg ?? e.sodiumMg ?? null;
  const satFat = e.nutritionSnapshot?.satFatG ?? e.satFatG ?? null;

  tallyDiseaseRiskCounters(e.riskFlags, sugar, sodium, satFat, risk);
  recordNutrientTrendBucket(e, sugar, sodium, satFat, acc, tf, countState);
}

export function calculateAnalytics(filteredLedger: any[], totalStoredCount: number, tf: ResolvedTimeframe) {
  const counts: Record<string, number> = { A: 0, B: 0, C: 0, D: 0, E: 0 };
  const ptsState = { ptsSum: 0 };
  const gradePts: Record<string, number> = { A: 1, B: 3, C: 7, D: 12, E: 20 };
  const categoryMap: Record<string, { price: number; n: number }> = {};
  const risk: RiskCounters = {
    diabetes: 0,
    hypertension: 0,
    kidney: 0,
    obesity: 0,
    cvd: 0,
    flaggedItems: 0,
  };
  const slots = generateBucketSlots(tf);
  const acc: AccMap = {};
  for (const s of slots) {
    acc[s.key] = { sodium: 0, nSodium: 0, sugar: 0, nSugar: 0, satFat: 0, nSatFat: 0, n: 0 };
  }
  const countState = { validCount: 0, missingCount: 0 };

  for (const e of filteredLedger) {
    accumulateLedgerEntry(e, counts, gradePts, ptsState, categoryMap, risk, acc, tf, countState);
  }

  const categoryInsights = Object.entries(categoryMap)
    .map(([category, m]) => ({
      category,
      avgPrice: Math.round(m.price / m.n),
      count: m.n,
    }))
    .sort((a, b) => b.avgPrice - a.avgPrice)
    .slice(0, 6);

  // Preserve null for missing nutrient measurements rather than coalescing to 0 (D-36)
  const trendData = slots.map((s) => {
    const b = acc[s.key];
    const sodiumAvg = b.nSodium > 0 ? Math.round(b.sodium / b.nSodium) : null;
    const sugarAvg = b.nSugar > 0 ? Math.round((b.sugar / b.nSugar) * 10) / 10 : null;
    const satFatAvg = b.nSatFat > 0 ? Math.round((b.satFat / b.nSatFat) * 10) / 10 : null;
    return {
      ts: s.ts,
      label: s.label,
      id: s.key,
      sodiumMg: sodiumAvg,
      sugarsG: sugarAvg,
      satFatG: satFatAvg,
      hasData: b.n > 0,
      sodium: sodiumAvg,
      sugar: sugarAvg,
      satFat: satFatAvg,
    };
  });

  return {
    totalStoredEvents: totalStoredCount,
    filteredPeriodEvents: filteredLedger.length,
    basketQuality: {
      averageGrade: computeAverageGrade(counts),
      pts: ptsState.ptsSum,
      distribution: counts as any,
    },
    categoryInsights,
    nutrientTrends: {
      windowStart: tf.windowStart,
      windowEnd: tf.windowEnd,
      ticks: slots.map((s) => ({ ts: s.ts, label: s.label })),
      data: trendData as any,
      validCount: countState.validCount,
      missingCount: countState.missingCount,
    },
    healthAlerts: {
      diabetes: risk.diabetes,
      hypertension: risk.hypertension,
      kidney: risk.kidney,
      obesity: risk.obesity,
      cvd: risk.cvd,
      flaggedItems: risk.flaggedItems,
    },
  };
}
