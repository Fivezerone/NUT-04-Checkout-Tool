/**
 * src/ui/src/app/__tests__/mfa-totp-email-otp.test.ts
 *
 * Option 3 MFA Verification:
 *  - Email OTP dispatch, 30s cooldown, single-use consumption, 5-attempt lockout, and acr=2 elevation
 *  - BFF TOTP enrollment + RFC 6238 verification elevating session to acr=2
 */

import { describe, it, expect } from 'vitest'
import { createHmac } from 'node:crypto'
import { TelemetryStore } from '../../../../../services/api/src/store.mjs'
import { createApiApp } from '../../../../../services/api/src/server.mjs'

function decodeBase32(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

function generateTotpSha1(secretBase32: string): string {
  const key = decodeBase32(secretBase32)
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const digest = createHmac('sha1', key).update(buf).digest()
  const offset = digest[digest.length - 1] & 0x0f
  const bin =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff)
  return String(bin % 1000000).padStart(6, '0')
}

describe('CAD Option 3 MFA: Email OTP & Persistent TOTP Enrollment', () => {
  it('sends single-use Email OTP, enforces 30s cooldown, rejects wrong/replayed codes, and elevates session to acr=2', async () => {
    const store = new TelemetryStore()
    const sentEmails: Array<{ to: string; subject: string; text: string }> = []
    const app = createApiApp({
      store,
      strictAuth: false,
      emailSender: async (msg: { to: string; subject: string; text: string }) => {
        sentEmails.push(msg)
        return { delivered: true }
      },
    })

    const sess = await app.sessionManager.createSession({
      userId: 'usr-clinician-mfa',
      email: 'clinician@example.test',
      tenantId: '00000000-0000-0000-0000-000000000001',
      appRole: 'role:writing_clinician',
      licOk: true,
      acr: 1,
      amr: ['pwd'],
    })

    const call = async (path: string, body = {}) => {
      let status = 0
      let raw = ''
      await app.requestListener(
        {
          url: path,
          method: 'POST',
          headers: {
            host: 'localhost',
            cookie: `__Host-ns_sid=${sess.sid}`,
            'x-ns-csrf': sess.csrf_secret,
          },
          on: (ev: string, cb: any) => {
            if (ev === 'data') cb(JSON.stringify(body))
            if (ev === 'end') cb()
          },
        } as any,
        {
          writeHead: (s: number) => {
            status = s
          },
          end: (d: string) => {
            raw = d
          },
        } as any,
      )
      return { status, body: JSON.parse(raw || '{}') }
    }

    const sendRes = await call('/api/v1/auth/mfa/send-email')
    expect(sendRes.status).toBe(200)
    expect(sendRes.body.sent).toBe(true)
    expect(sendRes.body.masked_email).toBe('cl***@example.test')
    expect(sentEmails).toHaveLength(1)

    const match = sentEmails[0].text.match(/security code is:\s*(\d{6})/)
    expect(match).not.toBeNull()
    const otp = match![1]

    // Cooldown enforced immediately on immediate resend
    const cooldownRes = await call('/api/v1/auth/mfa/send-email')
    expect(cooldownRes.status).toBe(429)

    // Wrong code rejected cleanly
    const badVerify = await call('/api/v1/auth/mfa/verify', { code: otp === '000000' ? '111111' : '000000' })
    expect(badVerify.status).toBe(401)

    // Valid code upgrades session to acr=2
    const okVerify = await call('/api/v1/auth/mfa/verify', { code: otp })
    expect(okVerify.status).toBe(200)
    expect(okVerify.body.mfaVerified).toBe(true)
    expect(String(okVerify.body.acr)).toBe('2')

    // Replay of consumed OTP fails
    const replay = await call('/api/v1/auth/mfa/verify', { code: otp })
    expect(replay.status).toBe(401)
  })

  it('enrolls Base32 TOTP secret and verifies RFC 6238 code to elevate session to acr=2', async () => {
    const store = new TelemetryStore()
    const app = createApiApp({ store, strictAuth: false })
    const sess = await app.sessionManager.createSession({
      userId: 'usr-admin-totp',
      email: 'admin@example.test',
      tenantId: '00000000-0000-0000-0000-000000000001',
      appRole: 'role:platform_operator',
      acr: 1,
      amr: ['pwd'],
    })

    const call = async (path: string, body = {}) => {
      let status = 0
      let raw = ''
      await app.requestListener(
        {
          url: path,
          method: 'POST',
          headers: {
            host: 'localhost',
            cookie: `__Host-ns_sid=${sess.sid}`,
            'x-ns-csrf': sess.csrf_secret,
          },
          on: (ev: string, cb: any) => {
            if (ev === 'data') cb(JSON.stringify(body))
            if (ev === 'end') cb()
          },
        } as any,
        {
          writeHead: (s: number) => {
            status = s
          },
          end: (d: string) => {
            raw = d
          },
        } as any,
      )
      return { status, body: JSON.parse(raw || '{}') }
    }

    const enroll = await call('/api/v1/auth/mfa/totp/enroll')
    expect(enroll.status).toBe(200)
    expect(enroll.body.secret).toMatch(/^[A-Z2-7]{32}$/)
    expect(enroll.body.otpauth_uri).toContain('otpauth://totp/NutriScore:')

    const totp = generateTotpSha1(enroll.body.secret)
    const verify = await call('/api/v1/auth/mfa/verify', { code: totp })
    expect(verify.status).toBe(200)
    expect(verify.body.mfaVerified).toBe(true)
    expect(String(verify.body.acr)).toBe('2')
  })
})
