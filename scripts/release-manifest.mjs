#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2)
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true'
      args[k] = v
    }
  }
  return args
}

export function buildReleaseManifest(options = {}) {
  const root = options.rootDir || process.cwd()
  const sha = options.sha || process.env.GITHUB_SHA || 'local-dev'
  const runId = options.runId || process.env.GITHUB_RUN_ID || 'local'
  const runAttempt = options.runAttempt || process.env.GITHUB_RUN_ATTEMPT || '1'
  const zipPath = options.zipPath || resolve(root, `release-artifacts/nut04-extension-${sha}.zip`)
  const manifestPath = resolve(root, 'dist/extension/manifest.json')
  const lockPath = resolve(root, 'dist/extension/data/catalogue-lock.json')
  const cadIndexPath = resolve(root, 'dist-ui/cad/index.html')

  const extManifest = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, 'utf8'))
    : JSON.parse(readFileSync(resolve(root, 'src/extension/manifest.json'), 'utf8'))

  const catalogLock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : {}
  const migrations = existsSync(resolve(root, 'db/migrations'))
    ? readdirSync(resolve(root, 'db/migrations'))
        .filter((f) => f.endsWith('.sql'))
        .sort()
    : []

  let previousGoodTag = null
  try {
    previousGoodTag = execFileSync('git', ['describe', '--tags', '--abbrev=0'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    previousGoodTag = null
  }

  return {
    schema: 'nut04.release_manifest/1.0',
    generated_at: new Date().toISOString(),
    git_sha: sha,
    run_id: String(runId),
    run_attempt: String(runAttempt),
    extension: {
      manifest_version: extManifest.manifest_version,
      version: extManifest.version,
      zip_sha256: existsSync(zipPath) ? sha256File(zipPath) : null,
    },
    cad: {
      index_sha256: existsSync(cadIndexPath) ? sha256File(cadIndexPath) : null,
    },
    api_image: {
      tag: options.apiImageTag || `nut04-api:${sha.slice(0, 12)}`,
      digest: options.apiImageDigest || null,
    },
    catalog_digests: Object.fromEntries(
      Object.entries(catalogLock).map(([k, v]) => [
        k,
        { input: v.input, output: v.output, rows: v.rows },
      ]),
    ),
    schema_migration_latest: migrations.length ? migrations[migrations.length - 1] : null,
    flag_seq_baseline: Number(options.flagSeq || process.env.FLAG_SEQ_BASELINE || 1),
    previous_good_tag: previousGoodTag,
  }
}

const isMain = process.argv[1] && process.argv[1].endsWith('release-manifest.mjs')
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  const manifest = buildReleaseManifest({
    sha: args.sha,
    zipPath: args.zip,
    apiImageTag: args['api-image'],
    apiImageDigest: args['api-digest'],
  })
  const outPath = resolve(process.cwd(), args.out || 'reports/release-manifest.json')
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(manifest, null, 2))
  console.log(`[release-manifest] Wrote ${outPath} for version ${manifest.extension.version}`)
}
