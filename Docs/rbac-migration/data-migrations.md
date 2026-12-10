# L6 `data-migrations.md` — `dbmate` Migration & Role/RLS Cutover Plan

> **Format rule:** All SQL migrations use `-- migrate:up` / `-- migrate:down` (`dbmate` manages transactions; omit bare `BEGIN`/`COMMIT` blocks). Never rewrite historical `audit.ledger` v1 rows.

## 1. Planned Migration Sequence (`0010`–`0013`)

| File | Wave | Summary | Reversibility (`-- migrate:down`) | Data Preservation |
|---|---|---|---|---|
| `db/migrations/0010_zero_trust_roles.sql` | **Wave 3 `T-3.2` (APPLIED & REVERSIBLE)** | Add `public.tenants.org_kind`; create `iam.roles` (18 human + 11 `svc:*` seeded), `iam.role_assignments` + `iam.enforce_sod()` (18 pairs, 4-eyes, KMPDC attestation check), `clinical.treatment_relationships`; add `tenant_members_role_transitional` mapping 5 1:1 legacy slugs & suspending `super_admin`/`tenant_admin`; add `audit.ledger` v2 columns (`hash_version`, `policy_*`, `purpose`). | `DROP COLUMN`/`DROP TABLE`/`DROP TRIGGER` + restore legacy roles (`migrate rollback` verified in 54ms). | 100% non-destructive (`ADD COLUMN`, quarantine suspends without delete). |
| `db/migrations/0011_rls_rewrite_and_quarantine.sql` | **Wave 3 `T-3.2` (APPLIED & REVERSIBLE)** | Remove `'super_admin'` bypass from `app_private.apply_tenant_wall`; re-apply `apply_tenant_wall` across all 16 existing clinical/gold wall tables + `clinical.treatment_relationships`; rewrite all legacy RLS policies in `public.*`, `clinical.*`, `audit.*` to canonical `role:*` slugs & DD-7 billing/compliance split. | Restores 0006 `apply_tenant_wall` definition & drops relationship policy (`migrate rollback` verified in 24ms). | Zero data loss; forward+rollback+forward tested on Postgres 16. |
| `db/migrations/0012_enclave_breakglass_quorum_persistence.sql` | **Wave 4 `T-4.2` (APPLIED & REVERSIBLE)** | Create `iam.break_glass_grants` (+ RLS), `iam.key_ceremonies`, `iam.key_ceremony_approvals` + `iam.enforce_quorum()`, `exchange.revoked_jtis`, `commercial.catalogue_entries` + `sponsorship_slots`, `gold.enclave_t4_cohort_inputs` + `enclave_t5_category_inputs`, `clinical.care_logs` P-16 columns (`source`/`realtime_ts`/`note_type`), `session_store` (`org_kind`/`org_id`/`roles`). | `DROP TABLE` / `DROP TRIGGER` / `DROP COLUMN` cleanly (`up` 472ms -> `rollback` 70ms -> `up` 163ms verified on Postgres 16). | Additive tables on empty dev stores; zero data loss. |
| `db/migrations/0013_contract_harden_zones_and_retire_premium.sql` | **Wave 5 `T-5.2` (APPLIED & REVERSIBLE)** | 1. Drop `tenant_members_role_transitional` and purge quarantined legacy rows; add `tenant_members_role_canonical` + `FORCE ROW LEVEL SECURITY` on `public.{tenants,tenant_members,users,audit_log}` and `iam.role_assignments`.<br>2. Update `catalog_release_publish`, drop empty `public.payments`, `public.catalog_premium`, `public.users.is_premium`.<br>3. Provision `zone1_clinical_rw`, `zone2_exchange_rw`, `zone3_commercial_rw`, `zone4_enclave_ro` (`NOLOGIN NOBYPASSRLS NOINHERIT`) and revoke `service_role` from `authenticator`. | `rollback` (`187.7ms`) -> `up` (`61.1ms`) & `.\bin\nut.ps1 db-reset` (`0001..0013`) verified on Postgres 16. | Aborts if non-empty `public.payments` or `public.catalog_premium` exists. |

---

## 2. Exact List of Tables Re-Applying `app_private.apply_tenant_wall(...)`

When `0012` replaces `app_private.apply_tenant_wall(target_table regclass)` (removing `app_private.app_role() = 'super_admin'`), it MUST invoke `PERFORM app_private.apply_tenant_wall(...)` on **all 16 existing wall tables** plus any new multi-tenant tables:
1. `clinical.patients` (`0006`)
2. `clinical.patient_keys` (`0006`)
3. `clinical.retention_policies` (`0006`)
4. `clinical.dsr_requests` (`0006`)
5. `clinical.nutrition_profiles` (`0007`)
6. `clinical.outcome_records` (`0007`)
7. `clinical.medication_interactions` (`0007`)
8. `clinical.care_logs` (`0007`)
9. `gold.weekly_adherence` (`0008`)
10. `gold.nutrient_variances` (`0008`)
11. `gold.item_contributions` (`0008`)
12. `gold.adaptation_proposals` (`0008`)
13. `gold.shadow_divergence_logs` (`0008`)
14. `gold.hospital_digests` (`0008`)
15. `gold.segments` (`0008`)
16. `gold.predictive_scores` (`0008`)
Plus explicit `FORCE ROW LEVEL SECURITY` verification on `public.tenants`, `public.tenant_members`, `public.users`, `public.audit_log`, `public.stream_events`, `public.patient_targets`, `public.health_modes`, `public.patient_links`, `public.consents`, `public.tenant_subscriptions`, `public.invoices`, `audit.ledger`, `audit.checkpoints`, `clinical.clinical_records`, `iam.role_assignments`, `iam.break_glass_grants`.

---

## 3. DB Role & Verification Checklist

- Every application/service/enclave Postgres role MUST satisfy `rolcanlogin = false` (except gateway `authenticator` or scoped API roles using `SET LOCAL ROLE`) and `rolbypassrls = false`.
- `.\bin\nut.ps1 db-reset` MUST succeed cleanly from empty DB (`0001`..`0013`), and `dbmate down` step-by-step rollback MUST be tested in Docker CI.
- `scripts/check-rls-policies.mjs` updated in Wave 5 to inspect **live migration SQL + `pg_policies` / `pg_class.relforcerowsecurity`** rather than stale hardcoded names.
