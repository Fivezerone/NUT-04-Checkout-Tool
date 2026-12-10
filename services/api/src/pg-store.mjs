// services/api/src/pg-store.mjs
// PostgreSQL 16 Persistent Store for NutriScore API, BFF, Telemetry Gateway, Consent & Audit.
// Replaces in-memory-only persistence in cluster/Docker/production runtime.
// References: Spec §2.1, §5.3, §5.4; AGENTS.md Rules 1, 3, 5.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import pg from 'pg'
import { computeCadAuditRowHash, INITIAL_PREV_HASH } from './audit/verifier.mjs'

const { Pool } = pg

export class PostgresTelemetryStore {
  constructor(options = {}) {
    const connectionString = options.connectionString || process.env.DATABASE_URL
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for PostgresTelemetryStore')
    }
    this.pool = options.pool || new Pool({ connectionString, max: options.maxPool || 20 })
    this.healthy = true
    this.queueDepth = 0
  }

  async close() {
    await this.pool.end()
  }

  async ping() {
    const res = await this.pool.query('SELECT 1 AS ok')
    this.healthy = res.rows?.[0]?.ok === 1
    return this.healthy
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
    if (!tenantId || tenantId === '00000000-0000-0000-0000-000000000000') return null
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

  async listTargets(tenantId) {
    const res = await this.pool.query(
      `SELECT * FROM public.patient_targets WHERE tenant_id = $1::uuid ORDER BY created_at DESC`,
      [tenantId],
    )
    return res.rows
  }

  async createTarget(tenantId, payload, actorId) {
    await this.ensureTenantRecord(tenantId)
    const requiresCosign = [
      'PotassiumMG',
      'PhosphorusMG',
      'potassium_mg',
      'phosphorus_mg',
    ].includes(payload.nutrient_code)
    const status = requiresCosign ? 'pending_cosign' : payload.status || 'active'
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
       RETURNING *`,
      [tenantId, targetId, String(actorId)],
    )
    return { target: res.rows[0] }
  }

  // --- Health Modes ---

  async listHealthModes(tenantId) {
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

  async listPatientLinks(tenantId) {
    const res = await this.pool.query(
      `SELECT id, tenant_id, code, patient_ref AS "patientRef", clinician_id AS "clinicianId",
              clinician_name AS "clinicianName", status, expires_at AS "expiresAt", confirmed_at AS "confirmedAt", created_at
       FROM public.patient_links WHERE tenant_id = $1::uuid ORDER BY created_at DESC`,
      [tenantId],
    )
    return res.rows
  }

  async createPatientLink(tenantId, { patientRef, clinicianId, clinicianName }) {
    await this.ensureTenantRecord(tenantId)
    const code = `NS-${randomBytes(3).toString('hex').toUpperCase()}`
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const res = await this.pool.query(
      `INSERT INTO public.patient_links (tenant_id, code, patient_ref, clinician_id, clinician_name, status, expires_at)
       VALUES ($1::uuid, $2, $3, $4, $5, 'pending', $6::timestamptz)
       RETURNING id, tenant_id, code, patient_ref AS "patientRef", clinician_id AS "clinicianId",
                 clinician_name AS "clinicianName", status, expires_at AS "expiresAt"`,
      [
        tenantId,
        code,
        patientRef || 'Pending Confirmation',
        String(clinicianId),
        clinicianName || 'Clinician',
        expiresAt,
      ],
    )
    return res.rows[0]
  }

  async consumePatientLink(code) {
    const normalizedCode = String(code || '').trim()
    if (!normalizedCode) return null
    const res = await this.pool.query(
      `UPDATE public.patient_links
       SET status = 'confirmed', confirmed_at = now()
       WHERE code = $1 AND status = 'pending' AND expires_at > now()
       RETURNING id, tenant_id AS "tenantId", code, patient_ref AS "patientRef",
                 clinician_id AS "clinicianId", clinician_name AS "clinicianName",
                 status, expires_at AS "expiresAt", confirmed_at AS "confirmedAt"`,
      [normalizedCode],
    )
    return res.rows[0] || null
  }

  async listTenantConsents(tenantId) {
    const res = await this.pool.query(
      `SELECT id, tenant_id, patient_id, patient_ref AS "patientRef", purpose, consent_version,
              status, granted_at AS "grantedAt", revoked_at AS "revokedAt"
       FROM public.consents WHERE tenant_id = $1::uuid ORDER BY created_at DESC`,
      [tenantId],
    )
    return res.rows
  }

  async revokeTenantConsent(tenantId, patientRef, purpose) {
    const res = await this.pool.query(
      `UPDATE public.consents
       SET status = 'revoked', revoked_at = now()
       WHERE tenant_id = $1::uuid AND patient_ref = $2 AND purpose = $3
       RETURNING id, tenant_id, patient_ref AS "patientRef", purpose, status, granted_at AS "grantedAt", revoked_at AS "revokedAt"`,
      [tenantId, patientRef, purpose],
    )
    await this.pool.query(
      `UPDATE public.consent_register
       SET revoked_at = now(), state = 'revoked', updated_at = now()
       WHERE patient_ref = $1 AND (tenant_id IS NULL OR tenant_id = $2)`,
      [patientRef, String(tenantId)],
    )
    return res.rows[0] || null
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
        'SELECT seq, row_hash FROM audit.ledger WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 1',
        [tId],
      )
      const prevHash = prevRes.rows[0]?.row_hash || INITIAL_PREV_HASH
      const seqRes = await client.query(
        "SELECT nextval(pg_get_serial_sequence('audit.ledger', 'seq')) AS next_seq",
      )
      const seq = Number(seqRes.rows[0].next_seq)
      const occurredAt = new Date().toISOString()

      const payload = {
        seq,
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
           seq, chain_id, tenant_id, occurred_at, actor_ref, actor_role, actor_code_ver,
           purpose, action, resource_ref, subject_ref, before_hash, after_hash,
           policy_ver, policy_rule, policy_decision, reason, prev_hash, row_hash
         ) VALUES ($1, $2, $3, $4::timestamptz, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
         RETURNING seq, chain_id, tenant_id, occurred_at, actor_ref AS actor_id, actor_role, action,
                   purpose, resource_ref, subject_ref, policy_ver, policy_rule, policy_decision,
                   reason, prev_hash, row_hash`,
        [
          seq,
          entry.chain_id || 'platform',
          tId,
          occurredAt,
          payload.actor_id,
          payload.actor_role,
          entry.code_ver || 'api@1.0.0',
          payload.purpose,
          payload.action,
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
      return { ...ins.rows[0], hash_version: hashVersion }
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }
  }

  async listCadAudit(tenantId, limit = 100) {
    if (!tenantId || tenantId === 'all') {
      const res = await this.pool.query(
        `SELECT seq, chain_id, tenant_id, occurred_at, actor_ref AS actor_id, actor_role, action,
                purpose, resource_ref, subject_ref, policy_ver, policy_rule, policy_decision,
                reason, prev_hash, row_hash
         FROM audit.ledger ORDER BY seq DESC LIMIT $1`,
        [limit],
      )
      return res.rows
    }
    const res = await this.pool.query(
      `SELECT seq, chain_id, tenant_id, occurred_at, actor_ref AS actor_id, actor_role, action,
              purpose, resource_ref, subject_ref, policy_ver, policy_rule, policy_decision,
              reason, prev_hash, row_hash
       FROM audit.ledger WHERE tenant_id = $1 ORDER BY seq DESC LIMIT $2`,
      [String(tenantId), limit],
    )
    return res.rows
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

  async getPatientDirectory(tenantId) {
    const links = (await this.listPatientLinks(tenantId)).filter((l) => l.status === 'confirmed')
    const consents = await this.listTenantConsents(tenantId)
    const targets = await this.listTargets(tenantId)
    return links.map((link) => ({
      id: link.code,
      patient_ref: link.patientRef,
      display_name: link.patientRef,
      care_team: [link.clinicianName],
      consent_status: consents.some(
        (c) => c.patientRef === link.patientRef && c.status === 'active',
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

  async getCommercialAggregates(tenantId) {
    const kMin = 20
    const res = await this.pool.query(
      `SELECT tb.retailer,
              COUNT(DISTINCT tb.shopper_ref)::int AS shoppers,
              COUNT(*)::int AS total_events,
              ROUND(100.0 * COUNT(*) FILTER (WHERE COALESCE(tb.payload->>'grade', '') IN ('A', 'B')) / GREATEST(COUNT(*), 1), 1) AS adherence_pct
       FROM public.telemetry_bronze tb
       JOIN public.consent_register cr ON cr.consent_ref = tb.consent_ref
       WHERE cr.purpose = 'C4' AND cr.revoked_at IS NULL
         AND ($1::text IS NULL OR cr.tenant_id IS NULL OR cr.tenant_id = $1::text)
       GROUP BY tb.retailer
       HAVING COUNT(DISTINCT tb.shopper_ref) >= $2 AND COUNT(*) >= 10`,
      [tenantId || null, kMin],
    )
    return {
      programmes: res.rows.map((r) => ({
        label: `${r.retailer} Consented Cohort (n=${r.shoppers})`,
        adherencePct: Number(r.adherence_pct),
        cohortCount: Number(r.shoppers),
      })),
      small_cell_k: kMin,
    }
  }

  async getDieticianInsights(tenantId) {
    const res = await this.pool.query(
      `SELECT to_char(tb.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS ts,
              ROUND(AVG((tb.payload->>'sodiumMg')::numeric))::int AS sodium,
              ROUND(AVG((tb.payload->>'sugarsG')::numeric), 1)::float AS sugar
       FROM public.telemetry_bronze tb
       JOIN public.consent_register cr ON cr.consent_ref = tb.consent_ref
       WHERE cr.purpose = 'C2' AND cr.revoked_at IS NULL
         AND ($1::text IS NULL OR cr.tenant_id IS NULL OR cr.tenant_id = $1::text)
       GROUP BY 1 ORDER BY 1 ASC`,
      [tenantId || null],
    )
    return res.rows.map((r) => ({
      ts: r.ts,
      label: r.ts,
      sodium: r.sodium,
      sugar: r.sugar,
      hasData: r.sodium !== null || r.sugar !== null,
    }))
  }

  // --- Consent Register ---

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
       ON CONFLICT (consent_ref) DO UPDATE SET
         purpose = EXCLUDED.purpose,
         scope = EXCLUDED.scope,
         notice_hash = EXCLUDED.notice_hash,
         language = EXCLUDED.language,
         method = EXCLUDED.method,
         witness_staff_id = EXCLUDED.witness_staff_id,
         guardian_ref = EXCLUDED.guardian_ref,
         recipients = EXCLUDED.recipients,
         evidence_hash = EXCLUDED.evidence_hash,
         state = EXCLUDED.state,
         expires_at = EXCLUDED.expires_at,
         revoked_at = EXCLUDED.revoked_at,
         updated_at = now()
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
    return res.rows[0]
  }

  async getConsent(consentRef) {
    const res = await this.pool.query(
      'SELECT * FROM public.consent_register WHERE consent_ref = $1',
      [consentRef],
    )
    return res.rows[0] || null
  }

  async listConsentsByPatient(patientRef) {
    const res = await this.pool.query(
      'SELECT * FROM public.consent_register WHERE patient_ref = $1 ORDER BY granted_at DESC',
      [String(patientRef || '')],
    )
    return res.rows
  }

  async listPatientTelemetry({ consentRefs = [], shopperIds = [] } = {}) {
    const cArr = Array.isArray(consentRefs) ? consentRefs : []
    const sArr = Array.isArray(shopperIds) ? shopperIds : []
    if (cArr.length === 0 && sArr.length === 0) return []
    const res = await this.pool.query(
      `SELECT * FROM public.telemetry_bronze
       WHERE (cardinality($1::text[]) > 0 AND consent_ref = ANY($1::text[]))
          OR (cardinality($2::text[]) > 0 AND shopper_ref = ANY($2::text[]))
       ORDER BY occurred_at DESC
       LIMIT 500`,
      [cArr, sArr],
    )
    return res.rows
  }

  async revokeConsent(consentRef, revokedAt = new Date().toISOString()) {
    const res = await this.pool.query(
      `UPDATE public.consent_register
       SET revoked_at = $2::timestamptz, state = 'revoked', updated_at = now()
       WHERE consent_ref = $1
       RETURNING *`,
      [consentRef, revokedAt],
    )
    if (!res.rows[0]) return null
    if (res.rows[0].purpose === 'C1') {
      await this.pool.query(
        `INSERT INTO exchange.token_revocations (jti, subject_ref, consent_ref, reason)
         VALUES ($1, $2, $3, 'c1_consent_revoked')
         ON CONFLICT (jti) DO NOTHING`,
        [`consent:${consentRef}`, res.rows[0].patient_ref, consentRef],
      )
    }
    await this.pool.query(
      `INSERT INTO exchange.revocation_notices (consent_ref, recipient, status)
       SELECT $1, unnest(COALESCE($2::text[], ARRAY['platform-enclave']::text[])), 'pending'`,
      [consentRef, res.rows[0].recipients?.length ? res.rows[0].recipients : ['platform-enclave']],
    )
    return res.rows[0]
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
         csrf_secret, idle_expires_at, absolute_expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6::text[], $7::jsonb, $8, $9::timestamptz, $10::timestamptz)
       ON CONFLICT (sid) DO UPDATE SET
         tenant_id = EXCLUDED.tenant_id,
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
              idle_expires_at, absolute_expires_at
       FROM public.session_store WHERE sid = $1`,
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
    const normalized = events.map((ev) => ({
      ...ev,
      schema_ver: ev.schema || ev.schema_ver || 'nutriscore.telemetry/1.1',
    }))
    const res = await this.pool.query(
      'SELECT public.ingest_telemetry_batch($1::jsonb, $2::boolean) AS results',
      [JSON.stringify(normalized), Boolean(isShadow)],
    )
    return res.rows[0]?.results || []
  }

  async getBronzeCount() {
    const res = await this.pool.query('SELECT COUNT(*)::int AS c FROM public.telemetry_bronze')
    return res.rows[0]?.c || 0
  }

  async getShadowCount() {
    const res = await this.pool.query('SELECT COUNT(*)::int AS c FROM public.telemetry_shadow')
    return res.rows[0]?.c || 0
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
    await this.pool.query(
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
    )
    return { ...entry, log_id: logId }
  }

  async listCareLogs(patientUuid, { cursor = 0, limit = 20 } = {}) {
    const res = await this.pool.query(
      `SELECT log_id, tenant_id, patient_uuid, staff_id, channel, duration_minutes, notes AS summary, logged_at AS created_at, source, realtime_ts, note_type
       FROM clinical.care_logs
       WHERE patient_uuid = $1::uuid
       ORDER BY logged_at DESC
       OFFSET $2 LIMIT $3`,
      [patientUuid, cursor, limit + 1],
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

  async getEnclaveT4Cohorts(payerOrgId, periodQuarter) {
    const res = await this.pool.query(
      `SELECT payer_org_id, period_quarter, records, prepared_by, approved_by
       FROM gold.enclave_t4_cohort_inputs
       WHERE lower(payer_org_id) = lower($1) AND period_quarter = $2`,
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

  async getEnclaveT5CategoryStats(retailerId, windowKey) {
    const wKey = typeof windowKey === 'object' ? JSON.stringify(windowKey) : String(windowKey || '')
    const res = await this.pool.query(
      `SELECT retailer_id, window_key AS window, category_stats, prepared_by, approved_by
       FROM gold.enclave_t5_category_inputs
       WHERE lower(retailer_id) = lower($1) AND window_key = $2`,
      [String(retailerId || ''), wKey],
    )
    return res.rows[0] || null
  }
}
