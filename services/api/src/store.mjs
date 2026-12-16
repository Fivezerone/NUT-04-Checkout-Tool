// services/api/src/store.mjs
// Authoritative data storage layer for Telemetry Gateway, Consent Register & CAD.
// Supports hermetic in-memory store for unit tests and PostgREST persistence in cluster.
// Invariant Rule 5 & ADR-012: Append-only WORM ledger on telemetry_bronze and audit logs.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { computeCadAuditRowHash, INITIAL_PREV_HASH } from './audit/verifier.mjs'
import { normalizePurpose } from './consent-register.mjs'

export class TelemetryStore {
  constructor() {
    this.reset()
  }

  reset() {
    // Dedupe index: event_id -> received_at (ISO string)
    this.eventIndex = new Map()
    // Bronze append-only table: Array of TelemetryEvent
    this.bronze = []
    // Shadow table: Array of TelemetryEvent
    this.shadow = []
    // Idempotency: key -> { batch_id, response_body, created_at }
    this.batchIdempotency = new Map()
    // Consent register: consent_ref -> ConsentRegisterEntry
    this.consentRegister = new Map()
    // Multi-tenant CAD domain collections (zero hardcoded PII defaults)
    this.tenants = new Map()
    this.members = new Map()
    this.targets = new Map()
    this.healthModes = new Map()
    this.patientLinks = new Map()
    this.consents = new Map()
    this.subscriptions = new Map()
    this.invoices = new Map()
    this.cadAuditLogs = new Map()
    this.auditCheckpoints = []
    this.tokenRevocations = new Map()
    this.userMfaSecrets = new Map()
    this.emailOtpChallenges = new Map() // sid:userId -> challenge
    this.sessions = new Map()
    this.sessionDenylist = new Set()
    this.clinicalProfiles = new Map()
    this.outcomeRecords = new Map()
    this.dsrRequests = new Map()
    this.careLogs = new Map()
    this.catalogueEntries = new Map()
    this.sponsorshipSlots = new Map()
    this.enclaveT4Inputs = new Map()
    this.enclaveT5Inputs = new Map()
    this.breakGlassGrants = new Map()
    this.keyCeremonies = new Map()
    // Simulates database connection health (true = healthy, false = down)
    this.healthy = true
    // Simulated current queue depth for backpressure testing
    this.queueDepth = 0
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

  ensureTenantRecord(tenantId, fallbackName = 'Clinical Organization') {
    if (!tenantId || tenantId === '00000000-0000-0000-0000-000000000000') {
      return {
        id: '00000000-0000-0000-0000-000000000000',
        name: 'Platform Workspace',
        slug: 'platform-workspace',
        status: 'active',
        config: { small_cell_k: 5, language: 'en', is_platform_default: true },
        config_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
    }
    let existing = this.tenants.get(tenantId)
    if (!existing) {
      const slug =
        String(fallbackName)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 48) || `tenant-${String(tenantId).slice(0, 8)}`
      existing = {
        id: String(tenantId),
        name: fallbackName,
        slug,
        status: 'active',
        config: {
          rule_pack: 'cardio_metabolic',
          language: 'en',
          small_cell_k: 5,
        },
        config_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      this.tenants.set(existing.id, existing)
    }
    return { ...existing }
  }

  listTenants() {
    return Array.from(this.tenants.values()).map((t) => ({ ...t }))
  }

  getTenant(tenantId) {
    const t = this.tenants.get(tenantId)
    return t ? { ...t } : null
  }

  updateTenantSettings(tenantId, patch) {
    const current = this.ensureTenantRecord(tenantId)
    const nextConfig = {
      ...current.config,
      ...(patch.config || {}),
    }
    if (nextConfig.small_cell_k !== undefined) {
      nextConfig.small_cell_k = Math.min(20, Math.max(3, Number(nextConfig.small_cell_k) || 5))
    }
    const updated = {
      ...current,
      name: patch.name ? String(patch.name).trim() : current.name,
      config: nextConfig,
      config_version: (current.config_version || 1) + 1,
      updated_at: new Date().toISOString(),
    }
    this.tenants.set(tenantId, updated)
    return { ...updated }
  }

  // --- Staff & Members ---

  listMembers(tenantId) {
    const bucket = this.members.get(tenantId)
    return bucket ? Array.from(bucket.values()).map((m) => ({ ...m })) : []
  }

  inviteMember(tenantId, { email, role, licenceNumber, proposedBy = null }) {
    this.ensureTenantRecord(tenantId)
    let bucket = this.members.get(tenantId)
    if (!bucket) {
      bucket = new Map()
      this.members.set(tenantId, bucket)
    }
    const inviteId = `inv-${randomUUID()}`
    const member = {
      tenant_id: tenantId,
      user_id: inviteId,
      email: String(email).trim(),
      role,
      licence_number: licenceNumber ? String(licenceNumber).trim() : undefined,
      licence_verified: false,
      licence_attested_by: null,
      proposed_by: proposedBy,
      approved_by: null,
      status: 'invited',
      created_at: new Date().toISOString(),
    }
    bucket.set(inviteId, member)
    return { ...member }
  }

  updateMember(tenantId, userId, patch) {
    const bucket = this.members.get(tenantId)
    if (!bucket || !bucket.has(userId)) return null
    const current = bucket.get(userId)
    const updated = {
      ...current,
      ...(patch.status ? { status: patch.status } : {}),
      ...(typeof patch.licence_verified === 'boolean'
        ? { licence_verified: patch.licence_verified }
        : {}),
      ...(patch.licence_attested_by !== undefined
        ? { licence_attested_by: patch.licence_attested_by }
        : {}),
      ...(patch.licence_number ? { licence_number: String(patch.licence_number).trim() } : {}),
      ...(patch.approved_by !== undefined ? { approved_by: patch.approved_by } : {}),
    }
    bucket.set(userId, updated)
    return { ...updated }
  }

  // --- Clinical Targets ---

  listTargets(tenantId, subject = null) {
    return (this.targets.get(tenantId) || []).filter(
      (t) => subject === null || t.subject_ref === subject,
    )
  }

  targetScope(tenantId, targetId) {
    const row = this.listTargets(tenantId).find((t) => t.target_id === targetId)
    return row && { subject_ref: row.subject_ref, set_by: row.set_by }
  }

  createTarget(tenantId, payload, actorId) {
    this.ensureTenantRecord(tenantId)
    const requiresCosign = [
      'PotassiumMG',
      'PhosphorusMG',
      'potassium_mg',
      'phosphorus_mg',
    ].includes(payload.nutrient_code)
    const record = {
      target_id: randomUUID(),
      tenant_id: tenantId,
      version: 1,
      scope: payload.scope || 'patient',
      subject_ref: payload.subject_ref,
      nutrient_code: payload.nutrient_code,
      unit: payload.unit,
      basis: payload.basis || 'per_day',
      comparator: payload.comparator,
      value: Number(payload.value),
      severity: payload.severity || 'critical',
      valid_from: new Date().toISOString().slice(0, 10),
      status: requiresCosign ? 'pending_cosign' : 'active',
      set_by: actorId,
      reason: String(payload.reason).trim(),
      created_at: new Date().toISOString(),
    }
    const current = this.targets.get(tenantId) || []
    this.targets.set(tenantId, [record, ...current])
    return { ...record }
  }

  cosignTarget(tenantId, targetId, cosignerId) {
    const current = this.targets.get(tenantId) || []
    const idx = current.findIndex((t) => t.target_id === targetId)
    if (idx < 0) return { error: 'NOT_FOUND' }
    if (current[idx].set_by === cosignerId) {
      return { error: 'SELF_COSIGN_FORBIDDEN' }
    }
    if (current[idx].status !== 'pending_cosign' || current[idx].cosigned_by)
      return { error: 'NOT_PENDING' }
    const updated = {
      ...current[idx],
      status: 'active',
      cosigned_by: cosignerId,
    }
    current[idx] = updated
    return { target: { ...updated } }
  }

  // --- Health Modes ---

  listHealthModes(tenantId) {
    return [...(this.healthModes.get(tenantId) || [])]
  }

  upsertHealthMode(tenantId, mode) {
    this.ensureTenantRecord(tenantId)
    const list = this.healthModes.get(tenantId) || []
    const id = mode.id || `hm-${randomUUID().slice(0, 8)}`
    const next = {
      id,
      tenantId,
      code: String(mode.code || 'custom')
        .toLowerCase()
        .replace(/\s+/g, '_'),
      name: String(mode.name || 'Clinical Mode').trim(),
      version: Number(mode.version || 1),
      status: mode.status || 'active',
      description: String(mode.description || '').trim(),
      rules: Array.isArray(mode.rules) ? mode.rules : [],
      updatedAt: new Date().toISOString(),
    }
    const idx = list.findIndex((m) => m.id === id)
    if (idx >= 0) {
      list[idx] = next
    } else {
      list.unshift(next)
    }
    this.healthModes.set(tenantId, list)
    return { ...next }
  }

  // --- Patient Linking & Consents ---

  listPatientLinks(tenantId) {
    return (this.patientLinks.get(tenantId) || []).map((row) => ({ ...row, code: undefined }))
  }

  createPatientLink(tenantId, { patientRef, clinicianName }) {
    this.ensureTenantRecord(tenantId)
    const code = `NS-${randomBytes(16).toString('hex').toUpperCase()}`
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString()
    const item = {
      id: randomUUID(),
      code,
      patientRef: patientRef ? String(patientRef).trim() : 'Pending Confirmation',
      clinicianName: clinicianName || 'Prescribing Clinician',
      status: 'pending',
      expiresAt,
    }
    const existing = this.patientLinks.get(tenantId) || []
    this.patientLinks.set(tenantId, [item, ...existing])
    return { ...item }
  }

  consumePatientLink(code, nowMs = Date.now(), receipt = null) {
    const normalizedCode = String(code || '').trim()
    if (!normalizedCode) return null
    for (const [tenantId, links] of this.patientLinks.entries()) {
      const idx = links.findIndex((l) => l.code === normalizedCode)
      if (idx < 0) continue
      const candidate = links[idx]
      if (
        !receipt ||
        receipt.tenant_id !== tenantId ||
        receipt.patient_ref !== candidate.patientRef ||
        receipt.purpose !== 'C1' ||
        receipt.state !== 'active' ||
        receipt.revoked_at ||
        !(Date.parse(receipt.granted_at) <= nowMs) ||
        (receipt.expires_at && !(Date.parse(receipt.expires_at) > nowMs))
      )
        return null
      if (candidate.status !== 'pending') return null
      const expMs = candidate.expiresAt ? new Date(candidate.expiresAt).getTime() : 0
      if (!Number.isFinite(expMs) || expMs <= nowMs) return null
      const consumed = {
        ...candidate,
        tenantId,
        status: 'confirmed',
        confirmedAt: new Date(nowMs).toISOString(),
      }
      links[idx] = consumed
      return { ...consumed }
    }
    return null
  }

  listTenantConsents(tenantId) {
    const aliases = {
      C1: 'clinician_link',
      C2: 'purchase_timeline',
      C3: 'payer_sharing',
      C4: 'de_identified_aggregates',
    }
    const receipts = [...this.consentRegister.values()]
      .filter((r) => r.tenant_id === tenantId)
      .map((r) => ({
        id: r.consent_ref,
        patientRef: r.patient_ref,
        purpose: aliases[r.purpose],
        consent_ref: r.consent_ref,
        recipient: r.purpose === 'C3' ? r.recipients[0] : undefined,
        grantedAt: r.granted_at,
        revokedAt: r.revoked_at,
        status: r.revoked_at
          ? 'revoked'
          : Date.parse(r.expires_at) <= Date.now()
            ? 'expired'
            : r.state,
      }))
    return receipts.concat(
      (this.consents.get(tenantId) || []).filter(
        (c) =>
          normalizePurpose(c.purpose) &&
          !receipts.some((r) => r.patientRef === c.patientRef && r.purpose === c.purpose),
      ),
    )
  }

  revokeTenantConsent(tenantId, subject, purpose, receipt = null) {
    const code = normalizePurpose(purpose)
    if (!code || (code === 'C3' && !receipt)) return null
    const list = this.consents.get(tenantId) || []
    const nowIso = new Date().toISOString()
    let updatedItem = null
    for (const row of this.consentRegister.values()) {
      if (
        row.tenant_id === tenantId &&
        row.patient_ref === subject &&
        row.purpose === code &&
        !row.revoked_at &&
        (!receipt || row.consent_ref === receipt)
      ) {
        Object.assign(row, { state: 'revoked', revoked_at: nowIso, updated_at: nowIso })
        updatedItem = { ...row }
      }
    }
    if (receipt && !updatedItem) return null
    if (
      [...this.consentRegister.values()].some(
        (r) =>
          r.tenant_id === tenantId &&
          r.patient_ref === subject &&
          r.purpose === code &&
          r.state === 'active',
      )
    )
      return updatedItem
    const nextList = list.map((c) => {
      const matches = c.patientRef === subject && normalizePurpose(c.purpose) === code
      if (matches && c.status !== 'revoked') {
        updatedItem = { ...c, status: 'revoked', revokedAt: nowIso }
        return updatedItem
      }
      return c
    })
    this.consents.set(tenantId, nextList)
    return updatedItem
  }

  cryptoShredPatient(tenantId, patientRef) {
    const salt = randomBytes(16).toString('hex')
    const digest = createHash('sha256').update(`${salt}|${tenantId}|${patientRef}`).digest('hex')
    const shredToken = `SHREDDED-${digest.slice(0, 8).toUpperCase()}`
    const nowIso = new Date().toISOString()

    const consents = this.consents.get(tenantId) || []
    this.consents.set(
      tenantId,
      consents.map((c) =>
        c.patientRef === patientRef
          ? { ...c, patientRef: shredToken, status: 'revoked', revokedAt: nowIso }
          : c,
      ),
    )

    const links = this.patientLinks.get(tenantId) || []
    this.patientLinks.set(
      tenantId,
      links.map((l) =>
        l.patientRef === patientRef ? { ...l, patientRef: shredToken, status: 'revoked' } : l,
      ),
    )

    const targets = this.targets.get(tenantId) || []
    this.targets.set(
      tenantId,
      targets.map((t) =>
        t.subject_ref === patientRef ? { ...t, subject_ref: shredToken, status: 'revoked' } : t,
      ),
    )

    return { shredToken }
  }

  // --- Billing & Subscriptions ---

  getBillingSummary(tenantId) {
    const sub = this.subscriptions.get(tenantId) || {
      tenant_id: tenantId,
      plan: 'clinic_monthly',
      status: 'active',
      grace_days_left: 0,
      current_period: 'Current Billing Period',
    }
    const invoices = [...(this.invoices.get(tenantId) || [])]
    return { subscription: sub, invoices }
  }

  initiateBillingStk(tenantId, { plan, phone }) {
    const amounts = {
      clinic_monthly: 5000,
      clinic_quarterly: 13500,
      clinic_annual: 48000,
    }
    const amountKes = amounts[plan] || 5000
    const phoneHash = createHash('sha256').update(String(phone)).digest('hex').slice(0, 8)
    const receipt = `STK-${randomBytes(4).toString('hex').toUpperCase()}`
    const invoice = {
      id: `INV-${randomBytes(3).toString('hex').toUpperCase()}`,
      period: new Date().toISOString().slice(0, 7),
      amount_kes: amountKes,
      status: 'pending',
      receipt: `${receipt}-${phoneHash.slice(0, 4).toUpperCase()}`,
      method: 'mpesa_stk',
    }
    const list = this.invoices.get(tenantId) || []
    this.invoices.set(tenantId, [invoice, ...list])
    this.subscriptions.set(tenantId, {
      tenant_id: tenantId,
      plan,
      status: 'active',
      grace_days_left: 0,
      current_period: invoice.period,
    })
    return { invoice, subscription: this.subscriptions.get(tenantId) }
  }

  // --- Immutable SHA-256 WORM CAD Audit Log ---

  appendCadAudit(tenantId, fields) {
    const hashVersion = fields.hash_version !== undefined ? Number(fields.hash_version) : 2
    if (hashVersion === 2) {
      if (!fields.policy_decision || !['allow', 'deny'].includes(String(fields.policy_decision))) {
        throw new Error(
          'AUDIT_MISSING_POLICY_DECISION: policy_decision (allow|deny) is mandatory for hash_version=2 audit rows',
        )
      }
      if (!fields.policy_ver || !fields.policy_rule || !fields.purpose) {
        throw new Error(
          'AUDIT_MISSING_POLICY_ATTESTATION: policy_ver, policy_rule, and purpose are mandatory for hash_version=2 audit rows',
        )
      }
    }
    const effectiveTenant = tenantId || '00000000-0000-0000-0000-000000000000'
    const list = this.cadAuditLogs.get(effectiveTenant) || []
    const last = list.length > 0 ? list[list.length - 1] : null
    const prevHash = last ? last.row_hash : INITIAL_PREV_HASH
    const entry = {
      event_id: randomUUID(),
      tenant_id: effectiveTenant,
      seq: (last?.seq || 0) + 1,
      hash_version: hashVersion,
      occurred_at: new Date().toISOString(),
      actor_id: fields.actor_id,
      actor_role: fields.actor_role,
      session_id: fields.session_id,
      action: fields.action,
      mutation_type: fields.mutation_type,
      resource_type: fields.resource_type,
      resource_id: fields.resource_id,
      subject_ref: fields.subject_ref,
      reason: fields.reason,
      purpose: fields.purpose || null,
      policy_ver: fields.policy_ver || null,
      policy_rule: fields.policy_rule || null,
      policy_decision: fields.policy_decision || null,
      prev_hash: prevHash,
      row_hash: '',
    }
    entry.row_hash = computeCadAuditRowHash(entry, prevHash)
    list.push(entry)
    this.cadAuditLogs.set(effectiveTenant, list)
    return { ...entry }
  }

  listCadAudit(tenantId, limit = 100) {
    if (!tenantId || tenantId === 'all') {
      const all = Array.from(this.cadAuditLogs.values()).flat()
      return all.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).slice(0, limit)
    }
    const list = this.cadAuditLogs.get(tenantId) || []
    return [...list].sort((a, b) => b.seq - a.seq).slice(0, limit)
  }

  getPatientDirectory(tenantId) {
    const links = this.listPatientLinks(tenantId).filter((l) => l.status === 'confirmed')
    const consents = this.listTenantConsents(tenantId)
    const targets = this.listTargets(tenantId)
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

  getOverviewMetrics(tenantId) {
    const members = this.listMembers(tenantId)
    const links = this.listPatientLinks(tenantId)
    const targets = this.listTargets(tenantId)
    return {
      active_staff: members.filter((m) => m.status === 'active').length,
      pending_invites: members.filter((m) => m.status === 'invited').length,
      licences_due: members.filter((m) => !m.licence_verified || m.status === 'invited').length,
      active_links: links.filter((l) => l.status === 'confirmed').length,
      pending_cosign: targets.filter((t) => t.status === 'pending_cosign').length,
      total_targets: targets.length,
    }
  }

  getCommercialAggregates(tenantId) {
    const tenant = this.ensureTenantRecord(tenantId)
    const kMin = Math.max(20, Number(tenant.config?.small_cell_k || 20))
    const byRetailer = new Map()
    for (const ev of this.bronze) {
      const consent = this.consentRegister.get(ev.consent_ref)
      if (!consent || consent.revoked_at) continue
      if (consent.purpose !== 'C4') continue
      if (consent.tenant_id && consent.tenant_id !== tenantId) continue
      const key = ev.retailer || 'UNKNOWN'
      const entry = byRetailer.get(key) || { total: 0, good: 0, shoppers: new Set() }
      entry.total += 1
      if (ev.shopper_ref) entry.shoppers.add(ev.shopper_ref)
      if (ev.payload?.grade === 'A' || ev.payload?.grade === 'B') entry.good += 1
      byRetailer.set(key, entry)
    }

    const programmes = []
    let cellsSuppressed = 0
    for (const [retailer, counts] of byRetailer.entries()) {
      const distinctShoppers = counts.shoppers.size || counts.total
      if (distinctShoppers >= kMin && counts.total >= 10) {
        programmes.push({
          label: `${retailer} Consented Cohort (n=${distinctShoppers})`,
          adherencePct: Math.round((counts.good / counts.total) * 100),
          cohortCount: distinctShoppers,
        })
      } else {
        cellsSuppressed += 1
      }
    }
    return { programmes, small_cell_k: kMin, orders_min: 10, cells_suppressed: cellsSuppressed }
  }

  getDieticianInsights(tenantId) {
    const byDay = new Map()
    for (const ev of this.bronze) {
      const consent = this.consentRegister.get(ev.consent_ref)
      if (!consent || consent.revoked_at) continue
      if (consent.purpose !== 'C2') continue
      if (consent.tenant_id && consent.tenant_id !== tenantId) continue
      const ts = (ev.occurred_at || ev.received_at || '').slice(0, 10)
      if (!ts) continue
      const acc = byDay.get(ts) || { sodSum: 0, sodN: 0, sugSum: 0, sugN: 0 }
      if (typeof ev.payload?.sodiumMg === 'number') {
        acc.sodSum += ev.payload.sodiumMg
        acc.sodN += 1
      }
      if (typeof ev.payload?.sugarsG === 'number') {
        acc.sugSum += ev.payload.sugarsG
        acc.sugN += 1
      }
      byDay.set(ts, acc)
    }
    return Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ts, acc]) => ({
        ts,
        label: ts,
        sodium: acc.sodN > 0 ? Math.round(acc.sodSum / acc.sodN) : null,
        sugar: acc.sugN > 0 ? Number((acc.sugSum / acc.sugN).toFixed(1)) : null,
        hasData: acc.sodN > 0 || acc.sugN > 0,
      }))
  }

  // --- Consent Register Methods ---

  async saveConsent(entry) {
    if (!this.healthy) {
      throw new Error('Database connection failed: Consent store unreachable')
    }
    if (this.consentRegister.has(entry.consent_ref)) throw new Error('RECEIPT_ALREADY_EXISTS')
    const record = {
      state: 'active',
      consent_ref: String(entry.consent_ref),
      patient_ref: String(entry.patient_ref),
      tenant_id: entry.tenant_id ? String(entry.tenant_id) : null,
      purpose: String(entry.purpose),
      scope: entry.scope ? String(entry.scope) : null,
      language: entry.language === 'sw' ? 'sw' : 'en',
      method: entry.method ? String(entry.method) : 'self',
      witness_staff_id: entry.witness_staff_id ? String(entry.witness_staff_id) : null,
      guardian_ref: entry.guardian_ref ? String(entry.guardian_ref) : null,
      recipient_ref: entry.recipient_ref ? String(entry.recipient_ref) : null,
      recipients: Array.isArray(entry.recipients) ? [...entry.recipients] : [],
      notice_hash: String(entry.notice_hash),
      granted_at: entry.granted_at || new Date().toISOString(),
      expires_at: entry.expires_at || null,
      revoked_at: entry.revoked_at || null,
      created_at: entry.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    this.consentRegister.set(record.consent_ref, record)
    return { ...record }
  }

  async listConsentsByPatient(patientRef, tenantId) {
    if (!this.healthy) {
      throw new Error('Database connection failed: Consent store unreachable')
    }
    const target = String(patientRef || '')
    const items = []
    for (const r of this.consentRegister.values()) {
      if (r.patient_ref === target && (!tenantId || r.tenant_id === tenantId)) items.push({ ...r })
    }
    return items
  }

  async listPatientTelemetry({ consentRefs = [], tenantId, subjectRef } = {}) {
    if (!this.healthy) throw new Error('Telemetry store unreachable')
    if (!tenantId || !subjectRef) return []
    const consentSet = new Set(
      consentRefs.filter((ref) => {
        const receipt = this.consentRegister.get(ref)
        return (
          receipt?.tenant_id === tenantId &&
          receipt.patient_ref === subjectRef &&
          receipt.purpose === 'C2'
        )
      }),
    )
    return this.bronze.filter((ev) => consentSet.has(ev.consent_ref))
  }

  async getConsent(consentRef) {
    if (!this.healthy) {
      throw new Error('Database connection failed: Consent store unreachable')
    }
    const record = this.consentRegister.get(consentRef)
    return record ? { ...record } : null
  }

  async revokeConsent(consentRef, revokedAt = new Date().toISOString()) {
    if (!this.healthy) {
      throw new Error('Database connection failed: Consent store unreachable')
    }
    const record = this.consentRegister.get(consentRef)
    if (!record) return null

    record.state = 'revoked'
    record.revoked_at ??= revokedAt
    record.updated_at = new Date().toISOString()
    this.consentRegister.set(consentRef, record)
    return { ...record }
  }

  // --- Idempotency Methods ---

  async getIdempotentBatch(idempotencyKey) {
    if (!this.healthy) {
      throw new Error('Database connection failed: Store unreachable')
    }
    const cached = this.batchIdempotency.get(idempotencyKey)
    if (!cached) return null

    const ageMs = Date.now() - new Date(cached.created_at).getTime()
    if (ageMs > 24 * 60 * 60 * 1000) {
      this.batchIdempotency.delete(idempotencyKey)
      return null
    }
    return { ...cached }
  }

  async saveIdempotentBatch(idempotencyKey, batchId, responseBody) {
    if (!this.healthy) {
      throw new Error('Database connection failed: Store unreachable')
    }
    this.batchIdempotency.set(idempotencyKey, {
      batch_id: batchId,
      response_body: responseBody,
      created_at: new Date().toISOString(),
    })
  }

  // --- Deduplication & Atomic Ingest Methods ---

  async ingestBatch(events, isShadow = false) {
    if (!this.healthy) {
      throw new Error('Database connection failed: Telemetry store unreachable')
    }

    const results = []
    const receivedAt = new Date().toISOString()

    for (const event of events) {
      const eventId = event.event_id

      if (this.eventIndex.has(eventId)) {
        results.push({
          event_id: eventId,
          status: 'duplicate',
        })
      } else {
        this.eventIndex.set(eventId, receivedAt)

        const storedEvent = {
          event_id: eventId,
          received_at: receivedAt,
          occurred_at: event.occurred_at,
          shopper_ref: event.shopper_ref,
          retailer: event.retailer,
          type: event.type,
          consent_ref: event.consent_ref,
          profile_ver: event.profile_ver ?? null,
          client_seq: event.client_seq,
          schema_ver: event.schema,
          payload: event.payload,
          flags: Array.isArray(event.flags) ? [...event.flags] : [],
        }

        if (isShadow) {
          this.shadow.push(storedEvent)
        } else {
          this.bronze.push(storedEvent)
        }

        results.push({
          event_id: eventId,
          status: 'accepted',
        })
      }
    }

    return results
  }

  // --- WORM Ledger Safety Guards ---

  updateBronze() {
    throw new Error('WORM Ledger Invariant Violation: UPDATE prohibited on telemetry_bronze')
  }

  deleteBronze() {
    throw new Error('WORM Ledger Invariant Violation: DELETE prohibited on telemetry_bronze')
  }

  getBronzeCount() {
    return this.bronze.length
  }

  getShadowCount() {
    return this.shadow.length
  }

  // --- Audit Checkpoints, Revocations & Sessions (PostgresTelemetryStore Parity) ---

  listAuditEntriesAfterSeq(afterSeq = 0, limit = 5000) {
    const all = Array.from(this.cadAuditLogs.values()).flat()
    return all
      .filter((e) => Number(e.seq) > Number(afterSeq))
      .sort((a, b) => Number(a.seq) - Number(b.seq))
      .slice(0, limit)
  }

  saveAuditCheckpoint(cp) {
    this.auditCheckpoints.push({ ...cp })
    return { ...cp }
  }

  listAuditCheckpoints(chainId = 'platform', limit = 1000) {
    return this.auditCheckpoints
      .filter((c) => !c.chain_id || c.chain_id === chainId)
      .slice(0, limit)
  }

  listRevocationsSince(sinceIso = null) {
    const all = Array.from(this.tokenRevocations.values())
    if (!sinceIso) return all
    const sinceMs = new Date(sinceIso).getTime()
    return all.filter((r) => new Date(r.revoked_at).getTime() > sinceMs)
  }

  addRevokedJti(jti, { subjectRef = null, consentRef = null, reason = 'manual_revoke' } = {}) {
    const rec = {
      jti,
      subject_ref: subjectRef,
      consent_ref: consentRef,
      reason,
      revoked_at: new Date().toISOString(),
    }
    this.tokenRevocations.set(jti, rec)
    return rec
  }

  listRevokedJtis() {
    return Array.from(this.tokenRevocations.keys())
  }

  saveDsrRequest(rec) {
    this.dsrRequests.set(rec.dsr_id, { ...rec })
    return { ...rec }
  }

  listDsrRequestsBySubject(subjectRef) {
    return Array.from(this.dsrRequests.values())
      .filter((d) => String(d.patient_uuid) === String(subjectRef))
      .map((d) => ({ ...d }))
  }

  addCareLog(tenantIdOrPatientUuid, patientUuidOrEntry, maybeEntry) {
    const patientUuid = maybeEntry !== undefined ? patientUuidOrEntry : tenantIdOrPatientUuid
    const entry = maybeEntry !== undefined ? maybeEntry : patientUuidOrEntry
    const logs = this.careLogs.get(patientUuid) || []
    logs.unshift({ ...entry })
    this.careLogs.set(patientUuid, logs)
    return { ...entry }
  }

  listCareLogs(patientUuid, { cursor = 0, limit = 20 } = {}) {
    const logs = this.careLogs.get(patientUuid) || []
    const slice = logs.slice(cursor, cursor + limit).map((l) => ({ ...l }))
    return {
      items: slice,
      next_cursor: cursor + slice.length < logs.length ? String(cursor + slice.length) : null,
    }
  }

  // --- Server-side Enclave Cohort Stores (RB-07) ---
  seedEnclaveT4Cohorts(payerOrgId, periodQuarter, cohortRecords, meta = {}) {
    const key = `${String(payerOrgId || '').toLowerCase()}:${String(periodQuarter || '')}`
    this.enclaveT4Inputs.set(key, {
      payer_org_id: payerOrgId,
      period_quarter: periodQuarter,
      records: cohortRecords.map((r) => ({ ...r })),
      prepared_by: meta.preparedBy || 'svc:enclave_payer',
      approved_by: meta.approvedBy || null,
      created_at: new Date().toISOString(),
    })
  }

  getEnclaveT4Cohorts(payerOrgId, periodQuarter) {
    const key = `${String(payerOrgId || '').toLowerCase()}:${String(periodQuarter || '')}`
    return this.enclaveT4Inputs.get(key) || null
  }

  seedEnclaveT5CategoryStats(retailerId, windowKey, categoryStats, meta = {}) {
    const wKey = typeof windowKey === 'object' ? JSON.stringify(windowKey) : String(windowKey || '')
    const key = `${String(retailerId || '').toLowerCase()}:${wKey}`
    this.enclaveT5Inputs.set(key, {
      retailer_id: retailerId,
      window: windowKey,
      category_stats: categoryStats.map((s) => ({ ...s })),
      prepared_by: meta.preparedBy || 'svc:enclave_retail',
      approved_by: meta.approvedBy || null,
      created_at: new Date().toISOString(),
    })
  }

  getEnclaveT5CategoryStats(retailerId, windowKey) {
    const wKey = typeof windowKey === 'object' ? JSON.stringify(windowKey) : String(windowKey || '')
    const key = `${String(retailerId || '').toLowerCase()}:${wKey}`
    return this.enclaveT5Inputs.get(key) || null
  }

  // --- Commercial Catalogue & Sponsorships (DD-3, DD-8, I3) ---
  upsertCatalogueEntry(entry) {
    const rec = { ...entry, updated_at: new Date().toISOString() }
    this.catalogueEntries.set(entry.sku_id, rec)
    return { ...rec }
  }

  getCatalogueEntry(skuId) {
    const e = this.catalogueEntries.get(skuId)
    return e ? { ...e } : null
  }

  createSponsorshipSlot(slot) {
    const rec = { ...slot, created_at: new Date().toISOString() }
    this.sponsorshipSlots.set(slot.slot_id, rec)
    return { ...rec }
  }

  getSponsorshipSlot(slotId) {
    const s = this.sponsorshipSlots.get(slotId)
    return s ? { ...s } : null
  }

  vetoSponsorshipSlot(slotId, { vetoedBy, reason }) {
    const s = this.sponsorshipSlots.get(slotId)
    if (!s) return null
    const updated = {
      ...s,
      status: 'vetoed',
      vetoed_by: vetoedBy,
      veto_reason: reason,
      vetoed_at: new Date().toISOString(),
    }
    this.sponsorshipSlots.set(slotId, updated)
    return { ...updated }
  }

  // --- Break-Glass Grants (DD-4, P-18, RB-09) ---
  createBreakGlassGrant(grant) {
    const rec = { ...grant, created_at: new Date().toISOString() }
    this.breakGlassGrants.set(grant.grant_id, rec)
    return { ...rec }
  }

  getBreakGlassGrant(grantId) {
    const g = this.breakGlassGrants.get(grantId)
    return g ? { ...g } : null
  }

  updateBreakGlassGrant(grantId, patch) {
    const g = this.breakGlassGrants.get(grantId)
    if (!g) return null
    const updated = { ...g, ...patch }
    this.breakGlassGrants.set(grantId, updated)
    return { ...updated }
  }

  getActiveBreakGlassForActor(actorId, patientRef = null, nowMs = Date.now()) {
    for (const g of this.breakGlassGrants.values()) {
      if (g.requester_id !== actorId || g.status !== 'active') continue
      if (g.expires_at && new Date(g.expires_at).getTime() <= nowMs) continue
      if (g.patient_ref && patientRef && g.patient_ref !== patientRef) continue
      return {
        reason: g.reason,
        ttl_s: g.ttl_seconds,
        grant_id: g.grant_id,
        approver_id: g.approver_id,
      }
    }
    return null
  }

  // --- 2-of-3 Quorum Key Ceremonies (RB-09, P-11) ---
  openKeyCeremony(ceremony) {
    const rec = {
      ...ceremony,
      approvals: [],
      opened_at: new Date().toISOString(),
      completed_at: null,
    }
    this.keyCeremonies.set(ceremony.ceremony_id, rec)
    return { ...rec }
  }

  getKeyCeremony(ceremonyId) {
    const c = this.keyCeremonies.get(ceremonyId)
    return c ? { ...c, approvals: c.approvals.map((a) => ({ ...a })) } : null
  }

  addKeyCeremonyApproval(ceremonyId, { custodianId, seat }) {
    const c = this.keyCeremonies.get(ceremonyId)
    if (!c) return { error: 'NOT_FOUND' }
    if (c.opened_by === custodianId) return { error: 'REQUESTER_IS_CUSTODIAN' }
    if (c.approvals.some((a) => a.seat === seat)) return { error: 'SEAT_ALREADY_APPROVED' }
    if (c.approvals.some((a) => a.custodian_id === custodianId))
      return { error: 'DUPLICATE_CUSTODIAN' }
    c.approvals.push({ custodian_id: custodianId, seat, approved_at: new Date().toISOString() })
    return { ceremony: this.getKeyCeremony(ceremonyId) }
  }

  completeKeyCeremony(ceremonyId) {
    const c = this.keyCeremonies.get(ceremonyId)
    if (!c) return { error: 'NOT_FOUND' }
    const distinctSeats = new Set(c.approvals.map((a) => a.seat))
    const distinctUsers = new Set(c.approvals.map((a) => a.custodian_id))
    if (distinctSeats.size < 2 || distinctUsers.size < 2) {
      return { error: 'QUORUM_NOT_MET' }
    }
    c.completed_at = new Date().toISOString()
    return { ceremony: this.getKeyCeremony(ceremonyId) }
  }

  saveSession(session) {
    this.sessions.set(session.sid, { ...session })
  }

  loadSession(sid) {
    if (this.sessionDenylist.has(sid)) return null
    const s = this.sessions.get(sid)
    return s ? { ...s } : null
  }

  revokeSessionInDb(sid) {
    this.sessions.delete(sid)
    this.sessionDenylist.add(sid)
  }

  getUserMfaSecret(userId) {
    return this.userMfaSecrets.get(userId) || null
  }

  saveUserMfaSecret(userId, secretBase32, verified = false) {
    this.userMfaSecrets.set(userId, secretBase32)
    return { user_id: userId, totp_secret: secretBase32, verified: Boolean(verified) }
  }

  markUserMfaSecretVerified(userId) {
    return Boolean(this.userMfaSecrets.has(userId))
  }

  getEmailOtpCooldownSeconds(sid, userId, cooldownSeconds = 30) {
    const key = `${sid}:${userId}`
    const ch = this.emailOtpChallenges.get(key)
    if (!ch || ch.consumed_at) return 0
    const elapsedS = (Date.now() - new Date(ch.created_at).getTime()) / 1000
    return elapsedS < cooldownSeconds ? Math.ceil(cooldownSeconds - elapsedS) : 0
  }

  createEmailOtpChallenge({ sid, userId, email, salt, codeHash, ttlSeconds = 300 }) {
    const rec = {
      challenge_id: randomUUID(),
      sid,
      user_id: userId,
      email,
      salt,
      code_hash: codeHash,
      attempts: 0,
      max_attempts: 5,
      expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
      consumed_at: null,
      created_at: new Date().toISOString(),
    }
    this.emailOtpChallenges.set(`${sid}:${userId}`, rec)
    return rec
  }

  verifyAndConsumeEmailOtp({ sid, userId, code }) {
    const key = `${sid}:${userId}`
    const ch = this.emailOtpChallenges.get(key)
    if (!ch || ch.consumed_at) return false
    if (Date.now() > new Date(ch.expires_at).getTime()) return false
    if (ch.attempts >= ch.max_attempts) return false
    const candHash = createHash('sha256').update(`${ch.salt}:${code}`).digest('hex')
    const ok = timingSafeEqual(Buffer.from(candHash, 'hex'), Buffer.from(ch.code_hash, 'hex'))
    if (!ok) {
      ch.attempts += 1
      return false
    }
    ch.consumed_at = new Date().toISOString()
    return true
  }
}

export const defaultStore = new TelemetryStore()
