// services/api/src/crypto/dpop-verifier.mjs
// Pure Node.js RFC 9449 DPoP proof & RFC 7638 JWK thumbprint verifier for API/BFF routes.

import { createHash, createPublicKey, verify } from 'node:crypto'

export class BoundedReplayCache {
  constructor(maxSize = 10000) {
    this.maxSize = maxSize
    this.seen = new Set()
  }

  has(jti) {
    return this.seen.has(jti)
  }

  add(jti) {
    if (this.seen.size >= this.maxSize) {
      const oldest = this.seen.values().next().value
      if (oldest !== undefined) this.seen.delete(oldest)
    }
    this.seen.add(jti)
  }
}

export function normalizeDpopHtu(rawUrl) {
  const parsed = new URL(rawUrl)
  return `${parsed.origin}${parsed.pathname}`
}

export function computeJwkThumbprint(jwk) {
  if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') {
    throw new Error('Only Ed25519 OKP JWKs are supported for DPoP')
  }
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x })
  return createHash('sha256').update(canonical, 'utf8').digest('base64url')
}

export function verifyDpopProof(
  proofJwt,
  expectedMethod,
  expectedUrl,
  replayCache = null,
  maxAgeSeconds = 60,
) {
  if (!proofJwt || typeof proofJwt !== 'string') {
    return { valid: false, error: 'Missing DPoP proof token' }
  }
  const parts = proofJwt.split('.')
  if (parts.length !== 3) {
    return { valid: false, error: 'Malformed DPoP proof: must have 3 parts' }
  }

  let header
  let payload
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  } catch (err) {
    return { valid: false, error: `Failed to parse DPoP JSON: ${err.message}` }
  }

  if (header?.typ !== 'dpop+jwt' || header?.alg !== 'EdDSA') {
    return {
      valid: false,
      error: `Invalid DPoP header: expected typ=dpop+jwt and alg=EdDSA`,
    }
  }
  if (!header?.jwk) {
    return { valid: false, error: 'Missing jwk in DPoP header' }
  }

  if (payload?.htm !== String(expectedMethod).toUpperCase()) {
    return { valid: false, error: `DPoP htm mismatch: got '${payload?.htm}'` }
  }

  let expectedHtu
  try {
    expectedHtu = normalizeDpopHtu(expectedUrl)
  } catch (err) {
    return { valid: false, error: `Invalid request URL for DPoP htu check: ${err.message}` }
  }
  if (payload?.htu !== expectedHtu) {
    return { valid: false, error: `DPoP htu mismatch: expected '${expectedHtu}'` }
  }

  const now = Math.floor(Date.now() / 1000)
  if (typeof payload?.iat !== 'number' || Math.abs(now - payload.iat) > maxAgeSeconds) {
    return { valid: false, error: 'DPoP proof expired or invalid iat' }
  }

  if (!payload?.jti || typeof payload.jti !== 'string') {
    return { valid: false, error: 'Missing jti in DPoP payload' }
  }

  let jkt
  try {
    jkt = computeJwkThumbprint(header.jwk)
  } catch (err) {
    return { valid: false, error: err.message }
  }

  try {
    const signingInput = `${parts[0]}.${parts[1]}`
    const sig = Buffer.from(parts[2], 'base64url')
    const keyObject = createPublicKey({ key: header.jwk, format: 'jwk' })
    const sigValid = verify(null, Buffer.from(signingInput, 'utf8'), keyObject, sig)
    if (!sigValid) {
      return { valid: false, error: 'Invalid DPoP cryptographic signature' }
    }
  } catch (err) {
    return { valid: false, error: `DPoP signature verification failed: ${err.message}` }
  }

  if (replayCache) {
    if (replayCache.has(payload.jti)) {
      return { valid: false, error: `Replayed DPoP proof: jti ${payload.jti} already used` }
    }
    replayCache.add(payload.jti)
  }

  return { valid: true, jkt }
}
