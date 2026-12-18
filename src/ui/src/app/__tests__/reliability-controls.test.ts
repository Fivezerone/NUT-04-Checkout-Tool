import { describe, it, expect } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { createApiApp } from '../../../../../services/api/src/server.mjs'
import { CanaryController } from '../../../../../services/api/src/canary/controller.mjs'
import { validateWorkflowContract } from '../../../../../scripts/check-workflow-contract.mjs'
import { evaluateVersionEligibility } from '../../../../../scripts/cws-status.mjs'
import { buildReleaseManifest } from '../../../../../scripts/release-manifest.mjs'
import { ObservabilitySDK } from '../../../../extension/obs/obs.js'

describe('NUT-04 Reliability Controls (PR to Production)', () => {
  it('enforces the consolidated 10-job workflow contract', () => {
    const res = validateWorkflowContract()
    expect(res.passed).toBe(true)
    expect(res.errors).toEqual([])
  })

  it('prevents CWS duplicate submissions and version collisions', () => {
    expect(
      evaluateVersionEligibility({
        candidateVersion: '1.1.0',
        publishedVersion: '1.1.0',
        pendingVersion: null,
      }),
    ).toMatchObject({ eligible: false, code: 'CWS_VERSION_COLLISION' })

    expect(
      evaluateVersionEligibility({
        candidateVersion: '1.1.0',
        publishedVersion: '1.0.0',
        pendingVersion: '1.1.0',
      }),
    ).toMatchObject({ eligible: false, code: 'CWS_SUBMISSION_DUPLICATE' })

    expect(
      evaluateVersionEligibility({
        candidateVersion: '1.1.1',
        publishedVersion: '1.1.0',
        pendingVersion: null,
      }),
    ).toMatchObject({ eligible: true, code: 'OK' })
  })

  it('builds a traceable release manifest linking SHA, extension version, and schema', () => {
    const manifest = buildReleaseManifest({ sha: '0'.repeat(40) })
    expect(manifest.schema).toBe('nut04.release_manifest/1.0')
    expect(manifest.git_sha).toBe('0'.repeat(40))
    expect(manifest.extension.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(manifest.schema_migration_latest).toMatch(/^0024_/)
  })

  it('serves /v1/ready, /v1/flags/manifest.json, /v1/metrics/prometheus, X-Support-Id and dry-run canary evaluation', async () => {
    const app = createApiApp()
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
    const port = (app.server.address() as { port: number }).port
    const base = `http://127.0.0.1:${port}`

    try {
      const readyResp = await fetch(`${base}/v1/ready`, {
        headers: { traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01' },
      })
      expect(readyResp.status).toBe(200)
      expect(readyResp.headers.get('x-support-id')).toBe('sup-4bf92f3577b3')
      expect(readyResp.headers.get('x-request-id')).toBeTruthy()
      const readyBody = await readyResp.json()
      expect(readyBody.ready).toBe(true)

      const flagsResp = await fetch(`${base}/v1/flags/manifest.json`)
      const canaryResp = await fetch(`${base}/v1/canary/manifest`)
      expect(flagsResp.status).toBe(200)
      expect(canaryResp.status).toBe(200)
      const fJson = await flagsResp.json()
      const cJson = await canaryResp.json()
      expect(fJson.sig).toBe(cJson.sig)
      expect(fJson.flags['ns.obs.sdk']).toBeDefined()

      const promResp = await fetch(`${base}/v1/metrics/prometheus`)
      expect(promResp.status).toBe(200)
      const promText = await promResp.text()
      expect(promText).toContain('nut04_api_ready{')
      expect(promText).toContain('nut04_http_requests_total{')

      const missingResp = await fetch(`${base}/v1/nonexistent-route`)
      expect(missingResp.status).toBe(404)
      expect(missingResp.headers.get('x-support-id')).toBeTruthy()
      const prob = await missingResp.json()
      expect(prob.trace_id).not.toBe('trace-unknown')
      expect(prob.support_id).toBeTruthy()
    } finally {
      app.server.close()
    }
  })

  it('enforces adjacent-stage, soak, read-only dry-run, and immediate kill-switch disable on CanaryController', () => {
    let now = 1_700_000_000_000
    const kp = generateKeyPairSync('ed25519')
    const ctrl = new CanaryController({ nowFn: () => now, privateKey: kp.privateKey, initialSeq: 5 })

    expect(() =>
      ctrl.setFlagCohort('ns.scanner.v2', 2, 'skip stage', true, { adjacentOnly: true }),
    ).toThrow(/Adjacent-stage promotion required/)

    expect(() =>
      ctrl.setFlagCohort('ns.scanner.v2', 1, 'too early', true, { enforceSoak: true }),
    ).toThrow(/Soak period incomplete/)

    now += 4320 * 60_000 + 1000
    ctrl.setFlagCohort('ns.scanner.v2', 1, 'soak complete', true, {
      adjacentOnly: true,
      enforceSoak: true,
    })
    expect(ctrl.getFlag('ns.scanner.v2').cohort_pct).toBe(1)

    // Dry-run does not mutate live seq or frozen state
    const seqBefore = ctrl.seq
    const dryRun = ctrl.evaluateMetricsDryRun({
      batches_count: 250,
      safety_events_unresolved: 1,
    })
    expect(dryRun.dryRun).toBe(true)
    expect(dryRun.wouldFreeze).toBe(true)
    expect(ctrl.seq).toBe(seqBefore)
    expect(ctrl.frozen).toBe(false)

    // Immediate kill-switch disable zeroes cohort_pct, clears allow_ids, and bumps seq
    ctrl.flags['ns.scanner.v2'].allow_ids = ['install-1']
    const disabled = ctrl.disableFlagImmediately('ns.scanner.v2', 'manual_stop')
    expect(disabled.seq).toBeGreaterThan(seqBefore)
    expect(ctrl.getFlag('ns.scanner.v2')).toEqual({ enabled: false, cohort_pct: 0 })
  })

  it('tracks exact >120ms and >200ms exceedance counters and mark cleanup in ObservabilitySDK', () => {
    const sdk = new ObservabilitySDK()
    sdk.hist('badge_ms', 120)
    expect(sdk.counters.badge_ms_samples).toBe(1)
    expect(sdk.counters.badge_ms_gt_120).toBeUndefined()

    sdk.hist('badge_ms', 120.1)
    expect(sdk.counters.badge_ms_gt_120).toBe(1)
    expect(sdk.counters.badge_ms_gt_200).toBeUndefined()

    sdk.hist('badge_ms', 200)
    expect(sdk.counters.badge_ms_gt_200).toBeUndefined()

    sdk.hist('badge_ms', 200.1)
    expect(sdk.counters.badge_ms_gt_200).toBe(1)

    sdk.mark('ns:batch:abc')
    sdk.mark('ns:other:xyz')
    sdk.clearMarks('ns:batch:abc')
    expect(sdk.marks.has('ns:batch:abc')).toBe(false)
    expect(sdk.marks.has('ns:other:xyz')).toBe(true)
  })
})
