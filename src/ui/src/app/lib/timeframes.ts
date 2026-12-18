// src/ui/src/app/lib/timeframes.ts
// NUT-04 Shopper Timeline & Retention Specification (§4.10 / §5.3)
// Enforces single source of truth for the 4 timeframes, explicit named-zone
// calendar boundaries (Africa/Nairobi), and strict 90-day retention cutoff.

export type TimeframeKey = 'today' | 'week' | 'month' | '3months';

export const DEFAULT_BUSINESS_TIME_ZONE = 'Africa/Nairobi';
export const DEFAULT_BUSINESS_LOCALE = 'en-US';

export interface TimeframeOptions {
  timeZone?: string;
}

export interface Timeframe {
  key: TimeframeKey;
  label: string;
  start: number;
  end: number;
  bucket: 'hour' | 'day' | 'week';
  timeZone: string;
  previous: { start: number; end: number } | null;
}

export interface ZonedCalendarParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  weekday: number; // 0 = Sun .. 6 = Sat
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const dtfPartsCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = dtfPartsCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      hour12: false,
    });
    dtfPartsCache.set(timeZone, fmt);
  }
  return fmt;
}

export function getZonedCalendarParts(
  epochMs: number,
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): ZonedCalendarParts {
  const parts = getPartsFormatter(timeZone).formatToParts(new Date(epochMs));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let weekday = 0;

  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') {
      const h = Number(p.value);
      hour = h === 24 ? 0 : h;
    } else if (p.type === 'minute') minute = Number(p.value);
    else if (p.type === 'second') second = Number(p.value);
    else if (p.type === 'weekday') weekday = WEEKDAY_MAP[p.value] ?? 0;
  }

  return { year, month, day, hour, minute, second, weekday };
}

function getZoneOffsetMs(epochMs: number, timeZone: string): number {
  const p = getZonedCalendarParts(epochMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
  const wholeSecEpoch = Math.floor(epochMs / 1000) * 1000;
  return asUtc - wholeSecEpoch;
}

export function zonedDateTimeToEpochMs(
  parts: {
    year: number;
    month: number;
    day: number;
    hour?: number;
    minute?: number;
    second?: number;
    ms?: number;
  },
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): number {
  const utcGuess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
    parts.ms ?? 0,
  );
  const offset1 = getZoneOffsetMs(utcGuess, timeZone);
  const pass1 = utcGuess - offset1;
  const offset2 = getZoneOffsetMs(pass1, timeZone);
  return utcGuess - offset2;
}

export function startOfHourInZone(
  epochMs: number,
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): number {
  const p = getZonedCalendarParts(epochMs, timeZone);
  return zonedDateTimeToEpochMs(
    { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: 0, second: 0, ms: 0 },
    timeZone,
  );
}

export function startOfDayInZone(
  epochMs: number,
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): number {
  const p = getZonedCalendarParts(epochMs, timeZone);
  return zonedDateTimeToEpochMs(
    { year: p.year, month: p.month, day: p.day, hour: 0, minute: 0, second: 0, ms: 0 },
    timeZone,
  );
}

export function startOfWeekInZone(
  epochMs: number,
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): number {
  const p = getZonedCalendarParts(epochMs, timeZone);
  // Monday-first offset: Mon(1)->0, Tue(2)->1, ..., Sun(0)->6
  const diffToMonday = (p.weekday + 6) % 7;
  const mondayUtc = new Date(Date.UTC(p.year, p.month - 1, p.day - diffToMonday));
  return zonedDateTimeToEpochMs(
    {
      year: mondayUtc.getUTCFullYear(),
      month: mondayUtc.getUTCMonth() + 1,
      day: mondayUtc.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
      ms: 0,
    },
    timeZone,
  );
}

export function startOfMonthInZone(
  epochMs: number,
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): number {
  const p = getZonedCalendarParts(epochMs, timeZone);
  return zonedDateTimeToEpochMs(
    { year: p.year, month: p.month, day: 1, hour: 0, minute: 0, second: 0, ms: 0 },
    timeZone,
  );
}

export function addDaysInZone(
  epochMs: number,
  days: number,
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): number {
  const p = getZonedCalendarParts(epochMs, timeZone);
  const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return zonedDateTimeToEpochMs(
    {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: p.hour,
      minute: p.minute,
      second: p.second,
      ms: 0,
    },
    timeZone,
  );
}

export function addHoursInZone(
  epochMs: number,
  hours: number,
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): number {
  const p = getZonedCalendarParts(epochMs, timeZone);
  const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour + hours));
  return zonedDateTimeToEpochMs(
    {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: p.minute,
      second: p.second,
      ms: 0,
    },
    timeZone,
  );
}

export function addMonthsInZone(
  epochMs: number,
  months: number,
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
): number {
  const p = getZonedCalendarParts(epochMs, timeZone);
  const targetMonthIndex = p.month - 1 + months;
  const targetYear = p.year + Math.floor(targetMonthIndex / 12);
  const normMonth = ((targetMonthIndex % 12) + 12) % 12;
  const maxDayInMonth = new Date(Date.UTC(targetYear, normMonth + 1, 0)).getUTCDate();
  return zonedDateTimeToEpochMs(
    {
      year: targetYear,
      month: normMonth + 1,
      day: Math.min(p.day, maxDayInMonth),
      hour: p.hour,
      minute: p.minute,
      second: p.second,
      ms: 0,
    },
    timeZone,
  );
}

export function formatTickLabelInZone(
  epochMs: number,
  bucketUnit: 'hour' | 'day' | 'week',
  timeZone: string = DEFAULT_BUSINESS_TIME_ZONE,
  locale: string = DEFAULT_BUSINESS_LOCALE,
): string {
  const d = new Date(epochMs);
  if (bucketUnit === 'hour') {
    return new Intl.DateTimeFormat(locale, {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  }
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    month: 'short',
    day: 'numeric',
  }).format(d);
}

/**
 * Kenyan health-data client-side storage retention limit (90 days).
 * Any purchases or ledger entries older than retentionCutoff() MUST be purged
 * from client IndexedDB and must not be used in comparisons.
 */
export const RETENTION_MONTHS = 3;
export const RETENTION_DAYS = 90;

export function retentionCutoff(now: Date = new Date()): number {
  return now.getTime() - RETENTION_DAYS * 86_400_000;
}

export function getTimeframe(
  key: TimeframeKey,
  nowMs: number = Date.now(),
  options: TimeframeOptions = {},
): Timeframe {
  const timeZone = options.timeZone || DEFAULT_BUSINESS_TIME_ZONE;
  const now = new Date(nowMs);
  switch (key) {
    case 'today': {
      const start = startOfDayInZone(nowMs, timeZone);
      const prevStart = addDaysInZone(start, -1, timeZone);
      const elapsed = nowMs - start;
      return {
        key,
        label: 'Today',
        start,
        end: nowMs,
        bucket: 'hour',
        timeZone,
        previous: {
          start: prevStart,
          end: Math.min(prevStart + elapsed, start - 1),
        },
      };
    }
    case 'week': {
      const start = startOfWeekInZone(nowMs, timeZone);
      const prevStart = addDaysInZone(start, -7, timeZone);
      const elapsed = nowMs - start;
      return {
        key,
        label: 'This Week',
        start,
        end: nowMs,
        bucket: 'day',
        timeZone,
        previous: {
          start: prevStart,
          end: Math.min(prevStart + elapsed, start - 1),
        },
      };
    }
    case 'month': {
      const start = startOfMonthInZone(nowMs, timeZone);
      const prevStart = addMonthsInZone(start, -1, timeZone);
      const elapsed = nowMs - start;
      return {
        key,
        label: 'This Month',
        start,
        end: nowMs,
        bucket: 'day',
        timeZone,
        previous: {
          start: prevStart,
          end: Math.min(prevStart + elapsed, start - 1),
        },
      };
    }
    case '3months': {
      const start = retentionCutoff(now);
      return {
        key,
        label: 'Past 90 Days',
        start,
        end: nowMs,
        bucket: 'week',
        timeZone,
        previous: null, // Older data does not exist under 90-day retention policy
      };
    }
  }
}

export const TIMEFRAME_OPTIONS: { key: TimeframeKey; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: '3months', label: 'Past 90 Days' },
];

