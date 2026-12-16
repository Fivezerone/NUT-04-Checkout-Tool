#!/usr/bin/env node
/**
 * scripts/build-ext-dev.mjs
 *
 * Generates an untracked local-dev unpacked Chrome extension at `dist-dev/extension`
 * pointed at `https://localhost:8443` with a deterministic SPKI public "key" so Chrome
 * assigns the stable extension ID `adjcbphipfbnodpecceefndijfldgmkm` matching `K7` in
 * `infra/keycloak-realm.json` and Caddy CORS.
 *
 * Production `dist/extension` and signed `compliance/manifest-permissions.lock.json`
 * remain completely untouched and clean of localhost endpoints.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEV_API_URL = 'https://localhost:8443/api'
const DEV_OIDC_ISSUER = 'https://localhost:8443/auth/realms/nutriscore'
const DEV_CLIENT_ID = 'nutriscore-extension'

// Deterministic SPKI RSA-2048 PUBLIC key (zero private key material) -> ID adjcbphipfbnodpecceefndijfldgmkm
const DEV_MANIFEST_PUBLIC_KEY_B64 =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvK77NQ8Scw7F/vh2/aJdDbZYRjniDR1qbEGKC/RXyKeewjLNMte2NWOQl1LLf/bLSHftDn+6MOUp9Y81p1geWO1u7X2jbl0hffL4wKU1st8kK5pQjzG7stfpxy1dsFzDsKyEpyrzGnvZp6tbPgcA53kjIw1eO+tMYvu79Xwoay3g+rbPihkiPKP+oUmUZ5sluo/siKpJ0vrSBZsiRLCUjnQislf87AU7sVidsSuLIwGbqLSLknL1f3SpG2n0Xz+zZz9gXJVK5sdoBK/YmEkXk7wdMRgsMcVE1FiyluqHuglaldxgjKMQtsX4rA6DUlFZhhvbgAX79dvxkcbw6MqHSQIDAQAB'

function computeExtensionId(spkiB64) {
  const der = Buffer.from(spkiB64, 'base64')
  const hex = createHash('sha256').update(der).digest('hex').slice(0, 32)
  return hex
    .split('')
    .map((ch) => String.fromCharCode(97 + parseInt(ch, 16)))
    .join('')
}

const outRoot = resolve(ROOT, 'dist-dev')
const extDevDir = resolve(outRoot, 'extension')
const uiExtDevDir = resolve(outRoot, 'ui-extension')

rmSync(extDevDir, { recursive: true, force: true })
rmSync(uiExtDevDir, { recursive: true, force: true })
mkdirSync(extDevDir, { recursive: true })

// 1. Build UI extension pages with local dev gateway URLs into isolated outDir
execFileSync(
  'npx',
  [
    'vite',
    'build',
    '--config',
    'vite.extension.config.ts',
    '--outDir',
    '../../dist-dev/ui-extension',
  ],
  {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_API_URL: DEV_API_URL,
      VITE_OIDC_ISSUER: DEV_OIDC_ISSUER,
      VITE_OIDC_CLIENT_ID: DEV_CLIENT_ID,
      CLINICAL_RETENTION_YEARS: '20',
    },
  },
)

// 2. Copy base src/extension files (excluding raw .xlsx)
cpSync(resolve(ROOT, 'src/extension'), extDevDir, {
  recursive: true,
  filter: (src) => !src.endsWith('.xlsx') && !src.includes('data\\') && !src.includes('data/'),
})

mkdirSync(resolve(extDevDir, 'data'), { recursive: true })
for (const file of ['quickmart_products.json', 'naivas_products.json', 'carrefour_products.json']) {
  const srcFile = resolve(ROOT, 'src/extension/data', file)
  if (existsSync(srcFile)) {
    cpSync(srcFile, resolve(extDevDir, 'data', file))
  }
}

// 3. Patch background config.js for localhost:8443 dev stack
const cfgPath = resolve(extDevDir, 'config.js')
if (existsSync(cfgPath)) {
  let cfg = readFileSync(cfgPath, 'utf8')
  cfg = cfg.replace('__VITE_API_URL__', DEV_API_URL)
  cfg = cfg.replace('__VITE_OIDC_ISSUER__', DEV_OIDC_ISSUER)
  writeFileSync(cfgPath, cfg, 'utf8')
}

// 4. Patch manifest.json ONLY inside dist-dev/extension with dev key & gateway host
const manifestPath = resolve(extDevDir, 'manifest.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
manifest.key = DEV_MANIFEST_PUBLIC_KEY_B64
manifest.name = `${manifest.name} [DEV]`
if (!manifest.host_permissions.includes('https://localhost:8443/*')) {
  manifest.host_permissions.push('https://localhost:8443/*')
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')

// 5. Copy compiled dev UI pages into dist-dev/extension
cpSync(uiExtDevDir, extDevDir, { recursive: true })
rmSync(uiExtDevDir, { recursive: true, force: true })

const devId = computeExtensionId(DEV_MANIFEST_PUBLIC_KEY_B64)
console.log(
  `[build-ext-dev] Ready at dist-dev/extension (Extension ID: ${devId}, API: ${DEV_API_URL})`,
)
