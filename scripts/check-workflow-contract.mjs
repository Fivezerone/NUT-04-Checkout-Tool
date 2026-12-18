#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const REQUIRED_WORKFLOW_JOBS = Object.freeze([
  'lint-verify',
  'security-gates',
  'test',
  'calendar',
  'catalog',
  'build',
  'validate-db-migrations',
  'validate-extension-docker',
  'stack',
  'browser',
])

function extractJobBlock(src, jobId) {
  const marker = `\n  ${jobId}:`
  const start = src.indexOf(marker)
  if (start === -1) return null
  const rest = src.slice(start + marker.length)
  const nextMatch = rest.match(/\n {2}[a-z0-9_-]+:/)
  return nextMatch ? rest.slice(0, nextMatch.index) : rest
}

export function validateWorkflowContract(rootDir = process.cwd()) {
  const workflowPath = resolve(rootDir, '.github/workflows/ci-cd.yml')
  const errors = []

  if (!existsSync(workflowPath)) {
    return { passed: false, errors: ['Missing .github/workflows/ci-cd.yml'] }
  }
  const src = readFileSync(workflowPath, 'utf8')

  if (/\bpull_request_target\b/.test(src)) {
    errors.push('Forbidden pull_request_target trigger found in ci-cd.yml')
  }
  if (!/\bmerge_group:/.test(src)) {
    errors.push('Missing merge_group trigger in ci-cd.yml')
  }
  if (!/cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}/.test(src)) {
    errors.push('Concurrency cancel-in-progress must be restricted to pull_request events')
  }

  for (const job of REQUIRED_WORKFLOW_JOBS) {
    const jobRe = new RegExp(`^\\s{2}${job}:`, 'm')
    if (!jobRe.test(src)) {
      errors.push(`Missing required job "${job}" in ci-cd.yml`)
    }
  }

  const requiredBlock = extractJobBlock(src, 'required')
  if (!requiredBlock) {
    errors.push('Missing aggregate "required" job in ci-cd.yml')
  } else {
    if (!/name:\s*['"]?NUT-04 \/ required['"]?/.test(requiredBlock)) {
      errors.push('Aggregate job must be named "NUT-04 / required"')
    }
    if (!/if:\s*\$\{\{\s*always\(\)\s*\}\}/.test(requiredBlock)) {
      errors.push('Aggregate job must run with if: ${{ always() }}')
    }
    for (const job of REQUIRED_WORKFLOW_JOBS) {
      if (!requiredBlock.includes(job)) {
        errors.push(`Aggregate "required" job needs list is missing "${job}"`)
      }
    }
    if (!/length == 10 and all\(\.\[\]; \.result == "success"\)/.test(requiredBlock)) {
      errors.push(
        'Aggregate "required" job must enforce length == 10 and all(.result == "success")',
      )
    }
  }

  const deployBlock = extractJobBlock(src, 'deploy')
  if (!deployBlock) {
    errors.push('Missing "deploy" job in ci-cd.yml')
  } else {
    if (!/needs:\s*\[[^\]]*required[^\]]*\]/.test(deployBlock)) {
      errors.push('Deploy job must depend on "required"')
    }
    if (!/release:check/.test(deployBlock)) {
      errors.push('Deploy job must run npm run release:check')
    }
    if (!/NOT_REQUESTED/.test(deployBlock) || !/PUBLISH_CONFIG_MISSING/.test(deployBlock)) {
      errors.push('Deploy job must distinguish NOT_REQUESTED from PUBLISH_CONFIG_MISSING')
    }
  }

  const notifyBlock = extractJobBlock(src, 'notify-failure')
  if (!notifyBlock) {
    errors.push('Missing "notify-failure" job in ci-cd.yml')
  } else {
    for (const job of [...REQUIRED_WORKFLOW_JOBS, 'deploy']) {
      if (!notifyBlock.includes(job)) {
        errors.push(`notify-failure needs list missing "${job}"`)
      }
    }
    if (!/delivery_failed/.test(notifyBlock)) {
      errors.push(
        'notify-failure must report delivery_failed explicitly instead of ignoring errors',
      )
    }
  }

  const calendarBlock = extractJobBlock(src, 'calendar')
  if (
    calendarBlock &&
    /name:\s*.*matrix\.tz/.test(calendarBlock.split('upload-artifact@')[1] || '')
  ) {
    errors.push('Calendar artifact name must use sanitized matrix.slug instead of raw matrix.tz')
  }

  const legacyCiPath = resolve(rootDir, '.github/workflows/ci.yml')
  if (existsSync(legacyCiPath)) {
    errors.push('Legacy .github/workflows/ci.yml must be consolidated into ci-cd.yml')
  }

  return { passed: errors.length === 0, errors }
}

const isMain = process.argv[1] && process.argv[1].endsWith('check-workflow-contract.mjs')
if (isMain) {
  const res = validateWorkflowContract()
  if (!res.passed) {
    console.error('[check-workflow-contract] FAILED:')
    for (const e of res.errors) console.error(`  - ${e}`)
    process.exit(1)
  }
  console.log(
    '[check-workflow-contract] OK — 10-job consolidated gate and release controls verified.',
  )
}
