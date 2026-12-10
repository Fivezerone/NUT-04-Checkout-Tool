#!/usr/bin/env node
/**
 * scripts/generate-rbac-artifacts.mjs
 *
 * Single Source of Truth (SSOT) generator from `config/rbac/registry.json` (`ADR-015`).
 * Generates:
 *   1. `policy/data.json` (OPA permissions matrix)
 *   2. `services/api/src/bff/rbac-generated.mjs` (Backend runtime role/nav/SoD/org metadata)
 *   3. `src/shared/rbac-generated.ts` (Shared TypeScript union types & canonical role constants)
 *   4. `db/seeds/001_rbac_roles_generated.sql` (Authoritative `iam.roles` seed rows)
 *   5. `src/shared/claims.schema.json` (Canonical OIDC access-claim JSON Schema)
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as prettier from 'prettier'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const registryPath = resolve(rootDir, 'config/rbac/registry.json')
const registry = JSON.parse(readFileSync(registryPath, 'utf8'))

const roleEntries = Object.entries(registry.roles)
const humanRoles = roleEntries.filter(([, def]) => def.kind === 'human').map(([slug]) => slug)
const serviceIdentities = roleEntries
  .filter(([, def]) => def.kind === 'service')
  .map(([slug]) => slug)
const allRoles = roleEntries.map(([slug]) => slug)

const permissionsMap = Object.fromEntries(roleEntries.map(([slug, def]) => [slug, def.permissions]))
const orgKindByRole = Object.fromEntries(roleEntries.map(([slug, def]) => [slug, def.org_kind]))
const navByRole = Object.fromEntries(
  roleEntries.filter(([, def]) => def.kind === 'human').map(([slug, def]) => [slug, def.nav_items]),
)

async function formatCode(code, parser, filepath) {
  const opts = (await prettier.resolveConfig(filepath)) || {}
  return prettier.format(code, { ...opts, parser, filepath })
}

export async function buildGeneratedArtifacts() {
  // 1. policy/data.json
  const policyData = {
    nutriscore: {
      permissions: permissionsMap,
    },
  }
  const dataJsonRaw = await formatCode(
    JSON.stringify(policyData, null, 2) + '\n',
    'json',
    resolve(rootDir, 'policy/data.json'),
  )

  // 2. services/api/src/bff/rbac-generated.mjs
  const bffMjsSource = `// AUTO-GENERATED from config/rbac/registry.json by scripts/generate-rbac-artifacts.mjs
// DO NOT EDIT BY HAND — CI drift check (npm run check:rbac) enforces parity.

export const RBAC_REGISTRY_VERSION = ${JSON.stringify(registry.version)}

export const HUMAN_ROLES = Object.freeze(${JSON.stringify(humanRoles, null, 2)})

export const SERVICE_IDENTITIES = Object.freeze(${JSON.stringify(serviceIdentities, null, 2)})

export const CANONICAL_ROLES = Object.freeze([...HUMAN_ROLES, ...SERVICE_IDENTITIES])

export const VALID_HUMAN_ROLE_SET = new Set(HUMAN_ROLES)
export const VALID_CANONICAL_ROLE_SET = new Set(CANONICAL_ROLES)

export const ORG_KINDS = Object.freeze(${JSON.stringify(registry.org_kinds)})

export const ORG_KIND_BY_ROLE = Object.freeze(${JSON.stringify(orgKindByRole, null, 2)})

export const RETIRED_NO_SHIM_ROLES = Object.freeze(${JSON.stringify(registry.retired_no_shim_roles)})

export const LEGACY_1TO1_ROLE_MAP = Object.freeze(${JSON.stringify(registry.legacy_1to1_map, null, 2)})

export const SOD_CONFLICT_PAIRS = Object.freeze(${JSON.stringify(registry.sod_conflicts, null, 2)})

export const ROLE_NAV_ITEMS = Object.freeze(${JSON.stringify(navByRole, null, 2)})

export const ROLE_PERMISSION_MAP = Object.freeze(${JSON.stringify(permissionsMap, null, 2)})
`
  const bffMjsFormatted = await formatCode(
    bffMjsSource,
    'babel',
    resolve(rootDir, 'services/api/src/bff/rbac-generated.mjs'),
  )

  // 3. src/shared/rbac-generated.ts
  const sharedTsSource = `// AUTO-GENERATED from config/rbac/registry.json by scripts/generate-rbac-artifacts.mjs
// DO NOT EDIT BY HAND — CI drift check (npm run check:rbac) enforces parity.

export const RBAC_REGISTRY_VERSION = ${JSON.stringify(registry.version)} as const

export const HUMAN_ROLES = ${JSON.stringify(humanRoles)} as const
export type HumanRole = (typeof HUMAN_ROLES)[number]

export const SERVICE_IDENTITIES = ${JSON.stringify(serviceIdentities)} as const
export type ServiceIdentity = (typeof SERVICE_IDENTITIES)[number]

export const CANONICAL_ROLES = [...HUMAN_ROLES, ...SERVICE_IDENTITIES] as const
export type CanonicalRole = (typeof CANONICAL_ROLES)[number]

export const ORG_KINDS = ${JSON.stringify(registry.org_kinds)} as const
export type OrgKind = (typeof ORG_KINDS)[number]

export const RETIRED_NO_SHIM_ROLES = ${JSON.stringify(registry.retired_no_shim_roles)} as const

export const LEGACY_1TO1_ROLE_MAP: Readonly<Record<string, HumanRole>> = ${JSON.stringify(registry.legacy_1to1_map, null, 2)}

export const ORG_KIND_BY_ROLE: Readonly<Record<CanonicalRole, OrgKind>> = ${JSON.stringify(orgKindByRole, null, 2)}

export const SOD_CONFLICT_PAIRS: ReadonlyArray<readonly [HumanRole, HumanRole]> = ${JSON.stringify(registry.sod_conflicts, null, 2)}

export const ROLE_NAV_ITEMS: Readonly<Record<HumanRole, readonly string[]>> = ${JSON.stringify(navByRole, null, 2)}
`
  const sharedTsFormatted = await formatCode(
    sharedTsSource,
    'typescript',
    resolve(rootDir, 'src/shared/rbac-generated.ts'),
  )

  // 4. db/seeds/001_rbac_roles_generated.sql
  const esc = (v) => String(v).replace(/'/g, "''")
  const sqlRows = roleEntries
    .map(
      ([slug, def]) =>
        `  ('${esc(slug)}', '${esc(def.kind)}', '${esc(def.domain)}', '${esc(def.org_kind)}', ${def.mfa_required ? 'true' : 'false'}, ${def.licence_required ? 'true' : 'false'}, '${esc(def.description)}')`,
    )
    .join(',\n')

  const sqlSeed = `-- AUTO-GENERATED from config/rbac/registry.json by scripts/generate-rbac-artifacts.mjs
-- DO NOT EDIT BY HAND — CI drift check (npm run check:rbac) enforces parity.

INSERT INTO iam.roles (role_slug, kind, domain, default_org_kind, mfa_required, licence_required, description)
VALUES
${sqlRows}
ON CONFLICT (role_slug) DO UPDATE SET
  kind = EXCLUDED.kind,
  domain = EXCLUDED.domain,
  default_org_kind = EXCLUDED.default_org_kind,
  mfa_required = EXCLUDED.mfa_required,
  licence_required = EXCLUDED.licence_required,
  description = EXCLUDED.description;
`

  // 5. src/shared/claims.schema.json
  const claimsSchema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://nutriscore.co.ke/schemas/claims/v1',
    title: 'NutriScore canonical access claims',
    type: 'object',
    additionalProperties: false,
    required: ['sub', 'sid', 'app_role', 'lic_ok', 'ver'],
    properties: {
      sub: { type: 'string', format: 'uuid' },
      sid: { type: 'string' },
      tenant_id: { type: 'string', format: 'uuid' },
      org_id: { type: 'string' },
      org_kind: { type: 'string', enum: registry.org_kinds },
      app_role: {
        type: 'string',
        enum: allRoles,
      },
      roles: {
        type: 'array',
        items: { type: 'string', enum: allRoles },
      },
      lic_ok: { type: 'boolean' },
      acr: {
        type: ['string', 'integer'],
        enum: [
          0,
          1,
          2,
          3,
          '0',
          '1',
          '2',
          '3',
          'loa0',
          'loa1',
          'loa2',
          'loa3',
          'aal1',
          'aal2',
          'aal3',
        ],
      },
      amr: {
        type: 'array',
        items: { type: 'string' },
      },
      iss: { type: 'string' },
      aud: {
        oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
      },
      exp: { type: 'integer' },
      nbf: { type: 'integer' },
      iat: { type: 'integer' },
      jti: { type: 'string' },
      ver: { type: 'integer', const: 1 },
    },
  }
  const claimsSchemaFormatted = await formatCode(
    JSON.stringify(claimsSchema, null, 2) + '\n',
    'json',
    resolve(rootDir, 'src/shared/claims.schema.json'),
  )

  return [
    { relPath: 'policy/data.json', content: dataJsonRaw },
    { relPath: 'services/api/src/bff/rbac-generated.mjs', content: bffMjsFormatted },
    { relPath: 'src/shared/rbac-generated.ts', content: sharedTsFormatted },
    { relPath: 'db/seeds/001_rbac_roles_generated.sql', content: sqlSeed },
    { relPath: 'src/shared/claims.schema.json', content: claimsSchemaFormatted },
  ]
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isMain) {
  const artifacts = await buildGeneratedArtifacts()
  for (const art of artifacts) {
    const abs = resolve(rootDir, art.relPath)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, art.content, 'utf8')
    console.log(`[generate-rbac] Wrote ${art.relPath}`)
  }
  console.log(
    `[generate-rbac] Complete: ${humanRoles.length} human roles + ${serviceIdentities.length} svc:* = ${allRoles.length} identities.`,
  )
}
