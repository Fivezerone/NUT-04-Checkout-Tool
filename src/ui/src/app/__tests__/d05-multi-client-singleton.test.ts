/**
 * D-05 — Multi-client refresh storm: structural tests
 *
 * Verifies:
 *  1. background.js defines a singleton sb() (no more NutriSupabase.create per call)
 *  2. background.js defines currentTier() with a 30s memo
 *  3. getProductInfo no longer calls NutriSupabase.create directly
 *  4. Tier memo is invalidated (_tierAt = 0) in REFRESH_ENTITLEMENT handler
 *  5. 30s memo guard logic is correct
 */

import { describe, test, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const REPO_ROOT  = resolve(__dirname, '..', '..', '..', '..', '..');
const bgSrc      = readFileSync(join(REPO_ROOT, 'src', 'extension', 'background.js'), 'utf8');

describe('D-05 — single service-worker REST client factory (zero Supabase)', () => {
  test('background.js defines the shared getSwApiClient factory without Supabase', () => {
    expect(bgSrc).toContain('function getSwApiClient()');
    expect(bgSrc).not.toContain('NutriSupabase');
    expect(bgSrc).toContain('NutriCatalogSync.init(getSwApiClient)');
  });

  test('background.js hoists getBatchContext once per batch rather than calling per item', () => {
    expect(bgSrc).toContain('async function getBatchContext()');
    const fnStart = bgSrc.indexOf('async function getProductInfo(');
    const fnEnd   = bgSrc.indexOf('\nif (typeof chrome', fnStart + 1);
    const body    = bgSrc.slice(fnStart, fnEnd === -1 ? undefined : fnEnd);
    expect(body).toContain('if (ctx)');
    expect(body).toContain('await getBatchContext()');
  });

  test('getSwApiClient reads bearer token from OIDC session and executes authenticated requests', async () => {
    const fnStart = bgSrc.indexOf('function getSwApiClient()');
    const fnEnd = bgSrc.indexOf('\nconst _lastCartAt', fnStart);
    const factoryCode = bgSrc.slice(fnStart, fnEnd);

    const fakeFetch = async (url: string, init: any) => ({
      ok: true,
      status: 200,
      json: async () => [{ url, auth: init?.headers?.Authorization }],
    });

    const factory = new Function(
      'NUTRI_CONFIG',
      'OIDC_SESSION_KEY',
      'chrome',
      'fetch',
      `${factoryCode}; return getSwApiClient();`
    );

    const client = factory(
      { API_URL: 'https://api.example.test/api/' },
      'nutri_oidc_session',
      {
        storage: {
          local: {
            get: async () => ({ nutri_oidc_session: { access_token: 'oidc-jwt-123' } }),
          },
        },
      },
      fakeFetch
    );

    const res = await client.from('catalog_releases').select('manifest').eq('is_current', true).single();
    expect(res.error).toBeNull();
    expect(res.data[0].auth).toBe('Bearer oidc-jwt-123');
    expect(res.data[0].url).toContain('https://api.example.test/api/catalog_releases');
  });
});
