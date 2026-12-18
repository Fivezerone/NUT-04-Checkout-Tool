import {
  cpSync,
  mkdirSync,
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs'

const extOutDir = 'dist/extension'
const uiExtOutDir = 'dist-ui/extension'

rmSync(extOutDir, { recursive: true, force: true })
mkdirSync(extOutDir, { recursive: true })

// 1. Copy extension source scripts, styles, icons, and manifest (excluding raw data/xlsx)
cpSync('src/extension', extOutDir, {
  recursive: true,
  filter: (src) => !src.endsWith('.xlsx') && !src.includes('data\\') && !src.includes('data/'),
})

// A missing or changed required input blocks packaging.
const { packageCatalogues, verifyPackagedCatalogFolder } = await import('./catalogue-v2.mjs')
await packageCatalogues(`${extOutDir}/data`)
verifyPackagedCatalogFolder(`${extOutDir}/data`)

// 3. Inject runtime configuration into background/extension config.js (never leak localhost in dist/)
const configPath = `${extOutDir}/config.js`
if (existsSync(configPath)) {
  let configContent = readFileSync(configPath, 'utf8')
  const rawApi = (process.env.VITE_API_URL || '').trim()
  const rawIssuer = (process.env.VITE_OIDC_ISSUER || '').trim()

  if (!rawApi || rawApi.includes('localhost') || rawApi.includes('127.0.0.1')) {
    throw new Error(
      '[build-ext] VITE_API_URL must be set to a non-local HTTPS URL for extension builds.',
    )
  }
  if (!rawIssuer || rawIssuer.includes('localhost') || rawIssuer.includes('127.0.0.1')) {
    throw new Error(
      '[build-ext] VITE_OIDC_ISSUER must be set to a non-local HTTPS URL for extension builds.',
    )
  }

  configContent = configContent.replace('__VITE_API_URL__', rawApi)
  configContent = configContent.replace('__VITE_OIDC_ISSUER__', rawIssuer)
  if (process.env.DPT_PUBLIC_JWK) {
    const { kty, crv, x, kid } = JSON.parse(process.env.DPT_PUBLIC_JWK)
    if (kty !== 'OKP' || crv !== 'Ed25519' || !/^[\w-]{43}$/.test(x) || !kid) {
      throw new Error('Invalid pinned DPT key')
    }
    configContent = configContent.replace(
      'DPT_PUBLIC_KEY: null',
      () => 'DPT_PUBLIC_KEY: ' + JSON.stringify({ kty, crv, x, kid }),
    )
  }
  writeFileSync(configPath, configContent, 'utf8')
}

// 4. Assemble compiled UI pages & assets from dist-ui/extension -> dist/extension (D-21, D-28)
if (!existsSync(uiExtOutDir)) {
  throw new Error('[build-ext] Missing dist-ui/extension. Run npm run build:ui first.')
}
if (existsSync(`${uiExtOutDir}/assets`)) {
  cpSync(`${uiExtOutDir}/assets`, `${extOutDir}/assets`, { recursive: true })
  const interLatinFile = readdirSync(`${uiExtOutDir}/assets`).find(
    (name) => name.startsWith('inter-latin-wght-normal-') && name.endsWith('.woff2'),
  )
  if (interLatinFile) {
    copyFileSync(
      `${uiExtOutDir}/assets/${interLatinFile}`,
      `${extOutDir}/assets/inter-variable.woff2`,
    )
  }
}
for (const extraFile of [
  'theme-init.js',
  'popup.html',
  'dashboard.html',
  'options.html',
  'sidepanel.html',
]) {
  if (existsSync(`${uiExtOutDir}/${extraFile}`)) {
    copyFileSync(`${uiExtOutDir}/${extraFile}`, `${extOutDir}/${extraFile}`)
  }
}

console.log('[build-ext] Assembled dist/extension from src/extension + dist-ui/extension.')
