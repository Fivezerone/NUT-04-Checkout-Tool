# L6 `data-migrations.md` — `dbmate` Migration & Role/RLS Cutover Plan

> **Format rule:** All SQL migrations use `-- migrate:up` / `-- migrate:down` (`dbmate` manages transactions; omit bare `BEGIN`/`COMMIT` blocks). Never rewrite historical `audit.ledger` v1 rows.

## 1. Planned Migration Sequence (`0010`–`0013`)

| File | Wave | Summary | Reversibility (`-- migrate:down`) | Data Preservation |
|---|---|---|---|---|
| `db/migrations/0010_zero_trust_iam_foundation.sql` | Wave 3 (Expand) | Add `public.tenants.org_kind`; create `iam.roles` (18 human + `svc:*` seeded), `iam.role_assignments` + `iam.enforce_sod()` trigger, `clinical.treatment_relationships`, `iam.break_glass_grants`, `iam.key_ceremonies`, `iam.key_ceremony_approvals` + `iam.enforce_quorum()`, `exchange.revoked_jtis`; add `public.consent_register` C3 expiry/recipient validation and clean purpose enum compatibility; add `audit.ledger.hash_version smallint NOT NULL DEFAULT 1`. | `DROP TABLE` / `DROP TRIGGER` / `DROP COLUMN` in reverse order; retains `public.tenant_members` & existing rows. | 100% non-destructive (`ADD COLUMN IF NOT EXISTS`, new tables). |
| `db/migrations/0011_care_timelog_sponsorship_and_catalogue_gates.sql` | Wave 4 (Domain features) | Add `commercial.catalogue_reviews` (dual-reviewer tracking for `HIGH_CONFIDENCE`), `commercial.sponsorship_slots` (clinical-lead veto state & ceiling), add `channel`/`duration_minutes`/`staff_id`/`realtime_ts`/`source` integrity constraints on `clinical.care_logs` (or backfill before enforce), add `public.session_store.org_kind` & `org_id` + `roles` columns. | Drops new tables/columns and relaxed constraints cleanly. | `ADD COLUMN` with explicit backfill or defaults on empty dev tables. |
| `db/migrations/0012_canonical_roles_and_rls_cutover.sql` | Wave 3/4 Cutover (with dual-accept/new JWTs) | 1. Backfill `public.tenant_members.legacy_role`; map 5 1:1 roles (`patient`, `writing_clinician`, `viewing_dietician`, `compliance_auditor`, `commercial_stakeholder`) to `role:*` slugs; set `tenant_admin` / `super_admin` to `status='suspended'`; add transitional `CHECK (role LIKE 'role:%' OR role IN ('tenant_admin','super_admin'))`.<br>2. Replace `app_private.apply_tenant_wall(regclass)` removing `'super_admin'` bypass AND **re-apply `SELECT app_private.apply_tenant_wall(...)`** to every wall table (`0006` + `0007` + `0008`).<br>3. Rewrite all RLS policies in `0001`, `0004`, `0005`, `0006`, `0008` to check canonical `role:*` slugs & remove `super_admin`/`tenant_admin` overrides (removing `health_modes` & `patient_targets` admin access). | Restores prior RLS policies & `apply_tenant_wall` with `super_admin`, restores `role = legacy_role`, drops transitional check. | Reversible via `legacy_role` column; quarantine does not delete rows. |
| `db/migrations/0013_contract_harden_zones_and_retire_premium.sql` | Wave 5 (Contract) | 1. Drop `tenant_members_role_transitional` and purge quarantined legacy `tenant_admin`/`super_admin` rows (only after W7 migration verified).<br>2. Drop `public.payments`, `public.catalog_premium`, `public.users.is_premium` (guarded: abort if `COUNT(*) > 0`).<br>3. Provision per-zone non-login DB roles (`zone1_clinical_rw`, `zone2_exchange_rw`, `zone3_commercial_rw`, `zone4_enclave_ro`, `enclave_t4_ro`, `enclave_t5_ro`) with `NOLOGIN NOBYPASSRLS`; revoke `authenticator` wildcard password if replaced via `POSTGRES_AUTH_SCRAM`; ensure `svc_*` least-privilege grants. | Recreates empty dropped tables/cols if down-migrated (when originally empty) and revokes zone roles. | Aborts if non-empty `public.payments` exists. |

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
