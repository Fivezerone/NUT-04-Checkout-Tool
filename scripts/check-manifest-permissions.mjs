#!/usr/bin/env node
/**
 * scripts/check-manifest-permissions.mjs (Acceptance Test T-07)
 *
 * Enforces Chrome Web Store & Spec §5.1 permission discipline:
 *   1. Fails if manifest.json adds any permission, optional_permission, or host_permission
 *      outside compliance/manifest-permissions.lock.json.
 *   2. Fails if any forbidden permission (tabs, history, webRequest, cookies, clipboard, <all_urls>) appears.
 *   3. Fails if content_scripts omit exclude_matches for login/account/payment paths.
 *   4. Fails if CSP deviates from script-src 'self'; object-src 'self'.
 */

import { readFileSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

const manifest = JSON.parse(readFileSync(join(ROOT, 'src', 'extension', 'manifest.json'), 'utf8'))
const lock = JSON.parse(
  readFileSync(join(ROOT, 'compliance', 'manifest-permissions.lock.json'), 'utf8'),
)

const errors = []

if (manifest.manifest_version !== lock.manifest_version) {
  errors.push(`manifest_version=${manifest.manifest_version} (expected ${lock.manifest_version})`)
}

const perms = manifest.permissions || []
const optPerms = manifest.optional_permissions || []
const hosts = manifest.host_permissions || []

for (const p of [...perms, ...optPerms]) {
  if ((lock.forbidden_permissions || []).includes(p)) {
    errors.push(`Forbidden MV3 permission present: ${p}`)
  }
}
for (const p of perms) {
  if (!lock.permissions.includes(p)) {
    errors.push(`Unapproved permission "${p}" added without security lock update`)
  }
}
for (const p of optPerms) {
  if (!lock.optional_permissions.includes(p)) {
    errors.push(`Unapproved optional_permission "${p}" added without security lock update`)
  }
}
for (const h of hosts) {
  if (!lock.host_permissions.includes(h)) {
    errors.push(`Unapproved host_permission "${h}" added without security lock update`)
  }
  if (h.includes('<all_urls>') || h === '*://*/*') {
    errors.push(`Over-broad host_permission "${h}" is strictly forbidden`)
  }
}

for (const [idx, cs] of (manifest.content_scripts || []).entries()) {
  const excludes = cs.exclude_matches || []
  for (const reqPattern of lock.required_exclude_patterns || []) {
    if (!excludes.some((e) => e.includes(reqPattern))) {
      errors.push(`content_scripts[${idx}] missing exclude_matches entry covering "${reqPattern}"`)
    }
  }
}

const expectedCsp = lock.content_security_policy?.extension_pages
const actualCsp = manifest.content_security_policy?.extension_pages
if (actualCsp !== expectedCsp) {
  errors.push(`CSP mismatch: "${actualCsp}" !== "${expectedCsp}"`)
}

if (errors.length > 0) {
  console.error('❌ [check-manifest-permissions] T-07 Permission discipline check FAILED:')
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}

console.log(
  '✅ [check-manifest-permissions] T-07 PASSED — MV3 permissions, hosts, CSP, and exclude_matches match signed baseline.',
)
