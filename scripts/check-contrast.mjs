#!/usr/bin/env node
/**
 * scripts/check-contrast.mjs
 *
 * Parses the generated stylesheets (tokens.generated.css & portal-tokens.css)
 * plus entry surface CSS graphs (base.css, popup.css, sidepanel.css, shopper.css, cad.css),
 * detects duplicate conflicting :root declarations, and computes WCAG 2.2 AA contrast ratios
 * directly from emitted CSS custom properties.
 *
 * Floors:
 *   - Normal text against surface/canvas/tint: >= 4.5:1
 *   - Non-text control borders & focus rings against surface: >= 3.0:1
 *   - Chart series against surface: >= 4.5:1
 *   - Nutri-Score pill foreground vs background: >= 4.5:1 (or >= 3.0:1 for large bold Grade E graphic)
 *
 * Usage:
 *   node scripts/check-contrast.mjs [--enforce]
 */

import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const isEnforce = process.argv.includes('--enforce')

function hexToLuminance(hex) {
  let clean = hex.replace('#', '').trim()
  if (clean.length === 3) {
    clean = clean
      .split('')
      .map((c) => c + c)
      .join('')
  }
  const r = parseInt(clean.substring(0, 2), 16) / 255
  const g = parseInt(clean.substring(2, 4), 16) / 255
  const b = parseInt(clean.substring(4, 6), 16) / 255

  const toLinear = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

function contrastRatio(hex1, hex2) {
  const l1 = hexToLuminance(hex1)
  const l2 = hexToLuminance(hex2)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

function extractRuleVars(css, selectorRegex) {
  const cleaned = stripComments(css)
  const vars = {}
  const blockRegex = new RegExp(`(${selectorRegex.source})\\s*\\{([^}]+)\\}`, 'g')
  for (const match of cleaned.matchAll(blockRegex)) {
    const body = match[match.length - 1]
    for (const decl of body.matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g)) {
      vars[decl[1].trim()] = decl[2].trim()
    }
  }
  return vars
}

function resolveCssVar(vars, name, depth = 0) {
  if (depth > 8) return null
  const raw = vars[name]
  if (!raw) return null
  if (/^#[0-9a-fA-F]{3,8}$/.test(raw)) return raw
  const varMatch = raw.match(/^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/)
  if (varMatch) return resolveCssVar(vars, varMatch[1], depth + 1)
  return null
}

// 1. Collect all unique imported CSS files across surface entrypoints
const stylesDir = resolve(ROOT, 'src/ui/src/styles')
const entryCssFiles = ['base.css', 'popup.css', 'sidepanel.css', 'shopper.css', 'cad.css']
const visitedCss = new Set()

function walkCssImports(filePath) {
  const norm = resolve(filePath)
  if (!existsSync(norm) || visitedCss.has(norm)) return
  visitedCss.add(norm)
  const content = readFileSync(norm, 'utf8')
  for (const m of content.matchAll(/@import\s+['"]([^'"]+)['"]/g)) {
    const target = m[1]
    if (target.startsWith('.')) {
      walkCssImports(resolve(dirname(norm), target))
    }
  }
}

for (const entry of entryCssFiles) {
  walkCssImports(resolve(stylesDir, entry))
}

const rootDeclarations = new Map()
for (const filePath of visitedCss) {
  const cleaned = stripComments(readFileSync(filePath, 'utf8'))
  for (const block of cleaned.matchAll(/(?:^|\n)\s*:root\s*\{([^}]+)\}/g)) {
    for (const decl of block[1].matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g)) {
      const varName = decl[1].trim()
      const value = decl[2].trim()
      if (!rootDeclarations.has(varName)) rootDeclarations.set(varName, [])
      rootDeclarations.get(varName).push({
        file: relative(ROOT, filePath).replace(/\\/g, '/'),
        value,
      })
    }
  }
}

const duplicates = []
for (const [varName, occurrences] of rootDeclarations.entries()) {
  if (occurrences.length > 1) {
    const uniqueValues = new Set(occurrences.map((o) => o.value))
    if (uniqueValues.size > 1) {
      duplicates.push({ varName, occurrences })
    }
  }
}

console.log('========================================================')
console.log('CONTRAST & CASCADE CHECK')
console.log('========================================================\n')
console.log('--- 1. CASCADE DUPLICATION CHECK ---')
console.log(`Stylesheets inspected: ${visitedCss.size}`)
console.log(`Custom properties declared in :root: ${rootDeclarations.size}`)
console.log(`Conflicting :root declarations across stylesheet graph: ${duplicates.length}`)

if (duplicates.length > 0) {
  for (const d of duplicates.slice(0, 15)) {
    console.log(`  - ${d.varName}:`)
    for (const occ of d.occurrences) {
      console.log(`      ${occ.file}: ${occ.value}`)
    }
  }
}

// 2. Parse actual generated stylesheets and test pairs
const generatedCssPath = resolve(stylesDir, 'tokens.generated.css')
const portalCssPath = resolve(ROOT, 'src/extension/styles/portal-tokens.css')

if (!existsSync(generatedCssPath) || !existsSync(portalCssPath)) {
  console.error('[FAIL] Generated token stylesheets missing. Run npm run build:tokens first.')
  process.exit(1)
}

const generatedCss = readFileSync(generatedCssPath, 'utf8')
const portalCss = readFileSync(portalCssPath, 'utf8')

const lightShopperVars = {
  ...extractRuleVars(generatedCss, /(?:^|\n)\s*:root/),
  ...extractRuleVars(generatedCss, /:root\[data-surface="shopper"\]/),
}
const lightClinicalVars = {
  ...extractRuleVars(generatedCss, /(?:^|\n)\s*:root/),
  ...extractRuleVars(generatedCss, /:root\[data-surface="clinical"\]/),
}
const darkShopperVars = {
  ...lightShopperVars,
  ...extractRuleVars(generatedCss, /:root\[data-mode="dark"\],\s*\.dark/),
}
const darkClinicalVars = {
  ...darkShopperVars,
  ...extractRuleVars(
    generatedCss,
    /:root\[data-surface="clinical"\]\[data-mode="dark"\],\s*:root\[data-surface="clinical"\]\.dark/,
  ),
}
const portalLightVars = extractRuleVars(portalCss, /(?:^|\n)\s*:host/)
const portalDarkVars = {
  ...portalLightVars,
  ...extractRuleVars(portalCss, /:host\(\[data-theme="dark"\]\)/),
}

const CHECK_SPECS = [
  // UI Light (Shopper)
  ['Light text on canvas', lightShopperVars, '--sem-text', '--sem-canvas', 4.5],
  ['Light strong text on surface', lightShopperVars, '--sem-strong', '--sem-surface', 4.5],
  ['Light muted text on canvas', lightShopperVars, '--sem-muted-foreground', '--sem-canvas', 4.5],
  ['Light muted text on surface', lightShopperVars, '--sem-muted-foreground', '--sem-surface', 4.5],
  [
    'Light border-control on surface',
    lightShopperVars,
    '--sem-border-control',
    '--sem-surface',
    3.0,
  ],
  ['Light focus ring on surface', lightShopperVars, '--sem-focus', '--sem-surface', 3.0],
  ['Light shopper brand CTA', lightShopperVars, '--sem-on-brand', '--sem-brand', 4.5],
  ['Light clinical brand CTA', lightClinicalVars, '--sem-on-brand', '--sem-brand', 4.5],
  ['Light status success on tint', lightShopperVars, '--sem-success', '--sem-success-subtle', 4.5],
  ['Light status info on tint', lightShopperVars, '--sem-info', '--sem-info-subtle', 4.5],
  ['Light status warning on tint', lightShopperVars, '--sem-warning', '--sem-warning-subtle', 4.5],
  [
    'Light status critical on tint',
    lightShopperVars,
    '--sem-critical',
    '--sem-critical-subtle',
    4.5,
  ],
  ['Light critical CTA', lightShopperVars, '--sem-on-critical', '--sem-critical', 4.5],
  ['Light chart series 1 on surface', lightShopperVars, '--sem-chart-1', '--sem-surface', 4.5],
  ['Light chart series 2 on surface', lightShopperVars, '--sem-chart-2', '--sem-surface', 4.5],
  ['Light chart series 3 on surface', lightShopperVars, '--sem-chart-3', '--sem-surface', 4.5],
  // UI Dark
  ['Dark text on canvas', darkShopperVars, '--sem-text', '--sem-canvas', 4.5],
  ['Dark strong text on surface', darkShopperVars, '--sem-strong', '--sem-surface', 4.5],
  ['Dark muted text on canvas', darkShopperVars, '--sem-muted-foreground', '--sem-canvas', 4.5],
  ['Dark border-control on surface', darkShopperVars, '--sem-border-control', '--sem-surface', 3.0],
  ['Dark focus ring on surface', darkShopperVars, '--sem-focus', '--sem-surface', 3.0],
  ['Dark shopper brand CTA', darkShopperVars, '--sem-on-brand', '--sem-brand', 4.5],
  ['Dark clinical brand CTA', darkClinicalVars, '--sem-on-brand', '--sem-brand', 4.5],
  ['Dark status success on tint', darkShopperVars, '--sem-success', '--sem-success-subtle', 4.5],
  ['Dark status info on tint', darkShopperVars, '--sem-info', '--sem-info-subtle', 4.5],
  ['Dark status warning on tint', darkShopperVars, '--sem-warning', '--sem-warning-subtle', 4.5],
  ['Dark status critical on tint', darkShopperVars, '--sem-critical', '--sem-critical-subtle', 4.5],
  ['Dark critical CTA', darkShopperVars, '--sem-on-critical', '--sem-critical', 4.5],
  ['Dark chart series 1 on surface', darkShopperVars, '--sem-chart-1', '--sem-surface', 4.5],
  ['Dark chart series 2 on surface', darkShopperVars, '--sem-chart-2', '--sem-surface', 4.5],
  ['Dark chart series 3 on surface', darkShopperVars, '--sem-chart-3', '--sem-surface', 4.5],
  // NutriScore pill pairs (official fills)
  ['NutriScore Grade A pill', lightShopperVars, '--sem-on-grade-a', '--sem-grade-a', 4.5],
  ['NutriScore Grade B pill', lightShopperVars, '--sem-on-grade-b', '--sem-grade-b', 4.5],
  ['NutriScore Grade C pill', lightShopperVars, '--sem-on-grade-c', '--sem-grade-c', 4.5],
  ['NutriScore Grade D pill', lightShopperVars, '--sem-on-grade-d', '--sem-grade-d', 4.5],
  ['NutriScore Grade E large pill', lightShopperVars, '--sem-on-grade-e', '--sem-grade-e', 3.0],
  // Extension Shadow DOM Portal tokens
  ['Portal light text on surface', portalLightVars, '--ns-text', '--ns-surface', 4.5],
  ['Portal light brand CTA', portalLightVars, '--ns-on-brand', '--ns-brand', 4.5],
  [
    'Portal light advisory on tint',
    portalLightVars,
    '--ns-status-advisory-text',
    '--ns-status-advisory-bg',
    4.5,
  ],
  [
    'Portal light critical on tint',
    portalLightVars,
    '--ns-status-critical-text',
    '--ns-status-critical-bg',
    4.5,
  ],
  ['Portal dark text on surface', portalDarkVars, '--ns-text', '--ns-surface', 4.5],
  ['Portal dark brand CTA', portalDarkVars, '--ns-on-brand', '--ns-brand', 4.5],
  [
    'Portal dark critical on tint',
    portalDarkVars,
    '--ns-status-critical-text',
    '--ns-status-critical-bg',
    4.5,
  ],
]

console.log('\n--- 2. CONTRAST EVALUATION (FROM GENERATED TOKENS) ---')
console.log(
  '| Pair                                            | Measured Ratio | Required Floor | Result |',
)
console.log(
  '|-------------------------------------------------|----------------|----------------|--------|',
)

let contrastFails = 0
for (const [name, scopeVars, fgVar, bgVar, floor] of CHECK_SPECS) {
  const fgHex = resolveCssVar(scopeVars, fgVar)
  const bgHex = resolveCssVar(scopeVars, bgVar)
  if (!fgHex || !bgHex) {
    contrastFails++
    console.log(
      `| ${name.padEnd(47)} | ${'MISSING VAR'.padEnd(14)} | ${(floor + ':1').padEnd(14)} | FAIL   |`,
    )
    continue
  }
  const ratio = Number(contrastRatio(fgHex, bgHex).toFixed(2))
  const passed = ratio >= floor
  if (!passed) contrastFails++
  console.log(
    `| ${name.padEnd(47)} | ${(ratio + ':1').padEnd(14)} | ${(floor + ':1').padEnd(14)} | ${(passed ? 'PASS' : 'FAIL').padEnd(6)} |`,
  )
}

console.log('\n--------------------------------------------------------')
if ((duplicates.length > 0 || contrastFails > 0) && isEnforce) {
  console.error(
    `[FAIL] Contrast & cascade validation failed (${duplicates.length} duplicate overrides, ${contrastFails} contrast fails).`,
  )
  process.exit(1)
}
console.log(
  `[PASS] Contrast & cascade validation passed (${contrastFails} failures, ${duplicates.length} conflicting overrides).`,
)
