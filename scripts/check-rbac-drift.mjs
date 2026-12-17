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

// Verify infra/keycloak-realm.json contains all 18 human + 11 svc:* roles, hardened clients, UserProfile, and MFA flow
const realm = JSON.parse(readFileSync(resolve(rootDir, 'infra/keycloak-realm.json'), 'utf8'))
const realmRoleNames = new Set((realm?.roles?.realm || []).map((r) => r.name))
const expectedAllRoles = Object.keys(registry.roles)
const expectedHumanRoles = expectedAllRoles.filter((slug) => registry.roles[slug].kind === 'human')
const expectedServiceRoles = expectedAllRoles.filter(
  (slug) => registry.roles[slug].kind === 'service',
)

for (const slug of expectedAllRoles) {
  if (!realmRoleNames.has(slug)) {
    console.error(`❌ [check-rbac-drift] infra/keycloak-realm.json missing canonical role: ${slug}`)
    failed = true
  }
}

const clientById = new Map((realm?.clients || []).map((c) => [c.clientId, c]))
for (const svcRole of expectedServiceRoles) {
  const clientId = svcRole.replace('svc:', 'svc-').replaceAll('_', '-')
  const sc = clientById.get(clientId)
  if (
    !sc ||
    !sc.serviceAccountsEnabled ||
    sc.standardFlowEnabled !== false ||
    sc.fullScopeAllowed !== false
  ) {
    console.error(
      `❌ [check-rbac-drift] infra/keycloak-realm.json missing/unhardened confidential client for ${svcRole}: ${clientId}`,
    )
    failed = true
  }
}

for (const pubClientId of ['cad-web-ui', 'nutriscore-extension']) {
  const pc = clientById.get(pubClientId)
  if (
    !pc ||
    pc.publicClient !== true ||
    pc.standardFlowEnabled !== true ||
    pc.implicitFlowEnabled !== false ||
    pc.directAccessGrantsEnabled !== false ||
    pc.fullScopeAllowed !== false ||
    pc.attributes?.['pkce.code.challenge.method'] !== 'S256' ||
    (pc.redirectUris || []).some((u) => u.includes('*')) ||
    (pc.webOrigins || []).some((o) => o === '*')
  ) {
    console.error(
      `❌ [check-rbac-drift] infra/keycloak-realm.json public client ${pubClientId} violates K6 hardening`,
    )
    failed = true
  }
}

const upRaw =
  realm?.components?.['org.keycloak.userprofile.UserProfileProvider']?.[0]?.config?.[
    'kc.user.profile.config'
  ]?.[0]
if (!upRaw) {
  console.error(
    '❌ [check-rbac-drift] infra/keycloak-realm.json missing declarative UserProfileProvider config',
  )
  failed = true
} else {
  const up = JSON.parse(upRaw)
  if (up.unmanagedAttributePolicy) {
    console.error(
      '❌ [check-rbac-drift] infra/keycloak-realm.json enables unmanagedAttributePolicy (K3 violation)',
    )
    failed = true
  }
  const upNames = new Set((up.attributes || []).map((a) => a.name))
  for (const attr of ['app_role', 'org_kind', 'tenant_id', 'org_id', 'lic_ok']) {
    if (!upNames.has(attr)) {
      console.error(
        `❌ [check-rbac-drift] infra/keycloak-realm.json UserProfile missing attribute: ${attr}`,
      )
      failed = true
    }
  }
}

if (realm?.browserFlow !== 'browser-mfa-non-patient') {
  console.error(
    '❌ [check-rbac-drift] infra/keycloak-realm.json must bind browserFlow=browser-mfa-non-patient (K9)',
  )
  failed = true
}

const nsCoreScope = (realm?.clientScopes || []).find((s) => s.name === 'ns-core')
const mapperNames = new Set((nsCoreScope?.protocolMappers || []).map((m) => m.name))
for (const requiredMapper of [
  'sub',
  'app_role',
  'org_kind',
  'org_id',
  'tenant_id',
  'lic_ok',
  'acr',
  'amr',
  'aud',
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
  `✅ [check-rbac-drift] SSOT parity verified across ${artifacts.length} generated files + policy/sod.rego (${registry.sod_conflicts.length} SoD pairs) + keycloak-realm.json (${expectedHumanRoles.length} human + ${expectedServiceRoles.length} svc:* roles).`,
)
