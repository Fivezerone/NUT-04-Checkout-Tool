/**
 * src/extension/adapters/selector-sync.js
 * Signed Selector Manifest Verifier & Safe Remote Data Loader (Spec §1.3, P4, MV3 Rules).
 *
 * Guarantees:
 * - Zero remote executable code (pure JSON selectors & attributes only).
 * - Ed25519 signature verification over canonical selector manifest payload.
 * - Rejects dangerous patterns (`javascript:`, `<script`, `eval(`, >200-char ReDoS regexes).
 */

const DANGEROUS_REGEX = /\([^)]*(\+|\*|\{[0-9]+,?[0-9]*\})[^)]*\)(\+|\*|\{[0-9]+,?[0-9]*\})/
const SCRIPT_TOKEN_RE = /(javascript:|<script|\beval\s*\(|new\s+Function\b)/i

function decodeBase64UrlToBytes(b64u) {
  const norm = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/')
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4))
  const bin = atob(norm + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function validateDeclarativeSelectorSpec(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { valid: false, reason: 'Spec must be an object' }
  }
  const serialized = JSON.stringify(spec)
  if (serialized.length > 16384 ||
      /"(__proto__|prototype|constructor|on[a-z]+|script|eval|html|url)"\s*:/i.test(serialized) ||
      /:has\(|:visited|:host|@import|url\s*\(/i.test(serialized) || SCRIPT_TOKEN_RE.test(serialized)) {
    return { valid: false, reason: 'Executable or script token forbidden in selector manifest' }
  }
  if (Array.isArray(spec.id)) {
    for (const rule of spec.id) {
      if (rule?.hrefRegex) {
        if (String(rule.hrefRegex).length > 200 || DANGEROUS_REGEX.test(String(rule.hrefRegex))) {
          return { valid: false, reason: 'Unsafe or oversized hrefRegex rejected' }
        }
      }
    }
  }
  return { valid: true }
}

/**
 * Verifies a signed selector manifest bundle (`{ manifest, signature, kid }`)
 * using Ed25519 JWK public key before storing selectors locally.
 */
export async function verifySelectorManifest(signedBundle, jwk) {
  if (!signedBundle || !signedBundle.manifest || !signedBundle.signature || !jwk) {
    return { valid: false, code: 'MISSING_MANIFEST_OR_KEY' }
  }
  if (!jwk.kid || jwk.kid !== signedBundle.kid || jwk.crv !== 'Ed25519' ||
      !(Date.parse(signedBundle.manifest.expires_at) > Date.now())) {
    return { valid: false, code: 'UNTRUSTED_OR_EXPIRED' }
  }
  const check = validateDeclarativeSelectorSpec(signedBundle.manifest)
  if (!check.valid) {
    return { valid: false, code: 'UNSAFE_SELECTOR_MANIFEST', reason: check.reason }
  }

  try {
    const key = await globalThis.crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'Ed25519' },
      false,
      ['verify'],
    )
    const msg = new TextEncoder().encode(JSON.stringify(signedBundle.manifest))
    const sig = decodeBase64UrlToBytes(signedBundle.signature)
    const ok = await globalThis.crypto.subtle.verify({ name: 'Ed25519' }, key, sig, msg)
    if (!ok) return { valid: false, code: 'INVALID_MANIFEST_SIGNATURE' }
    return { valid: true, manifest: signedBundle.manifest }
  } catch (err) {
    return { valid: false, code: 'VERIFICATION_ERROR', reason: err?.message || String(err) }
  }
}
