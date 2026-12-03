/**
 * D-04 / ADR-001 — Consumer entitlement removal & obsolete key purge tests
 */
import { describe, test, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { resolve, join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const REPO_ROOT  = resolve(__dirname, '..', '..', '..', '..', '..');

function read(rel: string) {
  return readFileSync(join(REPO_ROOT, rel), 'utf8');
}

describe('D-04 — legacy entitlement removal and purge', () => {
  test('service worker detaches legacy entitlement checks and never calls NutriEntitlement', () => {
    const bgSrc = read('src/extension/background.js');
    expect(bgSrc).not.toContain('NutriEntitlement');
    expect(bgSrc).not.toContain('entitlement.js');
  });

  test('background.js purges obsolete nutri_entitlement and billing keys on install', () => {
    const bgSrc = read('src/extension/background.js');
    expect(bgSrc).toContain('cleanObsoleteKeysAndPurge');
    expect(bgSrc).toContain('"nutri_entitlement"');
    expect(bgSrc).toContain('"nutriscore_is_premium"');
    expect(bgSrc).toContain('"activePaymentRef"');
  });

  test('storage.ts does not expose savePremiumStatus or payment tier writers', () => {
    const src = read('src/ui/src/services/storage.ts');
    expect(src).not.toContain('savePremiumStatus');
    expect(src).not.toContain('nutriscore_is_premium');
    expect(src).toContain('apiClient');
  });
});
