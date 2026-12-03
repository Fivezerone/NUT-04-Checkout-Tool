// src/shared/auth-provider.ts
// OIDC Authorization Code + PKCE (S256) Provider for NutriScore CAD.
// References: ADR-003, ADR-004, Findings F-02 & D-30 (zero ROPC password grant).

import type { CanonicalClaims } from './claims'

const PKCE_STORAGE_KEY = 'ns.oidc.pkce_tx'

export interface ClinicCredentialInput {
  email: string
  password: string
}

export interface AuthProvider {
  signInWithClinicCredentials(input: ClinicCredentialInput): Promise<CanonicalClaims>
  refresh(): Promise<CanonicalClaims | null>
  signOut(): Promise<void>
  currentClaims(): Promise<CanonicalClaims | null>
}

export type ClaimsDecoder = (token: string | null | undefined) => CanonicalClaims | null

export interface PkceAuthorizationParams {
  issuerUrl: string
  clientId: string
  redirectUri: string
  scope?: string
  acrValues?: string
  prompt?: string
}

export interface PkceCallbackResult {
  code: string
  codeVerifier: string
  redirectUri: string
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function createPkceChallengeS256(verifier: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('WebCrypto subtle SHA-256 is required for OIDC PKCE')
  }
  const encoded = new TextEncoder().encode(verifier)
  const digest = await crypto.subtle.digest('SHA-256', encoded)
  return toBase64Url(new Uint8Array(digest))
}

function randomBase64Url(byteCount: number): string {
  const bytes = new Uint8Array(byteCount)
  crypto.getRandomValues(bytes)
  return toBase64Url(bytes)
}

export class OidcCodePkceProvider implements AuthProvider {
  async buildAuthorizeUrl({
    issuerUrl,
    clientId,
    redirectUri,
    scope = 'openid profile email ns-core',
    acrValues,
    prompt,
  }: PkceAuthorizationParams): Promise<string> {
    if (!issuerUrl) {
      throw new Error('Missing OIDC issuer URL for PKCE sign-in')
    }
    const codeVerifier = randomBase64Url(32)
    const codeChallenge = await createPkceChallengeS256(codeVerifier)
    const state = randomBase64Url(16)

    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(PKCE_STORAGE_KEY, JSON.stringify({ codeVerifier, state, redirectUri }))
    }

    const base = issuerUrl.replace(/\/+$/, '')
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
    })
    if (acrValues) query.set('acr_values', acrValues)
    if (prompt) query.set('prompt', prompt)

    return `${base}/protocol/openid-connect/auth?${query.toString()}`
  }

  consumeCallbackParams(search: string): PkceCallbackResult | null {
    const params = new URLSearchParams(search || '')
    const error = params.get('error')
    if (error) {
      const desc = params.get('error_description') || error
      throw new Error(`OIDC authentication rejected: ${desc}`)
    }

    const code = params.get('code')
    const state = params.get('state')
    if (!code) return null

    if (typeof sessionStorage === 'undefined') {
      throw new Error('sessionStorage is unavailable for PKCE state verification')
    }
    const rawTx = sessionStorage.getItem(PKCE_STORAGE_KEY)
    sessionStorage.removeItem(PKCE_STORAGE_KEY)
    if (!rawTx) {
      throw new Error('Missing PKCE transaction state (session may have expired)')
    }
    const tx = JSON.parse(rawTx) as {
      codeVerifier?: string
      state?: string
      redirectUri?: string
    }
    if (!state || tx.state !== state || !tx.codeVerifier || !tx.redirectUri) {
      throw new Error('OIDC PKCE state mismatch — authorization response rejected')
    }

    return {
      code,
      codeVerifier: tx.codeVerifier,
      redirectUri: tx.redirectUri,
    }
  }

  async signInWithClinicCredentials(): Promise<CanonicalClaims> {
    throw new Error(
      'Direct password grant is disabled; authenticate via Keycloak OIDC Authorization Code + PKCE.',
    )
  }

  async refresh(): Promise<CanonicalClaims | null> {
    return null
  }

  async signOut(): Promise<void> {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(PKCE_STORAGE_KEY)
    }
  }

  async currentClaims(): Promise<CanonicalClaims | null> {
    return null
  }
}
