#!/usr/bin/env node
/**
 * scripts/check-legacy-role-census.mjs (Ledger L2 CI Guard — Wave 5 Contraction)
 *
 * Verifies ZERO retired legacy role slugs (`super_admin`, `tenant_admin`,
 * `viewing_dietician`, `compliance_auditor`, `commercial_stakeholder`) remain
 * in live runtime services, UI, Chrome extension, SSOT config, OPA policies,
 * Keycloak realm, or DB seeds.
 */

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { resolve, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

const SCAN_ROOTS = [
  'services',
  'src/shared',
  'src/ui/src/cad',
  'src/ui/src/services',
  'src/extension',
  'infra',
  'policy',
  'config',
  'compliance',
  'db/seeds',
]

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-ui'])
const RETIRED_RE =
  /\b(super_admin|tenant_admin|viewing_dietician|compliance_auditor|commercial_stakeholder)\b/g

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  const st = statSync(dir)
  if (st.isFile()) {
    out.push(dir)
    return out
  }
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue
    walk(join(dir, entry), out)
  }
  return out
}

const files = SCAN_ROOTS.flatMap((rel) => walk(resolve(ROOT, rel)))
const hits = []

for (const file of files) {
  const raw = readFileSync(file, 'utf8')
  const lines = raw.split('\n')
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  for (let i = 0; i < lines.length; i++) {
    const matches = lines[i].match(RETIRED_RE)
    if (matches) {
      hits.push(`${rel}:${i + 1} [${matches.join(', ')}] -> ${lines[i].trim()}`)
    }
  }
}

if (hits.length > 0) {
  console.error('❌ [check-census] Retired legacy role slug(s) found in runtime/config surface:')
  for (const h of hits) console.error(`  - ${h}`)
  process.exit(1)
}

console.log(
  `✅ [check-census] L2 Legacy-Slug Census PASSED across ${files.length} runtime/config files (0 retired slugs).`,
)
