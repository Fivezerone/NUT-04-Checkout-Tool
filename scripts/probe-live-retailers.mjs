#!/usr/bin/env node
/**
 * scripts/probe-live-retailers.mjs
 *
 * Scheduled, read-only public retailer reachability & structural selector probe.
 * - Only performs active network requests when LIVE_PROBE_ENABLED=true or --live is passed.
 * - Never performs login, cart, or checkout mutations.
 * - Classifies UNREACHABLE, ACCESS_RESTRICTED, NO_SAMPLE, SELECTOR_DRIFT, or HEALTHY.
 * - Retains only sanitized counts (zero product text/DOM dumps).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RETAILER_REGISTRY } from './retailer-registry.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

const PUBLIC_LISTING_URLS = Object.freeze({
  carrefour: 'https://www.carrefour.ke/mafken/en/',
  naivas: 'https://naivas.online/',
  quickmart: 'https://www.quickmart.co.ke/',
})

async function probeRetailerPage(entry, spec) {
  const url = PUBLIC_LISTING_URLS[entry.id]
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const resp = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'NutriScore-ReadOnly-HealthProbe/1.0 (+https://nutriscore.co.ke)',
        Accept: 'text/html',
      },
    })
    if (resp.status === 401 || resp.status === 403 || resp.status === 429) {
      return {
        retailer: entry.id,
        page_type: 'listing',
        status: 'ACCESS_RESTRICTED',
        http_status: resp.status,
      }
    }
    if (!resp.ok) {
      return {
        retailer: entry.id,
        page_type: 'listing',
        status: 'UNREACHABLE',
        http_status: resp.status,
      }
    }
    const html = await resp.text()
    if (!html || html.length < 512) {
      return {
        retailer: entry.id,
        page_type: 'listing',
        status: 'NO_SAMPLE',
        http_status: resp.status,
      }
    }
    // Structural check using class/attribute markers from the adapter spec without logging raw DOM
    const cardMarkers = (spec.card || []).map((s) => s.replace(/^[.[]|['"\]]/g, '')).filter(Boolean)
    const matchedMarker = cardMarkers.some((m) => html.includes(m.split('=')[0]))
    return {
      retailer: entry.id,
      page_type: 'listing',
      status: matchedMarker ? 'HEALTHY' : 'SELECTOR_DRIFT',
      http_status: resp.status,
      bytes: html.length,
    }
  } catch (err) {
    return {
      retailer: entry.id,
      page_type: 'listing',
      status: 'UNREACHABLE',
      error_name: err?.name || 'FetchError',
    }
  } finally {
    clearTimeout(timer)
  }
}

const liveEnabled = process.env.LIVE_PROBE_ENABLED === 'true' || process.argv.includes('--live')
const results = []

if (!liveEnabled) {
  for (const entry of RETAILER_REGISTRY) {
    results.push({
      retailer: entry.id,
      page_type: 'listing',
      status: 'UNREACHABLE',
      coverage_mode: 'fixture-only',
      note: 'LIVE_PROBE_ENABLED not set; coverage remains fixture-only',
    })
  }
} else {
  for (const entry of RETAILER_REGISTRY) {
    const spec = JSON.parse(readFileSync(resolve(ROOT, entry.adapterSpecPath), 'utf8'))
    results.push(await probeRetailerPage(entry, spec))
  }
}

const outPath = resolve(ROOT, 'reports/live-probe.json')
mkdirSync(dirname(outPath), { recursive: true })
const summary = {
  timestamp: new Date().toISOString(),
  coverage_mode: liveEnabled ? 'live_plus_fixture' : 'fixture-only',
  results,
}
writeFileSync(outPath, JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))

const drift = results.filter((r) => r.status === 'SELECTOR_DRIFT')
if (drift.length > 0) {
  console.error(
    `[probe-live-retailers] SELECTOR_DRIFT detected on ${drift.map((d) => d.retailer).join(', ')}`,
  )
  process.exit(1)
}
