// services/api/src/consent-register.mjs
// Consent Register & Verification Engine (Blueprint §3.9 N9; Findings X-08; Invariant T-08)

const STATUTORY_PURPOSES = new Set(['C1', 'C2', 'C3', 'C4'])
const RETIRED_PURPOSES = new Set(['diary', 'payer_analytics'])

const PURPOSE_MAPPINGS = {
  clinician_link: 'C1',
  purchase_timeline: 'C2',
  payer_sharing: 'C3',
  aggregate_improvement: 'C4',
  de_identified_aggregates: 'C4',
}

export function normalizePurpose(purpose) {
  if (RETIRED_PURPOSES.has(purpose)) return null
  if (STATUTORY_PURPOSES.has(purpose)) return purpose
  return typeof purpose === 'string' && Object.hasOwn(PURPOSE_MAPPINGS, purpose)
    ? PURPOSE_MAPPINGS[purpose]
    : null
}

function validPayerWindow(grantedMs, expMs) {
  if (!Number.isFinite(grantedMs) || !Number.isFinite(expMs) || expMs <= grantedMs) return false
  const anniversary = new Date(grantedMs)
  const month = anniversary.getUTCMonth()
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1)
  if (anniversary.getUTCMonth() !== month) anniversary.setUTCDate(0)
  return expMs <= anniversary.getTime()
}

export class ConsentRegisterService {
  constructor(store) {
    this.store = store
    // Kept empty/disabled for positive grants so revocations take immediate 0ms effect (Architecture §5.4).
    this.cache = new Map()
    this.CACHE_TTL_MS = 0
  }

  clearCache() {
    this.cache.clear()
  }

  async registerConsent(entry) {
    if (!entry.consent_ref || typeof entry.consent_ref !== 'string') {
      const err = new Error('consent_ref is required')
      err.statusCode = 400
      err.code = 'CONSENT_REF_REQUIRED'
      throw err
    }
    if (!entry.patient_ref || typeof entry.patient_ref !== 'string') {
      const err = new Error('patient_ref is required')
      err.statusCode = 400
      err.code = 'PATIENT_REF_REQUIRED'
      throw err
    }
    if (RETIRED_PURPOSES.has(entry.purpose)) {
      const err = new Error(
        `LEGACY_PURPOSE_RETIRED: Consent purpose '${entry.purpose}' is retired under statutory C1-C4 semantics`,
      )
      err.statusCode = 400
      err.code = 'LEGACY_PURPOSE_RETIRED'
      throw err
    }
    const normPurpose = normalizePurpose(entry.purpose)
    if (!normPurpose) {
      const err = new Error(`Invalid purpose: ${entry.purpose}. Must be C1, C2, C3, or C4.`)
      err.statusCode = 400
      err.code = 'INVALID_PURPOSE'
      throw err
    }
    if (!entry.notice_hash || typeof entry.notice_hash !== 'string') {
      const err = new Error('notice_hash is required')
      err.statusCode = 400
      err.code = 'NOTICE_HASH_REQUIRED'
      throw err
    }

    const recipients = Array.isArray(entry.recipients)
      ? entry.recipients.filter(Boolean).map(String)
      : entry.recipient_ref
        ? [String(entry.recipient_ref)]
        : []

    if (normPurpose === 'C3') {
      const raw = entry.recipients ?? [entry.recipient_ref]
      if (
        !Array.isArray(raw) ||
        raw.length !== 1 ||
        typeof raw[0] !== 'string' ||
        !raw[0].trim() ||
        raw[0].trim() !== raw[0] ||
        (entry.recipient_ref != null && entry.recipient_ref !== raw[0])
      ) {
        const err = new Error(
          'C3_RECIPIENT_REQUIRED: Payer sharing (C3) requires a named recipient_ref or recipients[]',
        )
        err.statusCode = 400
        err.code = 'C3_RECIPIENT_REQUIRED'
        throw err
      }
      if (!entry.expires_at) {
        const err = new Error(
          'C3_EXPIRY_INVALID: Payer sharing (C3) requires an explicit expires_at <= 12 months',
        )
        err.statusCode = 400
        err.code = 'C3_EXPIRY_INVALID'
        throw err
      }
      const grantedMs = entry.granted_at ? new Date(entry.granted_at).getTime() : Date.now()
      const expMs = new Date(entry.expires_at).getTime()
      if (!validPayerWindow(grantedMs, expMs)) {
        const err = new Error(
          'C3_EXPIRY_INVALID: Payer sharing (C3) expiry must be between granted_at and 12 months',
        )
        err.statusCode = 400
        err.code = 'C3_EXPIRY_INVALID'
        throw err
      }
    }

    const saved = await this.store.saveConsent({
      ...entry,
      schema: 'ConsentReceipt/2',
      purpose: normPurpose,
      recipient_ref: recipients[0] || null,
      recipients,
    })

    this.cache.delete(entry.consent_ref)
    return saved
  }

  async revokeConsent(consentRef, revokedAt = new Date().toISOString()) {
    if (!consentRef) return null
    const result = await this.store.revokeConsent(consentRef, revokedAt)
    this.cache.delete(consentRef)
    return result
  }

  async getConsent(consentRef) {
    if (!consentRef) return null
    return this.store.getConsent(consentRef)
  }

  /**
   * Evaluates active consent status authoritatively from the store (zero 30s positive cache).
   * Throws if underlying store is unreachable (fail closed on 503).
   */
  async hasActiveConsent(consentRef, requiredPurpose = 'C2', now = Date.now(), options = {}) {
    if (!consentRef || typeof consentRef !== 'string') {
      return false
    }

    const targetCategory = normalizePurpose(requiredPurpose)
    if (!targetCategory || !Number.isFinite(now)) return false
    const subjectRef = options?.subjectRef ? String(options.subjectRef) : null
    const recipientRef = options?.recipientRef ? String(options.recipientRef) : null

    // Authoritative store lookup — throws if store unreachable (fail-closed)
    const record = await this.store.getConsent(consentRef)

    if (!record || record.state !== 'active' || !record.granted_at) return false
    if (options.tenantId && String(record.tenant_id) !== String(options.tenantId)) return false
    if (subjectRef && record.patient_ref !== subjectRef) return false
    if (targetCategory === 'C3') {
      if (
        !recipientRef?.trim() ||
        !options.tenantId ||
        !subjectRef ||
        !Array.isArray(record.recipients) ||
        record.recipients.length !== 1 ||
        record.recipients[0] !== recipientRef ||
        (record.recipient_ref != null && record.recipient_ref !== recipientRef) ||
        !validPayerWindow(
          new Date(record.granted_at).getTime(),
          new Date(record.expires_at).getTime(),
        )
      )
        return false
    }
    if (recipientRef) {
      const recips = Array.isArray(record.recipients) ? record.recipients : []
      if (record.recipient_ref !== recipientRef && !recips.includes(recipientRef)) {
        return false
      }
    }
    if (record.revoked_at) return false

    if (record.expires_at) {
      const expTime = new Date(record.expires_at).getTime()
      if (!Number.isFinite(expTime) || expTime <= now) {
        return false
      }
    }

    const grantedTime = new Date(record.granted_at).getTime()
    if (!Number.isFinite(grantedTime) || grantedTime > now) {
      return false
    }

    const entryCategory = normalizePurpose(record.purpose) || record.purpose
    return entryCategory === targetCategory
  }
}
