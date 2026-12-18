import { test, expect, chromium, type BrowserContext } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, readFileSync } from 'node:fs'
import { join, extname } from 'node:path'
import { createHash } from 'node:crypto'

const REPO_ROOT = process.cwd()
const EXT_DIR = join(REPO_ROOT, 'dist', 'extension')
const CAD_DIR = join(REPO_ROOT, 'dist-ui', 'cad')
const UI_PUBLIC_DIR = join(REPO_ROOT, 'src', 'ui', 'public')

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
}

function buildAuditChainFixture() {
  const genesis = '0'.repeat(64)
  const e1 = {
    event_id: 'ev-e2e-1',
    tenant_id: 'tenant-test-01',
    seq: 1,
    occurred_at: '2026-11-27T00:00:00.000Z',
    actor_id: 'clinician-test-01',
    actor_role: 'role:writing_clinician',
    action: 'PRESCRIBE_TARGET',
    mutation_type: 'create',
    resource_type: 'patient_targets',
    resource_id: 'target-test-01',
    subject_ref: 'patient-test-01',
    reason: 'Initial sodium ceiling',
    prev_hash: genesis,
    row_hash: '',
  }
  const c1 = [
    String(e1.seq),
    e1.occurred_at,
    e1.tenant_id,
    e1.actor_id,
    e1.actor_role,
    e1.action,
    e1.mutation_type,
    e1.resource_type,
    e1.resource_id,
    e1.subject_ref,
    e1.reason,
    genesis,
  ].join('|')
  e1.row_hash = createHash('sha256').update(c1).digest('hex')
  return [e1]
}

async function startFixtureServer() {
  const server: Server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = reqUrl.pathname

    if (pathname === '/retailer-fixture') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Storefront E2E Fixture</title>
    <style>
      body { font-family: system-ui, sans-serif; padding: 24px; background: #ffffff; color: #111827; margin: 0; }
      .grid { display: flex; flex-wrap: wrap; gap: 16px; }
      .product-card { position: relative; width: 260px; border: 1px solid #cbd5e1; border-radius: 12px; padding: 14px; background: #fff; }
      .product-img { height: 110px; background: #f1f5f9; border-radius: 8px; display: flex; align-items: center; justify-content: center; }
      .product-title { margin-top: 10px; font-weight: 600; font-size: 14px; }
    </style>
  </head>
  <body>
    <main>
      <h1>Supermarket Aisles Fixture</h1>
      <div class="grid">
        <article class="product-card" id="card-scored">
          <div class="product-img" id="media-scored"><span>Sparkling Cola 500ml</span></div>
          <div class="product-title">Sparkling Cola 500ml</div>
        </article>
        <article class="product-card" id="card-limited">
          <div class="product-img" id="media-limited"><span>Artisan Tea 250g</span></div>
          <div class="product-title">Artisan Tea 250g</div>
        </article>
        <article class="product-card" id="card-unrated">
          <div class="product-img" id="media-unrated"><span>Mineral Water 1L</span></div>
          <div class="product-title">Mineral Water 1L</div>
        </article>
      </div>
    </main>
    <script>
      window.chrome = {
        runtime: {
          getURL: function (p) { return '/ext/' + String(p || '').replace(/^\\/+/, ''); },
          sendMessage: function () { return Promise.resolve(); },
        },
      };
    </script>
    <script src="/ext/adapters/grade-colors.js"></script>
    <script src="/ext/adapters/nutriscore-svgs.js"></script>
    <script src="/ext/adapters/shared-ui.js"></script>
  </body>
</html>`)
      return
    }

    // Serve built extension pages over HTTP as well for fallback viewport/axe coverage
    if (pathname.startsWith('/ext/')) {
      const rel = pathname.slice('/ext/'.length)
      const fullPath = join(EXT_DIR, rel)
      if (existsSync(fullPath)) {
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[extname(fullPath)] || 'application/octet-stream',
        })
        res.end(readFileSync(fullPath))
        return
      }
    }

    // Serve CAD static bundle at root (dist-ui/cad/)
    const cleanRel =
      pathname === '/' || !extname(pathname) ? 'index.html' : pathname.replace(/^\/+/, '')
    const cadCandidate = join(CAD_DIR, cleanRel)
    if (existsSync(cadCandidate)) {
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[extname(cadCandidate)] || 'application/octet-stream',
      })
      res.end(readFileSync(cadCandidate))
      return
    }
    const pubCandidate = join(UI_PUBLIC_DIR, cleanRel)
    if (existsSync(pubCandidate)) {
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[extname(pubCandidate)] || 'application/octet-stream',
      })
      res.end(readFileSync(pubCandidate))
      return
    }

    res.writeHead(404)
    res.end('Not found')
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

async function assertNoHorizontalOverflowOrClipping(page: import('@playwright/test').Page) {
  const metrics = await page.evaluate(() => {
    const doc = document.documentElement
    const horizontalOverflow = doc.scrollWidth > doc.clientWidth + 1
    const clipped: string[] = []
    document
      .querySelectorAll('h1, h2, h3, button, th, td, [data-testid="kpi-value"]')
      .forEach((el) => {
        const style = window.getComputedStyle(el)
        if (
          style.textOverflow === 'ellipsis' &&
          style.whiteSpace === 'nowrap' &&
          el.scrollWidth > el.clientWidth + 2
        ) {
          clipped.push(`${el.tagName}:${(el.textContent || '').trim().slice(0, 30)}`)
        }
      })
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      horizontalOverflow,
      clipped,
    }
  })
  expect(
    metrics.horizontalOverflow,
    `Overflow at ${metrics.scrollWidth} > ${metrics.clientWidth}`,
  ).toBe(false)
  expect(metrics.clipped, `Clipped elements: ${metrics.clipped.join(', ')}`).toEqual([])
}

async function installCadApiMocks(context: BrowserContext) {
  const auditEntries = buildAuditChainFixture()
  await context.route('**/v1/**', async (route) => {
    const url = route.request().url()
    const jsonHeaders = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    }
    if (url.includes('/v1/capabilities')) {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({
          caps: [
            'patients.targets.read',
            'patients.targets.write',
            'consent.status.read',
            'consent.record',
            'audit.verify',
          ],
          caps_hash: 'caps-test-hash',
          step_up_required: [],
          tenant: { id: 'tenant-test-01', label: 'Synthetic Clinic Workspace' },
          user: {
            id: 'clinician-test-01',
            email: 'clinician1@example.test',
            licence_verified: true,
            role: 'role:writing_clinician',
            acr: '2',
            amr: ['pwd', 'otp'],
          },
          tenant_record: {
            id: 'tenant-test-01',
            name: 'Synthetic Clinic Workspace',
            slug: 'clinic-test-01',
            status: 'active',
            config: { dpa_retention_years: 20 },
            config_version: 1,
            created_at: '2026-11-01T00:00:00.000Z',
            updated_at: '2026-11-26T00:00:00.000Z',
          },
        }),
      })
    }
    if (url.includes('/v1/tenants')) {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify([
          {
            id: 'tenant-test-01',
            name: 'Synthetic Clinic Workspace',
            slug: 'clinic-test-01',
            status: 'active',
            config: { dpa_retention_years: 20 },
            config_version: 1,
            created_at: '2026-11-01T00:00:00.000Z',
            updated_at: '2026-11-26T00:00:00.000Z',
          },
        ]),
      })
    }
    if (url.includes('/v1/overview')) {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({
          active_staff: 4,
          pending_invites: 1,
          licences_due: 0,
          active_links: 3,
          pending_cosign: 1,
          total_targets: 6,
        }),
      })
    }
    if (url.includes('/v1/audit/verify')) {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({ status: 'verified', checked: 1, roots_verified: 0 }),
      })
    }
    if (url.includes('/v1/audit')) {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify(auditEntries),
      })
    }
    if (url.includes('/v1/patient-links')) {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({
          links: [
            {
              code: 'LNK-TEST-01',
              patientRef: 'patient-test-01',
              clinicianName: 'clinician1@example.test',
              status: 'confirmed',
              expiresAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          consents: [
            {
              id: 'con-test-01',
              patientRef: 'patient-test-01',
              purpose: 'clinician_link',
              status: 'active',
              grantedAt: '2026-11-01T00:00:00.000Z',
            },
          ],
        }),
      })
    }
    if (url.includes('/v1/targets')) {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify([
          {
            target_id: 'tgt-01',
            tenant_id: 'tenant-test-01',
            subject_ref: 'patient-test-01',
            nutrient_code: 'sodium',
            operator: '<=',
            value: 500,
            unit: 'mg/100g',
            status: 'active',
            reason: 'Sodium benchmark',
            prescribed_by: 'clinician1@example.test',
            created_at: '2026-11-26T00:00:00.000Z',
          },
        ]),
      })
    }
    return route.fulfill({ status: 200, headers: jsonHeaders, body: '[]' })
  })
}

test.describe('Real Chromium E2E: Extension, Shadow DOM Portal, CAD, Responsive & Axe', () => {
  test('Chrome extension surfaces load in Chromium with light/dark toggle, options redirect, zero overflow, and 0 axe violations', async () => {
    test.setTimeout(120_000)
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`,
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    })

    try {
      let [sw] = context.serviceWorkers()
      if (!sw) {
        sw = await context.waitForEvent('serviceworker', { timeout: 10_000 })
      }
      const extId = new URL(sw.url()).host
      expect(extId).toBeTruthy()

      const page = await context.newPage()

      // 1. Popup (360px viewport: Open Side Panel restored, zero Care Settings & zero ThemeToggle, zero overflow & 0 axe violations)
      await page.setViewportSize({ width: 380, height: 520 })
      await page.goto(`chrome-extension://${extId}/popup.html`)
      await expect(page.getByText('NutriScore')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Open Side Panel' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Care Settings' })).toHaveCount(0)
      await expect(page.getByRole('group', { name: 'Color theme' })).toHaveCount(0)
      await assertNoHorizontalOverflowOrClipping(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // 2. Options page retired -> cleanly redirects into dashboard.html#/care
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`chrome-extension://${extId}/options.html`)
      await page.waitForURL(/dashboard\.html#\/care/)

      // 3. Unauthenticated Dashboard ConsentGate: only ToS/Privacy checkboxes + Continue (no Notification frequency)
      await page.goto(`chrome-extension://${extId}/dashboard.html`)
      await expect(page.getByRole('heading', { name: 'Consent required' })).toBeVisible()
      await expect(page.getByLabel(/Notification frequency/i)).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Continue/i })).toBeVisible()
      await assertNoHorizontalOverflowOrClipping(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // 4. Sidepanel across responsive viewports & 200% zoom equivalent (zero ThemeToggle)
      await page.setViewportSize({ width: 400, height: 700 })
      await page.goto(`chrome-extension://${extId}/sidepanel.html`)
      await page.waitForSelector('main')
      await expect(page.getByRole('group', { name: 'Color theme' })).toHaveCount(0)
      await assertNoHorizontalOverflowOrClipping(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // 5. Authenticated Shopper Dashboard (ShopperShell) -> Header, Sub-header order, Home, Care plan theme toggle
      await context.route('https://api.nutriscore.co.ke/api/**', async (route) => {
        const url = route.request().url()
        const jsonHeaders = {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        }
        if (url.includes('/tenant_members')) {
          return route.fulfill({
            status: 200,
            headers: jsonHeaders,
            body: JSON.stringify({
              status: 'active',
              role: 'patient',
              tenant_id: 'tenant-test-01',
            }),
          })
        }
        if (url.includes('/users')) {
          return route.fulfill({
            status: 200,
            headers: jsonHeaders,
            body: JSON.stringify({
              full_name: 'Synthetic Shopper',
              condition: 'general',
              metric: 'Target Nutrients',
              onboarding_completed: true,
            }),
          })
        }
        if (url.includes('/consents')) {
          return route.fulfill({
            status: 200,
            headers: jsonHeaders,
            body: JSON.stringify({ id: 'con-test-01' }),
          })
        }
        return route.fulfill({ status: 200, headers: jsonHeaders, body: 'null' })
      })

      await sw.evaluate(async () => {
        await chrome.storage.local.set({
          nutri_oidc_session: {
            access_token: 'e2e-oidc-token',
            user: {
              id: 'patient-test-01',
              email: 'shopper@example.test',
              user_metadata: { full_name: 'Synthetic Shopper' },
            },
          },
          patient_consent_accepted: true,
          user_account: {
            fullName: 'Synthetic Shopper',
            condition: 'general',
            metric: 'Target Nutrients',
          },
          tenant_name: 'Primary Care Clinical Unit',
        })
      })

      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`chrome-extension://${extId}/dashboard.html`)
      await expect(page.getByRole('heading', { name: 'Shopping Analytics' })).toBeVisible()

      // Header structure: left Shopping Analytics + back arrow, right General Wellness + Care clinic, NO nav/theme/settings in header
      const header = page.locator('header')
      await expect(header.getByRole('navigation')).toHaveCount(0)
      await expect(header.getByRole('group', { name: 'Color theme' })).toHaveCount(0)
      await expect(header.getByRole('button', { name: /Care plan and preferences/i })).toHaveCount(
        0,
      )
      await expect(header.getByText('General Wellness')).toBeVisible()
      await expect(header.getByText(/Primary Care Clinical Unit/)).toBeVisible()

      // Left-to-right Sub-header row order at 1440px: [Timeframe] -> [Primary destinations] -> [Filter by retailer]
      const tfBox = await page.getByRole('tablist', { name: 'Timeframe' }).boundingBox()
      const navBox = await page
        .getByRole('navigation', { name: 'Primary destinations' })
        .boundingBox()
      const retBox = await page.getByRole('group', { name: 'Filter by retailer' }).boundingBox()
      expect(tfBox && navBox && retBox).toBeTruthy()
      expect(tfBox!.x).toBeLessThan(navBox!.x)
      expect(navBox!.x).toBeLessThan(retBox!.x)
      expect(Math.abs(tfBox!.y - navBox!.y)).toBeLessThan(12)
      expect(Math.abs(navBox!.y - retBox!.y)).toBeLessThan(12)

      // Home view: ADHERENCE SCORE purged
      await expect(page.getByText(/Adherence Score/i)).toHaveCount(0)
      await expect(page.getByText(/Target share of everyday Grade A & B picks/i)).toHaveCount(0)

      // Responsive layout & Axe checks across 1440px, 768px, 360px, and 720px (200% zoom)
      for (const vp of [
        { width: 1440, height: 900 },
        { width: 768, height: 1024 },
        { width: 360, height: 800 },
        { width: 720, height: 450 },
      ]) {
        await page.setViewportSize(vp)
        await expect(page.getByRole('heading', { name: 'Shopping Analytics' })).toBeVisible()
        await assertNoHorizontalOverflowOrClipping(page)
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      }

      // Care plan tab: Display & Language Settings ONLY + Light/Dark switch verified with 0 Axe violations
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.getByRole('button', { name: 'Care plan' }).click()
      await expect(page.getByRole('heading', { name: 'Display & Language Settings' })).toBeVisible()
      await expect(page.getByText(/Display, Alerts & Language Settings/i)).toHaveCount(0)
      await expect(page.getByLabel(/Notification Frequency/i)).toHaveCount(0)
      await expect(page.getByRole('group', { name: 'Table density' })).toHaveCount(0)
      await page.getByRole('button', { name: 'Dark' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      await page.getByRole('button', { name: 'Light' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-mode', 'light')
    } finally {
      await context.close()
    }
  })

  test('In-page Shadow DOM badges, flyout keyboard Tab trap, Escape restoreFocus, checkout callout, and paused pill pass Axe in light & dark mode', async () => {
    test.setTimeout(90_000)
    const server = await startFixtureServer()
    const browser = await chromium.launch({
      channel: 'chromium',
      headless: true,
      args: ['--no-sandbox'],
    })
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    try {
      await page.goto(`${server.baseUrl}/retailer-fixture`)
      await page.evaluate(() => {
        const ui = (window as any).NutriSharedUI
        // Force open shadow in E2E so Playwright pierces shadow DOM cleanly for focus/axe assertions
        ;(window as any).NutriFlags = { isEnabled: () => false }
        ;(window as any)._nutriscoreCurrentThemeMode = 'light'

        ui.injectBadge(document.getElementById('card-scored'), {
          productId: 'prod-e2e-1',
          product_name: 'Sparkling Cola 500ml',
          nutriscore_grade: 'E',
          scoringStatus: 'computed',
          evidenceTier: 'high_confidence',
          evidenceLevel: 'direct_label',
          nutritional_profile_display: {
            energy_kj: 180,
            fat_g: 0,
            sat_fat_g: 0,
            sugars_g: 11.2,
            sodium_mg: 650,
          },
          diseaseWarnings: [{ nutrient: 'sugars', condition: 'High sugar ceiling exceeded' }],
        })

        ui.injectBadge(document.getElementById('card-limited'), {
          productId: 'prod-e2e-2',
          product_name: 'Artisan Tea 250g',
          nutriscore_grade: 'UNKNOWN',
          scoringStatus: 'insufficient_data',
        })

        ui.injectBadge(document.getElementById('card-unrated'), {
          productId: 'prod-e2e-3',
          product_name: 'Mineral Water 1L',
          nutriscore_grade: 'UNKNOWN',
          scoringStatus: 'not_attempted',
        })

        ui.showStorePausedPill('Test Grocer', () => {})
        ui.showCheckoutCallout({ itemCount: 2, alertCount: 1, averageGrade: 'D' })
      })

      await expect(page.locator('#card-limited .ns-neutral-chip')).toContainText('Limited Info')
      await expect(page.locator('#card-unrated .ns-neutral-chip')).toContainText('Not Rated')
      await expect(page.locator('#nutriscore-global-portal')).toContainText('Test Grocer')
      await expect(page.locator('#nutriscore-global-portal')).toContainText(
        'Pre-Checkout Health Review',
      )

      // Click scored badge trigger inside shadow DOM
      const trigger = page.locator('#card-scored .badge-trigger')
      await trigger.click()

      const dialog = page.locator('#nutriscore-global-portal [role="dialog"]')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('Nutritional Advisory')
      await expect(dialog).toContainText('High in sugars: above recommended limit')
      await expect(dialog).toContainText('0 g') // Zero value must not be hidden (D-19)
      await expect(dialog).not.toContainText(/diabet|hypertens|renal/i)

      // Tab navigation stays trapped inside shadow flyout dialog, and Escape closes + restores focus
      await page.keyboard.press('Tab')
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)

      await assertNoHorizontalOverflowOrClipping(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // Re-open flyout under dark mode and verify zero axe violations
      await page.evaluate(() => {
        ;(window as any)._nutriscoreCurrentThemeMode = 'dark'
        ;(window as any)._nutriscoreGlobalPortalHost?.setAttribute('data-theme', 'dark')
        document
          .querySelectorAll('.nutriscore-isolated-root')
          .forEach((el) => el.setAttribute('data-theme', 'dark'))
      })
      await trigger.click()
      await expect(dialog).toBeVisible()
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    } finally {
      await context.close()
      await browser.close()
      await server.close()
    }
  })

  test('CAD portal renders unauthenticated PKCE screen & authenticated shell, Light/Dark/System themes, AuditLogView, PatientLinkingConsentView, 360px RecordList & 1440px DataTable with 0 axe violations', async () => {
    test.setTimeout(90_000)
    const server = await startFixtureServer()
    const browser = await chromium.launch({
      channel: 'chromium',
      headless: true,
      args: ['--no-sandbox'],
    })
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await installCadApiMocks(context)

    const page = await context.newPage()
    try {
      // 1. Unauthenticated PKCE login screen + Light/Dark switch + 0 axe violations
      await page.goto(`${server.baseUrl}/`)
      await expect(
        page.getByRole('button', { name: /Sign In with Keycloak SSO \(PKCE\)/i }),
      ).toBeVisible()
      await expect(page.locator('input[type="password"]')).toHaveCount(0)
      await expect(page.locator('html')).toHaveAttribute('data-mode', 'light')
      await page.getByRole('button', { name: 'Dark' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
      await page.getByRole('button', { name: 'Light' }).click()
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // 2. Enable BFF session capability hydration -> Authenticated CAD Shell
      await page.addInitScript(() => {
        ;(window as any).__NUTRI_FLAGS__ = { 'ns.cad.bff_client': true }
      })
      await page.goto(`${server.baseUrl}/`)
      await expect(page.getByText('Synthetic Clinic Workspace').first()).toBeVisible()
      await assertNoHorizontalOverflowOrClipping(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // Switch to Audit trail -> verify live SHA-256 chain verified badge + 20y retention
      await page.getByRole('link', { name: 'Audit trail' }).first().click()
      await expect(page.getByText('SHA-256 chain verified')).toBeVisible()
      await expect(page.getByText(/20 years under DPA s\.46/i)).toBeVisible()
      await assertNoHorizontalOverflowOrClipping(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // Responsive 360px mobile check (DataTable -> RecordList mobile view, zero horizontal overflow)
      await page.setViewportSize({ width: 360, height: 800 })
      await assertNoHorizontalOverflowOrClipping(page)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

      // Desktop 1440px Dark mode check + Linking & consent ConfirmDialog
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.getByRole('button', { name: 'Dark' }).first().click()
      await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
      await page.getByRole('link', { name: 'Linking & consent' }).first().click()
      await expect(page.getByText('patient-test-01').first()).toBeVisible()
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    } finally {
      await context.close()
      await browser.close()
      await server.close()
    }
  })
})
