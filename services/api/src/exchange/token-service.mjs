// services/api/src/exchange/token-service.mjs
// Zone 2 Token Exchange / Privacy Broker.
// Derives per-retailer/per-epoch Shopper_IDs, checks C1/C2 consent via PDP,
// mints audience- & DPoP-bound Dietary_Profile_Token (ns-profile+jwt, 30d TTL),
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
    ttlSeconds = 30 * 24 * 60 * 60, // 30 days default (Spec §1.2)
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
      })
      if (!telemetryEnabled) {
        const err = new Error('C2 consent reference is revoked, expired, or unbound to subject')
        err.code = 'CONSENT_C2_INACTIVE'
        err.statusCode = 403
        throw err
      }
    }

    const r = String(retailerId).toLowerCase().trim()
    const epoch = current90DayEpoch(nowMs)
    const shopperId = deriveShopperId(this.signer.masterRetailKey, patientUuid, r, epoch)
    const jti = `tok_${randomBytes(12).toString('hex')}`

    const claims = {
      iss: this.issuer,
      sub: shopperId,
      aud: `ext:${r}`,
      iat: issuedAtSec,
      nbf: issuedAtSec,
      exp: issuedAtSec + ttlSeconds,
      jti,
      profile_ver: Number(semanticProjection.profile_ver),
      ctr: semanticProjection.ctr,
      household: semanticProjection.household || { adult_eq: 1.0 },
      consent: {
        ref: c1ConsentRef,
        purposes: telemetryEnabled ? ['C1', 'C2'] : ['C1'],
      },
      policy: {
        ...(semanticProjection.policy || {
          block_mode: 'confirm',
          min_conf: 'verified',
          sponsored: true,
        }),
        min_conf: String(semanticProjection.policy?.min_conf || 'verified').toLowerCase(),
        telemetry_enabled: telemetryEnabled,
      },
      kid: this.signer.kid,
      ...(deviceJkt ? { cnf: { jkt: deviceJkt } } : {}),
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
      expires_at: new Date((issuedAtSec + ttlSeconds) * 1000).toISOString(),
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
