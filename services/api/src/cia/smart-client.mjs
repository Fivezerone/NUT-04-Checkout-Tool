// services/api/src/cia/smart-client.mjs
// SMART Backend Services (OAuth2 client_credentials + signed JWT assertion) & SMART on FHIR EHR-launch.
// References: Spec §1.2, §6.4.

import { randomUUID } from 'node:crypto'

export class SmartFhirClient {
  constructor({ clientId, tokenUrl, fhirBaseUrl, signer, fetchFn } = {}) {
    this.clientId = clientId || process.env.SMART_CLIENT_ID || 'nutriscore-cia'
    this.tokenUrl = tokenUrl || process.env.SMART_TOKEN_URL || ''
    this.fhirBaseUrl = (fhirBaseUrl || process.env.SMART_FHIR_BASE_URL || '').replace(/\/+$/, '')
    this.signer = signer
    this.fetchFn = fetchFn || globalThis.fetch
  }

  async buildClientAssertion(aud = this.tokenUrl) {
    const now = Math.floor(Date.now() / 1000)
    const claims = {
      iss: this.clientId,
      sub: this.clientId,
      aud,
      jti: randomUUID(),
      iat: now,
      exp: now + 300,
    }
    if (!this.signer) {
      throw new Error('SMART backend client requires an HSM/Ed25519 signer')
    }
    return this.signer.signJwt(claims, 'JWT')
  }

  async requestBackendAccessToken(
    scope = 'system/Observation.read system/Condition.read system/MedicationRequest.read system/AllergyIntolerance.read system/Consent.read',
  ) {
    if (!this.tokenUrl) throw new Error('SMART_TOKEN_URL is not configured')
    const assertion = await this.buildClientAssertion(this.tokenUrl)
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      scope,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: assertion,
    })
    const res = await this.fetchFn(this.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
    })
    if (!res.ok) {
      throw new Error(`SMART backend token request failed (${res.status})`)
    }
    return res.json()
  }

  parseEhrLaunchContext(queryParams) {
    const iss = String(queryParams.iss || '').trim()
    const launch = String(queryParams.launch || '').trim()
    if (!iss || !launch) {
      return { valid: false, error: 'SMART EHR launch requires both iss and launch parameters' }
    }
    try {
      const parsedIss = new URL(iss)
      if (parsedIss.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
        return { valid: false, error: 'SMART iss must use HTTPS' }
      }
      return {
        valid: true,
        iss: parsedIss.toString().replace(/\/+$/, ''),
        launch,
        patient_context_hint: queryParams.patient ? String(queryParams.patient) : null,
      }
    } catch {
      return { valid: false, error: 'Invalid SMART iss URL' }
    }
  }
}
