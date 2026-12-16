// src/shared/telemetry-envelope.ts
// Authoritative telemetry schema, constraints and validation for device & gateway.
// Reference: Blueprint §2.8, §3.3 (N3); Invariants G-02, G-03, T-08.

export const TELEMETRY_SCHEMA_VERSION = 'nutriscore.telemetry/2.0' as const
export const ALLOWED_TELEMETRY_SCHEMAS = new Set<string>([TELEMETRY_SCHEMA_VERSION])
export const CANONICAL_TELEMETRY_EVENTS = new Set<string>(['cart_snapshot', 'checkout_completed'])

export const ALLOWED_REASON_CLASSES = new Set<string>([
  'safety_hard',
  'clinical_soft',
  'confidence_low',
])

export const MAX_BATCH_EVENTS = 100
export const MAX_BATCH_BYTES = 256 * 1024 // 256 KB
export const MAX_DEVICE_RATE_PER_SEC = 20
export const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000 // 24 hours

export type IngestStatus = 'accepted' | 'duplicate' | 'rejected'
export type RejectionCode = 'SCHEMA' | 'CONSENT' | 'SKEW' | 'RATE' | 'TOO_LARGE' | 'BINDING'

export interface TelemetryEvent {
  event_id: string // 26-char Crockford Base32 monotonic ULID
  occurred_at: string // ISO 8601
  shopper_ref: string
  retailer: string
  type: string
  consent_ref: string
  profile_ver: number
  jti: string
  public_x: string
  cart_episode_id: string
  versions: { scoring: string; catalogue: string; ext: string }
  sig: string
  client_seq: number
  schema: string
  payload: Record<string, unknown>
}

export interface IngestResultItem {
  event_id: string
  status: IngestStatus
  code?: RejectionCode
  reason?: string
}

export interface BatchIngestResponse {
  batch_id: string
  results: IngestResultItem[]
}

const ULID_REGEX = /^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{26}$/i

export function isValidUlid(val: unknown): val is string {
  return typeof val === 'string' && val.length === 26 && ULID_REGEX.test(val)
}

export function isCartPayload(type: string, payload: unknown): boolean {
  if (
    !CANONICAL_TELEMETRY_EVENTS.has(type) ||
    !payload ||
    typeof payload !== 'object' ||
    Object.keys(payload).sort().join() !== 'action,lines'
  )
    return false
  const { action, lines } = payload as Record<string, unknown>
  if (
    typeof action !== 'string' ||
    !['snapshot', 'removed', 'inferred'].includes(action) ||
    (type === 'checkout_completed') !== (action === 'inferred') ||
    !Array.isArray(lines) ||
    lines.length > 250
  )
    return false
  return lines.every(
    (line) =>
      line &&
      typeof line === 'object' &&
      Object.keys(line).sort().join() === 'qty,sku,unit_minor' &&
      typeof line.sku === 'string' &&
      /^[a-z0-9_.-]{1,100}$/i.test(line.sku) &&
      Number.isFinite(line.qty) &&
      line.qty > 0 &&
      line.qty <= 10000 &&
      (line.unit_minor === null || (Number.isSafeInteger(line.unit_minor) && line.unit_minor > 0)),
  )
}

export function validateTelemetryEventSchema(event: unknown): {
  valid: boolean
  code?: RejectionCode
  reason?: string
} {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return { valid: false, code: 'SCHEMA', reason: 'Event must be a non-null object' }
  }

  const ev = event as Partial<TelemetryEvent>

  if (!isValidUlid(ev.event_id)) {
    return { valid: false, code: 'SCHEMA', reason: 'Invalid or missing 26-character ULID event_id' }
  }

  if (typeof ev.occurred_at !== 'string' || Number.isNaN(new Date(ev.occurred_at).getTime())) {
    return { valid: false, code: 'SCHEMA', reason: 'Invalid or missing occurred_at timestamp' }
  }

  if (typeof ev.shopper_ref !== 'string' || ev.shopper_ref.trim().length === 0) {
    return { valid: false, code: 'SCHEMA', reason: 'Invalid or missing shopper_ref' }
  }

  if (typeof ev.retailer !== 'string' || ev.retailer.trim().length === 0) {
    return { valid: false, code: 'SCHEMA', reason: 'Invalid or missing retailer' }
  }

  if (typeof ev.type !== 'string' || !CANONICAL_TELEMETRY_EVENTS.has(ev.type)) {
    return { valid: false, code: 'SCHEMA', reason: 'Invalid or missing event type' }
  }

  if (typeof ev.consent_ref !== 'string' || ev.consent_ref.trim().length === 0) {
    return {
      valid: false,
      code: 'SCHEMA',
      reason: 'Invalid or missing consent_ref (100% linkage required)',
    }
  }

  if (typeof ev.client_seq !== 'number' || !Number.isInteger(ev.client_seq) || ev.client_seq < 1) {
    return { valid: false, code: 'SCHEMA', reason: 'client_seq must be a positive integer' }
  }
  if (
    typeof ev.jti !== 'string' ||
    !ev.jti ||
    typeof ev.public_x !== 'string' ||
    !/^[\w-]{43}$/.test(ev.public_x) ||
    typeof ev.sig !== 'string' ||
    !/^[\w-]{86}$/.test(ev.sig) ||
    !Number.isSafeInteger(ev.profile_ver) ||
    Number(ev.profile_ver) < 1 ||
    typeof ev.cart_episode_id !== 'string' ||
    !ev.cart_episode_id
  ) {
    return { valid: false, code: 'SCHEMA', reason: 'Missing signed device envelope' }
  }

  if (typeof ev.schema !== 'string' || !ALLOWED_TELEMETRY_SCHEMAS.has(ev.schema)) {
    return { valid: false, code: 'SCHEMA', reason: `Unsupported schema version: ${ev.schema}` }
  }

  if (
    !isCartPayload(ev.type, ev.payload) ||
    !/^[a-z0-9-]{1,64}$/i.test(ev.cart_episode_id) ||
    !ev.versions ||
    Object.keys(ev.versions).sort().join() !== 'catalogue,ext,scoring' ||
    Object.values(ev.versions).some((v) => typeof v !== 'string' || !/^[\w.-]{1,80}$/.test(v))
  ) {
    return { valid: false, code: 'SCHEMA', reason: 'Invalid cart payload, episode or versions' }
  }

  return { valid: true }
}
