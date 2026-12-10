// services/api/src/bff/oidc.mjs
// Keycloak OIDC Authorization Code + PKCE Exchange & JWKS JWT Verification
// Uses Node.js 22 built-in crypto & fetch (zero external deps).

import { createHash, createHmac, createPublicKey, verify } from 'node:crypto'
import {
  VALID_CANONICAL_ROLE_SET,
  LEGACY_1TO1_ROLE_MAP,
  RETIRED_NO_SHIM_ROLES,
  ORG_KIND_BY_ROLE,
} from './rbac-generated.mjs'

const jwksCache = {
  issuerUrl: '',
  keys: new Map(),
  fetchedAt: 0,
}

const JWKS_TTL_MS = 5 * 60 * 1000

function decodeJwtPart(segment) {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=')
  return Buffer.from(padded, 'base64')
}

export function decodeJwtPayloadUnsafe(token) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    return JSON.parse(decodeJwtPart(parts[1]).toString('utf8'))
  } catch (err) {
    console.warn('[OIDC] Failed to decode JWT payload:', err?.message)
    return null
  }
}

export function getKeycloakEndpoints() {
  const internalBase = (
    process.env.KEYCLOAK_INTERNAL_URL ||
    process.env.OIDC_INTERNAL_URL ||
    'http://keycloak:8080/auth'
  ).replace(/\/+$/, '')
  const realm = (process.env.KEYCLOAK_REALM || 'nutriscore').trim()
  const realmBase = `${internalBase}/realms/${encodeURIComponent(realm)}`
  return {
    realmBase,
    tokenUrl: `${realmBase}/protocol/openid-connect/token`,
    jwksUrl: `${realmBase}/protocol/openid-connect/certs`,
    userInfoUrl: `${realmBase}/protocol/openid-connect/userinfo`,
  }
}

async function fetchJwksKeys(jwksUrl) {
  const now = Date.now()
  if (
    jwksCache.issuerUrl === jwksUrl &&
    jwksCache.keys.size > 0 &&
    now - jwksCache.fetchedAt < JWKS_TTL_MS
  ) {
    return jwksCache.keys
  }

  const res = await fetch(jwksUrl, { headers: { Accept: 'application/json' } })
  if (!res.ok) {
    throw new Error(`Keycloak JWKS fetch failed (${res.status})`)
  }
  const body = await res.json()
  const keys = new Map()
  for (const jwk of body.keys || []) {
    if (jwk.kid) {
      keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }))
    }
  }
  jwksCache.issuerUrl = jwksUrl
  jwksCache.keys = keys
  jwksCache.fetchedAt = now
  return keys
}

export async function verifyKeycloakJwt(token, customVerifier) {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing bearer token')
  }
  if (typeof customVerifier === 'function') {
    return customVerifier(token)
  }

  const parts = token.split('.')
  if (parts.length !== 3) {
    throw new Error('Malformed JWT')
  }

  const header = JSON.parse(decodeJwtPart(parts[0]).toString('utf8'))
  const payload = JSON.parse(decodeJwtPart(parts[1]).toString('utf8'))

  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
    throw new Error('Token expired')
  }
  if (typeof payload.nbf === 'number' && payload.nbf * 1000 > Date.now() + 5000) {
    throw new Error('Token not yet valid (nbf)')
  }
  const expectedIss = process.env.OIDC_EXPECTED_ISS
  if (expectedIss && payload.iss !== expectedIss) {
    throw new Error('Unexpected JWT issuer')
  }
  const expectedAud = process.env.OIDC_EXPECTED_AUD
  if (expectedAud) {
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
    if (!audList.includes(expectedAud)) {
      throw new Error('Unexpected JWT audience')
    }
  }

  const { jwksUrl } = getKeycloakEndpoints()
  const keys = await fetchJwksKeys(jwksUrl)
  const key = header.kid ? keys.get(header.kid) : null
  if (!key) {
    throw new Error('Unknown JWT signing key ID')
  }

  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8')
  const signature = decodeJwtPart(parts[2])
  const alg =
    header.alg === 'RS512' ? 'RSA-SHA512' : header.alg === 'RS384' ? 'RSA-SHA384' : 'RSA-SHA256'
  const valid = verify(alg, signingInput, key, signature)
  if (!valid) {
    throw new Error('Invalid JWT signature')
  }
  return payload
}

export function normalizeVerifiedClaims(payload) {
  const retiredSet = new Set(RETIRED_NO_SHIM_ROLES)
  const realmRoles = Array.isArray(payload?.realm_access?.roles) ? payload.realm_access.roles : []
  const rawRole =
    payload?.app_role ||
    realmRoles.find(
      (r) =>
        VALID_CANONICAL_ROLE_SET.has(r) ||
        Object.prototype.hasOwnProperty.call(LEGACY_1TO1_ROLE_MAP, r) ||
        retiredSet.has(r),
    ) ||
    ''

  if (!rawRole) {
    const err = new Error('UNKNOWN_ROLE: Verified token lacks a recognized role claim (empty)')
    err.code = 'UNKNOWN_ROLE'
    err.statusCode = 403
    throw err
  }

  // Retired roles with NO 1:1 translation shim MUST fail closed (RB-08, DD-7).
  if (
    retiredSet.has(rawRole) ||
    (rawRole === 'compliance_auditor' && payload?.auditor_scope === 'platform')
  ) {
    const err = new Error(
      `RETIRED_ROLE_REPROVISION_REQUIRED: Legacy role '${rawRole}' has no 1:1 translation shim; re-provision under canonical role:* via W7`,
    )
    err.code = 'RETIRED_ROLE_REPROVISION_REQUIRED'
    err.statusCode = 403
    throw err
  }

  let appRole = rawRole
  if (Object.prototype.hasOwnProperty.call(LEGACY_1TO1_ROLE_MAP, rawRole)) {
    // SHIM-01 (dated Wave 3/4): translates only the five 1:1 legacy slugs -> canonical role:*
    appRole = LEGACY_1TO1_ROLE_MAP[rawRole]
  } else if (!VALID_CANONICAL_ROLE_SET.has(rawRole)) {
    const err = new Error(`UNKNOWN_ROLE: Verified token lacks a recognized role claim (${rawRole})`)
    err.code = 'UNKNOWN_ROLE'
    err.statusCode = 403
    throw err
  }

  const orgKind = String(payload?.org_kind || ORG_KIND_BY_ROLE[appRole] || 'hospital')
  const orgId = payload?.org_id ? String(payload.org_id) : ''

  const rawAcr = String(payload?.acr ?? '1')
  const amr = Array.isArray(payload?.amr) ? payload.amr.map(String) : []
  const acrNumeric =
    rawAcr === 'aal2' || rawAcr === '2' || amr.includes('otp') || amr.includes('webauthn') ? 2 : 1

  return {
    userId: String(payload?.sub || ''),
    email: String(payload?.email || payload?.preferred_username || ''),
    tenantId: payload?.tenant_id ? String(payload.tenant_id) : '',
    appRole,
    roles: [appRole],
    orgKind,
    orgId,
    licOk: Boolean(payload?.lic_ok),
    acr: acrNumeric,
    amr: amr.length > 0 ? amr : acrNumeric >= 2 ? ['pwd', 'otp'] : ['pwd'],
  }
}

export async function exchangeAuthorizationCode({
  code,
  codeVerifier,
  redirectUri,
  clientId = 'cad-web-ui',
}) {
  const { tokenUrl } = getKeycloakEndpoints()
  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
  })

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  })

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}))
    throw new Error(
      errBody.error_description || errBody.error || `Keycloak code exchange failed (${res.status})`,
    )
  }
  return res.json()
}

function decodeBase32(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const clean = String(input)
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const bytes = []
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export function verifyTotpDigest(secretBase32OrHex, code, windowSteps = 1) {
  if (!secretBase32OrHex || !/^\d{6}$/.test(code || '')) return false
  const isHex = /^[0-9a-fA-F]+$/.test(secretBase32OrHex) && secretBase32OrHex.length % 2 === 0
  const key = isHex ? Buffer.from(secretBase32OrHex, 'hex') : decodeBase32(secretBase32OrHex)
  const hmacAlg = isHex ? 'sha256' : 'sha1'
  const counterNow = Math.floor(Date.now() / 30000)

  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const buf = Buffer.alloc(8)
    buf.writeBigUInt64BE(BigInt(counterNow + delta))
    const digest = createHmac(hmacAlg, key).update(buf).digest()
    const offset = digest[digest.length - 1] & 0x0f
    const bin =
      ((digest[offset] & 0x7f) << 24) |
      ((digest[offset + 1] & 0xff) << 16) |
      ((digest[offset + 2] & 0xff) << 8) |
      (digest[offset + 3] & 0xff)
    const otp = String(bin % 1000000).padStart(6, '0')
    if (
      createHash('sha256').update(otp).digest('hex') ===
      createHash('sha256').update(code).digest('hex')
    ) {
      return true
    }
  }
  return false
}
