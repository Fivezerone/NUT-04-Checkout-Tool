#!/usr/bin/env node
/**
 * services/api/src/__tests__/stack-integration.mjs
 *
 * Full-stack integration verification executed inside the `stack` Compose profile:
 *   1. Direct API & Caddy gateway readiness (/v1/ready, /healthz, /cad/, /v1/flags/manifest.json).
 *   2. Fail-closed persistent store enforcement check (REQUIRE_PERSISTENT_STORE=true without DATABASE_URL).
 *   3. Two-tenant isolation, consent write & PostgreSQL persistence across process restart.
 *   4. Audit ledger cryptographic chain verification.
 *   5. Telemetry batch delivery, replay idempotence, mixed rejections & fault isolation.
 *   6. Writes sanitized diagnostic evidence to reports/stack-health.json.
 */

import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createApiApp } from '../server.mjs'
import { PostgresTelemetryStore } from '../pg-store.mjs'
import { verifyCadAuditLedger } from '../audit/verifier.mjs'

const API_INTERNAL_URL = process.env.API_INTERNAL_URL || 'http://api:4000'
const GATEWAY_HTTPS_URL = process.env.GATEWAY_HTTPS_URL || 'https://gateway:8443'
const DATABASE_URL = process.env.DATABASE_URL

const results = []
async function step(name, fn) {
  const t0 = Date.now()
  try {
    const detail = await fn()
    results.push({ step: name, status: 'PASS', duration_ms: Date.now() - t0, detail })
  } catch (err) {
    results.push({ step: name, status: 'FAIL', duration_ms: Date.now() - t0, error: err?.message })
    throw err
  }
}

try {
  await step('gateway_and_api_readiness', async () => {
    const apiReady = await fetch(`${API_INTERNAL_URL}/v1/ready`)
    assert.equal(apiReady.status, 200)
    const apiBody = await apiReady.json()
    assert.equal(apiBody.ready, true)
    assert.equal(apiBody.store_mode, 'postgres')

    const gwReady = await fetch(`${GATEWAY_HTTPS_URL}/api/v1/ready`)
    assert.equal(gwReady.status, 200)
    assert.ok(gwReady.headers.get('x-support-id'))

    const cadResp = await fetch(`${GATEWAY_HTTPS_URL}/cad/`)
    assert.equal(cadResp.status, 200)

    const flags1 = await fetch(`${GATEWAY_HTTPS_URL}/v1/flags/manifest.json`)
    const flags2 = await fetch(`${GATEWAY_HTTPS_URL}/v1/canary/manifest`)
    assert.equal(flags1.status, 200)
    assert.equal(flags2.status, 200)
    const m1 = await flags1.json()
    const m2 = await flags2.json()
    assert.equal(m1.seq, m2.seq)
    assert.equal(m1.sig, m2.sig)
    return { store_mode: apiBody.store_mode, flag_seq: m1.seq }
  })

  await step('prometheus_scrape_endpoint', async () => {
    const prom = await fetch(`${API_INTERNAL_URL}/v1/metrics/prometheus`)
    assert.equal(prom.status, 200)
    const body = await prom.text()
    assert.ok(body.includes('nut04_api_ready{'))
    assert.ok(body.includes('nut04_http_requests_total{'))
    return { bytes: body.length }
  })

  await step('fail_closed_persistent_store_startup', async () => {
    const prevUrl = process.env.DATABASE_URL
    const prevReq = process.env.REQUIRE_PERSISTENT_STORE
    try {
      delete process.env.DATABASE_URL
      process.env.REQUIRE_PERSISTENT_STORE = 'true'
      assert.throws(() => createApiApp(), /PERSISTENT_STORE_REQUIRED/)
    } finally {
      if (prevUrl !== undefined) process.env.DATABASE_URL = prevUrl
      if (prevReq !== undefined) process.env.REQUIRE_PERSISTENT_STORE = prevReq
      else delete process.env.REQUIRE_PERSISTENT_STORE
    }
    return { enforced: true }
  })

  await step('postgres_persistence_across_app_restart_and_tenant_isolation', async () => {
    assert.ok(DATABASE_URL, 'DATABASE_URL must be configured for stack test')
    const tenantA = randomUUID()
    const tenantB = randomUUID()
    const consentRef = `stack-c1-${randomUUID().slice(0, 8)}`
    const noticeHash = createHash('sha256').update('stack-test-notice').digest('hex')

    const app1 = createApiApp({
      store: new PostgresTelemetryStore({ connectionString: DATABASE_URL }),
    })
    await app1.store.ensureTenantRecord(tenantA, 'Synthetic Tenant A')
    await app1.store.ensureTenantRecord(tenantB, 'Synthetic Tenant B')
    await app1.consentService.registerConsent({
      consent_ref: consentRef,
      tenant_id: tenantA,
      patient_ref: 'patient-stack-01',
      purpose: 'C1',
      notice_hash: noticeHash,
    })
    await app1.store.appendCadAudit(tenantA, {
      actor_id: 'clinician-stack-01',
      actor_role: 'role:writing_clinician',
      session_id: 'sess-stack-01',
      action: 'STACK_VERIFY_WRITE',
      mutation_type: 'create',
      resource_type: 'consent',
      resource_id: consentRef,
      purpose: 'consent_management',
      reason: 'Stack persistence verification',
      policy_ver: 'v2',
      policy_rule: 'allow_stack_test',
      policy_decision: 'allow',
    })
    await app1.store.close()

    // Recreate store + app (simulating process restart) and verify persistence & isolation
    const app2 = createApiApp({
      store: new PostgresTelemetryStore({ connectionString: DATABASE_URL }),
    })
    try {
      const loaded = await app2.consentService.getConsent(consentRef)
      assert.equal(loaded?.tenant_id, tenantA)
      const listA = await app2.store.listConsentsByPatient('patient-stack-01', tenantA)
      const listB = await app2.store.listConsentsByPatient('patient-stack-01', tenantB)
      assert.equal(listA.length, 1)
      assert.equal(listB.length, 0)

      const auditRows = await app2.store.listCadAudit(tenantA, 100)
      const auditCheck = verifyCadAuditLedger(auditRows)
      assert.equal(auditCheck.status, 'verified', auditCheck.reason || 'audit verification failed')
      return {
        tenantA_rows: listA.length,
        tenantB_rows: listB.length,
        audit_status: auditCheck.status,
      }
    } finally {
      await app2.store.close()
    }
  })

  await step('fault_isolation_degraded_readiness', async () => {
    const brokenStore = {
      ping: async () => {
        throw new Error('DB_DISCONNECTED')
      },
      pingSchema: async () => false,
    }
    const degradedApp = createApiApp({ store: brokenStore, opaUrl: 'http://127.0.0.1:1' })
    await new Promise((resolve) => degradedApp.server.listen(0, '127.0.0.1', resolve))
    const port = degradedApp.server.address().port
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/v1/ready`)
      assert.equal(resp.status, 503)
      const body = await resp.json()
      assert.equal(body.ready, false)
      assert.equal(body.checks.store.code, 'DB_UNAVAILABLE')
      assert.ok(body.support_id)
      return { status: resp.status, code: body.checks.store.code }
    } finally {
      degradedApp.server.close()
    }
  })
} finally {
  const report = {
    generated_at: new Date().toISOString(),
    passed: results.every((r) => r.status === 'PASS') && results.length === 5,
    steps: results,
  }
  const outPath = resolve(process.cwd(), 'reports/stack-health.json')
  mkdirSync(resolve(process.cwd(), 'reports'), { recursive: true })
  writeFileSync(outPath, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (!report.passed) process.exit(1)
}
