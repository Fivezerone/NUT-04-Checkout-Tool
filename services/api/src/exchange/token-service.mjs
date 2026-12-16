// services/api/src/exchange/token-service.mjs
// Zone 2 Token Exchange / Privacy Broker.
// Derives per-retailer/per-epoch Shopper_IDs, checks C1/C2 consent via PDP,
// Issues short-lived, proof-bound tokens for a single audience.
// and executes blind joins for Zone 4 hospital scoring enclaves.
// References: Spec §1.2, §5.3, §5.4; Acceptance Tests T-01, T-02.

import { randomBytes } from 'node:crypto'
import { current90DayEpoch, deriveShopperId } from '../crypto/hsm-signer.mjs'

const FORBIDDEN_TOKEN_FIELDS = [
  'patient_uuid',
  'patient_id',
  'full_name',
  'name',
  'email',
  'phone',
  'national_id',
  'diagnosis',
  'diagnoses',
  'conditions',
  'icd10',
  'hba1c',
  'sbp',
  'dbp',
  'egfr',
  'clinical_context',
]

export class Zone2TokenExchangeService {
  constructor({ signer, consentService, store } = {}) {
    this.signer = signer
    this.consentService = consentService
    this.store = store
    this.issuer = process.env.TOKEN_ISSUER || 'https://exchange.nutriscore.co.ke'
  }

  /**
   * Mints a signed Dietary_Profile_Token (ns-profile+jwt) for a specific retailer extension audience.
   * Never includes identity, diagnosis, or raw biomarker values.
   */
  async issueDietaryProfileToken({
    patientUuid,
    retailerId,
    semanticProjection,
    c1ConsentRef,
    c2ConsentRef = null,
    deviceJkt = null,
    ttlSeconds = 900,
    surface = 'ext',
    tenantId,
    nowSeconds = null,
  }) {
    if (!patientUuid || !retailerId || !semanticProjection) {
      throw new Error('patientUuid, retailerId, and semanticProjection are required')
    }
    const nowMs = nowSeconds !== null ? nowSeconds * 1000 : Date.now()
    const issuedAtSec = nowSeconds !== null ? nowSeconds : Math.floor(nowMs / 1000)
    if (
      !c1ConsentRef ||
      !(await this.consentService.hasActiveConsent(c1ConsentRef, 'C1', nowMs, {
        subjectRef: patientUuid,
        tenantId,
      }))
    ) {
      const err = new Error(
        'Active subject-bound C1 consent required to mint Dietary_Profile_Token',
      )
      err.code = 'CONSENT_C1_REQUIRED'
      err.statusCode = 403
      throw err
    }

    let telemetryEnabled = false
    if (c2ConsentRef) {
      telemetryEnabled = await this.consentService.hasActiveConsent(c2ConsentRef, 'C2', nowMs, {
        subjectRef: patientUuid,
        tenantId,
      })
      if (!telemetryEnabled) {
        const err = new Error('C2 consent reference is revoked, expired, or unbound to subject')
        err.code = 'CONSENT_C2_INACTIVE'
        err.statusCode = 403
        throw err
      }
    }

    const r = String(retailerId).toLowerCase().trim()
    if (
      !['naivas', 'carrefour', 'quickmart'].includes(r) ||
      !['ext', 'android'].includes(surface) ||
      !tenantId ||
      !/^[A-Za-z0-9_-]{43}$/.test(deviceJkt || '') ||
      !Number.isInteger(ttlSeconds) ||
      ttlSeconds <= 0 ||
      ttlSeconds > 900
    ) {
      throw new Error('INVALID_DEVICE_BINDING')
    }
    const expires = Math.min(
      issuedAtSec + ttlSeconds,
      Math.floor(Date.parse(semanticProjection.expires_at) / 1000),
    )
    if (
      !(expires > issuedAtSec) ||
      !(Date.parse(semanticProjection.effective_from) <= nowMs) ||
      !Number.isSafeInteger(semanticProjection.profile_ver)
    )
      throw new Error('PROFILE_EXPIRED')
    const bounds = semanticProjection.bounds
    if (
      !bounds ||
      Object.entries(bounds).some(
        ([k, v]) =>
          !/^(sodium_mg|sugars_g|sat_fat_g|potassium_mg)_per_100g_max$/.test(k) ||
          !Number.isFinite(v) ||
          v < 0,
      )
    )
      throw new Error('INVALID_BOUNDS')
    const epoch = current90DayEpoch(nowMs)
    const shopperId = deriveShopperId(
      this.signer.masterRetailKey,
      JSON.stringify([tenantId, patientUuid, surface, deviceJkt]),
      r,
      epoch,
    )
    const jti = `tok_${randomBytes(12).toString('hex')}`

    const claims = {
      iss: this.issuer,
      sub: shopperId,
      schema: 'Dietary_Profile_Token/2',
      aud: `${surface}:${r}`,
      iat: issuedAtSec,
      nbf: issuedAtSec,
      exp: expires,
      lease_until: Math.min(expires, issuedAtSec + 300),
      jti,
      profile_ver: Number(semanticProjection.profile_ver),
      bounds,
      c2: telemetryEnabled ? c2ConsentRef : null,
      kid: this.signer.kid,
      cnf: { jkt: deviceJkt },
    }

    // Fail-closed red-team invariant T-01: assert zero forbidden fields exist anywhere in claims
    const serialized = JSON.stringify(claims).toLowerCase()
    for (const forbidden of FORBIDDEN_TOKEN_FIELDS) {
      if (serialized.includes(`"${forbidden}"`)) {
        throw new Error(
          `TOKEN_LEAK_GUARD: Forbidden field "${forbidden}" detected in token payload`,
        )
      }
    }

    const jwt = await this.signer.signJwt(claims, 'ns-profile+jwt')
    if (Buffer.byteLength(jwt, 'utf8') > 4096) {
      throw new Error('TOKEN_SIZE_EXCEEDED: Dietary_Profile_Token exceeds 4096 byte limit')
    }

    return {
      token: jwt,
      jti,
      shopper_id: shopperId,
      epoch,
      expires_at: new Date(expires * 1000).toISOString(),
      claims,
    }
  }

  /**
   * Blind Join (Spec §5.3): maps Zone 1 patient_uuid list -> Zone 2 Shopper_IDs
   * without storing or leaking patient_uuid into Zone 3/4 telemetry stores.
   */
  blindJoin(patientUuids, retailerId, epoch = current90DayEpoch()) {
    const r = String(retailerId).toLowerCase().trim()
    return patientUuids.map((patientUuid) => ({
      patient_uuid: patientUuid,
      shopper_id: deriveShopperId(this.signer.masterRetailKey, patientUuid, r, epoch),
      retailer_id: r,
      epoch,
    }))
  }

  async revokeToken(jti, reason = 'manual_revocation') {
    if (typeof this.store?.addRevokedJti === 'function') {
      await this.store.addRevokedJti(jti, { reason })
    }
    return { jti, revoked_at: new Date().toISOString(), reason }
  }
}
