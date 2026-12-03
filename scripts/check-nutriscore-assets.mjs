#!/usr/bin/env node
/**
 * scripts/check-nutriscore-assets.mjs
 *
 * Enforces Decision §5.7 #3 & F-09 / EXT-03:
 * - Always validates the SVG asset pack (A..E) exists, uses unaltered grade structure,
 *   and contains no altered Grade E (#d1320a) hex values.
 * - With `--release`, fails closed if manifest.registrationStatus !== 'registered'
 *   so an unregistered placeholder pack can never ship to Chrome Web Store / production.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const ASSETS_DIR = resolve(ROOT, 'src/shared/assets/nutriscore')
const MANIFEST_PATH = resolve(ASSETS_DIR, 'manifest.json')
const isRelease = process.argv.includes('--release')

const errors = []

if (!existsSync(MANIFEST_PATH)) {
  errors.push('Missing src/shared/assets/nutriscore/manifest.json')
} else {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
  if (isRelease && manifest.registrationStatus !== 'registered') {
    errors.push(
      `Release gate blocked (§5.7 #3): Nutri-Score SVG pack registrationStatus="${manifest.registrationStatus}". Replace with registered Santé publique France SVGs and set registrationStatus="registered".`,
    )
  }

  for (const grade of ['A', 'B', 'C', 'D', 'E']) {
    const fileName = manifest.grades?.[grade]
    if (!fileName) {
      errors.push(`Manifest missing SVG entry for grade ${grade}`)
      continue
    }
    const svgPath = resolve(ASSETS_DIR, fileName)
    if (!existsSync(svgPath)) {
      errors.push(`Missing Nutri-Score SVG file: src/shared/assets/nutriscore/${fileName}`)
      continue
    }
    const svgText = readFileSync(svgPath, 'utf8')
    if (!svgText.includes('<svg') || !svgText.includes(`>${grade}</text>`)) {
      errors.push(`Invalid Nutri-Score SVG structure in ${fileName}`)
    }
    if (svgText.toLowerCase().includes('#d1320a')) {
      errors.push(`Altered Grade E hex (#d1320a) detected in ${fileName}; must use charter #e63e11`)
    }
  }
}

if (errors.length > 0) {
  console.error('[check:nutriscore-assets] FAIL:')
  for (const err of errors) console.error(`  - ${err}`)
  process.exit(1)
}

console.log(
  `[check:nutriscore-assets] PASS: SVG pack valid (${isRelease ? 'registered official' : 'pipeline validated'}).`,
)
