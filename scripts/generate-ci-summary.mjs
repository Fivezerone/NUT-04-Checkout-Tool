#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const k = a.slice(2)
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true'
      args[k] = v
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
const job = args.job || 'unknown-job'
const status = (args.status || 'FAIL').toUpperCase()
const sha = args.sha || process.env.GITHUB_SHA || 'local-dev'
const runId = args['run-id'] || process.env.GITHUB_RUN_ID || 'local'
const runAttempt = args['run-attempt'] || process.env.GITHUB_RUN_ATTEMPT || '1'
const errorCode = args['error-code'] || (status === 'PASS' ? 'NONE' : 'STEP_FAILED')
const assertion =
  args.assertion || (status === 'PASS' ? 'All assertions passed' : 'Check failed step log')
const repro = args.repro || '.\\bin\\nut.ps1 ci'
const owner = args.owner || 'platform'
const reportPath = args.report || ''
const outputMd = args['output-md'] || 'reports/summary.md'

let reportSummary = ''
if (reportPath && existsSync(reportPath)) {
  try {
    const raw = readFileSync(reportPath, 'utf8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed.reasons) && parsed.reasons.length > 0) {
      reportSummary = parsed.reasons
        .map(
          (r) =>
            `- \`${r.code}\` (${r.retailer || 'global'}): ${r.message || r.detail || r.path || ''}`,
        )
        .join('\n')
    } else if (parsed.passed !== undefined) {
      reportSummary = `- Report \`${reportPath}\`: passed=${parsed.passed}`
    }
  } catch {
    reportSummary = `- Report present: \`${reportPath}\``
  }
}

const lines = [
  `### ${status === 'PASS' ? 'PASS' : 'FAIL'}: \`${job}\``,
  '',
  `| Field | Value |`,
  `|---|---|`,
  `| Job | \`${job}\` |`,
  `| Status | **${status}** |`,
  `| Error Code | \`${errorCode}\` |`,
  `| Tested SHA | \`${sha}\` |`,
  `| Run / Attempt | \`${runId}\` / \`${runAttempt}\` |`,
  `| Owner | \`${owner}\` |`,
  `| Primary Assertion | ${assertion} |`,
  `| Next Reproduction | \`${repro}\` |`,
  '',
]

if (reportSummary) {
  lines.push('#### Diagnostic Details', reportSummary, '')
}

const markdown = lines.join('\n') + '\n'
const outAbs = resolve(process.cwd(), outputMd)
mkdirSync(dirname(outAbs), { recursive: true })
writeFileSync(outAbs, markdown, 'utf8')

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown, 'utf8')
}

console.log(`[summary] Wrote ${outputMd} (${status} / ${errorCode})`)
