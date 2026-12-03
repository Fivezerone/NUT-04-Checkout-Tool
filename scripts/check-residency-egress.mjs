#!/usr/bin/env node
/**
 * scripts/check-residency-egress.mjs (Acceptance Test T-14)
 *
 * Scans Zones 1 & 2 backend services, Docker/K8s configs, and CI/CD workflows
 * for forbidden non-Kenyan SaaS endpoints, Supabase remnants (AGENTS.md Rule 3),
 * or unallowlisted external analytics/LLM egress (Spec §5.5).
 */

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { resolve, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

const TARGET_PATHS = [
  'services/api/src',
  'infra',
  'compose.yaml',
  'Dockerfile',
  'docker',
  '.gitleaks.toml',
  '.github/workflows',
  'src/shared',
]

const FORBIDDEN_DESTINATIONS = [
  { re: /supabase\.co|VITE_SUPABASE_/i, label: 'Forbidden Supabase remnant (AGENTS.md Rule 3)' },
  {
    re: /smtp\.sendgrid\.net|api\.sendgrid\.com/i,
    label: 'Unapproved US SaaS email egress (SendGrid)',
  },
  {
    re: /bigquery\.googleapis\.com|generativelanguage\.googleapis\.com/i,
    label: 'Forbidden foreign GCP/LLM API egress in Zones 1-3',
  },
  { re: /api\.openai\.com|api\.anthropic\.com/i, label: 'Forbidden foreign LLM API egress' },
  {
    re: /datadoghq\.com|sentry\.io|mixpanel\.com|segment\.io/i,
    label: 'Forbidden foreign SaaS telemetry/observability egress',
  },
]

const SCAN_EXTS = new Set([
  '.js',
  '.mjs',
  '.ts',
  '.tsx',
  '.yaml',
  '.yml',
  '.json',
  '.conf',
  '.toml',
])
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-ui'])

function walk(pathAbs, out = []) {
  if (!existsSync(pathAbs)) return out
  const st = statSync(pathAbs)
  if (st.isFile()) {
    out.push(pathAbs)
    return out
  }
  for (const entry of readdirSync(pathAbs)) {
    if (SKIP_DIRS.has(entry)) continue
    walk(join(pathAbs, entry), out)
  }
  return out
}

const files = TARGET_PATHS.flatMap((rel) => walk(resolve(ROOT, rel)))
const violations = []

for (const file of files) {
  const ext = file.slice(file.lastIndexOf('.'))
  if (!SCAN_EXTS.has(ext) && !file.endsWith('Caddyfile') && !file.endsWith('Dockerfile')) continue
  const content = readFileSync(file, 'utf8')
  const lines = content.split('\n')
  const relPath = relative(ROOT, file).replace(/\\/g, '/')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const rule of FORBIDDEN_DESTINATIONS) {
      if (rule.re.test(line)) {
        violations.push(`${relPath}:${i + 1} — ${rule.label}: ${line.trim()}`)
      }
    }
  }
}

if (violations.length > 0) {
  console.error('❌ [check-residency-egress] T-14 Kenyan residency & egress scan FAILED:')
  for (const v of violations) console.error(`  - ${v}`)
  process.exit(1)
}

console.log(
  '✅ [check-residency-egress] T-14 PASSED — Zero forbidden foreign SaaS/LLM/Supabase egress in Zones 1–3 & workflows.',
)
