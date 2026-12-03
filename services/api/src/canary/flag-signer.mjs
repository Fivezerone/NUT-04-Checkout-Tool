// services/api/src/canary/flag-signer.mjs
// Self-contained canonical serializer & Ed25519 manifest signer for API container builds.

import { sign, createPrivateKey } from 'node:crypto'

export const FLAGS_TYP = 'ns-flags+json'

export function stableStringify(value) {
  if (value === null) return 'null'
  if (value === undefined) return undefined
  const t = typeof value
  if (t === 'boolean' || t === 'string') return JSON.stringify(value)
  if (t === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`stableStringify: non-finite number ${value} cannot be serialised`)
    }
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => stableStringify(v) ?? 'null').join(',') + ']'
  }
  if (t === 'object') {
    const keys = Object.keys(value).sort()
    const pairs = []
    for (const k of keys) {
      const s = stableStringify(value[k])
      if (s !== undefined) {
        pairs.push(`${JSON.stringify(k)}:${s}`)
      }
    }
    return `{${pairs.join(',')}}`
  }
  return undefined
}

export function mintFlagManifest({
  flags,
  seq,
  issuedAt = new Date().toISOString(),
  kid = 'flags-root-2026-q4',
  privateKey,
}) {
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) {
    throw new TypeError(`seq must be a positive integer, got ${seq}`)
  }
  if (!flags || typeof flags !== 'object') {
    throw new TypeError('flags must be an object dictionary')
  }
  if (!privateKey) {
    throw new Error('privateKey is required to sign flag manifest')
  }

  const body = { flags, issued_at: issuedAt, kid, seq, typ: FLAGS_TYP }
  const dataBytes = Buffer.from(stableStringify(body), 'utf8')

  let keyObj
  if (typeof privateKey === 'object' && privateKey !== null && 'asymmetricKeyType' in privateKey) {
    keyObj = privateKey
  } else if (typeof privateKey === 'string' && privateKey.trim().startsWith('-----BEGIN')) {
    keyObj = createPrivateKey(privateKey)
  } else if (privateKey instanceof Uint8Array && privateKey.length === 32) {
    const pkcs8Prefix = Buffer.from([
      0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04,
      0x20,
    ])
    keyObj = createPrivateKey({
      key: Buffer.concat([pkcs8Prefix, Buffer.from(privateKey)]),
      format: 'der',
      type: 'pkcs8',
    })
  } else {
    keyObj = createPrivateKey(privateKey)
  }

  const sigB64 = sign(null, dataBytes, keyObj)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

  return { ...body, sig: sigB64 }
}
