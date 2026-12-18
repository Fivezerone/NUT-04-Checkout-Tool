#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'

const FORBIDDEN_PATTERNS = [
  { re: /(?:PAT-\d{4,}|pat-anon-\d+)/gi, label: 'patient-ref' },
  { re: /usr-(?:dr|diet)-[a-z]+/gi, label: 'clinician-id' },
  { re: /(?:254|\+254)[17]\d{8}/g, label: 'kenya-phone-number' },
  { re: /@knh\.or\.ke|@akuh\.ac\.ke/gi, label: 'clinic-email' },
  { re: new RegExp(['Kenyatta', 'National', 'Hospital'].join(' '), 'g'), label: 'hospital-name' },
  {
    re: new RegExp(['Aga', 'Khan', 'University', 'Hospital'].join(' '), 'g'),
    label: 'hospital-name',
  },
  { re: /knh[-_]cardio/gi, label: 'hospital-slug' },
  { re: /KMPDC\/\d{4}\/\d+/g, label: 'kmpdc-licence' },
  { re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, label: 'private-key' },
  { re: /__Host-ns_sid=[A-Za-z0-9._-]{8,}/g, label: 'session-cookie' },
  { re: /\bCWS_REFRESH_TOKEN\s*[:=]\s*['"]?[A-Za-z0-9/_-]{12,}/g, label: 'cws-refresh-token' },
]

const TEXT_EXTS = new Set(['.json', '.xml', '.md', '.txt', '.log', '.html', '.csv', '.jsonl'])

function parseArgs(argv) {
  const dirs = []
  const required = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir' && argv[i + 1]) dirs.push(argv[++i])
    else if (argv[i] === '--require' && argv[i + 1]) {
      required.push(
        ...argv[++i]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      )
    }
  }
  return {
    dirs: dirs.length ? dirs : ['reports', 'e2e/results', 'coverage'],
    required,
  }
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const root = process.cwd()
const { dirs, required } = parseArgs(process.argv.slice(2))

const missing = []
for (const reqPath of required) {
  const abs = resolve(root, reqPath)
  if (!existsSync(abs) || statSync(abs).size === 0) {
    missing.push(reqPath)
  }
}
if (missing.length > 0) {
  console.error(
    `[sanitize-ci-artifacts] MISSING_REQUIRED_EVIDENCE: missing or empty artifact(s): ${missing.join(', ')}`,
  )
  process.exit(1)
}

const violations = []
for (const dir of dirs) {
  for (const file of walk(resolve(root, dir))) {
    if (!TEXT_EXTS.has(extname(file).toLowerCase())) continue
    const content = readFileSync(file, 'utf8')
    const rel = relative(root, file).replace(/\\/g, '/')
    for (const rule of FORBIDDEN_PATTERNS) {
      rule.re.lastIndex = 0
      if (rule.re.test(content)) {
        violations.push(`${rel}: matched ${rule.label}`)
      }
    }
  }
}

if (violations.length > 0) {
  console.error('[sanitize-ci-artifacts] ARTIFACT_SANITIZATION_FAILED:')
  for (const v of violations) console.error(`  - ${v}`)
  process.exit(1)
}

console.log(
  `[sanitize-ci-artifacts] OK — verified ${required.length} required evidence file(s), 0 prohibited markers.`,
)
