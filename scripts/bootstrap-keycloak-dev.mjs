#!/usr/bin/env node
/**
 * scripts/bootstrap-keycloak-dev.mjs
 *
 * Dev/E2E-only idempotent Keycloak realm bootstrapper.
 * Reads admin password from /run/secrets/kc_admin_password (or .secrets/kc_admin_password).
 * Generates local-only untracked credentials under .secrets/ if absent:
 *   - .secrets/dev_user_password        (synthetic @example.test user login password)
 *   - .secrets/svc_client_secrets.json  (confidential svc-* client secrets)
 * NEVER commits credentials or logs secret values.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const KC_BASE = (process.env.KEYCLOAK_INTERNAL_URL || 'http://keycloak:8080/auth').replace(
  /\/+$/,
  '',
)
const REALM = (process.env.KEYCLOAK_REALM || 'nutriscore').trim()
const ADMIN_USER = (process.env.KC_BOOTSTRAP_ADMIN_USERNAME || 'kc_dev_ops').trim()

function readSecretFile(paths) {
  for (const p of paths) {
    if (p && existsSync(p)) {
      const val = readFileSync(p, 'utf8').trim()
      if (val) return val
    }
  }
  return ''
}

function ensureLocalSecret(filePath, generator) {
  if (existsSync(filePath)) {
    const existing = readFileSync(filePath, 'utf8').trim()
    if (existing) return existing
  }
  mkdirSync(dirname(filePath), { recursive: true })
  const created = generator()
  writeFileSync(filePath, `${created}\n`, { encoding: 'utf8', mode: 0o600 })
  return created
}

async function fetchAdminToken(password) {
  const res = await fetch(`${KC_BASE}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: ADMIN_USER,
      password,
    }),
  })
  if (!res.ok) {
    throw new Error(`Keycloak admin token exchange failed (${res.status})`)
  }
  const body = await res.json()
  return body.access_token
}

async function main() {
  const adminPw =
    process.env.KC_BOOTSTRAP_ADMIN_PASSWORD ||
    readSecretFile(['/run/secrets/kc_admin_password', resolve(ROOT, '.secrets/kc_admin_password')])
  if (!adminPw) {
    throw new Error('Missing Keycloak admin password secret')
  }

  const devUserPw =
    process.env.DEV_SYNTHETIC_USER_PASSWORD ||
    ensureLocalSecret(
      resolve(ROOT, '.secrets/dev_user_password'),
      () => `NsDev!${randomBytes(12).toString('base64url')}9a`,
    )

  const svcSecretsPath = resolve(ROOT, '.secrets/svc_client_secrets.json')
  const svcSecrets = existsSync(svcSecretsPath)
    ? JSON.parse(readFileSync(svcSecretsPath, 'utf8'))
    : {}

  const token = await fetchAdminToken(adminPw)
  const hdr = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const realmApi = `${KC_BASE}/admin/realms/${encodeURIComponent(REALM)}`

  // 1. Set temporary=false password for every synthetic @example.test dev user
  const usersRes = await fetch(`${realmApi}/users?max=200`, { headers: hdr })
  if (!usersRes.ok) throw new Error(`Failed to list users (${usersRes.status})`)
  const users = await usersRes.json()

  let pwUpdated = 0
  for (const u of users) {
    if (!String(u.email || '').endsWith('@example.test')) continue
    const pwRes = await fetch(`${realmApi}/users/${u.id}/reset-password`, {
      method: 'PUT',
      headers: hdr,
      body: JSON.stringify({ type: 'password', value: devUserPw, temporary: false }),
    })
    if (!pwRes.ok) {
      throw new Error(`Failed to set dev password for ${u.username} (${pwRes.status})`)
    }
    pwUpdated++
  }

  // 2. Ensure confidential svc-* clients have persisted untracked secrets & matching svc:* roles
  const clientsRes = await fetch(`${realmApi}/clients`, { headers: hdr })
  if (!clientsRes.ok) throw new Error(`Failed to list clients (${clientsRes.status})`)
  const clients = await clientsRes.json()
  const realmRolesRes = await fetch(`${realmApi}/roles`, { headers: hdr })
  const realmRoles = await realmRolesRes.json()
  const roleByName = new Map(realmRoles.map((r) => [r.name, r]))

  let svcUpdated = 0
  for (const c of clients) {
    if (!String(c.clientId || '').startsWith('svc-')) continue
    const expectedRoleSlug = `svc:${c.clientId.slice(4).replaceAll('-', '_')}`
    if (!svcSecrets[c.clientId]) {
      svcSecrets[c.clientId] = randomBytes(24).toString('base64url')
    }

    const secRes = await fetch(`${realmApi}/clients/${c.id}`, {
      method: 'PUT',
      headers: hdr,
      body: JSON.stringify({ ...c, secret: svcSecrets[c.clientId] }),
    })
    if (!secRes.ok) {
      throw new Error(`Failed to update secret for ${c.clientId} (${secRes.status})`)
    }

    const sauRes = await fetch(`${realmApi}/clients/${c.id}/service-account-user`, { headers: hdr })
    if (sauRes.ok) {
      const sau = await sauRes.json()
      const roleObj = roleByName.get(expectedRoleSlug)
      if (roleObj) {
        await fetch(`${realmApi}/users/${sau.id}/role-mappings/realm`, {
          method: 'POST',
          headers: hdr,
          body: JSON.stringify([roleObj]),
        })
        // Explicitly scope client to ONLY its matching svc:* role while keeping fullScopeAllowed=false
        await fetch(`${realmApi}/clients/${c.id}/scope-mappings/realm`, {
          method: 'POST',
          headers: hdr,
          body: JSON.stringify([roleObj]),
        })
      }
      await fetch(`${realmApi}/users/${sau.id}`, {
        method: 'PUT',
        headers: hdr,
        body: JSON.stringify({
          ...sau,
          attributes: {
            ...(sau.attributes || {}),
            app_role: [expectedRoleSlug],
            org_kind: ['platform'],
            lic_ok: ['false'],
          },
        }),
      })
    }
    svcUpdated++
  }

  mkdirSync(dirname(svcSecretsPath), { recursive: true })
  writeFileSync(svcSecretsPath, JSON.stringify(svcSecrets, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  })

  // 3. Ensure ns-core client scope includes oidc-sub-mapper so access tokens carry `sub` (Keycloak 26+)
  const scopesRes = await fetch(`${realmApi}/client-scopes`, { headers: hdr })
  if (!scopesRes.ok) throw new Error(`Failed to list client-scopes (${scopesRes.status})`)
  const scopes = await scopesRes.json()
  const nsCore = scopes.find((s) => s.name === 'ns-core')
  if (nsCore) {
    const hasSub = (nsCore.protocolMappers || []).some(
      (m) => m.name === 'sub' || m.protocolMapper === 'oidc-sub-mapper',
    )
    if (!hasSub) {
      const addMapperRes = await fetch(
        `${realmApi}/client-scopes/${nsCore.id}/protocol-mappers/models`,
        {
          method: 'POST',
          headers: hdr,
          body: JSON.stringify({
            name: 'sub',
            protocol: 'openid-connect',
            protocolMapper: 'oidc-sub-mapper',
            consentRequired: false,
            config: {
              'introspection.token.claim': 'true',
              'access.token.claim': 'true',
            },
          }),
        },
      )
      if (!addMapperRes.ok) {
        throw new Error(`Failed to add oidc-sub-mapper to ns-core (${addMapperRes.status})`)
      }
    }
  }

  console.log(
    `[bootstrap-keycloak-dev] Initialized ${pwUpdated} synthetic dev users and ${svcUpdated} svc-* service accounts in realm '${REALM}'.`,
  )
}

main().catch((err) => {
  console.error('[bootstrap-keycloak-dev] FAILED:', err.message)
  process.exit(1)
})
