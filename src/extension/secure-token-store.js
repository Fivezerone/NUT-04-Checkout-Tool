/**
 * @license SPDX-License-Identifier: Apache-2.0
 * src/extension/secure-token-store.js
 *
 * Non-extractable WebCrypto AES-GCM storage for Dietary_Profile_Token (Spec §1.2, §5.1)
 * + Per-install ECDSA P-256 signing key for telemetry tamper/replay detection (Spec §2.3)
 * + Immediate zeroing / wipe on consent revocation or token expiry.
 */
;(function (root) {
  'use strict'

  const IDB_NAME = 'nutriscore-secure-keystore'
  const IDB_STORE = 'keys'
  const WRAP_KEY_ID = 'dpt-aes-gcm-v1'
  const INSTALL_SIG_KEY_ID = 'install-ecdsa-v1'
  const TOKEN_CIPHER_KEY = 'nutri_encrypted_dpt_v1'

  function openKeyDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'))
        return
      }
      const req = indexedDB.open(IDB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error || new Error('Failed to open secure key DB'))
    })
  }

  async function idbGet(key) {
    const db = await openKeyDb()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).get(key)
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => reject(req.error)
    })
  }

  async function idbPut(key, val) {
    const db = await openKeyDb()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      const req = tx.objectStore(IDB_STORE).put(val, key)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  }

  async function idbDelete(key) {
    const db = await openKeyDb()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      const req = tx.objectStore(IDB_STORE).delete(key)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  }

  function toBase64Url(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    let bin = ''
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i])
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }

  function fromBase64Url(str) {
    const norm = str.replace(/-/g, '+').replace(/_/g, '/')
    const pad = norm.padEnd(norm.length + ((4 - (norm.length % 4)) % 4), '=')
    const bin = atob(pad)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }

  async function getOrCreateAesGcmKey() {
    let key = await idbGet(WRAP_KEY_ID)
    if (key) return key
    key = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable
      ['encrypt', 'decrypt'],
    )
    await idbPut(WRAP_KEY_ID, key)
    return key
  }

  async function getOrCreateInstallSigningPair() {
    let pair = await idbGet(INSTALL_SIG_KEY_ID)
    if (pair?.privateKey && pair?.publicKey) return pair
    pair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false, // privateKey is non-extractable
      ['sign', 'verify'],
    )
    await idbPut(INSTALL_SIG_KEY_ID, pair)
    return pair
  }

  async function saveEncryptedToken(tokenStr) {
    const key = await getOrCreateAesGcmKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encoded = new TextEncoder().encode(String(tokenStr))
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded)
    const record = {
      alg: 'AES-256-GCM',
      iv: toBase64Url(iv),
      ct: toBase64Url(cipherBuf),
      stored_at: Date.now(),
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [TOKEN_CIPHER_KEY]: record })
    } else {
      await idbPut(TOKEN_CIPHER_KEY, record)
    }
    return record
  }

  async function loadEncryptedToken() {
    let record = null
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const got = await chrome.storage.local.get(TOKEN_CIPHER_KEY)
      record = got?.[TOKEN_CIPHER_KEY] || null
    } else {
      record = await idbGet(TOKEN_CIPHER_KEY)
    }
    if (!record?.iv || !record?.ct) return null
    const key = await idbGet(WRAP_KEY_ID)
    if (!key) return null
    const iv = fromBase64Url(record.iv)
    const ct = fromBase64Url(record.ct)
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
    return new TextDecoder().decode(plainBuf)
  }

  async function wipeTokenAndKeys() {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.remove([TOKEN_CIPHER_KEY, 'active_dpt_bounds', 'nutri_entitlement'])
    }
    await idbDelete(TOKEN_CIPHER_KEY).catch(() => {})
    await idbDelete(WRAP_KEY_ID).catch(() => {})
    await idbDelete('device-ed25519-v2')
    await idbDelete(INSTALL_SIG_KEY_ID)
  }

  async function signTelemetryPayload(canonicalBytes) {
    const pair = await getOrCreateInstallSigningPair()
    const buf =
      typeof canonicalBytes === 'string'
        ? new TextEncoder().encode(canonicalBytes)
        : canonicalBytes
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, buf)
    return toBase64Url(sig)
  }

  async function deviceKeys() {
    return navigator.locks.request('ns-device-key', async () => {
      const saved = await idbGet('device-ed25519-v2')
      if (saved) return saved
      const keys = await crypto.subtle.generateKey('Ed25519', false, ['sign','verify'])
      await idbPut('device-ed25519-v2', keys)
      return keys
    })
  }

  const api = {
    deviceKeys,
    TOKEN_CIPHER_KEY,
    saveEncryptedToken,
    loadEncryptedToken,
    wipeTokenAndKeys,
    signTelemetryPayload,
  }

  root.NutriSecureTokenStore = api
  if (typeof module !== 'undefined' && module.exports) module.exports = api
})(typeof self !== 'undefined' ? self : globalThis)
