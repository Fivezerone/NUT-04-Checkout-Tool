import { createPublicKey, verify } from 'node:crypto'
import { inTenant } from '../clinical-repository.mjs'
import { computeJwkThumbprint } from '../crypto/dpop-verifier.mjs'

export function bindDevice(pool, tenant, subject, claims, c1) {
  return inTenant(pool, tenant, async (db) => {
    const refs = [c1, claims.c2].filter(Boolean)
    const active = await db.query(
      `SELECT consent_ref,purpose FROM public.consent_register
       WHERE tenant_id=$1 AND patient_ref=$2 AND consent_ref=ANY($3::text[])
         AND state='active' AND revoked_at IS NULL AND granted_at<=now()
         AND (expires_at IS NULL OR expires_at>now()) FOR SHARE`,
      [tenant, subject, refs],
    )
    if (
      !refs.every((ref, i) =>
        active.rows.some((r) => r.consent_ref === ref && r.purpose === 'C' + (i + 1)),
      )
    ) {
      throw new Error('RECEIPT_MISMATCH')
    }
    await db.query(
      `INSERT INTO exchange.device_grants
       (tenant_id,jti,subject_ref,shopper_ref,retailer,audience,key_thumbprint,c1,c2,profile_version,expires_at,lease_until)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,to_timestamp($11),to_timestamp($12))`,
      [
        tenant,
        claims.jti,
        subject,
        claims.sub,
        claims.aud.split(':')[1],
        claims.aud,
        claims.cnf.jkt,
        c1,
        claims.c2,
        claims.profile_ver,
        claims.exp,
        claims.lease_until,
      ],
    )
  })
}

function canonical(value) {
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
      .join(',') +
    '}'
  )
}

const keys = new Set([
  'schema',
  'type',
  'event_id',
  'client_seq',
  'occurred_at',
  'shopper_ref',
  'retailer',
  'cart_episode_id',
  'consent_ref',
  'profile_ver',
  'versions',
  'payload',
  'jti',
  'public_x',
])

export function eventProof(event) {
  try {
    const { sig, ...body } = event
    const { payload, versions } = body
    if (
      Object.keys(body).length !== keys.size ||
      Object.keys(body).some((k) => !keys.has(k)) ||
      body.schema !== 'nutriscore.telemetry/2.0' ||
      !['cart_snapshot', 'checkout_completed'].includes(body.type) ||
      !/^[a-z0-9-]{1,64}$/i.test(body.cart_episode_id) ||
      !Number.isSafeInteger(body.client_seq) ||
      body.client_seq < 1 ||
      !Number.isSafeInteger(body.profile_ver) ||
      body.profile_ver < 1 ||
      !/^[\w-]{43}$/.test(body.public_x) ||
      Object.keys(versions).sort().join() !== 'catalogue,ext,scoring' ||
      Object.values(versions).some((v) => typeof v !== 'string' || !/^[\w.-]{1,80}$/.test(v)) ||
      Object.keys(payload).sort().join() !== 'action,lines' ||
      !['snapshot', 'removed', 'inferred'].includes(payload.action) ||
      (body.type === 'checkout_completed') !== (payload.action === 'inferred') ||
      !Array.isArray(payload.lines) ||
      payload.lines.length > 250 ||
      payload.lines.some(
        (line) =>
          Object.keys(line).sort().join() !== 'qty,sku,unit_minor' ||
          typeof line.sku !== 'string' ||
          !/^[a-z0-9_.-]{1,100}$/i.test(line.sku) ||
          !Number.isFinite(line.qty) ||
          line.qty <= 0 ||
          line.qty > 10000 ||
          (line.unit_minor !== null &&
            (!Number.isSafeInteger(line.unit_minor) || line.unit_minor <= 0)),
      )
    )
      return null
    const jwk = { kty: 'OKP', crv: 'Ed25519', x: body.public_x }
    const key = createPublicKey({ key: jwk, format: 'jwk' })
    return verify(null, Buffer.from(canonical(body)), key, Buffer.from(sig, 'base64url'))
      ? computeJwkThumbprint(jwk)
      : null
  } catch {
    return null
  }
}

export async function ingestVerifiedBatch(pool, events, shadow) {
  const results = []
  for (const event of events) {
    const key = eventProof(event)
    const rejected = { event_id: event.event_id, status: 'rejected', code: 'BINDING' }
    if (!key) {
      results.push(rejected)
      continue
    }
    const { rows } = await pool.query(
      "SELECT tenant_id FROM public.consent_register WHERE consent_ref=$1 AND purpose='C2'",
      [event.consent_ref],
    )
    const tenant = rows[0]?.tenant_id
    if (!tenant) {
      results.push(rejected)
      continue
    }
    results.push(
      await inTenant(pool, tenant, async (db) => {
        const grant = await db.query(
          `SELECT d.jti FROM exchange.device_grants d
         JOIN public.consent_register c ON c.consent_ref=d.c2 AND c.patient_ref=d.subject_ref
           AND c.tenant_id=d.tenant_id::text AND c.purpose='C2'
         WHERE d.tenant_id=$1 AND d.jti=$2 AND d.key_thumbprint=$3 AND d.shopper_ref=$4
           AND d.retailer=$5 AND d.c2=$6 AND d.profile_version=$7 AND d.lease_until>now()
           AND c.granted_at<=$8 AND c.state='active' AND c.revoked_at IS NULL
           AND (c.expires_at IS NULL OR c.expires_at>now())
           AND NOT EXISTS (SELECT 1 FROM exchange.token_revocations r WHERE r.jti=d.jti)
         FOR SHARE OF c`,
          [
            tenant,
            event.jti,
            key,
            event.shopper_ref,
            event.retailer.toLowerCase(),
            event.consent_ref,
            event.profile_ver,
            event.occurred_at,
          ],
        )
        if (!grant.rowCount) return rejected
        if (!shadow) {
          const inserted = await db.query(
            `INSERT INTO exchange.cart_events
           (tenant_id,event_id,jti,client_seq,episode_id,occurred_at,envelope)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
            [
              tenant,
              event.event_id,
              event.jti,
              event.client_seq,
              event.cart_episode_id,
              event.occurred_at,
              event,
            ],
          )
          if (!inserted.rowCount) {
            const repeat = await db.query(
              'SELECT 1 FROM exchange.cart_events WHERE tenant_id=$1 AND event_id=$2 AND envelope=$3',
              [tenant, event.event_id, event],
            )
            return repeat.rowCount ? { event_id: event.event_id, status: 'duplicate' } : rejected
          }
        }
        const response = await db.query(
          'SELECT public.ingest_telemetry_batch($1::jsonb,$2) AS results',
          [JSON.stringify([{ ...event, schema_ver: event.schema }]), shadow],
        )
        return response.rows[0].results[0]
      }),
    )
  }
  return results
}
