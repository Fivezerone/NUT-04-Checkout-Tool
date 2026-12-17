import { describe, it, expect } from 'vitest';
import {
  DEFAULT_BUSINESS_TIME_ZONE,
  getTimeframe,
  retentionCutoff,
  startOfDayInZone,
  startOfMonthInZone,
  startOfWeekInZone,
} from '../lib/timeframes';
import {
  calculateAnalytics,
  filterLedgerEntriesForTimeframe,
  resolveTimeframe,
} from '../lib/db/analytics';
import type { ShoppingLedgerRow } from '../lib/nutriscore';

describe('Calendar Boundaries & 90-Day Retention (Africa/Nairobi)', () => {
  it('anchors Africa/Nairobi midnight at 21:00Z (-1ms, exact, +1ms)', () => {
    const nairobiMidnightSep7 = Date.UTC(2026, 8, 6, 21, 0, 0, 0); // 1788728400000
    expect(nairobiMidnightSep7).toBe(1788728400000);

    // 1 ms before Nairobi Sep 7 midnight -> still Sep 6 in Nairobi
    expect(startOfDayInZone(nairobiMidnightSep7 - 1, DEFAULT_BUSINESS_TIME_ZONE)).toBe(
      nairobiMidnightSep7 - 86_400_000,
    );
    // Exact Nairobi Sep 7 midnight
    expect(startOfDayInZone(nairobiMidnightSep7, DEFAULT_BUSINESS_TIME_ZONE)).toBe(
      nairobiMidnightSep7,
    );
    // 1 ms after Nairobi Sep 7 midnight
    expect(startOfDayInZone(nairobiMidnightSep7 + 1, DEFAULT_BUSINESS_TIME_ZONE)).toBe(
      nairobiMidnightSep7,
    );
  });

  it('starts the week on Monday in Africa/Nairobi regardless of host TZ', () => {
    const mondayNairobiStart = 1788728400000; // 2026-09-07 00:00:00 EAT
    // 1 ms before Monday EAT (Sunday 23:59:59.999 EAT) belongs to previous Monday week
    expect(startOfWeekInZone(mondayNairobiStart - 1, DEFAULT_BUSINESS_TIME_ZONE)).toBe(
      mondayNairobiStart - 7 * 86_400_000,
    );
    expect(startOfWeekInZone(mondayNairobiStart, DEFAULT_BUSINESS_TIME_ZONE)).toBe(
      mondayNairobiStart,
    );
    const sep8NoonUtc = new Date('2026-09-08T12:00:00Z').getTime();
    expect(sep8NoonUtc).toBe(1788868800000);
    const tf = resolveTimeframe('week', sep8NoonUtc);
    expect(tf.windowStart).toBe(1788728400000);
    expect(tf.windowEnd).toBe(1788868800000);
  });

  it('handles month-end boundaries and clamps 3months strictly to 90 days', () => {
    const sep1NairobiStart = Date.UTC(2026, 7, 31, 21, 0, 0, 0); // 2026-09-01 00:00 EAT
    expect(startOfMonthInZone(sep1NairobiStart - 1, DEFAULT_BUSINESS_TIME_ZONE)).toBe(
      Date.UTC(2026, 6, 31, 21, 0, 0, 0),
    );
    expect(startOfMonthInZone(sep1NairobiStart, DEFAULT_BUSINESS_TIME_ZONE)).toBe(
      sep1NairobiStart,
    );

    // Calendar month-end check: Dec 31 -> 3 calendar months would be Sep 30 (92 days),
    // whereas 90-day retentionCutoff is strictly 90 * 86_400_000 ms.
    const dec31 = new Date('2026-12-31T18:00:00Z');
    const tf90 = getTimeframe('3months', dec31.getTime());
    expect(tf90.end - tf90.start).toBe(90 * 86_400_000);
    expect(tf90.start).toBe(retentionCutoff(dec31));

    // Month comparison period never crosses into current month
    const mar31 = new Date('2026-03-31T10:00:00Z').getTime();
    const tfMonth = getTimeframe('month', mar31);
    expect(tfMonth.previous).not.toBeNull();
    expect(tfMonth.previous!.end).toBeLessThan(tfMonth.start);
  });

  it('rejects entries older than 90-day retention cutoff during filtering', () => {
    const nowMs = new Date('2026-09-08T12:00:00Z').getTime();
    const cutoff = retentionCutoff(new Date(nowMs));
    const rows: ShoppingLedgerRow[] = [
      {
        id: 'expired-1ms',
        productId: 'p1',
        name: 'Expired Item',
        retailer: 'NAIVAS',
        addedAt: cutoff - 1,
        quantity: 1,
        gradeSnapshot: 'C',
        priceSnapshot: 100,
        category: 'Dairy',
        status: 'in_cart',
        nutritionSnapshot: { sodiumMg: 100, sugarsG: 5, satFatG: 1 },
      },
      {
        id: 'exact-cutoff',
        productId: 'p2',
        name: 'Cutoff Item',
        retailer: 'NAIVAS',
        addedAt: cutoff,
        quantity: 1,
        gradeSnapshot: 'B',
        priceSnapshot: 120,
        category: 'Dairy',
        status: 'in_cart',
        nutritionSnapshot: { sodiumMg: 80, sugarsG: 4, satFatG: 1 },
      },
    ];
    const filtered = filterLedgerEntriesForTimeframe(rows, '3months', { nowMs });
    expect(filtered.map((r) => r.id)).toEqual(['exact-cutoff']);
  });

  it('supports explicit timezone and locale overrides independently of epoch math', () => {
    const sep8NoonUtc = 1788868800000;
    const nairobiTf = resolveTimeframe('week', sep8NoonUtc);
    const utcTf = resolveTimeframe('week', sep8NoonUtc, { timeZone: 'UTC', locale: 'en-KE' });

    expect(nairobiTf.windowStart).toBe(1788728400000);
    expect(utcTf.windowStart).toBe(1788739200000); // Sep 7 00:00:00Z
    expect(utcTf.windowStart - nairobiTf.windowStart).toBe(10_800_000);

    const analytics = calculateAnalytics([], 0, utcTf);
    expect(analytics.nutrientTrends.ticks[0].label).toBe('7 Sept');
  });
});
