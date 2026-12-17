#!/usr/bin/env node
/**
 * scripts/cws-status.mjs
 *
 * Pre-upload version collision check & post-submit status reconciliation
 * against the Chrome Web Store API.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function compareSemver(a, b) {
  const pa = String(a || '0.0.0')
    .split('.')
    .map((n) => Number(n) || 0)
  const pb = String(b || '0.0.0')
    .split('.')
    .map((n) => Number(n) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] || 0
    const db = pb[i] || 0
    if (da > db) return 1
    if (da < db) return -1
  }
  return 0
}

export function evaluateVersionEligibility({ candidateVersion, publishedVersion, pendingVersion }) {
  if (!candidateVersion || !/^\d+(?:\.\d+){1,3}$/.test(candidateVersion)) {
    return {
      eligible: false,
      code: 'CWS_VERSION_INVALID',
      reason: `Invalid candidate version: ${candidateVersion}`,
    }
  }
  if (pendingVersion && compareSemver(candidateVersion, pendingVersion) <= 0) {
    return {
      eligible: false,
      code: 'CWS_SUBMISSION_DUPLICATE',
      reason: `Candidate ${candidateVersion} is not greater than pending CWS version ${pendingVersion}`,
    }
  }
  if (publishedVersion && compareSemver(candidateVersion, publishedVersion) <= 0) {
    return {
      eligible: false,
      code: 'CWS_VERSION_COLLISION',
      reason: `Candidate ${candidateVersion} is not greater than published CWS version ${publishedVersion}`,
    }
  }
  return { eligible: true, code: 'OK', candidateVersion, publishedVersion, pendingVersion }
}

async function fetchAccessToken({ clientId, clientSecret, refreshToken }) {
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })
  if (!resp.ok) throw new Error(`CWS_AUTH_FAILED: HTTP ${resp.status}`)
  const data = await resp.json()
  if (!data.access_token) throw new Error('CWS_AUTH_FAILED: missing access_token')
  return data.access_token
}

async function fetchCwsItemStatus({ extensionId, accessToken }) {
  const resp = await fetch(
    `https://www.googleapis.com/chromewebstore/v1.1/items/${encodeURIComponent(extensionId)}?projection=DRAFT`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  )
  if (!resp.ok) throw new Error(`CWS_STATUS_FAILED: HTTP ${resp.status}`)
  return resp.json()
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2)
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true'
      args[k] = v
    }
  }
  return args
}

const isMain = process.argv[1] && process.argv[1].endsWith('cws-status.mjs')
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  const mode = args.mode || 'precheck'
  const manifestPath = resolve(process.cwd(), args.manifest || 'dist/extension/manifest.json')
  const candidateVersion = args.version || JSON.parse(readFileSync(manifestPath, 'utf8')).version

  const { CWS_EXTENSION_ID, CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN } = process.env
  if (!CWS_EXTENSION_ID || !CWS_CLIENT_ID || !CWS_CLIENT_SECRET || !CWS_REFRESH_TOKEN) {
    console.error(
      '[cws-status] PUBLISH_CONFIG_MISSING: Chrome Web Store credentials are not configured',
    )
    process.exit(2)
  }

  const token = await fetchAccessToken({
    clientId: CWS_CLIENT_ID,
    clientSecret: CWS_CLIENT_SECRET,
    refreshToken: CWS_REFRESH_TOKEN,
  })
  const item = await fetchCwsItemStatus({ extensionId: CWS_EXTENSION_ID, accessToken: token })
  const statusReport = {
    mode,
    extension_id: CWS_EXTENSION_ID,
    candidate_version: candidateVersion,
    store_status: item.status || item.uploadState || 'UNKNOWN',
    published_version: item.crxVersion || null,
    checked_at: new Date().toISOString(),
  }

  if (mode === 'precheck') {
    const check = evaluateVersionEligibility({
      candidateVersion,
      publishedVersion: item.crxVersion || null,
      pendingVersion: item.uploadState === 'IN_REVIEW' ? item.crxVersion || null : null,
    })
    console.log(JSON.stringify({ ...statusReport, ...check }))
    if (!check.eligible) process.exit(1)
  } else {
    console.log(JSON.stringify(statusReport))
    if (args['expect-published'] === 'true' && item.crxVersion !== candidateVersion) {
      console.error(
        `[cws-status] CWS_VERSION_MISMATCH: expected ${candidateVersion}, live store reports ${item.crxVersion}`,
      )
      process.exit(1)
    }
  }
}
