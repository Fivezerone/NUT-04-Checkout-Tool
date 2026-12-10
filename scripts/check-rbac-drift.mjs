#!/usr/bin/env node
/**
 * scripts/check-rbac-drift.mjs
 *
 * Enforces Zero Drift between `config/rbac/registry.json` (SSOT) and:
 *   - All generated artifacts (`policy/data.json`, `rbac-generated.mjs`, `rbac-generated.ts`, `db/seeds/001_rbac_roles_generated.sql`)
 *   - Hand-maintained Rego SoD table (`policy/sod.rego` conflicts array)
 */

import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildGeneratedArtifacts } from './generate-rbac-artifacts.mjs'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const registry = JSON.parse(readFileSync(resolve(rootDir, 'config/rbac/registry.json'), 'utf8'))

let failed = false

const artifacts = await buildGeneratedArtifacts()
for (const art of artifacts) {
  let onDisk = ''
  try {
    onDisk = readFileSync(resolve(rootDir, art.relPath), 'utf8')
  } catch {
    console.error(`❌ [check-rbac-drift] Missing generated artifact: ${art.relPath}`)
    failed = true
    continue
  }
  if (onDisk !== art.content) {
    console.error(
      `❌ [check-rbac-drift] Drift detected in ${art.relPath}. Run: node scripts/generate-rbac-artifacts.mjs`,
    )
    failed = true
  }
}

// Verify policy/sod.rego conflict pairs match registry.sod_conflicts verbatim
const sodRego = readFileSync(resolve(rootDir, 'policy/sod.rego'), 'utf8')
const pairMatches = [...sodRego.matchAll(/\["([^"]+)",\s*"([^"]+)"\]/g)].map((m) => [m[1], m[2]])
const regPairs = registry.sod_conflicts.map((p) => JSON.stringify(p))
const regoPairs = pairMatches.map((p) => JSON.stringify(p))
if (regPairs.length !== regoPairs.length || regPairs.some((p, idx) => p !== regoPairs[idx])) {
  console.error(
    `❌ [check-rbac-drift] policy/sod.rego conflicts (${regoPairs.length}) differ from config/rbac/registry.json (${regPairs.length}).`,
  )
  failed = true
}

if (failed) {
  process.exit(1)
}

// Verify infra/keycloak-realm.json contains all 18 canonical human roles & org_kind mapper
const realm = JSON.parse(readFileSync(resolve(rootDir, 'infra/keycloak-realm.json'), 'utf8'))
const realmRoleNames = new Set((realm?.roles?.realm || []).map((r) => r.name))
const expectedHumanRoles = Object.entries(registry.roles)
  .filter(([, def]) => def.kind === 'human')
  .map(([slug]) => slug)
for (const slug of expectedHumanRoles) {
  if (!realmRoleNames.has(slug)) {
    console.error(`❌ [check-rbac-drift] infra/keycloak-realm.json missing canonical role: ${slug}`)
    failed = true
  }
}
const nsCoreScope = (realm?.clientScopes || []).find((s) => s.name === 'ns-core')
const mapperNames = new Set((nsCoreScope?.protocolMappers || []).map((m) => m.name))
for (const requiredMapper of [
  'app_role',
  'org_kind',
  'org_id',
  'tenant_id',
  'lic_ok',
  'acr',
  'amr',
]) {
  if (!mapperNames.has(requiredMapper)) {
    console.error(
      `❌ [check-rbac-drift] infra/keycloak-realm.json ns-core missing mapper: ${requiredMapper}`,
    )
    failed = true
  }
}

if (failed) {
  process.exit(1)
}

console.log(
  `✅ [check-rbac-drift] SSOT parity verified across ${artifacts.length} generated files + policy/sod.rego (${registry.sod_conflicts.length} SoD pairs) + keycloak-realm.json (${expectedHumanRoles.length} human roles).`,
)
