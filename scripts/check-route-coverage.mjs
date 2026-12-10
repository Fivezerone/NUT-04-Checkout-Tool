#!/usr/bin/env node
/**
 * scripts/check-route-coverage.mjs
 *
 * Scans backend API route files (`server.mjs`, `bff/router.mjs`, `routes/cad-routes.mjs`)
 * and reports guard/PEP coverage per route.
 *
 * Modes:
 *   default (report-only in Wave 0-1): prints summary & exits 0
 *   --enforce (Wave 2+ gate): exits 1 if any non-public route lacks `enforce()` / PEP guard
 */

import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const enforceMode = process.argv.includes('--enforce')
const requirePepOnly = process.argv.includes('--pep-only')

const ROUTE_FILES = [
  'services/api/src/server.mjs',
  'services/api/src/bff/router.mjs',
  'services/api/src/routes/cad-routes.mjs',
]

// Explicitly reviewed public endpoints that intentionally operate before a user session
const REVIEWED_PUBLIC_ROUTES = new Set([
  '/health',
  '/healthz',
  '/v1/health',
  '/api/v1/health',
  '/v1/config/public',
  '/api/v1/config/public',
  '/v1/auth/pkce-callback',
  '/api/v1/auth/pkce-callback',
  '/v1/auth/logout',
  '/api/v1/auth/logout',
  '/bff/edge/keys',
])

const ROUTE_MATCH_REGEX =
  /\b(?:pathname|path)\s*===\s*'([^']+)'|\b(?:pathname|path)\.startsWith\('([^']+)'\)/g

const results = []

for (const relPath of ROUTE_FILES) {
  const fullPath = resolve(rootDir, relPath)
  const content = readFileSync(fullPath, 'utf8')
  const lines = content.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.includes('if (')) continue
    let match
    ROUTE_MATCH_REGEX.lastIndex = 0
    while ((match = ROUTE_MATCH_REGEX.exec(line)) !== null) {
      const routePath = match[1] || `${match[2]}*`
      if (routePath === '/api/' || routePath === '/bff/' || routePath === '/v1/') continue

      const block = lines.slice(i, Math.min(i + 45, lines.length)).join('\n')
      const hasPep = /\benforce\s*\(|\bpdp\.evaluate\s*\(/.test(block)
      const hasLegacyGuard = /\brequireActor\s*\(|\bresolveActorSession\s*\(/.test(block)
      const isPublic =
        REVIEWED_PUBLIC_ROUTES.has(routePath) ||
        /@public-route/.test(lines[Math.max(0, i - 1)] || '')

      results.push({
        file: relPath,
        line: i + 1,
        route: routePath,
        hasPep,
        hasLegacyGuard,
        isPublic,
      })
    }
  }
}

const unguarded = results.filter((r) =>
  requirePepOnly ? !r.hasPep && !r.isPublic : !r.hasPep && !r.hasLegacyGuard && !r.isPublic,
)

const pepCount = results.filter((r) => r.hasPep).length
const legacyCount = results.filter((r) => !r.hasPep && r.hasLegacyGuard).length
const pubCount = results.filter((r) => r.isPublic).length

console.log(
  `[route-coverage] Scanned ${results.length} route branches across ${ROUTE_FILES.length} files.`,
)
console.log(
  `  PEP-guarded: ${pepCount} | Legacy-guarded: ${legacyCount} | Public-reviewed: ${pubCount} | Unguarded: ${unguarded.length}`,
)

if (unguarded.length > 0) {
  console.log('\n[route-coverage] Unguarded routes:')
  for (const r of unguarded) {
    console.log(`  - ${r.route} (${r.file}:${r.line})`)
  }
}

if (enforceMode && unguarded.length > 0) {
  console.error('❌ [route-coverage] Failing in --enforce mode due to unguarded routes.')
  process.exit(1)
}

process.exit(0)
