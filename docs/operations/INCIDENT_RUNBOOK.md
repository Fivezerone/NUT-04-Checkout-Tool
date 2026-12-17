# NUT-04 Checkout Tool — Operator Incident & Reliability Runbook

## 1. When a PR Turns Red

1. **Start at the earliest failed step** for the candidate SHA (a skipped `build`, `stack`, `browser`, or `deploy` is downstream fallout).
2. **Collect evidence** from the job's `GITHUB_STEP_SUMMARY` (`summary-*.md`), annotations, and sanitized artifacts:
   - Tested SHA, PR number, Run ID / Attempt, Error Code, and next reproduction command.
   - `reports/vitest.xml` + `coverage/coverage-summary.json` (from `test` or `calendar`).
   - `reports/catalog-validation.json` + `reports/selectors.json` (from `catalog`).
   - `e2e/results/playwright.xml` + `e2e/results/timings.json` (from `browser`).
   - `reports/stack-health.json` (from `stack`).
3. **Reproduce inside Docker** (never run `node`/`npm`/`psql`/`opa` directly on the host):

```powershell
# Full containerized CI suite
.\bin\nut.ps1 ci

# Dual-timezone calendar check
docker compose --profile ci run --rm --no-deps -e TZ=UTC ci npm run test:calendar
docker compose --profile ci run --rm --no-deps -e TZ=Africa/Nairobi ci npm run test:calendar

# Catalog & selector regression
docker compose --profile ci run --rm --no-deps ci node scripts/verify-validation-suite.mjs
docker compose --profile ci run --rm --no-deps ci node scripts/verify-selector-canary.mjs

# Full stack integration & persistence checks
docker compose --profile stack build api stack-test
docker compose --profile stack run --rm stack-test
docker compose --profile stack down -v

# Real-extension Chromium E2E
.\bin\nut.ps1 e2e
```

4. **Triage rules:**
   - Fails only in `TZ=UTC` → calendar/timezone arithmetic bug (`timeframes.ts` / `analytics.ts`).
   - Fails in both timezones on catalog → check `reports/catalog-validation.json` reason codes (`CATALOG_REQUIRED_MISSING`, `CATALOG_CHECKSUM_MISMATCH`, `CATALOG_SCHEMA_INVALID`, `CATALOG_UNDERSIZED`).
   - Missing diagnostic report (`MISSING_REQUIRED_EVIDENCE`) → runner crashed before writing artifacts; inspect job logs and treat as blocking.

---

## 2. During or After Deployment

### First 5 Minutes
1. Verify candidate availability (`release-manifest.json`, CWS status via `scripts/cws-status.mjs --mode reconcile`, API `/v1/ready`).
2. Identify affected component, release version/SHA, deployment ID, and time of first change.
3. Freeze flag progression (`POST /v1/canary/cohort` / controller freeze) if impact is confirmed.
4. **Safety or privacy invariant breach:** contain immediately (invoke `disableFlagImmediately` / pause distribution) without waiting for minimum batch counts.

### Next 10 Minutes
1. Start from `X-Support-Id` / `trace_id` or earliest repeated `code` in logs.
2. Inspect local/staging stack status:

```powershell
docker compose --profile dev ps
docker compose --profile dev logs --since 15m --timestamps api gateway
```

3. Use these bounded LogQL & PromQL queries in Grafana:

```logql
{env="stage",service="api"} | json | request_id="req-73bd"
```

```logql
sum by (code, release) (
  count_over_time({env="production",service="api"} | json | level="ERROR" | __error__="" [5m])
)
```

```promql
sum by (release) (rate(nut04_http_requests_total{env="production",surface="bff",status_class="5xx"}[5m]))
/
sum by (release) (rate(nut04_http_requests_total{env="production",surface="bff"}[5m]))
```

*(Treat zero or absent denominators as unknown; inspect alongside raw request rate.)*

---

## 3. Symptom-to-Recovery Matrix

| Symptom | Check First | Safe Response & Proof |
|---|---|---|
| **CI green, extension unchanged** | Was `publish_requested` / `CWS_PUBLISH_ENABLED` set? Did `release:check` pass? Run `node scripts/cws-status.mjs --mode reconcile`. | Never re-upload blindly; reconcile store revision first and verify an installed profile matches the expected version. |
| **One retailer has no badges** | Compare `reports/selectors.json`, `reports/live-probe.json`, catalog digest, adapter spec, and SW RPC logs. | Pause/disable only `ns.adapter.core.<retailer>`, add failing fixture replay case, then verify fix across fixtures + live probe. |
| **All retailers show neutral results** | Check `sw_rpc_timeout`, `sw_rpc_fail`, `breaker_skip_rpc`, `eval_error`, and catalog load state. | Inspect SW startup and 1,500 ms RPC deadline; verify late replies cannot mutate navigated pages or emit duplicates. |
| **Gateway green, ingestion 503** | Probe `GET /v1/ready` directly on `api:4000`, inspect DB pool waiters, `DB_POOL_TIMEOUT`, and `nut04_idempotency_save_errors_total`. | Freeze promotion, restore Postgres connectivity/capacity, and confirm a synthetic batch succeeds exactly once (`accepted`). |
| **HTTP 200 but data missing** | Inspect `nut04_telemetry_events_rejected_total` by `reason` (`SCHEMA`, `CONSENT`, `SKEW`, `RATE`, `BINDING`). | Fix producer/schema drift; never replay C2-revoked events. |
| **Rollback reported, behavior persists** | Compare server `seq` and `kid` on `/v1/flags/manifest.json`, SW alarm refresh logs, and installed extension version. | Use immediate disable (`disableFlagImmediately` -> `cohort_pct=0`, empty `allow_ids`, higher monotonic `seq`). If client is offline or unaffected, execute CWS rollback or ship a patched higher version. |

---

## 4. Acceptance Drill Procedure

1. On a disposable branch/PR, introduce a calendar boundary error and remove one required catalog fixture; verify both failures surface in `GITHUB_STEP_SUMMARY` and block `NUT-04 / required`.
2. Restore the fixture and fix the boundary; verify all 10 required jobs pass and produce sanitized artifacts (`vitest.xml`, `catalog-validation.json`, `selectors.json`, `stack-health.json`, `playwright.xml`, `timings.json`, `release-manifest.json`).
3. Boot `--profile dev --profile obs`, simulate a DB fault, locate the root cause from a single `X-Support-Id` / `trace_id` in Grafana/Loki within 10 minutes, recover, and verify `/v1/ready` returns `200`.
