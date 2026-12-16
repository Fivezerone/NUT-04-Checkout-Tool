/* global NutriSecureTokenStore, NutriScoreDB */
;(() => {
  const bytes = (s) => new TextEncoder().encode(s)
  const encode = (input) => btoa(String.fromCharCode(...new Uint8Array(input)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const decode = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
  const part = obj => encode(bytes(JSON.stringify(obj)))
  const parse = s => JSON.parse(new TextDecoder().decode(decode(s)))
  const sign = async message => {
    const { privateKey } = await NutriSecureTokenStore.deviceKeys()
    return encode(await crypto.subtle.sign('Ed25519', privateKey, bytes(message)))
  }
  async function identity() {
    const { publicKey } = await NutriSecureTokenStore.deviceKeys()
    const { crv, kty, x } = await crypto.subtle.exportKey('jwk', publicKey)
    const jwk = { crv, kty, x }
    return { jwk, thumb: encode(await crypto.subtle.digest('SHA-256', bytes(JSON.stringify(jwk)))) }
  }
  async function verify(token, store) {
    const parts = token.split('.')
    if (parts.length !== 3 || token.length > 4096) throw new Error('INVALID_TOKEN')
    const [head, body, signature] = parts
    const header = parse(head)
    const pin = self.NUTRI_CONFIG.DPT_PUBLIC_KEY
    if (!pin || header.alg !== 'EdDSA' || header.typ !== 'ns-profile+jwt' || header.kid !== pin.kid)
      throw new Error('UNKNOWN_KEY')
    const key = await crypto.subtle.importKey('jwk', pin, 'Ed25519', false, ['verify'])
    if (!await crypto.subtle.verify('Ed25519', key, decode(signature), bytes(head + '.' + body)))
      throw new Error('SIGNATURE')
    const claims = parse(body)
    const now = Math.floor(Date.now() / 1000)
    const { thumb, jwk } = await identity()
    if (claims.schema !== 'Dietary_Profile_Token/2' || claims.iss !== self.NUTRI_CONFIG.DPT_ISSUER ||
        claims.aud !== 'ext:' + store || claims.cnf?.jkt !== thumb ||
        ![claims.iat, claims.exp, claims.nbf, claims.lease_until].every(Number.isSafeInteger) ||
        claims.iat > now || claims.nbf > now || claims.exp <= now || claims.exp - claims.iat > 900 ||
        claims.lease_until > claims.exp || claims.lease_until <= now || claims.lease_until > claims.iat + 300 ||
        Object.entries(claims.bounds).some(([k,v]) => !/^(sodium_mg|sugars_g|sat_fat_g|potassium_mg)_per_100g_max$/.test(k) ||
          !Number.isFinite(v) || v < 0)) throw new Error('INVALID_LEASE')
    return { ...claims, public_x: jwk.x }
  }
  async function current(retailer) {
    try {
      const { ns_device_leases: lease } = await chrome.storage.session.get('ns_device_leases')
      if (!lease || (retailer && retailer.toLowerCase() !== lease.store)) return null
      const value = await verify(lease.token, lease.store)
      const consent = await chrome.storage.local.get('telemetry_consent_c2_active')
      if (consent.telemetry_consent_c2_active !== true) value.c2 = null
      return value
    } catch {
      return null
    }
  }
  async function pair({ store, code, care, upload }) {
    if (!['naivas','carrefour','quickmart'].includes(store) || !code || !care ||
        !self.NUTRI_CONFIG.DPT_PUBLIC_KEY) throw new Error('PAIRING_UNAVAILABLE')
    const endpoint = new URL('/bff/edge/profile-token', self.NUTRI_CONFIG.API_URL)
    if (endpoint.protocol !== 'https:') throw new Error('HTTPS_REQUIRED')
    const { jwk } = await identity()
    const header = part({ alg: 'EdDSA', typ: 'dpop+jwt', jwk })
    const payload = part({ htu: endpoint.href, htm: 'POST', iat: Math.floor(Date.now()/1000), jti: crypto.randomUUID() })
    const proof = header + '.' + payload
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', DPoP: proof + '.' + await sign(proof) },
      body: JSON.stringify({ link_code: code, retailer_id: store, c1_consent_ref: care, c2_consent_ref: upload || null }),
    })
    if (!response.ok) throw new Error('PAIRING_DENIED')
    const { token, revoked_jtis } = await response.json()
    const claims = await verify(token, store)
    if (!Array.isArray(revoked_jtis) || revoked_jtis.includes(claims.jti) ||
        claims.c2 !== (upload || null)) throw new Error('REVOKED')
    const old = await current()
    if (!old || old.sub !== claims.sub || old.c2 !== claims.c2) await NutriScoreDB.purgeTelemetryQueue()
    await chrome.storage.local.set({ telemetry_consent_c2_active: Boolean(claims.c2) })
    await chrome.storage.session.set({ ns_device_leases: { store, token } })
  }
  async function expire() {
    const { ns_device_leases: lease } = await chrome.storage.session.get('ns_device_leases')
    if (!lease || await current()) return
    await chrome.storage.session.remove(['ns_device_leases', 'current_basket', 'basket_grade'])
    await chrome.storage.local.set({ telemetry_consent_c2_active: false })
    await NutriScoreDB.purgeTelemetryQueue()
  }
  async function disconnect() {
    await chrome.storage.session.remove(['ns_device_leases', 'current_basket', 'basket_grade'])
    await chrome.storage.local.set({ telemetry_consent_c2_active: false })
    await NutriScoreDB.purgeTelemetryQueue()
    await NutriSecureTokenStore.wipeTokenAndKeys()
  }
  self.NutriDevice = Object.freeze({ pair, current, expire, disconnect, sign,
    activeBounds: async retailer => (await current(retailer))?.bounds ?? null })
})()
