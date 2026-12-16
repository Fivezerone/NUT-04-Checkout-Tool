# Incident response and rollback

These procedures cover local rehearsals and planning for an authorized operator. Production changes, key destruction, regulatory notices and data restoration require the responsible owners. Do not use real patient records in drills.

## Incident Severity Classification

| Level | Trigger                                                                                                  | Immediate action                                                                                                                  |
| ----- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| SEV1  | Cross-tenant exposure, broken audit chain, unsafe clinical output, unauthorized upload or key compromise | Stop affected processing and downloads, preserve evidence, notify the incident lead, security, clinical lead and DPO immediately. |
| SEV2  | Store-wide selector failure, repeated login outage, stale reports or lost synchronization                | Pause the affected adapter, sync or report. Keep public lookup available where safe. Start recovery checks.                       |
| SEV3  | Isolated cosmetic or nonblocking defect                                                                  | Record the revision, reproduction and impact. Verify the fix in the next candidate.                                               |

1. Record first awareness in UTC, affected build hashes, time range, tenant scope, data categories and containment owner. Restrict investigation records. Preserve audit events, signature results, queue state, relevant deployment configuration and hashes without copying tokens or personal records into tickets.
2. In a suspected breach, have the DPO and counsel assess controller, processor, affected-person and digital-health obligations separately from first awareness. Record deadlines, decisions, notice references and follow-up evidence. Escalate immediately even when the impact is uncertain. See the [impact assessment](../compliance/dpia/DPIA-draft.md).
3. Preserve independent approval and audit trails. Check emergency grants for read-only scope, separate approval, four-hour maximum and review due within 24 hours. On a key incident isolate the affected partition, engage distinct custodians and verify revocation before reissuing credentials.

## Canary rollback

Stop expansion on a failed safety control, any blocked checkout action or forbidden request, or selector failures above 2%. Record the last accepted artifact and policy. Suspend the affected feature through its authorized release channel. Reproduce with synthetic inputs before resuming. For Chrome and Android, prepare a higher-version corrective package using the respective [Web Store](../chrome-extension/RELEASE.md) or [Android](../android-app/RELEASE.md) checklist. Preserve the installed data format.

## Docker Microservice Rollback

For an isolated local API rehearsal, capture the actual image before replacing it. Use PowerShell from the repository root.

```powershell
docker compose --profile dev ps -a
docker compose --profile dev images api
docker compose --profile dev logs --tail 100 api gateway opa
$previous = docker compose --profile dev images -q api
if (-not $previous) { throw 'No previous API image' }
docker image tag $previous nut04-api:local-recovery
```

Verify compatibility with the current schema, issuer and policy. If rollback is needed in this same local project, pass a temporary override through standard input. This recreates only the API service.

```powershell
'{"services":{"api":{"image":"nut04-api:local-recovery"}}}' | docker compose -f compose.yaml -f - --profile dev up -d --no-build --no-deps --force-recreate api
docker compose --profile dev exec -T api curl -fsS http://localhost:4000/health
docker compose --profile dev logs --tail 50 api
```

Confirm the actual image ID and retest sign-in, a permitted synthetic read, a cross-tenant denial and the audit result. A subsequent normal Compose update uses the original configuration again.

## Database Migration Rollback

1. Freeze writers. Record the active migration, last good backup, audit head and outstanding withdrawals. Keep the old writer recoverable. Inspect both directions of the relevant [migration](../../db/migrations/).
2. Run `docker compose --profile ci run --rm db-check`. This uses a disposable database for migration, reversal, reapplication and [tenant tests](../../db/tests/tenant-boundaries.sql). It cannot establish backup recovery.
3. For a separate disposable dev database only, inspect `docker compose --profile dev run --rm migrate status`. After confirming the exact intended last migration and recoverability, rehearse `docker compose --profile dev run --rm migrate down` followed by `docker compose --profile dev run --rm migrate up`. A down migration can destroy data. Never use these commands on a shared or live database.
4. For persistent data use a reviewed forward correction or restore into an isolated target. Reapply withdrawals and reconcile revisions, orders, receipts and audit continuity before admitting one writer. Stop on any discrepancy. Keep evidence of elapsed recovery time and data loss.

Close only after the incident lead records containment, affected users, decisions, recovery results, owners and recurrence controls. Update [project status](../PROJECT_STATUS.md) with sanitized drill results.
