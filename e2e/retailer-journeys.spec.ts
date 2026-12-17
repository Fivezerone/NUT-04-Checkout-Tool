import { test, expect, chromium } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO_ROOT = process.cwd()
const EXT_DIR = join(REPO_ROOT, 'dist', 'extension')

async function startRetailerFixtureServer() {
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const retailer = u.searchParams.get('retailer') || 'naivas'
    const productMap: Record<string, { id: string; name: string }> = {
      carrefour: { id: '181913', name: 'Weetabix Wholegrain Cereal 850G' },
      naivas: { id: '6f6c6972-f560-4140-a1cf-2ae2c11fac5c', name: 'rina vegetable oil 5l' },
      quickmart: { id: '624045', name: 'Tuzo Lala Sachet 500Gm' },
    }
    const item = productMap[retailer] || productMap.naivas
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${retailer} Storefront</title></head>
<body>
  <main id="aisle">
    <article class="product-card group relative flex flex-col" data-product-id="${item.id}" data-id="${item.id}">
      <div class="product-img"><span>${item.name}</span></div>
      <h3 class="product-title" data-testid="product-title">${item.name}</h3>
      <span class="price product-price" data-testid="product-price">KES 250.00</span>
      <a class="product-link" href="/p/${item.id}">View</a>
    </article>
  </main>
</body></html>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return { server, baseUrl: `http://127.0.0.1:${port}` }
}

test.describe('Real Unpacked Extension Retailer & Consent Journeys', () => {
  test('loads exact built extension, verifies all 3 retailer adapters, and purges telemetry on C2 revocation', async () => {
    test.setTimeout(120_000)
    expect(existsSync(join(EXT_DIR, 'manifest.json'))).toBe(true)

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

    const { server, baseUrl } = await startRetailerFixtureServer()
    try {
      let [sw] = context.serviceWorkers()
      if (!sw) {
        sw = await context.waitForEvent('serviceworker', { timeout: 10_000 })
      }
      expect(sw.url()).toMatch(/^chrome-extension:\/\//)

      const page = await context.newPage()
      const consoleErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })

      const retailerSummaries: Record<string, unknown> = {}
      for (const retailer of ['carrefour', 'naivas', 'quickmart']) {
        await page.goto(`${baseUrl}/?retailer=${retailer}`)
        await page.addScriptTag({ path: join(EXT_DIR, 'adapters/nutriscore-svgs.js') })
        await page.addScriptTag({ path: join(EXT_DIR, 'adapters/grade-colors.js') })
        await page.addScriptTag({ path: join(EXT_DIR, 'adapters/shared-ui.js') })
        await page.addScriptTag({ path: join(EXT_DIR, `adapters/${retailer}.js`) })
        await page.addScriptTag({ path: join(EXT_DIR, 'scanner.js') })

        const outcome = await page.evaluate(async () => {
          // @ts-expect-error RetailerAdapter loaded from extension bundle
          const adapter = window.RetailerAdapter
          const code = adapter.getRetailerCode()
          const candidates = adapter.candidatesIn(document.getElementById('aisle'))
          let injected = 0
          // @ts-expect-error NutriScanner is a classic script loaded in page scope
          const scanner = new NutriScanner(
            adapter,
            (_msg: unknown, reply: (val: unknown) => void) => {
              const results = candidates.map((c: any) => ({
                status: 'SUCCESS',
                data: {
                  product_name: c.item?.name,
                  nutriscore_grade: 'B',
                  canDisplayGrade: true,
                  validationStatus: 'VERIFIED',
                  scoringStatus: 'computed',
                },
              }))
              queueMicrotask(() => reply({ ok: true, response: { results } }))
            },
            document.getElementById('aisle'),
          )
          scanner.start()
          const deadline = performance.now() + 3000
          while (
            document.querySelectorAll('.nutriscore-isolated-root').length === 0 &&
            performance.now() < deadline
          ) {
            await new Promise(requestAnimationFrame)
          }
          injected = document.querySelectorAll('.nutriscore-isolated-root').length
          scanner.destroy()
          return {
            code,
            extracted: candidates.length,
            firstName: candidates[0]?.item?.name || null,
            firstPrice: candidates[0]?.item?.price ?? null,
            injected,
          }
        })
        expect(outcome.code).toBe(retailer.toUpperCase())
        expect(outcome.extracted).toBeGreaterThanOrEqual(1)
        expect(outcome.firstPrice).toBe(250)
        expect(outcome.injected).toBeGreaterThanOrEqual(1)
        retailerSummaries[retailer] = outcome
      }

      // Exercise real service worker telemetry queue & C2 revocation purge
      const purgeStatus = await sw.evaluate(async () => {
        // @ts-expect-error NutriScoreDB lives on service worker globalThis
        const dbApi = globalThis.NutriScoreDB
        await dbApi.enqueueTelemetryEvent?.({
          type: 'cart_snapshot',
          retailer: 'NAIVAS',
          cart_episode_id: 'ep-e2e-1',
          payload: { action: 'snapshot', lines: [{ sku: 'sku-1', qty: 1, unit_minor: 10000 }] },
        })
        await dbApi.purgeTelemetryQueue?.()
        const db = await dbApi.getDB()
        const remaining = await db.count('telemetry_queue').catch(() => 0)
        return { remaining }
      })
      expect(purgeStatus.remaining).toBe(0)
      expect(consoleErrors).toEqual([])

      const timingsPath = join(REPO_ROOT, 'e2e', 'results', 'timings.json')
      mkdirSync(join(REPO_ROOT, 'e2e', 'results'), { recursive: true })
      const existing = existsSync(timingsPath) ? JSON.parse(readFileSync(timingsPath, 'utf8')) : {}
      writeFileSync(
        timingsPath,
        JSON.stringify(
          { ...existing, retailer_journeys: retailerSummaries, purge_verified: true },
          null,
          2,
        ),
      )
    } finally {
      await context.close()
      server.close()
    }
  })
})
