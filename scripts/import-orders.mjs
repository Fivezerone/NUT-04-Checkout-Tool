import { readFileSync } from 'node:fs'
import { verifiedDocument } from './signed-input.mjs'
import { readEvidence, scoring } from './catalogue-v2.mjs'
import { PostgresTelemetryStore } from '../services/api/src/pg-store.mjs'
import { importOrders } from '../services/api/src/pipelines/order-import.mjs'

const env = process.env
const batch = verifiedDocument(
  JSON.parse(readFileSync(env.NUT_ORDER_FILE, 'utf8')),
  env.NUT_ORDER_PUBLIC_KEY,
  'VerifiedOrders/2',
)
if (!env.NUT_IMPORT_TENANT || batch.tenant_id !== env.NUT_IMPORT_TENANT)
  throw new Error('TENANT_MISMATCH')
const products = readEvidence(env.NUT_APPROVED_FEED, env.NUT_FEED_PUBLIC_KEY)
const engine = await scoring()
const store = new PostgresTelemetryStore()
try {
  const result = await importOrders(store.pool, batch, products, engine)
  console.log(JSON.stringify(result))
  if (result.quality && !result.quality.all_passed) process.exitCode = 2
} finally {
  await store.pool.end()
}
