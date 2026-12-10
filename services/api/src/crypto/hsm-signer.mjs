// services/api/src/crypto/hsm-signer.mjs
// Zone 1 & Zone 2 HSM / Vault Transit Signer, HKDF Split-Key Derivation & Shamir Quorum.
// References: Spec §1.2, §5.3, §5.4; Open Decision #1 (OQ-003).

import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign as cryptoSign,
  verify as cryptoVerify,
} from 'node:crypto'

const GF256_EXP = new Uint8Array(512)
const GF256_LOG = new Uint8Array(256)
;(function initGf256() {
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF256_EXP[i] = x
    GF256_LOG[x] = i
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)
  }
  for (let i = 255; i < 512; i++) {
    GF256_EXP[i] = GF256_EXP[i - 255]
  }
})()

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0
  return GF256_EXP[GF256_LOG[a] + GF256_LOG[b]]
}

function gfDiv(a, b) {
  if (b === 0) throw new Error('GF(256) division by zero')
  if (a === 0) return 0
  return GF256_EXP[(GF256_LOG[a] - GF256_LOG[b] + 255) % 255]
}

/**
 * Splits a secret Buffer into N Shamir shares with threshold K (default 2-of-3 quorum).
 */
export function shamirSplit(secretBuf, totalShares = 3, threshold = 2) {
  const secret = Buffer.from(secretBuf)
  if (threshold < 2 || threshold > totalShares || totalShares > 255) {
    throw new Error('Invalid Shamir quorum parameters')
  }
  const shares = Array.from({ length: totalShares }, (_, idx) => ({
    x: idx + 1,
    y: Buffer.alloc(secret.length),
  }))

  for (let byteIdx = 0; byteIdx < secret.length; byteIdx++) {
    const coeffs = [secret[byteIdx]]
    for (let c = 1; c < threshold; c++) {
      coeffs.push(randomBytes(1)[0])
    }
    for (const share of shares) {
      let y = 0
      let xPow = 1
      for (let c = 0; c < threshold; c++) {
        y ^= gfMul(coeffs[c], xPow)
        xPow = gfMul(xPow, share.x)
      }
      share.y[byteIdx] = y
    }
  }
  return shares.map((s) => `${s.x}:${s.y.toString('base64url')}`)
}

/**
 * Reconstructs a secret Buffer from >= threshold Shamir shares.
 */
export function shamirCombine(encodedShares) {
  if (!Array.isArray(encodedShares) || encodedShares.length < 2) {
    throw new Error('At least 2 Shamir shares required to reconstruct secret')
  }
  const shares = encodedShares.map((s) => {
    const [xStr, yB64] = String(s).split(':')
    return { x: Number(xStr), y: Buffer.from(yB64, 'base64url') }
  })
  const len = shares[0].y.length
  const out = Buffer.alloc(len)

  for (let byteIdx = 0; byteIdx < len; byteIdx++) {
    let val = 0
    for (let i = 0; i < shares.length; i++) {
      let num = 1
      let den = 1
      for (let j = 0; j < shares.length; j++) {
        if (i === j) continue
        num = gfMul(num, shares[j].x)
        den = gfMul(den, shares[i].x ^ shares[j].x)
      }
      const basis = gfDiv(num, den)
      val ^= gfMul(shares[i].y[byteIdx], basis)
    }
    out[byteIdx] = val
  }
  return out
}

export function current90DayEpoch(nowMs = Date.now()) {
  const daysSinceEpoch = Math.floor(nowMs / (24 * 60 * 60 * 1000))
  return `e90-${Math.floor(daysSinceEpoch / 90)}`
}

export function current12MonthEpoch(now = new Date()) {
  return `y12-${now.getUTCFullYear()}`
}

/**
 * Split-key derivation (Spec §5.3):
 * Shopper_ID = Base64url(Trunc128(HMAC-SHA256(K_ret(r, e), patient_uuid || r)))
 * where K_ret(r, e) = HKDF-SHA256(K_master_retail, salt = r || e, info = 'shopper-id/v1')
 */
export function deriveShopperId(
  masterRetailKey,
  patientUuid,
  retailerId,
  epoch = current90DayEpoch(),
) {
  if (!masterRetailKey || !patientUuid || !retailerId) {
    throw new Error('masterRetailKey, patientUuid, and retailerId are required')
  }
  const r = String(retailerId).toLowerCase().trim()
  const salt = Buffer.from(`${r}|${epoch}`, 'utf8')
  const kRet = Buffer.from(
    hkdfSync('sha256', Buffer.from(masterRetailKey), salt, Buffer.from('shopper-id/v1'), 32),
  )
  const mac = createHmac('sha256', kRet).update(`${patientUuid}|${r}`).digest()
  const trunc128 = mac.subarray(0, 16)
  return `shp_${trunc128.toString('base64url')}`
}

/**
 * Payer_ID derivation using a separate master key (K_master_payer) and 12-month epoch.
 */
export function derivePayerId(masterPayerKey, patientUuid, payerId, epoch = current12MonthEpoch()) {
  if (!masterPayerKey || !patientUuid || !payerId) {
    throw new Error('masterPayerKey, patientUuid, and payerId are required')
  }
  const p = String(payerId).toLowerCase().trim()
  const salt = Buffer.from(`${p}|${epoch}`, 'utf8')
  const kPay = Buffer.from(
    hkdfSync('sha256', Buffer.from(masterPayerKey), salt, Buffer.from('payer-id/v1'), 32),
  )
  const mac = createHmac('sha256', kPay).update(`${patientUuid}|${p}`).digest()
  const trunc128 = mac.subarray(0, 16)
  return `pay_${trunc128.toString('base64url')}`
}

/**
 * HSM / Vault Transit Ed25519 Signer.
 * Uses HashiCorp Vault Transit when VAULT_ADDR is configured, or in-process Ed25519 keys in dev/test.
 */
export class HsmSigner {
  constructor(options = {}) {
    this.vaultAddr = options.vaultAddr || process.env.VAULT_ADDR || ''
    this.vaultToken = options.vaultToken || process.env.VAULT_TOKEN || ''
    this.vaultKeyName =
      options.vaultKeyName || process.env.VAULT_TRANSIT_KEY || 'nutriscore-ed25519'
    this.kid = options.kid || process.env.SIGNING_KID || 'ks-2026-12'
    this.zone = options.zone || 'zone2_exchange'
    this.keys = new Map()
    this.rotatedAt = options.rotatedAt || new Date().toISOString()

    if (options.privateKeyPem && options.publicKeyJwk) {
      this.keys.set(this.kid, {
        kid: this.kid,
        alg: 'EdDSA',
        privateKey: createPrivateKey(options.privateKeyPem),
        publicJwk: { ...options.publicKeyJwk, kid: this.kid, alg: 'EdDSA', use: 'sig' },
        status: 'active',
        created_at: this.rotatedAt,
        rotate_after: new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
      })
    } else if (!this.vaultAddr) {
      const isProd = process.env.NODE_ENV === 'production'
      const allowDevCrypto =
        process.env.ALLOW_STAGE_A_CRYPTO === 'true' ||
        process.env.ALLOW_STAGE_A_CRYPTO_IN_PROD === 'true' ||
        !isProd
      if (!allowDevCrypto) {
        throw new Error('HSM_REQUIRED: Production environment requires VAULT_ADDR or PKCS#11 HSM')
      }
      this.generateAndRegisterKey(this.kid)
    }

    this.masterRetailKey =
      options.masterRetailKey ||
      (process.env.K_MASTER_RETAIL
        ? Buffer.from(process.env.K_MASTER_RETAIL, 'hex')
        : createHash('sha256').update(`dev-retail-master:${this.kid}`).digest())

    this.masterPayerKey =
      options.masterPayerKey ||
      (process.env.K_MASTER_PAYER
        ? Buffer.from(process.env.K_MASTER_PAYER, 'hex')
        : createHash('sha256').update(`dev-payer-master:${this.kid}`).digest())

    if (Buffer.compare(Buffer.from(this.masterRetailKey), Buffer.from(this.masterPayerKey)) === 0) {
      throw new Error(
        'KEY_PARTITION_COLLISION: K_MASTER_RETAIL and K_MASTER_PAYER must be separate',
      )
    }
  }

  generateAndRegisterKey(kid) {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const publicJwk = {
      ...publicKey.export({ format: 'jwk' }),
      kid,
      alg: 'EdDSA',
      use: 'sig',
    }
    this.keys.set(kid, {
      kid,
      alg: 'EdDSA',
      privateKey,
      publicKey,
      publicJwk,
      status: 'active',
      created_at: new Date().toISOString(),
      rotate_after: new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
    })
    return publicJwk
  }

  rotateKey(newKid) {
    const prev = this.keys.get(this.kid)
    if (prev) prev.status = 'retiring'
    this.kid = newKid
    return this.generateAndRegisterKey(newKid)
  }

  /**
   * 2-of-3 Quorum-gated rotation across distinct custodian seats (RB-09, P-11).
   */
  rotatePartitionedKey(partition, newKid, approvals = []) {
    if (!['K_ret', 'K_pay'].includes(partition)) {
      throw new Error(`INVALID_KEY_PARTITION: ${partition}`)
    }
    const seats = new Set()
    const custodians = new Set()
    for (const a of approvals) {
      if (a?.seat && a?.custodian_id) {
        seats.add(a.seat)
        custodians.add(a.custodian_id)
      }
    }
    if (seats.size < 2 || custodians.size < 2) {
      const err = new Error(
        'QUORUM_NOT_MET: 2 distinct custodians across 2 distinct seats required',
      )
      err.code = 'QUORUM_NOT_MET'
      err.statusCode = 403
      throw err
    }
    const rotated = this.rotateKey(newKid)
    if (partition === 'K_ret') {
      this.masterRetailKey = createHash('sha256')
        .update(Buffer.concat([Buffer.from(this.masterRetailKey), Buffer.from(`:${newKid}`)]))
        .digest()
    } else {
      this.masterPayerKey = createHash('sha256')
        .update(Buffer.concat([Buffer.from(this.masterPayerKey), Buffer.from(`:${newKid}`)]))
        .digest()
    }
    return { partition, kid: newKid, jwk: rotated }
  }

  async signBytes(data) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')
    if (this.vaultAddr && this.vaultToken) {
      const res = await fetch(
        `${this.vaultAddr.replace(/\/+$/, '')}/v1/transit/sign/${this.vaultKeyName}`,
        {
          method: 'POST',
          headers: {
            'X-Vault-Token': this.vaultToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ input: buf.toString('base64') }),
        },
      )
      if (!res.ok) {
        throw new Error(`Vault Transit sign failed: HTTP ${res.status}`)
      }
      const json = await res.json()
      const parts = String(json?.data?.signature || '').split(':')
      const rawSig = Buffer.from(parts[parts.length - 1] || '', 'base64')
      return rawSig.toString('base64url')
    }

    const entry = this.keys.get(this.kid)
    if (!entry) throw new Error(`Active signing key ${this.kid} not found`)
    return cryptoSign(null, buf, entry.privateKey).toString('base64url')
  }

  verifyBytes(data, sigBase64Url, kid = this.kid) {
    const entry = this.keys.get(kid)
    if (!entry) return false
    const pubKey = entry.publicKey || createPublicKey({ key: entry.publicJwk, format: 'jwk' })
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')
    const sig = Buffer.from(sigBase64Url, 'base64url')
    return cryptoVerify(null, buf, pubKey, sig)
  }

  async signJwt(payload, typ = 'ns-profile+jwt') {
    const header = { alg: 'EdDSA', typ, kid: this.kid }
    const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url')
    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
    const signingInput = `${headerB64}.${payloadB64}`
    const sigB64 = await this.signBytes(signingInput)
    return `${signingInput}.${sigB64}`
  }

  async getSignedKeyManifest() {
    const manifestBody = {
      schema: 'nutriscore.key_manifest/1.0',
      zone: this.zone,
      active_kid: this.kid,
      rotation_days: 90,
      issued_at: new Date().toISOString(),
      keys: Array.from(this.keys.values()).map((k) => ({
        kid: k.kid,
        alg: k.alg,
        status: k.status,
        rotate_after: k.rotate_after,
        jwk: k.publicJwk,
      })),
    }
    const sig = await this.signBytes(JSON.stringify(manifestBody))
    return { manifest: manifestBody, signature: sig, kid: this.kid }
  }
}
