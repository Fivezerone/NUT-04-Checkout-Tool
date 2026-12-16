import { createPublicKey, verify } from 'node:crypto'

export function verifiedDocument(envelope, pem, schema, now = Date.now()) {
  const { document, signature } = envelope
  if (
    typeof document !== 'string' ||
    typeof signature !== 'string' ||
    !/^[\w-]{86}$/.test(signature)
  )
    throw new Error('INVALID_ENVELOPE')
  const key = createPublicKey(pem)
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, Buffer.from(document), key, Buffer.from(signature, 'base64url'))
  ) {
    throw new Error('INVALID_SIGNATURE')
  }
  const value = JSON.parse(document)
  if (
    value.schema !== schema ||
    !(Date.parse(value.issued_at) <= now) ||
    !(Date.parse(value.expires_at) > now)
  )
    throw new Error('INVALID_DOCUMENT')
  return value
}
