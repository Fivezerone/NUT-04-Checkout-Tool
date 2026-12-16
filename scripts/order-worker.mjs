import { spawn } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'

const interval = Number(process.env.NUT_IMPORT_INTERVAL_SECONDS || 0)
if (!Number.isSafeInteger(interval) || (interval !== 0 && (interval < 300 || interval > 86400))) {
  throw new Error('INVALID_IMPORT_INTERVAL')
}
for (const name of [
  'DATABASE_URL',
  'NUT_IMPORT_TENANT',
  'NUT_ORDER_PUBLIC_KEY',
  'NUT_FEED_PUBLIC_KEY',
]) {
  if (!process.env[name]) throw new Error('MISSING_JOB_CONFIGURATION ' + name)
}
const stop = new AbortController()
let child
function shutdown() {
  stop.abort()
  child?.kill('SIGTERM')
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)

do {
  const status = await new Promise((resolve, reject) => {
    child = spawn(process.execPath, ['scripts/import-orders.mjs'], {
      stdio: ['ignore', 'inherit', 'ignore'],
      timeout: 240000,
    })
    child.once('error', reject)
    child.once('close', (code) => resolve(code ?? 1))
  })
  child = null
  if (stop.signal.aborted) break
  if (status !== 0) console.error(status === 2 ? 'ORDER_QUALITY_HOLD' : 'ORDER_IMPORT_FAILED')
  if (!interval) {
    process.exitCode = status
    break
  }
  try {
    await pause(interval * 1000, undefined, { signal: stop.signal })
  } catch (error) {
    if (!stop.signal.aborted) throw error
  }
} while (!stop.signal.aborted)
