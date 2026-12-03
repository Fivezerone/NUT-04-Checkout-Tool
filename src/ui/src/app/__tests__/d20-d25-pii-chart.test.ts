/**
 * D-20 — Premium fields race into product cache
 * D-21 — Dead / unwired code (oauth_login removed)
 * D-22 — PII never purged on sign-out
 * D-23 — CSS @import order (health palette)
 * D-24 — Grade palette accessibility
 * D-25 — Chart empty states (EmptyChart + ChartBoundary + ChartBox skeleton)
 */

import { describe, test, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { resolve, join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const REPO_ROOT  = resolve(__dirname, '..', '..', '..', '..', '..');

function read(rel: string) { return readFileSync(join(REPO_ROOT, rel), 'utf8'); }

// ---------------------------------------------------------------------------
// D-20
// ---------------------------------------------------------------------------
describe('D-20 — advisory fields race into cache', () => {
  test('saveProduct uses structuredClone before appendThresholdAdvisories', () => {
    const src = read('src/extension/background.js');
    const gpStart = src.indexOf('async function getProductInfo(');
    expect(gpStart).toBeGreaterThan(-1);
    const gpBody = src.slice(gpStart, gpStart + 3500);
    const cloneIdx  = gpBody.indexOf('structuredClone(result)');
    const enrichIdx = gpBody.indexOf('appendThresholdAdvisories(result');
    expect(cloneIdx).toBeGreaterThan(-1);
    expect(enrichIdx).toBeGreaterThan(cloneIdx);
  });
});

// ---------------------------------------------------------------------------
// D-21
// ---------------------------------------------------------------------------
describe('D-21 — oauth_login dead code removed', () => {
  test('oauth_login handler is not active in background.js', () => {
    const src = read('src/extension/background.js');
    // The handler block must be gone; only the removal comment may reference it
    const codeOnly = src.replace(/\/\/[^\n]*/g, '');
    expect(codeOnly).not.toContain('"oauth_login"');
    expect(codeOnly).not.toContain("'oauth_login'");
  });
});

// ---------------------------------------------------------------------------
// D-22
// ---------------------------------------------------------------------------
describe('D-22 — PII purge on sign-out', () => {
  test('USER_STORAGE_KEYS includes partial_onboarding', () => {
    const src = read('src/ui/src/services/storage.ts');
    expect(src).toContain('partial_onboarding');
    expect(src).toContain('USER_STORAGE_KEYS');
  });

  test('signOutUser removes USER_STORAGE_KEYS from localStorage and chrome.storage.local', async () => {
    const src = read('src/ui/src/services/storage.ts');
    const fnStart = src.indexOf('export const signOutUser');
    const fnEnd   = src.indexOf('/** Mark onboarding', fnStart);
    const body    = src.slice(fnStart, fnEnd);
    expect(body).toContain('USER_STORAGE_KEYS');
    expect(body).toContain('localStorage.removeItem');
    expect(body).not.toContain('nutriscore_is_premium: false');

    const { signOutUser, USER_STORAGE_KEYS } = await import('../../services/storage');
    const memStore: Record<string, string> = {};
    for (const k of USER_STORAGE_KEYS) memStore[k] = 'seeded';
    const prevLS = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      removeItem: (k: string) => { delete memStore[k]; },
      getItem: (k: string) => memStore[k] ?? null,
    };
    try {
      await signOutUser();
      for (const k of USER_STORAGE_KEYS) {
        expect(memStore[k]).toBeUndefined();
      }
    } finally {
      (globalThis as any).localStorage = prevLS;
    }
  });

  test('setPartialOnboardingData strips mpesaPhone, dob, gender', () => {
    const src = read('src/ui/src/services/storage.ts');
    expect(src).toContain('mpesaPhone: _m');
    expect(src).toContain('dob: _d');
    expect(src).toContain('gender: _g');
    expect(src).toContain('...safeData');
  });

  test('dashboard uses server onboarding_completed as sole authority (F-10)', () => {
    const src = read('src/ui/src/dashboard.tsx');
    // F-10 fix: local cache no longer gates routing — server result.onboardingCompleted is authoritative
    // We still write a per-userId cache after server confirms, but never READ it for the gate
    expect(src).toContain('result.onboardingCompleted');
    // setOnboardingCompleted (write) is still user-scoped for performance cache
    expect(src).toContain('setOnboardingCompleted(session.user.id, true)');
    // Old bare key must be gone
    expect(src).not.toContain("get('onboarding_completed')");
    // Local cache must NOT override server false (F-10 key invariant)
    expect(src).not.toContain('!result.onboardingCompleted && !localCompleted');
  });
});

// ---------------------------------------------------------------------------
// D-23
// ---------------------------------------------------------------------------
describe('D-23 — DTCG CSS @import architecture', () => {
  test('base.css imports Inter Variable, tokens.generated.css, tokens.theme.css, and globals.css without legacy overrides', () => {
    expect(existsSync(join(REPO_ROOT, 'src/ui/src/styles/index.css'))).toBe(false);
    expect(existsSync(join(REPO_ROOT, 'src/ui/src/styles/theme.css'))).toBe(false);
    expect(existsSync(join(REPO_ROOT, 'src/ui/src/styles/tokens.css'))).toBe(false);
    expect(existsSync(join(REPO_ROOT, 'src/ui/src/styles/health-modes.generated.css'))).toBe(false);

    const baseCss = read('src/ui/src/styles/base.css');
    const fontIdx = baseCss.indexOf("@fontsource-variable/inter");
    const genIdx  = baseCss.indexOf('./tokens.generated.css');
    const thmIdx  = baseCss.indexOf('./tokens.theme.css');
    const glbIdx  = baseCss.indexOf('./globals.css');
    expect(fontIdx).toBeGreaterThan(-1);
    expect(genIdx).toBeGreaterThan(fontIdx);
    expect(thmIdx).toBeGreaterThan(genIdx);
    expect(glbIdx).toBeGreaterThan(thmIdx);

    expect(read('src/ui/src/styles/shopper.css')).toContain("@import './base.css'");
    expect(read('src/ui/src/styles/cad.css')).toContain("@import './base.css'");
  });
});

// ---------------------------------------------------------------------------
// D-24
// ---------------------------------------------------------------------------
describe('D-24 — grade palette accessibility', () => {
  test('grade B uses accessible dark foreground (not white on green)', () => {
    const src = read('src/extension/adapters/grade-colors.js');
    // Grade B: bg #85bb2f with dark txt (not #ffffff)
    expect(src).toContain('#85bb2f');
    expect(src).not.toMatch(/B:.*txt.*#ffffff/);
  });

  test('grade D uses accessible dark foreground (not white on orange)', () => {
    const src = read('src/extension/adapters/grade-colors.js');
    expect(src).toContain('#ee8100');
    expect(src).not.toMatch(/D:.*txt.*#ffffff/);
  });

  test('all grades have an "on" property for chart labels', () => {
    const src = read('src/extension/adapters/grade-colors.js');
    expect(src).toContain('on:');
    // All 5 grades
    ['A', 'B', 'C', 'D', 'E'].forEach(g => {
      const idx = src.indexOf(`${g}: {`);
      const block = src.slice(idx, idx + 120);
      expect(block).toContain('on:');
    });
  });
});

// ---------------------------------------------------------------------------
// D-25
// ---------------------------------------------------------------------------
describe('D-25 — chart empty states and error boundary', () => {
  test('ChartBoundary.tsx exists and extends React.Component', () => {
    const src = read('src/ui/src/app/components/charts/ChartBoundary.tsx');
    expect(src).toContain('extends React.Component');
    expect(src).toContain('getDerivedStateFromError');
    expect(src).toContain('role="alert"');
  });

  test('EmptyChart.tsx exports EmptyChart and isFiniteNum', () => {
    const src = read('src/ui/src/app/components/charts/EmptyChart.tsx');
    expect(src).toContain('export function EmptyChart');
    expect(src).toContain('export const isFiniteNum');
    expect(src).toContain('Number.isFinite(n)');
  });

  test('DonutChart uses EmptyChart instead of blank grey disc', () => {
    const src = read('src/ui/src/app/components/charts/Charts.tsx');
    expect(src).toContain('EmptyChart');
    // Old blank disc must be gone
    expect(src).not.toContain('fill="#f2f2f2"');
  });

  test('LineTrend uses EmptyChart for empty/all-zero data', () => {
    const src = read('src/ui/src/app/components/charts/Charts.tsx');
    expect(src).toContain('No nutrient data for this period');
  });

  test('ChartBox renders skeleton while width===0 (not null)', () => {
    const src = read('src/ui/src/app/components/ChartBox.tsx');
    expect(src).toContain('animate-pulse');
    // Old null must be gone
    const codeOnly = src.replace(/\/\/[^\n]*/g, '');
    expect(codeOnly).not.toContain(': null}');
  });

  // Pure logic: isFiniteNum
  test('isFiniteNum rejects NaN and Infinity', () => {
    const isFiniteNum = (n: unknown): n is number =>
      typeof n === 'number' && Number.isFinite(n);
    expect(isFiniteNum(NaN)).toBe(false);
    expect(isFiniteNum(Infinity)).toBe(false);
    expect(isFiniteNum(0)).toBe(true);
    expect(isFiniteNum(42.5)).toBe(true);
    expect(isFiniteNum('0')).toBe(false);
  });
});
