import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

const rawRegistry = JSON.parse(
  readFileSync(resolve(ROOT, 'src/shared/retailer-registry.json'), 'utf8'),
)

export const RETAILER_REGISTRY = Object.freeze(rawRegistry.retailers.map((r) => Object.freeze(r)))
export const REQUIRED_RETAILERS = Object.freeze(
  RETAILER_REGISTRY.filter((r) => r.requiredBenchmark).map((r) => r.id),
)
export const RETAILER_BY_ID = Object.freeze(
  Object.fromEntries(RETAILER_REGISTRY.map((r) => [r.id, r])),
)

export function getRetailerEntry(id) {
  const key = String(id || '').toLowerCase()
  const entry = RETAILER_BY_ID[key]
  if (!entry) {
    const err = new Error(`UNKNOWN_CATALOGUE: ${id}`)
    err.code = 'UNKNOWN_CATALOGUE'
    throw err
  }
  return entry
}

export function verifyRegistryParity(rootDir = ROOT) {
  const manifestPath = resolve(rootDir, 'src/extension/manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const hostPermissions = new Set(manifest.host_permissions || [])
  const contentScriptMatches = new Set(
    (manifest.content_scripts || []).flatMap((cs) => cs.matches || []),
  )
  const catalogSyncSrc = readFileSync(resolve(rootDir, 'src/extension/catalog-sync.js'), 'utf8')

  const errors = []
  for (const entry of RETAILER_REGISTRY) {
    const specPath = resolve(rootDir, entry.adapterSpecPath)
    if (!existsSync(specPath)) {
      errors.push(`Missing adapter spec for ${entry.id}: ${entry.adapterSpecPath}`)
    } else {
      const spec = JSON.parse(readFileSync(specPath, 'utf8'))
      if (String(spec.retailer || '').toUpperCase() !== entry.code) {
        errors.push(
          `Adapter spec retailer mismatch for ${entry.id}: ${spec.retailer} !== ${entry.code}`,
        )
      }
    }

    for (const pattern of entry.manifestHostPatterns) {
      if (!hostPermissions.has(pattern)) {
        errors.push(`Manifest host_permissions missing ${pattern} for ${entry.id}`)
      }
      if (!contentScriptMatches.has(pattern)) {
        errors.push(`Manifest content_scripts.matches missing ${pattern} for ${entry.id}`)
      }
    }

    if (!catalogSyncSrc.includes(`"${entry.idbStore}"`)) {
      errors.push(`catalog-sync.js missing IDB store ${entry.idbStore} for ${entry.id}`)
    }
  }

  return {
    passed: errors.length === 0,
    retailers: RETAILER_REGISTRY.map((r) => r.id),
    errors,
  }
}
