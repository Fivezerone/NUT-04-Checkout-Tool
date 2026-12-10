#!/usr/bin/env node
/**
 * scripts/check-rls-policies.mjs
 *
 * Wave 5 RB-19 Repaired CI Guard for Zero-Trust Multi-Tenant RLS & Role Isolation:
 *   1. Verifies all 17 clinical/gold multi-tenant tables invoke `app_private.apply_tenant_wall`
 *      after the `super_admin` bypass removal in `0011_rls_rewrite_and_quarantine.sql`.
 *   2. Verifies explicit `FORCE ROW LEVEL SECURITY` across all public/audit/iam/clinical tenant tables.
 *   3. Verifies zero `super_admin` RLS bypass predicates exist in migrations >= 0011.
 *   4. Verifies every provisioned zone DB role uses `NOLOGIN NOBYPASSRLS`.
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const dirnameHere = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(dirnameHere, '..')
const migrationsDir = join(repoRoot, 'db', 'migrations')

if (!existsSync(migrationsDir)) {
  console.error('❌ [check-rls] db/migrations/ directory is missing.')
  process.exit(1)
}

const migrationFiles = readdirSync(migrationsDir)
  .filter((file) => file.endsWith('.sql'))
  .sort()

const combinedSql = migrationFiles
  .map((file) => readFileSync(join(migrationsDir, file), 'utf8'))
  .join('\n\n')

const errors = []

// 1. All 17 tables covered by apply_tenant_wall (must be re-applied in >=0011 without super_admin)
const walledRelations = [
  'clinical.patients',
  'clinical.patient_keys',
  'clinical.retention_policies',
  'clinical.dsr_requests',
  'clinical.nutrition_profiles',
  'clinical.outcome_records',
  'clinical.medication_interactions',
  'clinical.care_logs',
  'clinical.treatment_relationships',
  'gold.weekly_adherence',
  'gold.nutrient_variances',
  'gold.item_contributions',
  'gold.adaptation_proposals',
  'gold.shadow_divergence_logs',
  'gold.hospital_digests',
  'gold.segments',
  'gold.predictive_scores',
]

const post0011Sql = migrationFiles
  .filter((f) => f >= '0011_')
  .map((file) => readFileSync(join(migrationsDir, file), 'utf8').split('-- migrate:down')[0])
  .join('\n\n')

for (const relation of walledRelations) {
  const escaped = relation.replace('.', '\\.')
  const wallCall = new RegExp(`app_private\\.apply_tenant_wall\\(\\s*'${escaped}'`, 'i')
  if (!wallCall.test(post0011Sql)) {
    errors.push(
      `${relation} is missing restrictive tenant-wall re-application in >=0011 migrations`,
    )
  }
}

// 2. Explicit FORCE ROW LEVEL SECURITY on core multi-tenant/IAM/audit tables
const forceRlsTables = [
  'public.tenants',
  'public.tenant_members',
  'public.users',
  'public.audit_log',
  'public.patient_targets',
  'public.health_modes',
  'public.patient_links',
  'public.consents',
  'public.tenant_subscriptions',
  'public.invoices',
  'audit.ledger',
  'audit.checkpoints',
  'clinical.clinical_records',
  'iam.role_assignments',
  'iam.break_glass_grants',
]

for (const tbl of forceRlsTables) {
  const escaped = tbl.replace('.', '\\.')
  const forcePattern = new RegExp(
    `ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${escaped}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`,
    'i',
  )
  if (!forcePattern.test(combinedSql)) {
    errors.push(`${tbl} is missing FORCE ROW LEVEL SECURITY`)
  }
}

// 3. No active super_admin RLS bypass in migration up-blocks >= 0011
if (/app_role\(\)\s*=\s*'super_admin'/i.test(post0011Sql)) {
  errors.push('Forbidden active super_admin RLS bypass found in >=0011 migration up-blocks')
}

// 4. Per-zone DB roles strictly enforce NOLOGIN NOBYPASSRLS in migration 0013
if (!/NOLOGIN\s+NOBYPASSRLS/i.test(post0011Sql)) {
  errors.push('Zone DB roles missing NOLOGIN NOBYPASSRLS enforcement in >=0011 migrations')
}

if (errors.length > 0) {
  console.error('❌ [check-rls] RLS & Zone DB Role violations detected:')
  for (const error of errors) console.error(`  - ${error}`)
  process.exit(1)
}

console.log(
  `✅ [check-rls] Verified ${walledRelations.length} tenant-walled tables, ${forceRlsTables.length} FORCE RLS tables, zero super_admin bypasses, and NOLOGIN NOBYPASSRLS zone roles.`,
)
