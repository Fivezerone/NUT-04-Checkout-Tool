#!/usr/bin/env node
/**
 * scripts/build-cad-dist.mjs
 *
 * Prepares the separate CAD static hosting bundle in `dist-ui/cad`:
 * - Moves `cad.html` -> `index.html` cleanly so no stale entry remains.
 * - Verifies all script/stylesheet asset references in `index.html` exist on disk.
 * - Verifies zero CAD bundles exist inside extension outputs.
 */

import { existsSync, mkdirSync, readFileSync, copyFileSync, readdirSync, rmSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')
const cadDistDir = resolve(root, 'dist-ui/cad')
const extUiDir = resolve(root, 'dist-ui/extension')
const extDir = resolve(root, 'dist/extension')

mkdirSync(cadDistDir, { recursive: true })

// 1. Move dist-ui/cad/cad.html -> dist-ui/cad/index.html so assets never go out of sync
const cadHtml = resolve(cadDistDir, 'cad.html')
const cadIndex = resolve(cadDistDir, 'index.html')

if (existsSync(cadHtml)) {
  copyFileSync(cadHtml, cadIndex)
  rmSync(cadHtml, { force: true })
  console.log('[build-cad-dist] Prepared dist-ui/cad/index.html from cad.html')
} else if (!existsSync(cadIndex)) {
  throw new Error(
    '[build-cad-dist] Missing dist-ui/cad/cad.html or index.html. Run build:ui first.',
  )
}

// 2. Assert every asset referenced in index.html actually exists in dist-ui/cad
const indexContent = readFileSync(cadIndex, 'utf8')
for (const match of indexContent.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))["']/g)) {
  const rel = match[1].replace(/^\/+/, '')
  if (!existsSync(resolve(cadDistDir, rel))) {
    throw new Error(
      `[build-cad-dist] Broken asset reference in dist-ui/cad/index.html: ${match[1]}`,
    )
  }
}

// 3. Verify zero CAD pages or chunks exist in extension outputs
for (const targetExtDir of [extUiDir, extDir]) {
  const accCadHtml = resolve(targetExtDir, 'cad.html')
  if (existsSync(accCadHtml)) {
    rmSync(accCadHtml, { force: true })
  }
  const assetsDir = resolve(targetExtDir, 'assets')
  if (existsSync(assetsDir)) {
    const leaked = readdirSync(assetsDir).filter((file) => /^cad[-.]/i.test(file))
    if (leaked.length > 0) {
      throw new Error(
        `[build-cad-dist] VIOLATION: CAD files leaked into ${targetExtDir}: ${leaked.join(', ')}`,
      )
    }
  }
}

console.log(
  '[build-cad-dist] Verification passed: dist-ui/cad integrity OK, zero CAD assets in extension.',
)
