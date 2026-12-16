import { readFileSync } from 'node:fs'
import { PostgresTelemetryStore } from '../services/api/src/pg-store.mjs'
import { inTenant } from '../services/api/src/clinical-repository.mjs'
import { validateEvidence, recordEvidence } from './evidence.mjs'

const env = process.env
const envelope = JSON.parse(readFileSync(env.NUT_EVIDENCE_FILE, 'utf8'))
const evidence = validateEvidence(envelope, env)
const store = new PostgresTelemetryStore()
try {
  const status = await inTenant(store.pool, evidence.value.tenant_id, (db) =>
    recordEvidence(db, evidence),
  )
  console.log(JSON.stringify({ status, sha256: evidence.digest }))
} finally {
  await store.pool.end()
}
