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
  '/v1/ready',
  '/api/v1/ready',
  '/v1/metrics/prometheus',
  '/api/v1/metrics/prometheus',
  '/v1/flags/manifest.json',
  '/api/v1/flags/manifest.json',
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
    if (/\breturn\s+false\b|^\s*(?:const|let|var|return)\b/.test(line)) continue
    const prevLine = i > 0 ? lines[i - 1] : ''
    const prev2Line = i > 1 ? lines[i - 2] : ''
    const contPrev1 = /(?:if\s*\(|&&|\|\|)\s*$/.test(prevLine)
    const contPrev2 = /(?:if\s*\(|&&|\|\|)\s*$/.test(prev2Line) && /(?:&&|\|\|)\s*$/.test(prevLine)
    const isRouteCondition = /\bif\s*\(/.test(line) || contPrev1 || contPrev2
    if (!isRouteCondition) continue
    let match
    const lineMatches = [...line.matchAll(ROUTE_MATCH_REGEX)]
    for (match of lineMatches) {
      const routePath = match[1] || `${match[2]}*`
      if (['/api/', '/bff/', '/v1/', '/api/*', '/bff/*', '/v1/*'].includes(routePath)) continue

      // Scan forward until the next top-level route branch (up to 150 lines for multi-auth handlers)
      let endIdx = Math.min(i + 150, lines.length)
      for (let j = i + 1; j < endIdx; j++) {
        const nextHeader = lines.slice(Math.max(0, j - 1), j + 1).join(' ')
        const hasNextRoute = lines[j].match(ROUTE_MATCH_REGEX) !== null
        if (/\bif\s*\(/.test(nextHeader) && hasNextRoute) {
          endIdx = j
          break
        }
      }

      const block = lines.slice(i, endIdx).join('\n')
      const hasPep =
        /\b(?:enforce|enforceRoute|enforceActor|enforcePdpWithAudit)\s*\(|\bpdp\.evaluate\s*\(/.test(
          block,
        )
      const hasLegacyGuard = /\brequireActor\s*\(|\bresolveActorSession\s*\(/.test(block)
      const commentWindow = lines.slice(Math.max(0, i - 4), i + 1).join('\n')
      const isPublic =
        REVIEWED_PUBLIC_ROUTES.has(routePath) ||
        /@(?:public|reviewed|self-session)-route\b/.test(commentWindow)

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
