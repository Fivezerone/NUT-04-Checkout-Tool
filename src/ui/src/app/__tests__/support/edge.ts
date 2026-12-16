import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { canonicalStringify } from '../../lib/db/telemetry'
import { generateUlid } from '../../../../../../services/api/src/ulid.mjs'
import { computeJwkThumbprint } from '../../../../../../services/api/src/crypto/dpop-verifier.mjs'
import { TELEMETRY_SCHEMA_VERSION } from '../../../../../shared/telemetry-envelope'

// A new ephemeral key per test avoids leaking credentials across suites.
export function testDevice(sub = 'shop-alias-99', c2 = 'rec-consent-456', retailer = 'carrefour') {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const jwk = publicKey.export({ format: 'jwk' })
  const lease = { aud: 'ext:' + retailer, jti: randomUUID(), public_x: jwk.x, sub, c2, profile_ver: 1,
    lease_until: Math.floor(Date.now() / 1000) + 300 }
  const signature = (input: string) => sign(null, Buffer.from(input), privateKey).toString('base64url')
  let sequence = 0
  return {
    jkt: computeJwkThumbprint(jwk),
    current: async () => lease,
    sign: signature,
    event(overrides: Record<string, unknown> = {}) {
      const body = {
        schema: TELEMETRY_SCHEMA_VERSION, type: 'cart_snapshot', event_id: generateUlid(),
        occurred_at: new Date().toISOString(), client_seq: ++sequence,
        jti: lease.jti, public_x: lease.public_x, profile_ver: lease.profile_ver,
        shopper_ref: sub, consent_ref: c2, retailer, cart_episode_id: randomUUID(),
        versions: { ext: 'test', catalogue: 'test', scoring: 'v5' },
        payload: { action: 'snapshot', lines: [{ sku: 'item', qty: 1, unit_minor: null }] },
        ...overrides,
      }
      return { ...body, sig: signature(canonicalStringify(body)) }
    },
  }
}

export function comparableItem() {
  const now = Date.now()
  return { currency: 'KES', retailer: 'naivas', category: 'grain', pack_amount: 250, pack_unit: 'g',
    price_observed_at: new Date(now - 60000).toISOString(), price_expires_at: new Date(now + 60000).toISOString(),
    in_stock: true, review_state: 'VERIFIED', ingredients_verified: true, hard_constraints_passed: true,
    allergens: [], match_verified: true }
}
