// services/api/src/pg-store.mjs
// PostgreSQL 16 Persistent Store for NutriScore API, BFF, Telemetry Gateway, Consent & Audit.
// Replaces in-memory-only persistence in cluster/Docker/production runtime.
// References: Spec §2.1, §5.3, §5.4; AGENTS.md Rules 1, 3, 5.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import pg from 'pg'
import { inTenant } from './clinical-repository.mjs'
import { normalizePurpose } from './consent-register.mjs'
import { ingestVerifiedBatch } from './exchange/event-proof.mjs'
import { computeCadAuditRowHash, INITIAL_PREV_HASH } from './audit/verifier.mjs'

const { Pool } = pg
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function isUuid(val) {
  return typeof val === 'string' && UUID_RE.test(val)
}

export class PostgresTelemetryStore {
  constructor(options = {}) {
    const connectionString = options.connectionString || process.env.DATABASE_URL
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresTelemetryStore')
    }
    this.pool = options.pool || new Pool({ connectionString, max: options.maxPool || 20 })
    this.healthy = true
    this.queueDepth = 0
    this._countsCache = { bronze: 0, shadow: 0, updatedAtMs: 0 }
    this._countsTtlMs = options.countsTtlMs || 15_000
  }

  async close() {
    await this.pool.end()
  }

  async ping() {
    const res = await this.pool.query('SELECT 1 AS ok')
    this.healthy = res.rows?.[0]?.ok === 1
    return this.healthy
  }

  async pingSchema() {
    const res = await this.pool.query(
      `SELECT 1 AS ok, to_regclass('public.tenants') IS NOT NULL AS has_tenants,
              to_regclass('public.telemetry_bronze') IS NOT NULL AS has_bronze`,
    )
    const row = res.rows?.[0]
    return Boolean(row?.ok === 1 && row?.has_tenants && row?.has_bronze)
  }

  setHealthy(status) {
    this.healthy = Boolean(status)
  }

  setQueueDepth(depth) {
    this.queueDepth = Math.max(0, depth)
  }

  getQueueDepth() {
    return this.queueDepth
  }

  // --- Tenants ---

  async ensureTenantRecord(tenantId, fallbackName = 'Clinical Organization') {
    if (!tenantId || tenantId === '00000000-0000-0000-0000-000000000000') {
      return {
        id: '00000000-0000-0000-0000-000000000000',
        name: 'Platform Workspace',
        slug: 'platform-workspace',
        status: 'active',
        config: { small_cell_k: 20, language: 'en', is_platform_default: true },
        config_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
    }

    const existing = await this.getTenant(tenantId)
    if (existing) return existing

    const slug =
      String(fallbackName)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) || `tenant-${String(tenantId).slice(0, 8)}`

    const res = await this.pool.query(
      `INSERT INTO public.tenants (id, name, slug, status, config, config_version)
       VALUES ($1::uuid, $2, $3, 'active', $4::jsonb, 1)
       ON CONFLICT (id) DO UPDATE SET updated_at = now()
       RETURNING id, name, slug, status, config, config_version, created_at, updated_at`,
      [
        tenantId,
        fallbackName,
        `${slug}-${String(tenantId).slice(0, 6)}`.slice(0, 48),
        JSON.stringify({ rule_pack: 'cardio_metabolic', language: 'en', small_cell_k: 20 }),
      ],
    )
    return res.rows[0]
  }

  async listTenants() {
    const res = await this.pool.query(
      'SELECT id, name, slug, status, config, config_version, created_at, updated_at FROM public.tenants ORDER BY created_at DESC',
    )
    return res.rows
  }

  async getTenant(tenantId) {
    if (!isUuid(tenantId) || tenantId === '00000000-0000-0000-0000-000000000000') return null
    const res = await this.pool.query(
      'SELECT id, name, slug, status, config, config_version, created_at, updated_at FROM public.tenants WHERE id = $1::uuid',
      [tenantId],
    )
    return res.rows[0] || null
  }

  async updateTenantSettings(tenantId, patch) {
    const current = await this.ensureTenantRecord(tenantId)
    const nextConfig = { ...current.config, ...(patch.config || {}) }
    if (nextConfig.small_cell_k !== undefined) {
      nextConfig.small_cell_k = Math.max(20, Number(nextConfig.small_cell_k) || 20)
    }
    const nextName = patch.name ? String(patch.name).trim() : current.name
    const res = await this.pool.query(
      `UPDATE public.tenants
       SET name = $2, config = $3::jsonb, config_version = config_version + 1, updated_at = now()
       WHERE id = $1::uuid
       RETURNING id, name, slug, status, config, config_version, created_at, updated_at`,
      [tenantId, nextName, JSON.stringify(nextConfig)],
    )
    return res.rows[0]
  }

  // --- Staff & Members ---

  async listMembers(tenantId) {
    if (!isUuid(tenantId) || tenantId === '00000000-0000-0000-0000-000000000000') {
      return []
    }
    const res = await this.pool.query(
      `SELECT tenant_id, user_id, email, role, licence_number, licence_expiry, licence_verified, status, created_at
       FROM public.tenant_members WHERE tenant_id = $1::uuid ORDER BY created_at DESC`,
      [tenantId],
    )
    return res.rows
  }

  async inviteMember(tenantId, { email, role, licenceNumber }) {
    await this.ensureTenantRecord(tenantId)
    const inviteId = randomUUID()
    const res = await this.pool.query(
      `INSERT INTO public.tenant_members (tenant_id, user_id, email, role, licence_number, licence_verified, status)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, false, 'invited')
       RETURNING tenant_id, user_id, email, role, licence_number, licence_verified, status, created_at`,
      [
        tenantId,
        inviteId,
        String(email).trim(),
        role,
        licenceNumber ? String(licenceNumber).trim() : null,
      ],
    )
    return res.rows[0]
  }

  async updateMember(tenantId, userId, patch) {
    const res = await this.pool.query(
      `UPDATE public.tenant_members
       SET status = COALESCE($3, status),
           licence_verified = COALESCE($4, licence_verified)
       WHERE tenant_id = $1::uuid AND user_id = $2::uuid
       RETURNING tenant_id, user_id, email, role, licence_number, licence_verified, status, created_at`,
      [
        tenantId,
        userId,
        patch.status || null,
        typeof patch.licence_verified === 'boolean' ? patch.licence_verified : null,
      ],
    )
    return res.rows[0] || null
  }

  // --- Targets ---

  async listTargets(tenantId, subject = null) {
    if (!isUuid(tenantId) || tenantId === '00000000-0000-0000-0000-000000000000') return []
    const res = await this.pool.query(
      `SELECT * FROM public.patient_targets WHERE tenant_id = $1::uuid AND ($2::text IS NULL OR subject_ref=$2) ORDER BY created_at DESC`,
      [tenantId, subject],
    )
    return res.rows
  }

  async targetScope(tenantId, targetId) {
    if (!isUuid(tenantId) || !isUuid(targetId)) return null
    const { rows } = await this.pool.query(
      'SELECT subject_ref,set_by FROM public.patient_targets WHERE tenant_id=$1 AND target_id=$2',
      [tenantId, targetId],
    )
    return rows[0] ?? null
  }

  async createTarget(tenantId, payload, actorId) {
    await this.ensureTenantRecord(tenantId)
    const requiresCosign = [
      'PotassiumMG',
      'PhosphorusMG',
      'potassium_mg',
      'phosphorus_mg',
    ].includes(payload.nutrient_code)
    const status = requiresCosign ? 'pending_cosign' : 'active'
    const res = await this.pool.query(
      `INSERT INTO public.patient_targets (
         tenant_id, version, scope, subject_ref, nutrient_code, unit, basis,
         comparator, value, value_max, severity, valid_from, valid_to, status, set_by, evidence_ref, reason
       ) VALUES (
         $1::uuid, 1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
         COALESCE($11::date, CURRENT_DATE), $12::date, $13, $14, $15, $16
       ) RETURNING *`,
      [
        tenantId,
        payload.scope || 'patient',
        payload.subject_ref || 'tenant-wide',
        payload.nutrient_code,
        payload.unit || 'mg',
        payload.basis || 'per_day',
        payload.comparator || 'lte',
        Number(payload.value),
        payload.value_max !== undefined ? Number(payload.value_max) : null,
        payload.severity || 'caution',
        payload.valid_from || null,
        payload.valid_to || null,
        status,
        String(actorId),
        payload.evidence_ref || null,
        String(payload.reason || ''),
      ],
    )
    return res.rows[0]
  }

  async cosignTarget(tenantId, targetId, actorId) {
    const existing = await this.pool.query(
      'SELECT * FROM public.patient_targets WHERE tenant_id = $1::uuid AND target_id = $2::uuid',
      [tenantId, targetId],
    )
    const row = existing.rows[0]
    if (!row) return { error: 'NOT_FOUND' }
    if (String(row.set_by) === String(actorId)) return { error: 'SELF_COSIGN_FORBIDDEN' }

    const res = await this.pool.query(
      `UPDATE public.patient_targets
       SET status = 'active', cosigned_by = $3
       WHERE tenant_id = $1::uuid AND target_id = $2::uuid
         AND status = 'pending_cosign' AND cosigned_by IS NULL AND set_by <> $3
       RETURNING *`,
      [tenantId, targetId, String(actorId)],
    )
    return res.rowCount ? { target: res.rows[0] } : { error: 'NOT_PENDING' }
  }

  // --- Health Modes ---

  async listHealthModes(tenantId) {
    if (!tenantId || tenantId === '00000000-0000-0000-0000-000000000000') {
      const res = await this.pool.query(
        'SELECT * FROM public.health_modes ORDER BY updated_at DESC',
      )
      return res.rows
    }
    if (!isUuid(tenantId)) return []
    const res = await this.pool.query(
      'SELECT * FROM public.health_modes WHERE tenant_id = $1::uuid ORDER BY updated_at DESC',
      [tenantId],
    )
    return res.rows
  }

  async createHealthMode(tenantId, payload) {
    await this.ensureTenantRecord(tenantId)
    const res = await this.pool.query(
      `INSERT INTO public.health_modes (tenant_id, code, name, version, status, description, rules)
       VALUES ($1::uuid, $2, $3, 1, $4, $5, $6::jsonb)
       RETURNING *`,
      [
        tenantId,
        payload.code || `mode_${Date.now()}`,
        payload.name || 'Custom Clinical Mode',
        payload.status || 'active',
        payload.description || '',
        JSON.stringify(Array.isArray(payload.rules) ? payload.rules : []),
      ],
    )
    return res.rows[0]
  }

  async upsertHealthMode(tenantId, payload) {
    if (payload.id) {
      const updated = await this.updateHealthMode(tenantId, payload.id, payload)
      if (updated) return updated
    }
    return this.createHealthMode(tenantId, payload)
  }

  async updateHealthMode(tenantId, id, patch) {
    const res = await this.pool.query(
      `UPDATE public.health_modes
       SET name = COALESCE($3, name),
           status = COALESCE($4, status),
           description = COALESCE($5, description),
           rules = COALESCE($6::jsonb, rules),
           version = version + 1,
           updated_at = now()
       WHERE tenant_id = $1::uuid AND id = $2::uuid
       RETURNING *`,
      [
        tenantId,
        id,
        patch.name || null,
        patch.status || null,
        patch.description ?? null,
        Array.isArray(patch.rules) ? JSON.stringify(patch.rules) : null,
      ],
    )
    return res.rows[0] || null
  }

  // --- Patient Links & Consents ---

  async listPatientLinks(tenantId, actor = null) {
    if (!isUuid(tenantId) || tenantId === '00000000-0000-0000-0000-000000000000') return []
    return inTenant(
      this.pool,
      tenantId,
      async (db) => {
        const res = await db.query(
          `SELECT id, tenant_id, patient_ref AS "patientRef", clinician_id AS "clinicianId",
              clinician_name AS "clinicianName",
              CASE WHEN status='pending' AND expires_at<=now() THEN 'expired' ELSE status END AS status,
              expires_at AS "expiresAt", confirmed_at AS "confirmedAt", created_at
       FROM public.patient_links WHERE tenant_id = $1::uuid ORDER BY created_at DESC`,
          [tenantId],
        )
        return res.rows
      },
      actor?.user_id,
      actor?.app_role,
    )
  }

  async createPatientLink(tenantId, { patientRef, clinicianId, clinicianName }) {
    const code = `NS-${randomBytes(16).toString('hex').toUpperCase()}`
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString()
    const res = await inTenant(
      this.pool,
      tenantId,
      (db) =>
        db.query(
          `INSERT INTO public.patient_links (tenant_id, code, patient_ref, clinician_id, clinician_name, status, expires_at)
       VALUES ($1::uuid, $2, $3, $4, $5, 'pending', $6::timestamptz)
       RETURNING id, tenant_id, patient_ref AS "patientRef", clinician_id AS "clinicianId",
                 clinician_name AS "clinicianName", status, expires_at AS "expiresAt"`,
          [
            tenantId,
            createHash('sha256').update(code).digest('hex'),
            patientRef,
            String(clinicianId),
            clinicianName || 'Clinician',
            expiresAt,
          ],
        ),
      clinicianId,
      'role:writing_clinician',
    )
    return { ...res.rows[0], code }
  }

  async consumePatientLink(code, nowMs = Date.now(), receipt = null) {
    const normalizedCode = String(code || '').trim()
    if (
      !/^NS-[A-F0-9]{32}$/.test(normalizedCode) ||
      !receipt?.tenant_id ||
      !receipt.patient_ref ||
      receipt.purpose !== 'C1' ||
      receipt.state !== 'active' ||
      receipt.revoked_at ||
      !(Date.parse(receipt.granted_at) <= nowMs) ||
      (receipt.expires_at && !(Date.parse(receipt.expires_at) > nowMs))
    )
      return null
    const digest = createHash('sha256').update(normalizedCode).digest('hex')
    return inTenant(this.pool, receipt.tenant_id, async (db) => {
      await db.query(
        "SELECT set_config('nut.link_subject',$1,true),set_config('nut.link_digest',$2,true)",
        [receipt.patient_ref, digest],
      )
      const { rows } = await db.query(
        `UPDATE public.patient_links SET status='confirmed', confirmed_at=now()
         WHERE code=$1 AND tenant_id=$2 AND patient_ref=$3 AND status='pending' AND expires_at>now()
         RETURNING id, tenant_id AS "tenantId", patient_ref AS "patientRef"`,
        [digest, receipt.tenant_id, receipt.patient_ref],
      )
      return rows[0] ?? null
    })
  }

  async listTenantConsents(tenantId, actor = null) {
    if (!isUuid(tenantId) || tenantId === '00000000-0000-0000-0000-000000000000') return []
    return inTenant(
      this.pool,
      tenantId,
      async (db) => {
        const { rows } = await db.query(
          `WITH receipts AS (
          SELECT consent_ref AS id, patient_ref AS "patientRef",
            CASE purpose WHEN 'C1' THEN 'clinician_link' WHEN 'C2' THEN 'purchase_timeline'
              WHEN 'C3' THEN 'payer_sharing' WHEN 'C4' THEN 'de_identified_aggregates' END AS purpose,
            CASE WHEN revoked_at IS NOT NULL THEN 'revoked'
              WHEN expires_at <= now() THEN 'expired' ELSE state END AS status,
            granted_at AS "grantedAt", revoked_at AS "revokedAt", consent_ref,
            CASE WHEN purpose='C3' THEN recipients[1] END AS recipient
          FROM public.consent_register WHERE tenant_id=$1::uuid::text
        )
        SELECT * FROM receipts
        UNION ALL
        SELECT c.id::text,c.patient_ref,c.purpose,c.status,c.granted_at,c.revoked_at,NULL,NULL
        FROM public.consents c WHERE c.tenant_id=$1::uuid AND c.purpose <> 'diary'
          AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r."patientRef"=c.patient_ref AND r.purpose=c.purpose)
        ORDER BY "grantedAt" DESC NULLS LAST`,
          [tenantId],
        )
        return rows
      },
      actor?.user_id,
      actor?.app_role,
    )
  }

  async revokeTenantConsent(tenant, subject, purpose, receipt = null) {
    const code = normalizePurpose(purpose)
    if (!code || !subject || (code === 'C3' && !receipt)) throw new Error('RECEIPT_REQUIRED')
    const legacy = { C1: 'clinician_link', C2: 'purchase_timeline', C4: 'de_identified_aggregates' }
    return inTenant(this.pool, tenant, async (db) => {
      const { rows } = await db.query(
        `UPDATE public.consent_register SET revoked_at=now(),state='revoked',updated_at=now()
         WHERE tenant_id=$1 AND patient_ref=$2 AND purpose=$3 AND revoked_at IS NULL
           AND ($4::text IS NULL OR consent_ref=$4) RETURNING *`,
        [tenant, subject, code, receipt],
      )
      if (receipt && !rows.length) return null
      const result = await db.query(
        `UPDATE public.consents SET status='revoked',revoked_at=now()
         WHERE tenant_id=$1 AND patient_ref=$2 AND purpose=$3 AND status='active'
         AND NOT EXISTS (SELECT 1 FROM public.consent_register
           WHERE patient_ref=$2 AND tenant_id=$1::uuid::text AND purpose=$4 AND state='active')
         RETURNING *,patient_ref AS "patientRef"`,
        [tenant, subject, legacy[code] ?? null, code],
      )
      const revoked = []
      for (const row of rows) {
        if (code === 'C1') {
          const tokens = await db.query(
            `INSERT INTO exchange.token_revocations (jti,subject_ref,consent_ref,reason)
             SELECT jti,subject_ref,c1,'c1_consent_revoked' FROM exchange.device_grants
             WHERE tenant_id=$1 AND c1=$2 AND subject_ref=$3
             ON CONFLICT (jti) DO NOTHING RETURNING jti`,
            [tenant, row.consent_ref, subject],
          )
          revoked.push(...tokens.rows.map((t) => t.jti))
        }
        await db.query(
          `INSERT INTO exchange.revocation_notices (consent_ref,recipient,status)
           SELECT $1,unnest($2::text[]),'pending'`,
          [row.consent_ref, row.recipients?.length ? row.recipients : ['platform-enclave']],
        )
      }
      return rows.length ? { ...rows[0], revoked_jtis: revoked } : (result.rows[0] ?? null)
    })
  }

  async cryptoShredPatient(tenantId, patientRef, reason = 'DPA s.40 erasure') {
    const res = await this.pool.query(
      `SELECT clinical.crypto_shred_patient($1::uuid, $2::uuid, $3) AS shred_token`,
      [tenantId, patientRef, reason],
    )
    return { shredToken: res.rows[0].shred_token }
  }

  // --- Billing ---

  async getBillingSummary(tenantId) {
    await this.ensureTenantRecord(tenantId)
    await this.pool.query(
      `INSERT INTO public.tenant_subscriptions (tenant_id, plan, status, grace_days_left, current_period_end)
       VALUES ($1::uuid, 'clinic_monthly', 'active', 0, now() + interval '30 days')
       ON CONFLICT (tenant_id) DO NOTHING`,
      [tenantId],
    )
    const subRes = await this.pool.query(
      'SELECT * FROM public.tenant_subscriptions WHERE tenant_id = $1::uuid',
      [tenantId],
    )
    const invRes = await this.pool.query(
      'SELECT * FROM public.invoices WHERE tenant_id = $1::uuid ORDER BY created_at DESC',
      [tenantId],
    )
    return {
      subscription: {
        ...subRes.rows[0],
        current_period: new Date().toISOString().slice(0, 7),
      },
      invoices: invRes.rows,
    }
  }

  async initiateBillingStk(tenantId, payload) {
    const planPrices = { clinic_monthly: 15000, clinic_quarterly: 40000, clinic_annual: 145000 }
    return this.recordStkPush(tenantId, {
      plan: payload.plan || 'clinic_monthly',
      amountKes: payload.amountKes || planPrices[payload.plan] || 15000,
    })
  }

  async recordStkPush(tenantId, { plan, amountKes = 15000 }) {
    await this.ensureTenantRecord(tenantId)
    const invId = `INV-${Date.now()}-${randomBytes(2).toString('hex').toUpperCase()}`
    const receipt = `STK-${randomBytes(4).toString('hex').toUpperCase()}`
    const period = new Date().toISOString().slice(0, 7)

    await this.pool.query(
      `INSERT INTO public.tenant_subscriptions (tenant_id, plan, status, grace_days_left, current_period_end, updated_at)
       VALUES ($1::uuid, $2, 'active', 0, now() + interval '30 days', now())
       ON CONFLICT (tenant_id) DO UPDATE SET plan = $2, status = 'active', grace_days_left = 0, updated_at = now()`,
      [tenantId, plan || 'clinic_monthly'],
    )
    const invRes = await this.pool.query(
      `INSERT INTO public.invoices (id, tenant_id, period, amount_kes, status, receipt, method)
       VALUES ($1, $2::uuid, $3, $4, 'paid', $5, 'mpesa_stk')
       RETURNING *`,
      [invId, tenantId, period, Number(amountKes), receipt],
    )
    return { invoice: invRes.rows[0], summary: await this.getBillingSummary(tenantId) }
  }

  // --- Audit Ledger & Checkpoints ---

  async appendCadAudit(tenantId, entry) {
    const hashVersion = entry.hash_version !== undefined ? Number(entry.hash_version) : 2
    if (hashVersion === 2) {
      if (!entry.policy_decision || !['allow', 'deny'].includes(String(entry.policy_decision))) {
        throw new Error(
          'AUDIT_MISSING_POLICY_DECISION: policy_decision (allow|deny) is mandatory for hash_version=2 audit rows',
        )
      }
      if (!entry.policy_ver || !entry.policy_rule || !entry.purpose) {
        throw new Error(
          'AUDIT_MISSING_POLICY_ATTESTATION: policy_ver, policy_rule, and purpose are mandatory for hash_version=2 audit rows',
        )
      }
    }
    const tId = String(tenantId || '00000000-0000-0000-0000-000000000000')
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`audit_ledger_${tId}`])
      const prevRes = await client.query(
        'SELECT seq, tenant_seq, row_hash FROM audit.ledger WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 1',
        [tId],
      )
      const prevHash = prevRes.rows[0]?.row_hash || INITIAL_PREV_HASH
      const countRes = await client.query(
        'SELECT COUNT(*)::bigint AS total FROM audit.ledger WHERE tenant_id = $1',
        [tId],
      )
      const tenantSeq = Number(countRes.rows[0]?.total || 0) + 1
      const seqRes = await client.query(
        "SELECT nextval(pg_get_serial_sequence('audit.ledger', 'seq')) AS next_seq",
      )
      const seq = Number(seqRes.rows[0].next_seq)
      const eventId = entry.event_id || randomUUID()
      const occurredAt = new Date().toISOString()

      const payload = {
        seq: tenantSeq,
        event_id: eventId,
        hash_version: hashVersion,
        tenant_id: tId,
        occurred_at: occurredAt,
        actor_id: String(entry.actor_id),
        actor_role: String(entry.actor_role),
        session_id: entry.session_id || null,
        action: String(entry.action),
        mutation_type: entry.mutation_type || 'read',
        resource_type: entry.resource_type || 'unknown',
        resource_id: entry.resource_id ? String(entry.resource_id) : null,
        subject_ref: entry.subject_ref ? String(entry.subject_ref) : null,
        reason: String(entry.reason || ''),
        purpose: entry.purpose || null,
        policy_ver: entry.policy_ver || null,
        policy_rule: entry.policy_rule || null,
        policy_decision: entry.policy_decision || null,
        prev_hash: prevHash,
      }
      const rowHash = computeCadAuditRowHash(payload)

      const ins = await client.query(
        `INSERT INTO audit.ledger (
           seq, tenant_seq, event_id, hash_version, chain_id, tenant_id, occurred_at,
           actor_ref, actor_role, actor_code_ver, session_id,
           purpose, action, mutation_type, resource_type, resource_id, resource_ref, subject_ref,
           before_hash, after_hash, policy_ver, policy_rule, policy_decision, reason, prev_hash, row_hash
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7::timestamptz,
           $8, $9, $10, $11,
           $12, $13, $14, $15, $16, $17, $18,
           $19, $20, $21, $22, $23, $24, $25, $26
         )
         RETURNING seq, tenant_seq, event_id, hash_version, chain_id, tenant_id, occurred_at,
                   actor_ref AS actor_id, actor_role, session_id, action, mutation_type,
                   resource_type, resource_id, purpose, resource_ref, subject_ref,
                   policy_ver, policy_rule, policy_decision, reason, prev_hash, row_hash`,
        [
          seq,
          tenantSeq,
          eventId,
          hashVersion,
          entry.chain_id || 'platform',
          tId,
          occurredAt,
          payload.actor_id,
          payload.actor_role,
          entry.code_ver || 'api@1.0.0',
          payload.session_id,
          payload.purpose,
          payload.action,
          payload.mutation_type,
          payload.resource_type,
          payload.resource_id,
          `${payload.resource_type}${payload.resource_id ? '/' + payload.resource_id : ''}`,
          payload.subject_ref,
          entry.before_hash || null,
          entry.after_hash || null,
          payload.policy_ver,
          payload.policy_rule,
          payload.policy_decision,
          payload.reason,
          prevHash,
          rowHash,
        ],
      )
      await client.query('COMMIT')
      const inserted = ins.rows[0]
      return {
        ...inserted,
        seq: Number(inserted.tenant_seq ?? inserted.seq),
        global_seq: Number(inserted.seq),
        hash_version: Number(inserted.hash_version ?? hashVersion),
        occurred_at:
          inserted.occurred_at instanceof Date
            ? inserted.occurred_at.toISOString()
            : String(inserted.occurred_at),
      }
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }
  }

  async listCadAudit(tenantId, limit = 100) {
    const mapAuditRow = (row) => ({
      ...row,
      event_id: row.event_id || `ev-${row.seq}`,
      seq: Number(row.tenant_seq ?? row.seq),
      global_seq: Number(row.seq),
      hash_version: Number(row.hash_version ?? 1),
      mutation_type: row.mutation_type || 'read',
      resource_type: row.resource_type || row.resource_ref || 'unknown',
      occurred_at:
        row.occurred_at instanceof Date ? row.occurred_at.toISOString() : String(row.occurred_at),
    })
    if (!tenantId || tenantId === 'all') {
      const res = await this.pool.query(
        `SELECT seq, tenant_seq, event_id, hash_version, chain_id, tenant_id, occurred_at,
                actor_ref AS actor_id, actor_role, session_id, action, mutation_type,
                resource_type, resource_id, purpose, resource_ref, subject_ref,
                policy_ver, policy_rule, policy_decision, reason, prev_hash, row_hash
         FROM audit.ledger ORDER BY seq DESC LIMIT $1`,
        [limit],
      )
      return res.rows.map(mapAuditRow)
    }
    const res = await this.pool.query(
      `SELECT seq, tenant_seq, event_id, hash_version, chain_id, tenant_id, occurred_at,
              actor_ref AS actor_id, actor_role, session_id, action, mutation_type,
              resource_type, resource_id, purpose, resource_ref, subject_ref,
              policy_ver, policy_rule, policy_decision, reason, prev_hash, row_hash
       FROM audit.ledger WHERE tenant_id = $1 ORDER BY seq DESC LIMIT $2`,
      [String(tenantId), limit],
    )
    return res.rows.map(mapAuditRow)
  }

  async listAuditEntriesAfterSeq(afterSeq = 0, limit = 5000) {
    const res = await this.pool.query(
      `SELECT seq, chain_id, tenant_id, occurred_at, actor_ref, actor_role, action,
              purpose, resource_ref, subject_ref, policy_ver, policy_rule, policy_decision,
              reason, prev_hash, row_hash
       FROM audit.ledger WHERE seq > $1 ORDER BY seq ASC LIMIT $2`,
      [afterSeq, limit],
    )
    return res.rows
  }

  async saveAuditCheckpoint(cp) {
    const res = await this.pool.query(
      `INSERT INTO audit.checkpoints (
         chain_id, epoch, seq_from, seq_to, leaf_count, merkle_root, signature, kid, worm_uri, anchored_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz)
       ON CONFLICT (chain_id, epoch) DO NOTHING
       RETURNING *`,
      [
        cp.chain_id,
        cp.epoch,
        cp.seq_from,
        cp.seq_to,
        cp.leaf_count,
        cp.merkle_root,
        cp.signature,
        cp.kid,
        cp.worm_uri || null,
        cp.anchored_at,
      ],
    )
    return res.rows[0] || cp
  }

  async listAuditCheckpoints(chainId = 'platform', limit = 1000) {
    const res = await this.pool.query(
      'SELECT * FROM audit.checkpoints WHERE chain_id = $1 ORDER BY epoch ASC LIMIT $2',
      [chainId, limit],
    )
    return res.rows
  }

  // --- Patient Directory & Overview ---

  async getPatientDirectory(tenantId, actor = null) {
    const links = (await this.listPatientLinks(tenantId, actor)).filter(
      (l) => l.status === 'confirmed',
    )
    const consents = await this.listTenantConsents(tenantId, actor)
    const targets = await this.listTargets(tenantId)
    return links.map((link) => ({
      id: link.id,
      patient_ref: link.patientRef,
      display_name: link.patientRef,
      care_team: [link.clinicianName],
      consent_status: consents.some(
        (c) =>
          c.patientRef === link.patientRef &&
          c.purpose === 'clinician_link' &&
          c.status === 'active',
      )
        ? 'active'
        : 'revoked',
      active_targets: targets.filter(
        (t) => t.subject_ref === link.patientRef && t.status === 'active',
      ),
    }))
  }

  async getOverviewMetrics(tenantId) {
    const [members, links, targets] = await Promise.all([
      this.listMembers(tenantId),
      this.listPatientLinks(tenantId),
      this.listTargets(tenantId),
    ])
    return {
      active_staff: members.filter((m) => m.status === 'active').length,
      pending_invites: members.filter((m) => m.status === 'invited').length,
      licences_due: members.filter((m) => !m.licence_verified || m.status === 'invited').length,
      active_links: links.filter((l) => l.status === 'confirmed').length,
      pending_cosign: targets.filter((t) => t.status === 'pending_cosign').length,
      total_targets: targets.length,
    }
  }

  async treatmentRelationship(tenant, clinician, subject) {
    if (!isUuid(tenant)) return null
    return inTenant(
      this.pool,
      tenant,
      async (db) => {
        const { rows } = await db.query(
          `SELECT true AS active, can_write FROM clinical.treatment_relationships
         WHERE tenant_id=$1 AND clinician_id::text=$2 AND patient_ref=$3
           AND established_at<=now() AND (ended_at IS NULL OR ended_at>now())`,
          [tenant, clinician, subject],
        )
        return rows[0] ?? null
      },
      clinician,
    )
  }

  async activeGrant(actor, subject, tenant, zone) {
    if (!actor || !subject || !tenant || ![1, 2].includes(zone)) return null
    return inTenant(this.pool, tenant, async (db) => {
      const { rows } = await db.query(
        `SELECT grant_id, reason, ttl_seconds AS ttl_s, approver_id FROM iam.break_glass_grants
         WHERE tenant_id=$1 AND requester_id=$2 AND patient_ref=$3 AND scope=$4
           AND status='active' AND approver_id<>requester_id AND alerted_at IS NOT NULL
           AND granted_at<=now() AND expires_at>now() AND ttl_seconds BETWEEN 60 AND 14400
         ORDER BY expires_at DESC LIMIT 1`,
        [tenant, actor, subject, 'zone' + zone + '_read'],
      )
      return rows[0] ?? null
    })
  }

  async saveConsent(entry) {
    const res = await this.pool.query(
      `INSERT INTO public.consent_register (
         consent_ref, patient_ref, tenant_id, purpose, scope, notice_hash,
         language, method, witness_staff_id, guardian_ref, recipients, evidence_hash,
         state, granted_at, expires_at, revoked_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text[], $12, $13,
         COALESCE($14::timestamptz, now()), $15::timestamptz, $16::timestamptz
       )
       ON CONFLICT (consent_ref) DO NOTHING
       RETURNING *`,
      [
        String(entry.consent_ref),
        String(entry.patient_ref),
        entry.tenant_id ? String(entry.tenant_id) : null,
        String(entry.purpose),
        entry.scope ? String(entry.scope) : null,
        String(entry.notice_hash),
        entry.language === 'sw' ? 'sw' : 'en',
        entry.method || 'self',
        entry.witness_staff_id || null,
        entry.guardian_ref || null,
        Array.isArray(entry.recipients) ? entry.recipients : [],
        entry.evidence_hash || null,
        entry.revoked_at ? 'revoked' : 'active',
        entry.granted_at || null,
        entry.expires_at || null,
        entry.revoked_at || null,
      ],
    )
    if (!res.rows[0]) throw new Error('CONSENT_RECEIPT_IMMUTABLE')
    return res.rows[0]
  }

  async getConsent(consentRef) {
    const res = await this.pool.query(
      'SELECT * FROM public.consent_register WHERE consent_ref = $1',
      [consentRef],
    )
    return res.rows[0] || null
  }

  async listConsentsByPatient(patientRef, tenantId) {
    const res = await this.pool.query(
      'SELECT * FROM public.consent_register WHERE patient_ref=$1 AND tenant_id=$2 ORDER BY granted_at DESC',
      [patientRef, tenantId],
    )
    return res.rows
  }

  async listPatientTelemetry({ consentRefs = [], tenantId, subjectRef } = {}) {
    if (!tenantId || !subjectRef || !consentRefs.length) return []
    const res = await this.pool.query(
      `SELECT tb.* FROM public.telemetry_bronze tb
       JOIN public.consent_register c ON c.consent_ref=tb.consent_ref
       WHERE c.tenant_id=$1 AND c.patient_ref=$2 AND c.purpose='C2'
         AND c.consent_ref=ANY($3::text[]) AND tb.occurred_at>=now()-interval '90 days'
       ORDER BY tb.occurred_at DESC LIMIT 500`,
      [tenantId, subjectRef, consentRefs],
    )
    return res.rows
  }

  async revokeConsent(consentRef) {
    const entry = await this.getConsent(consentRef)
    if (!entry || entry.revoked_at) return entry
    return this.revokeTenantConsent(entry.tenant_id, entry.patient_ref, entry.purpose, consentRef)
  }

  // --- Revocations & Sessions ---

  async listRevocationsSince(sinceIso = null) {
    if (sinceIso) {
      const res = await this.pool.query(
        'SELECT jti, subject_ref, consent_ref, reason, revoked_at FROM exchange.token_revocations WHERE revoked_at > $1::timestamptz ORDER BY revoked_at ASC',
        [sinceIso],
      )
      return res.rows
    }
    const res = await this.pool.query(
      'SELECT jti, subject_ref, consent_ref, reason, revoked_at FROM exchange.token_revocations ORDER BY revoked_at DESC LIMIT 5000',
    )
    return res.rows
  }

  async addRevokedJti(
    jti,
    { subjectRef = null, consentRef = null, reason = 'manual_revoke' } = {},
  ) {
    const normReason = ['c1_consent_revoked', 'device_signout', 'key_rotation'].includes(reason)
      ? reason
      : 'c1_consent_revoked'
    await this.pool.query(
      `INSERT INTO exchange.token_revocations (jti, subject_ref, consent_ref, reason)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (jti) DO NOTHING`,
      [jti, subjectRef, consentRef, reason],
    )
    await this.pool.query(
      `INSERT INTO exchange.revoked_jtis (jti, patient_ref, consent_ref, reason)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (jti) DO NOTHING`,
      [String(jti), String(subjectRef || 'unknown'), consentRef || null, normReason],
    )
    return { jti, subject_ref: subjectRef, consent_ref: consentRef, reason: normReason }
  }

  async saveSession(session) {
    const toIso = (val, fallbackOffsetMs = 0) => {
      if (typeof val === 'number' && Number.isFinite(val)) return new Date(val).toISOString()
      if (typeof val === 'string' && val.trim()) {
        const ms = /^\d+$/.test(val.trim()) ? Number(val) : Date.parse(val)
        if (Number.isFinite(ms)) return new Date(ms).toISOString()
      }
      return new Date(Date.now() + fallbackOffsetMs).toISOString()
    }
    await this.pool.query(
      `INSERT INTO public.session_store (
         sid, user_id, tenant_id, app_role, acr, amr, encrypted_tokens,
         csrf_secret, idle_expires_at, absolute_expires_at, roles, org_kind, org_id, lic_ok
       ) VALUES ($1, $2, $3, $4, $5, $6::text[], $7::jsonb, $8, $9::timestamptz, $10::timestamptz,
                 $11::text[], $12, $13, $14)
       ON CONFLICT (sid) DO UPDATE SET
         tenant_id = EXCLUDED.tenant_id,
         app_role = EXCLUDED.app_role,
         roles = EXCLUDED.roles,
         org_kind = EXCLUDED.org_kind,
         org_id = EXCLUDED.org_id,
         lic_ok = EXCLUDED.lic_ok,
         acr = EXCLUDED.acr,
         amr = EXCLUDED.amr,
         idle_expires_at = EXCLUDED.idle_expires_at,
         updated_at = now()`,
      [
        session.sid,
        session.user_id,
        session.tenant_id,
        session.app_role,
        Number(session.acr || 1),
        session.amr || [],
        JSON.stringify(session.encrypted_tokens || {}),
        session.csrf_secret,
        toIso(session.idle_expires_at, 15 * 60 * 1000),
        toIso(session.absolute_expires_at, 8 * 60 * 60 * 1000),
        session.roles ?? [session.app_role],
        session.org_kind ?? 'unknown',
        session.org_id ?? null,
        session.lic_ok === true,
      ],
    )
  }

  async loadSession(sid) {
    const deny = await this.pool.query('SELECT 1 FROM public.session_denylist WHERE sid = $1', [
      sid,
    ])
    if (deny.rowCount > 0) return null
    const res = await this.pool.query(
      `SELECT sid, user_id, tenant_id, app_role, acr, amr, encrypted_tokens, csrf_secret,
              idle_expires_at, absolute_expires_at, roles, org_kind, org_id, lic_ok
       FROM public.session_store WHERE sid = $1 AND idle_expires_at > now() AND absolute_expires_at > now() AND cardinality(roles) > 0`,
      [sid],
    )
    return res.rows[0] || null
  }

  async revokeSessionInDb(sid, expiresAtMs) {
    const expIso =
      typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs)
        ? new Date(expiresAtMs).toISOString()
        : expiresAtMs
          ? new Date(expiresAtMs).toISOString()
          : new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString()
    await this.pool.query('DELETE FROM public.session_store WHERE sid = $1', [sid])
    await this.pool.query(
      `INSERT INTO public.session_denylist (sid, expires_at)
       VALUES ($1, $2::timestamptz)
       ON CONFLICT (sid) DO NOTHING`,
      [sid, expIso],
    )
  }

  // --- Idempotency & Telemetry Batch ---

  async getIdempotentBatch(idempotencyKey) {
    const res = await this.pool.query(
      `SELECT batch_id, response_body, created_at
       FROM public.telemetry_batch_idempotency
       WHERE idempotency_key = $1 AND created_at > now() - interval '24 hours'`,
      [idempotencyKey],
    )
    return res.rows[0] || null
  }

  async saveIdempotentBatch(idempotencyKey, batchId, responseBody) {
    await this.pool.query(
      `INSERT INTO public.telemetry_batch_idempotency (idempotency_key, batch_id, response_body)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [idempotencyKey, batchId, JSON.stringify(responseBody)],
    )
  }

  async ingestBatch(events, isShadow = false) {
    return ingestVerifiedBatch(this.pool, events, isShadow)
  }

  async refreshTelemetryCounts() {
    const [bronzeRes, shadowRes] = await Promise.all([
      this.pool.query('SELECT COUNT(*)::int AS c FROM public.telemetry_bronze'),
      this.pool.query('SELECT COUNT(*)::int AS c FROM public.telemetry_shadow'),
    ])
    this._countsCache = {
      bronze: bronzeRes.rows[0]?.c || 0,
      shadow: shadowRes.rows[0]?.c || 0,
      updatedAtMs: Date.now(),
    }
    return this.getCachedTelemetryCounts()
  }

  async getCachedTelemetryCounts() {
    const now = Date.now()
    if (
      this._countsCache.updatedAtMs === 0 ||
      now - this._countsCache.updatedAtMs > this._countsTtlMs
    ) {
      await this.refreshTelemetryCounts()
    }
    return {
      bronze_count: this._countsCache.bronze,
      shadow_count: this._countsCache.shadow,
      age_ms: Math.max(0, Date.now() - this._countsCache.updatedAtMs),
    }
  }

  async getBronzeCount() {
    const cached = await this.getCachedTelemetryCounts()
    return cached.bronze_count
  }

  async getShadowCount() {
    const cached = await this.getCachedTelemetryCounts()
    return cached.shadow_count
  }

  async loadCanaryControllerState(controllerId = 'default') {
    try {
      const res = await this.pool.query(
        `SELECT controller_id, seq, frozen, freeze_reason, last_action_at, last_heartbeat_at, flags_json
         FROM exchange.canary_controller_state WHERE controller_id = $1`,
        [controllerId],
      )
      if (!res.rows[0]) return null
      return { ...res.rows[0], seq: Number(res.rows[0].seq) }
    } catch {
      return null
    }
  }

  async saveCanaryControllerState(controllerId, state) {
    await this.pool.query(
      `INSERT INTO exchange.canary_controller_state (
         controller_id, seq, frozen, freeze_reason, last_action_at, last_heartbeat_at, flags_json, updated_at
       ) VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0), to_timestamp($6 / 1000.0), $7::jsonb, now())
       ON CONFLICT (controller_id) DO UPDATE SET
         seq = EXCLUDED.seq,
         frozen = EXCLUDED.frozen,
         freeze_reason = EXCLUDED.freeze_reason,
         last_action_at = EXCLUDED.last_action_at,
         last_heartbeat_at = EXCLUDED.last_heartbeat_at,
         flags_json = EXCLUDED.flags_json,
         updated_at = now()`,
      [
        controllerId,
        state.seq,
        Boolean(state.frozen),
        state.freezeReason || null,
        state.lastActionTimestamp || Date.now(),
        state.lastHeartbeatTimestamp || Date.now(),
        JSON.stringify({
          flags: state.flags,
          flagStages: state.flagStages,
          stagePromotedAt: state.stagePromotedAt,
        }),
      ],
    )
  }

  async appendCanaryAudit(controllerId, entry) {
    await this.pool.query(
      `INSERT INTO exchange.canary_audit_log (controller_id, action, seq, details)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [
        controllerId,
        String(entry.action || 'EVENT'),
        Number(entry.seq || 1),
        JSON.stringify(entry.details || {}),
      ],
    )
  }

  // --- MFA TOTP Secrets & Email OTP Challenges ---

  async getUserMfaSecret(userId) {
    const res = await this.pool.query(
      'SELECT totp_secret FROM public.user_mfa_secrets WHERE user_id = $1',
      [String(userId)],
    )
    return res.rows[0]?.totp_secret || null
  }

  async saveUserMfaSecret(userId, secretBase32, verified = false) {
    const res = await this.pool.query(
      `INSERT INTO public.user_mfa_secrets (user_id, totp_secret, verified)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET
         totp_secret = EXCLUDED.totp_secret,
         verified = EXCLUDED.verified,
         updated_at = now()
       RETURNING user_id, totp_secret, verified`,
      [String(userId), secretBase32, Boolean(verified)],
    )
    return res.rows[0]
  }

  async markUserMfaSecretVerified(userId) {
    const res = await this.pool.query(
      `UPDATE public.user_mfa_secrets
       SET verified = true, updated_at = now()
       WHERE user_id = $1
       RETURNING user_id`,
      [String(userId)],
    )
    return res.rowCount > 0
  }

  async getEmailOtpCooldownSeconds(sid, userId, cooldownSeconds = 30) {
    const res = await this.pool.query(
      `SELECT EXTRACT(EPOCH FROM (now() - created_at)) AS elapsed_s
       FROM public.mfa_email_challenges
       WHERE sid = $1 AND user_id = $2 AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [String(sid), String(userId)],
    )
    if (res.rowCount === 0) return 0
    const elapsed = Number(res.rows[0].elapsed_s || 999)
    return elapsed < cooldownSeconds ? Math.ceil(cooldownSeconds - elapsed) : 0
  }

  async createEmailOtpChallenge({ sid, userId, email, salt, codeHash, ttlSeconds = 300 }) {
    const challengeId = randomUUID()
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString()
    await this.pool.query(
      `INSERT INTO public.mfa_email_challenges (
         challenge_id, sid, user_id, email, salt, code_hash, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
      [challengeId, String(sid), String(userId), String(email), salt, codeHash, expiresAt],
    )
    return { challenge_id: challengeId, expires_at: expiresAt }
  }

  async verifyAndConsumeEmailOtp({ sid, userId, code }) {
    const res = await this.pool.query(
      `SELECT challenge_id, salt, code_hash, attempts, max_attempts, expires_at
       FROM public.mfa_email_challenges
       WHERE sid = $1 AND user_id = $2 AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [String(sid), String(userId)],
    )
    if (res.rowCount === 0) return false
    const ch = res.rows[0]
    if (Date.now() > new Date(ch.expires_at).getTime()) return false
    if (Number(ch.attempts) >= Number(ch.max_attempts)) return false

    const candHash = createHash('sha256').update(`${ch.salt}:${code}`).digest('hex')
    const ok = timingSafeEqual(Buffer.from(candHash, 'hex'), Buffer.from(ch.code_hash, 'hex'))
    if (!ok) {
      await this.pool.query(
        'UPDATE public.mfa_email_challenges SET attempts = attempts + 1 WHERE challenge_id = $1',
        [ch.challenge_id],
      )
      return false
    }
    await this.pool.query(
      'UPDATE public.mfa_email_challenges SET consumed_at = now() WHERE challenge_id = $1',
      [ch.challenge_id],
    )
    return true
  }

  // --- Wave 4 Postgres Persistence (`RB-13`, `RB-07`, `RB-09`, `DD-3/4/8`) ---

  async listRevokedJtis() {
    const res = await this.pool.query(
      `SELECT jti FROM (
         SELECT jti, revoked_at FROM exchange.revoked_jtis
         UNION
         SELECT jti, revoked_at FROM exchange.token_revocations
       ) combined
       ORDER BY revoked_at DESC`,
    )
    return res.rows.map((r) => r.jti)
  }

  async addCareLog(tenantId, patientUuid, entry) {
    const logId = entry.log_id || randomUUID()
    await inTenant(this.pool, tenantId, (db) =>
      db.query(
        `INSERT INTO clinical.care_logs (
         log_id, tenant_id, patient_uuid, staff_id, channel, duration_minutes, notes, logged_at, source, realtime_ts, note_type
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::timestamptz, $9, $10::timestamptz, $11)`,
        [
          logId,
          tenantId,
          patientUuid,
          String(entry.staff_id || entry.author_id),
          String(entry.channel),
          Number(entry.duration_minutes),
          String(entry.summary || ''),
          entry.created_at || new Date().toISOString(),
          String(entry.source || 'cad_clinician'),
          entry.realtime_ts || entry.created_at || new Date().toISOString(),
          String(entry.note_type || 'consultation'),
        ],
      ),
    )
    return { ...entry, log_id: logId }
  }

  async listCareLogs(patientUuid, { tenantId, cursor = 0, limit = 20 } = {}) {
    const res = await inTenant(this.pool, tenantId, (db) =>
      db.query(
        `SELECT log_id, tenant_id, patient_uuid, staff_id, channel, duration_minutes, notes AS summary, logged_at AS created_at, source, realtime_ts, note_type
       FROM clinical.care_logs
       WHERE patient_uuid=$1::uuid AND tenant_id=$4::uuid
       ORDER BY logged_at DESC OFFSET $2 LIMIT $3`,
        [patientUuid, cursor, limit + 1, tenantId],
      ),
    )
    const hasMore = res.rows.length > limit
    const items = res.rows.slice(0, limit)
    return { items, next_cursor: hasMore ? String(cursor + items.length) : null }
  }

  async upsertCatalogueEntry(entry) {
    const res = await this.pool.query(
      `INSERT INTO commercial.catalogue_entries (
         sku_id, retailer_id, product_name, nutrition_fields, review_state, submitted_by, reviewed_by_first, reviewed_by_second
       ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
       ON CONFLICT (sku_id) DO UPDATE SET
         retailer_id = EXCLUDED.retailer_id,
         product_name = EXCLUDED.product_name,
         nutrition_fields = EXCLUDED.nutrition_fields,
         review_state = EXCLUDED.review_state,
         reviewed_by_first = EXCLUDED.reviewed_by_first,
         reviewed_by_second = EXCLUDED.reviewed_by_second,
         updated_at = now()
       RETURNING *`,
      [
        entry.sku_id,
        entry.retailer_id,
        entry.product_name,
        JSON.stringify(entry.nutrition_fields || {}),
        entry.review_state,
        entry.submitted_by,
        entry.reviewed_by_first || null,
        entry.reviewed_by_second || null,
      ],
    )
    return res.rows[0]
  }

  async getCatalogueEntry(skuId) {
    const res = await this.pool.query(
      'SELECT * FROM commercial.catalogue_entries WHERE sku_id = $1',
      [skuId],
    )
    return res.rows[0] || null
  }

  async createSponsorshipSlot(slot) {
    const slotId = slot.slot_id || randomUUID()
    const res = await this.pool.query(
      `INSERT INTO commercial.sponsorship_slots (
         slot_id, sku_id, sponsor_id, retailer_id, placement_type, status
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        slotId,
        slot.sku_id,
        slot.sponsor_id,
        slot.retailer_id,
        slot.placement_type,
        slot.status || 'active',
      ],
    )
    return res.rows[0]
  }

  async getSponsorshipSlot(slotId) {
    const res = await this.pool.query(
      'SELECT * FROM commercial.sponsorship_slots WHERE slot_id = $1::uuid',
      [slotId],
    )
    return res.rows[0] || null
  }

  async vetoSponsorshipSlot(slotId, { vetoedBy, reason }) {
    const res = await this.pool.query(
      `UPDATE commercial.sponsorship_slots
       SET status = 'vetoed', vetoed_by = $2, veto_reason = $3, vetoed_at = now()
       WHERE slot_id = $1::uuid
       RETURNING *`,
      [slotId, String(vetoedBy), String(reason)],
    )
    return res.rows[0] || null
  }

  async seedEnclaveT4Cohorts(payerOrgId, periodQuarter, cohortRecords, meta = {}) {
    await this.pool.query(
      `INSERT INTO gold.enclave_t4_cohort_inputs (payer_org_id, period_quarter, records, prepared_by, approved_by)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (payer_org_id, period_quarter) DO UPDATE SET
         records = EXCLUDED.records,
         prepared_by = EXCLUDED.prepared_by,
         approved_by = EXCLUDED.approved_by`,
      [
        String(payerOrgId),
        String(periodQuarter),
        JSON.stringify(cohortRecords),
        meta.preparedBy || 'svc:enclave_payer',
        meta.approvedBy || null,
      ],
    )
  }

  async getEnclaveT4Cohorts(payerOrgId, periodQuarter, db = this.pool) {
    const res = await db.query(
      `SELECT payer_org_id, period_quarter, records, prepared_by, approved_by
       FROM gold.enclave_t4_cohort_inputs
       WHERE payer_org_id = $1 AND period_quarter = $2 FOR SHARE`,
      [String(payerOrgId || ''), String(periodQuarter || '')],
    )
    return res.rows[0] || null
  }

  async seedEnclaveT5CategoryStats(retailerId, windowKey, categoryStats, meta = {}) {
    const wKey = typeof windowKey === 'object' ? JSON.stringify(windowKey) : String(windowKey || '')
    await this.pool.query(
      `INSERT INTO gold.enclave_t5_category_inputs (retailer_id, window_key, category_stats, prepared_by, approved_by)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (retailer_id, window_key) DO UPDATE SET
         category_stats = EXCLUDED.category_stats,
         prepared_by = EXCLUDED.prepared_by,
         approved_by = EXCLUDED.approved_by`,
      [
        String(retailerId),
        wKey,
        JSON.stringify(categoryStats),
        meta.preparedBy || 'svc:enclave_retail',
        meta.approvedBy || null,
      ],
    )
  }

  async getEnclaveT5CategoryStats(retailerId, windowKey, db = this.pool) {
    const wKey = typeof windowKey === 'object' ? JSON.stringify(windowKey) : String(windowKey || '')
    const res = await db.query(
      `SELECT retailer_id, window_key AS window, category_stats, prepared_by, approved_by
       FROM gold.enclave_t5_category_inputs
       WHERE retailer_id = $1 AND window_key = $2 FOR SHARE`,
      [String(retailerId || ''), wKey],
    )
    return res.rows[0] || null
  }
}
