// services/api/src/bff/router.mjs
// Zero-Residue Backend-for-Frontend (BFF) Router covering all 4 isolated namespaces:
//   - /bff/edge/*     (Zone 3 Retail Extension)
//   - /bff/clinical/* (Zone 1/4 Hospital CAD & EHR)
//   - /bff/consent/*  (Zone 2 Patient Consent Portal, EN/SW Notices, Telemetry Viewer & DSR)
//   - /bff/enclave/*  (Zone 4 Payer T4 & Retailer T5 Purpose-Isolated Enclaves)

import { randomUUID, createHash } from 'node:crypto'
import { sendProblem } from './errors.mjs'
import { DEFAULT_POLICY_VER, enforcePdpWithAudit, recordPolicyAudit } from './audit-pep.mjs'
import { BoundedReplayCache, verifyDpopProof } from '../crypto/dpop-verifier.mjs'
import { current90DayEpoch } from '../crypto/hsm-signer.mjs'
import { ingestCanonicalClinicalData } from '../cia/fhir-mapper.mjs'
import { compileClinicalProfile, proposeGuidelineConstraints } from '../cia/profile-compiler.mjs'
import { Zone2TokenExchangeService } from '../exchange/token-service.mjs'
import { computeWeeklyAdherence } from '../scoring/adherence-engine.mjs'
import { proposeAdaptation } from '../scoring/adaptation-engine.mjs'
import {
  appendRevision,
  confirmedTargets,
  inTenant,
  loadProfile,
  pendingReview,
  publishProfile,
  saveReview,
  weeklyFacts,
} from '../clinical-repository.mjs'
import { releaseFor, releasePolicy } from '../analytics/releases.mjs'
import { bindDevice } from '../exchange/event-proof.mjs'
import {
  exportDigestAsFhirObservations,
  projectConsentStateDto,
  projectEdgeTokenResponse,
  projectHospitalDigest,
  projectPatientTelemetryViewer,
} from './dto-projector.mjs'

const BILINGUAL_NOTICES = {
  en: {
    version: '2026-11-v1',
    title: 'NutriScore Privacy & Purpose Controls',
    purposes: {
      C1: 'Clinical Nutrition Guidance: Allows NutriScore to score groceries on your device using numerical thresholds without sharing medical diagnoses with shops.',
      C2: 'Purchase Telemetry: Shares de-identified nutrition scores and swap actions with your care team (revoking deletes queued device events while keeping clinical grades active).',
      C3: 'Payer Data Sharing: Shares outcomes only with your explicitly named insurer for up to 12 months (off by default).',
      C4: 'Aggregate Analytics & Improvement: Includes masked metrics in k>=20 anonymous cohort reports.',
    },
  },
  sw: {
    version: '2026-11-v1',
    title: 'Udhibiti wa Faragha na Ridhaa wa NutriScore',
    purposes: {
      C1: 'Mwongozo wa Lishe ya Kliniki: Huruhusu NutriScore kukadiria vyakula kwenye kifaa chako kwa kutumia viwango vya nambari bila kutuma uchunguzi wa ugonjwa madukani.',
      C2: 'Telemetri ya Manunuzi: Hushiriki alama zisizokutambulisha na timu yako ya matibabu (ukibatilisha, foleni ya kifaa hufutwa mara moja bila kusitisha alama za C1).',
      C3: 'Kushiriki Data na Bima: Hushiriki taarifa na bima uliyoitaja pekee kwa muda usiozidi miezi 12.',
      C4: 'Uchambuzi wa Jumla Usiokutambulisha: Hujumuisha wastani wako uliofichwa katika ripoti za makundi ya watu k>=20.',
    },
  },
}

function normalizePath(pathname) {
  return pathname.startsWith('/api/') ? pathname.slice(4) : pathname
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

function isPatientActor(actor) {
  return actor?.app_role === 'role:patient'
}

function canonicalRoleOf(actor) {
  return actor?.app_role || ''
}

function resolveConsentSubject(actor, requestedRef) {
  const actorSubject = actor?.user_id || actor?.sub
  if (isPatientActor(actor)) {
    if (requestedRef && String(requestedRef) !== String(actorSubject)) {
      return {
        error: {
          status: 403,
          code: 'SUBJECT_MISMATCH',
          detail: 'Authenticated patient cannot override subject identifier',
        },
      }
    }
    return { subjectRef: actorSubject }
  }
  return { subjectRef: requestedRef || actorSubject }
}

const dpopReplayCache = new BoundedReplayCache(10000)

function resolveRequestUrl(req, url) {
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
  const proto = xfProto || (req.socket?.encrypted ? 'https' : 'http')
  const xfHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim()
  const host = xfHost || req.headers.host || 'localhost'
  return `${proto}://${host}${url.pathname}`
}

export async function handleBffRoutes({
  req,
  res,
  url,
  store,
  pdp,
  enforce = null,
  signer,
  consentService,
  gatewayService,
  resolveActorSession,
  readJsonBody,
}) {
  const path = normalizePath(url.pathname)
  if (!path.startsWith('/bff/')) return false

  const method = (req.method || 'GET').toUpperCase()
  const exchange = new Zone2TokenExchangeService({ signer, consentService, store })

  // -------------------------------------------------------------------------
  // 1. /bff/edge/* — Zone 3 Chrome Extension Zero-Residue Gateway
  // -------------------------------------------------------------------------
  if (path === '/bff/edge/keys' && method === 'GET') {
    const keyManifest = await signer.getSignedKeyManifest()
    const persistedRevoked =
      typeof store.listRevokedJtis === 'function' ? await store.listRevokedJtis() : []
    const revokedMerged = Array.from(new Set(persistedRevoked))
    sendJson(res, 200, {
      schema: 'nutriscore.edge_keys/1.0',
      key_manifest: keyManifest,
      revoked_jtis: revokedMerged,
    })
    return true
  }

  if (path === '/bff/edge/profile-token' && method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const dpopHeader = req.headers.dpop || req.headers.DPoP || ''
      const hasSessionCreds = Boolean(req.headers.cookie || req.headers.authorization)

      let patientUuid = null
      let deviceJkt = null
      let linkTenantId = null

      if (hasSessionCreds) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return true
        if (actor.app_role !== 'patient' && actor.app_role !== 'role:patient') {
          sendProblem(res, {
            status: 403,
            code: 'FORBIDDEN_ROLE',
            detail:
              'Only an authenticated patient session or single-use link_code with DPoP proof may issue an edge profile token',
          })
          return true
        }
        patientUuid = actor.user_id || actor.sub
        linkTenantId = actor.tenant_id || null
        if (body.patient_uuid && body.patient_uuid !== patientUuid) {
          sendProblem(res, {
            status: 403,
            code: 'SUBJECT_MISMATCH',
            detail: 'patient_uuid cannot override authenticated session subject',
          })
          return true
        }
        if (dpopHeader) {
          const dpopRes = verifyDpopProof(
            dpopHeader,
            'POST',
            resolveRequestUrl(req, url),
            dpopReplayCache,
          )
          if (!dpopRes.valid) {
            sendProblem(res, {
              status: 401,
              code: 'INVALID_DPOP_PROOF',
              detail: dpopRes.error,
            })
            return true
          }
          deviceJkt = dpopRes.jkt
        } else {
          throw new Error('DPOP_REQUIRED')
        }
      } else {
        const linkCode = String(body.link_code || '').trim()
        if (!linkCode || !dpopHeader) {
          sendProblem(res, {
            status: 401,
            code: 'UNAUTHENTICATED',
            detail:
              'Authenticated patient session or single-use link_code with DPoP proof required',
          })
          return true
        }
        const dpopRes = verifyDpopProof(
          dpopHeader,
          'POST',
          resolveRequestUrl(req, url),
          dpopReplayCache,
        )
        if (!dpopRes.valid) {
          sendProblem(res, {
            status: 401,
            code: 'INVALID_DPOP_PROOF',
            detail: dpopRes.error,
          })
          return true
        }
        if (body.device_jkt && body.device_jkt !== dpopRes.jkt) {
          sendProblem(res, {
            status: 403,
            code: 'DPOP_BINDING_MISMATCH',
            detail: 'device_jkt does not match verified DPoP key thumbprint',
          })
          return true
        }
        const receipt =
          typeof body.c1_consent_ref === 'string'
            ? await store.getConsent(body.c1_consent_ref)
            : null
        const link = receipt
          ? await store.consumePatientLink?.(linkCode, Date.now(), receipt)
          : null
        if (!link || !link.patientRef) {
          sendProblem(res, {
            status: 401,
            code: 'INVALID_LINK_CODE',
            detail: 'Patient link code is missing, already used, or expired',
          })
          return true
        }
        patientUuid = link.patientRef
        linkTenantId = link.tenantId || null
        deviceJkt = dpopRes.jkt
      }

      const retailerId = body.retailer_id
      const profile = await loadProfile(store, linkTenantId, patientUuid)
      const projection = profile?.semanticProjection
      if (!patientUuid || !retailerId || !projection) {
        sendProblem(res, {
          status: 400,
          code: 'INVALID_TOKEN_EXCHANGE',
          detail: 'Authenticated patientUuid, retailer_id, and compiled clinical profile required',
        })
        return true
      }

      if (typeof enforce === 'function') {
        await enforce({
          req,
          actor: {
            user_id: hasSessionCreds ? `svc:token_exchange:${patientUuid}` : 'svc:token_exchange',
            app_role: 'svc:token_exchange',
            tenant_id: linkTenantId || '',
            org_kind: 'platform',
          },
          resource: 'dietary_profile_token',
          action: 'issue',
          path,
          tenantId: linkTenantId || null,
          patientRef: patientUuid,
          consentRef: body.c1_consent_ref || null,
          requiredPurpose: 'C1',
          purpose: 'care',
          legacyEvaluator: async () => ({
            allow: true,
            rule: hasSessionCreds ? 'allow_patient_token_exchange' : 'allow_dpop_link_exchange',
            policy_ver: DEFAULT_POLICY_VER,
            reason: 'Authenticated subject-bound C1 DPT issuance',
          }),
        })
      }

      const issued = await exchange.issueDietaryProfileToken({
        patientUuid,
        retailerId,
        semanticProjection: projection,
        c1ConsentRef: body.c1_consent_ref,
        c2ConsentRef: body.c2_consent_ref || null,
        deviceJkt,
        surface: body.surface ?? 'ext',
        tenantId: linkTenantId,
      })
      await bindDevice(store.pool, linkTenantId, patientUuid, issued.claims, body.c1_consent_ref)

      const keyManifest = await signer.getSignedKeyManifest()
      const dto = projectEdgeTokenResponse({
        token: issued.token,
        claims: issued.claims,
        keyManifest,
        revocations:
          typeof store.listRevokedJtis === 'function'
            ? (await store.listRevokedJtis()).filter((jti) => jti === issued.jti)
            : [],
      })

      if (linkTenantId && typeof store.appendCadAudit === 'function') {
        await store.appendCadAudit(linkTenantId, {
          actor_id: patientUuid,
          actor_role: hasSessionCreds ? 'patient' : 'edge_link_exchange',
          action: 'ISSUE_EDGE_DPT',
          mutation_type: 'create',
          resource_type: 'dietary_profile_token',
          resource_id: issued.jti,
          subject_ref: patientUuid,
          reason: `Issued DPT for retailer=${retailerId}`,
          purpose: 'care',
          policy_ver: DEFAULT_POLICY_VER,
          policy_rule: hasSessionCreds
            ? 'allow_patient_token_exchange'
            : 'allow_dpop_link_exchange',
          policy_decision: 'allow',
        })
      }

      sendJson(res, 200, dto)
    } catch (err) {
      sendProblem(res, {
        status: err.statusCode || 400,
        code: err.code || 'TOKEN_EXCHANGE_FAILED',
        detail: err.message,
      })
    }
    return true
  }

  // @public-route (Gateway enforces fail-closed C2 consent + DPoP + schema + rate-limit PEP inside TelemetryGatewayService)
  if (path === '/bff/edge/telemetry' && method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const result = await gatewayService.handleBatch(body, req.headers)
      sendJson(res, result.status, result.body)
    } catch (err) {
      sendProblem(res, {
        status: err.statusCode || 400,
        code: 'EDGE_TELEMETRY_REJECTED',
        detail: err.message,
      })
    }
    return true
  }

  // All remaining BFF namespaces require authenticated session + PDP evaluation
  const actor = await resolveActorSession(req, res)
  if (!actor) return true

  // Wrapper keeping legacy call sites forwarding req/path/enforce automatically to PEP
  const enforceRoute = (opts) => enforcePdpWithAudit({ req, path, enforce, ...opts })

  // -------------------------------------------------------------------------
  // 2. /bff/clinical/* — Zone 1/4 Hospital CAD & EHR BFF
  // -------------------------------------------------------------------------
  if (path === '/bff/clinical/cia/ingest' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      subjectRef: body.patient_uuid,
      consentRef: body.c1_consent_ref,
      requiredPurpose: 'C1',
      requireLicence: true,
      res,
      pdp,
      store,
      actor,
      resource: 'clinical_ingestion',
      action: 'create',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    try {
      const t0 = Date.now()
      if (
        !body.patient_uuid ||
        (body.form?.patient_uuid && body.form.patient_uuid !== body.patient_uuid)
      ) {
        throw new Error('SUBJECT_MISMATCH')
      }
      if (body.mode === 'fhir_bundle') {
        const resources = body.bundle?.entry?.map((entry) => entry.resource) ?? []
        if (
          !resources.length ||
          resources.some((r) =>
            r.resourceType === 'Patient'
              ? r.id !== body.patient_uuid
              : r.subject?.reference !== 'Patient/' + body.patient_uuid &&
                r.patient?.reference !== 'Patient/' + body.patient_uuid,
          )
        )
          throw new Error('UNBOUND_ENCOUNTER')
      }
      const ingested = ingestCanonicalClinicalData(
        body.mode === 'fhir_bundle' ? body.bundle : body.form || body,
      )
      if (!ingested.valid) {
        sendProblem(res, {
          status: 422,
          code: 'CIA_PLAUSIBILITY_ERROR',
          detail: ingested.errors.map((e) => e.detail || e.code).join('; '),
        })
        return true
      }
      const proposed = proposeGuidelineConstraints(ingested.canonical)
      await inTenant(store.pool, actor.tenant_id, (db) =>
        appendRevision(db, actor.tenant_id, body.patient_uuid, 'outcome', ingested.canonical),
      )
      sendJson(res, 200, {
        schema: 'nutriscore.cia_canonical/1.0',
        elapsed_ms: Date.now() - t0,
        canonical: ingested.canonical,
        warnings: ingested.warnings,
        proposed,
      })
    } catch (err) {
      sendProblem(res, {
        status: 422,
        code: err.code || 'CIA_PLAUSIBILITY_ERROR',
        detail: err.message,
      })
    }
    return true
  }

  if (path === '/bff/clinical/profile/compile' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'clinical_profile',
      action: 'sign',
      tenantId: actor.tenant_id,
      consentRef: body.c1_consent_ref || body.consent_ref || null,
      requiredPurpose: 'C1',
      subjectRef: body.patient_uuid || null,
      requireLicence: true,
      auditAllow: true,
      failClosedOnAuditErr: true,
    })
    if (!dec) return true
    try {
      const compiled = await publishProfile(
        store,
        actor.tenant_id,
        body.patient_uuid,
        async (previousVersion, canonicalClinical, db) => {
          if (
            !body.c1_consent_ref ||
            actor.app_role !== 'role:writing_clinician' ||
            actor.lic_ok !== true
          ) {
            throw new Error('CLINICAL_AUTHORITY_REQUIRED')
          }
          const receipt = await db.query(
            `SELECT 1 FROM public.consent_register WHERE tenant_id=$1 AND patient_ref=$2
             AND consent_ref=$3 AND purpose='C1' AND state='active' AND revoked_at IS NULL
             AND granted_at<=now() AND (expires_at IS NULL OR expires_at>now()) FOR SHARE`,
            [actor.tenant_id, body.patient_uuid, body.c1_consent_ref],
          )
          if (!receipt.rowCount) throw new Error('C1_INACTIVE')
          if (body.selected_targets && (body.clinician_constraints || body.approved_bounds)) {
            throw new Error('AMBIGUOUS_TARGET_SOURCE')
          }
          const selected = body.selected_targets
            ? await confirmedTargets(db, actor.tenant_id, body.patient_uuid, body.selected_targets)
            : null
          if (
            !selected &&
            (body.clinician_constraints?.some((c) =>
              ['potassium_mg', 'phosphorus_mg'].includes(c.nutrient),
            ) ||
              body.approved_bounds?.potassium_mg_per_100g_max !== undefined)
          ) {
            throw new Error('SECOND_SIGNER_REQUIRED')
          }
          return compileClinicalProfile({
            patientUuid: body.patient_uuid,
            previousVersion,
            canonicalClinical,
            clinicianConstraints: selected?.constraints ?? body.clinician_constraints,
            approvedBounds: selected?.bounds ?? body.approved_bounds ?? {},
            inputRefs: selected?.refs ?? [],
            authoredBy: { practitioner_id: actor.user_id, timestamp: new Date().toISOString() },
            householdAdultEq: body.household_adult_eq ?? 1,
            signer,
          })
        },
      )
      sendJson(res, 200, {
        schema: 'nutriscore.compiled_profile_ack/1.0',
        profile_id: compiled.clinicalProfile.profile_id,
        version: compiled.clinicalProfile.version,
        expires_at: compiled.clinicalProfile.expires_at,
        signature: compiled.clinicalProfile.signature,
      })
    } catch (err) {
      sendProblem(res, { status: 400, code: 'PROFILE_COMPILE_ERROR', detail: err.message })
    }
    return true
  }

  if (path === '/bff/clinical/digest' && (method === 'GET' || method === 'POST')) {
    const body = method === 'POST' ? await readJsonBody(req) : {}
    const patientRef = body.patient_uuid || url.searchParams.get('patient_uuid') || null
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'clinical_digest',
      action: url.searchParams.get('format') ? 'export' : 'read',
      tenantId: actor.tenant_id,
      subjectRef: patientRef,
      requiredPurpose: 'C1',
      consentRef: body.c1_consent_ref || req.headers['x-consent-ref'],
      failClosedOnAuditErr: true,
    })
    if (!dec) return true
    try {
      const patientUuid = patientRef
      if (
        !patientUuid ||
        Object.keys(body).some((key) => !['patient_uuid', 'c1_consent_ref', 'format'].includes(key))
      ) {
        throw new Error('DIGEST_INPUT_FORBIDDEN')
      }
      const digestResult = await inTenant(store.pool, actor.tenant_id, async (db) => {
        const facts = await weeklyFacts(db, actor.tenant_id, patientUuid)
        const adherence = computeWeeklyAdherence(facts)
        const digest = projectHospitalDigest({
          digest_id: randomUUID(),
          tenant_id: actor.tenant_id,
          patient_uuid: patientUuid,
          profile_version: facts.profile.version,
          window: {
            start: facts.start.toISOString(),
            end: facts.end.toISOString(),
            watermark: facts.watermark,
            current: facts.current,
            interval_days_d: adherence.interval_days_d,
          },
          adherence: {
            status: adherence.status,
            spend_coverage_c: adherence.spend_coverage_c,
            intake_confidence: adherence.intake_confidence,
            score_raw: adherence.adherence_score_raw,
            score_ema: adherence.adherence_score_ema,
            median_4w: adherence.adherence_median_4w,
            ci80_low: adherence.adherence_ci80_low,
            ci80_high: adherence.adherence_ci80_high,
            composite_vs: adherence.composite_vs,
            bhi_score: adherence.bhi_score,
            safety_capped: adherence.safety_capped,
          },
          nutrient_variances: adherence.nutrient_variances,
          top_contributors: (adherence.item_contributions || []).map((c) => ({
            sku_label: c.sku_id,
            nutrient: c.nutrient,
            contribution_cik: c.contribution_cik,
            share_of_overshoot: c.share_of_overshoot,
          })),
          recent_care_logs: facts.careLogs,
        })
        await appendRevision(db, actor.tenant_id, patientUuid, 'digest', digest)
        return digest
      })
      const digest = digestResult

      const format = url.searchParams.get('format')
      if (format === 'fhir') {
        sendJson(res, 200, exportDigestAsFhirObservations(digest))
        return true
      }
      if (format === 'pdf_payload') {
        sendJson(res, 200, {
          schema: 'nutriscore.hospital_digest_pdf_payload/1.0',
          printable: true,
          disclaimer: 'Clinical decision support aid; requires clinician sign-off.',
          digest,
        })
        return true
      }
      sendJson(res, 200, digest)
    } catch (err) {
      sendProblem(res, { status: 400, code: 'DIGEST_ERROR', detail: err.message })
    }
    return true
  }

  if (path === '/bff/clinical/care-logs' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      subjectRef: body.patient_uuid,
      requiredPurpose: 'C1',
      consentRef: body.c1_consent_ref,
      res,
      pdp,
      store,
      actor,
      resource: 'care_log',
      action: 'create',
      contact: {
        staff_id: actor.user_id,
        channel: body.channel,
        minutes: body.duration_minutes,
        source: body.source || 'cad_clinician',
        realtime_ts: body.realtime_ts,
      },
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const patientUuid = body.patient_uuid
    // P-16 Billing Integrity (RB-13): require staff identity, channel, positive duration, real-time timestamp; reject patient telemetry source.
    if (body.source === 'patient_app_telemetry') {
      sendProblem(res, {
        status: 403,
        code: 'BILLING_INTEGRITY_VIOLATION',
        detail: 'patient_app_telemetry cannot be recorded as billable clinical care contact (P-16)',
      })
      return true
    }
    const allowedChannels = new Set(['in_person', 'phone', 'video', 'async_review'])
    const durationMin = Number(body.duration_minutes)
    const realtimeTs = body.realtime_ts || body.logged_at
    if (
      !patientUuid ||
      !allowedChannels.has(body.channel) ||
      !Number.isInteger(durationMin) ||
      durationMin <= 0 ||
      durationMin > 480 ||
      !realtimeTs ||
      !(Math.abs(Date.parse(String(realtimeTs)) - Date.now()) <= 300000)
    ) {
      sendProblem(res, {
        status: 400,
        code: 'INVALID_CARE_TIMELOG',
        detail:
          'P-16 care timelog requires patient_uuid, valid channel (in_person|phone|video|async_review), duration_minutes (1..480), and valid ISO realtime_ts',
      })
      return true
    }
    const staffId = actor.user_id || actor.sub
    if (!staffId) {
      sendProblem(res, {
        status: 403,
        code: 'STAFF_ID_REQUIRED',
        detail: 'Authenticated staff identity required for care timelog',
      })
      return true
    }
    const entry = {
      log_id: randomUUID(),
      patient_uuid: patientUuid,
      note_type: body.note_type || 'consultation',
      summary: String(body.summary || '').slice(0, 2000),
      profile_version: Number(body.profile_version || 1),
      staff_id: staffId,
      author_id: staffId,
      channel: body.channel,
      duration_minutes: durationMin,
      source: 'cad_clinician',
      realtime_ts: new Date(realtimeTs).toISOString(),
      created_at: new Date().toISOString(),
    }
    await store.addCareLog(actor.tenant_id, patientUuid, entry)
    sendJson(res, 201, { schema: 'nutriscore.care_log/1.0', entry })
    return true
  }

  if (path === '/bff/clinical/care-logs' && method === 'GET') {
    const patientUuid = url.searchParams.get('patient_uuid') || ''
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'care_log',
      action: 'read',
      tenantId: actor.tenant_id,
      subjectRef: patientUuid || null,
      failClosedOnAuditErr: true,
    })
    if (!dec) return true
    const cursor = Number(url.searchParams.get('cursor') || 0)
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 20)))
    const page = await store.listCareLogs(patientUuid, { tenantId: actor.tenant_id, cursor, limit })
    sendJson(res, 200, page)
    return true
  }

  if (path === '/bff/clinical/adaptation/evaluate' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      subjectRef: body.patient_uuid,
      requiredPurpose: 'C1',
      consentRef: body.c1_consent_ref,
      requireLicence: true,
      res,
      pdp,
      store,
      actor,
      resource: 'adaptation_proposal',
      action: 'update',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const facts = await inTenant(store.pool, actor.tenant_id, (db) =>
      weeklyFacts(db, actor.tenant_id, body.patient_uuid),
    )
    const metrics = computeWeeklyAdherence(facts)
    const biomarker = body.biomarker ?? 'sbp_mmhg'
    if (!['sbp_mmhg', 'dbp_mmhg', 'hba1c_pct'].includes(biomarker)) {
      sendProblem(res, { status: 400, code: 'INVALID_METRIC', detail: 'Unsupported metric' })
      return true
    }
    const outcomePoints = facts.outcomes
      .filter((o) => o.metric === biomarker && !o.stale)
      .map((o) => ({ value: o.value_norm, week_idx: Date.parse(o.effective_dt) / 604800000 }))
    const proposal = proposeAdaptation({
      patientUuid: body.patient_uuid,
      biomarker: biomarker.split('_')[0],
      outcomePoints,
      currentWeights: Object.fromEntries(facts.constraints.map((c) => [c.nutrient, c.weight])),
      nutrientOvershoots: Object.fromEntries(
        metrics.nutrient_variances.map((v) => [v.nutrient, v.rel_variance_vk]),
      ),
      weeksSinceLastAdaptation: (Date.now() - Date.parse(facts.profile.effective_from)) / 604800000,
      adherenceScore: metrics.adherence_score_raw,
      medicationChangedWithinWindow:
        metrics.status !== 'scored' ||
        outcomePoints.length < 3 ||
        Boolean(facts.profile.clinical_context.stale.length || facts.reviewRequired),
      deploymentAgeWeeks: 0,
    })
    const proposalId = randomUUID()
    const record = {
      proposal_id: proposalId,
      ...proposal,
      tenant_id: actor.tenant_id,
      created_at: new Date().toISOString(),
    }
    await saveReview(store, actor.tenant_id, body.patient_uuid, record, 'proposed')
    sendJson(res, 200, record)
    return true
  }

  if (path === '/bff/clinical/adaptation/decide' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      subjectRef: body.patient_uuid,
      requiredPurpose: 'C1',
      consentRef: body.c1_consent_ref,
      requireLicence: true,
      res,
      pdp,
      store,
      actor,
      resource: 'adaptation_proposal',
      action: 'sign',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const existing = await pendingReview(store, actor.tenant_id, body.proposal_id)
    if (
      !existing ||
      existing.patient_uuid !== body.patient_uuid ||
      existing.clinician_decided_at ||
      (body.approve && existing.status === 'frozen') ||
      typeof body.approve !== 'boolean' ||
      !body.reason?.trim()
    ) {
      sendProblem(res, {
        status: 404,
        code: 'PROPOSAL_NOT_FOUND',
        detail: 'Adaptation proposal not found',
      })
      return true
    }
    existing.status = body.approve ? 'approved' : 'rejected'
    existing.clinician_id = actor.user_id || actor.sub || 'clinician'
    existing.clinician_decided_at = new Date().toISOString()
    existing.decision_reason = body.reason || null
    await recordPolicyAudit(store, actor.tenant_id, {
      actor_id: actor.user_id || actor.sub || 'clinician',
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: body.approve ? 'ADAPTATION_APPROVED' : 'ADAPTATION_REJECTED',
      mutation_type: 'update',
      resource_type: 'adaptation_proposals',
      resource_id: body.proposal_id,
      reason: body.reason || 'clinician_decision',
      purpose: 'care',
      policy_ver: dec.policy_ver,
      policy_rule: dec.rule,
      policy_decision: 'allow',
    })
    await saveReview(store, actor.tenant_id, existing.patient_uuid, existing, 'decided')
    sendJson(res, 200, existing)
    return true
  }

  // -------------------------------------------------------------------------
  // 3. /bff/consent/* — Patient Consent, EN/SW Notices, Telemetry Viewer & DSR
  // -------------------------------------------------------------------------
  // @public-route (Bilingual EN/SW consent notice copy for already-authenticated session)
  if (path === '/bff/consent/notices' && method === 'GET') {
    const lang = url.searchParams.get('lang') === 'sw' ? 'sw' : 'en'
    sendJson(res, 200, { lang, notice: BILINGUAL_NOTICES[lang] })
    return true
  }

  if (path === '/bff/consent/state' && method === 'GET') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'consent',
      subjectRef:
        url.searchParams.get('patient_ref') ||
        url.searchParams.get('patient_uuid') ||
        actor.user_id,
      action: 'read',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const requestedSubject =
      url.searchParams.get('patient_ref') || url.searchParams.get('patient_uuid')
    const { subjectRef, error } = resolveConsentSubject(actor, requestedSubject)
    if (error) {
      sendProblem(res, error)
      return true
    }
    const lang = url.searchParams.get('lang') === 'sw' ? 'sw' : 'en'
    const allForSubject =
      typeof store.listConsentsByPatient === 'function'
        ? await store.listConsentsByPatient(subjectRef, actor.tenant_id)
        : []
    const records = allForSubject.filter((r) => r.tenant_id && r.tenant_id === actor.tenant_id)
    sendJson(res, 200, projectConsentStateDto(records, BILINGUAL_NOTICES[lang]))
    return true
  }

  if (path === '/bff/consent/grant' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      subjectRef: body.patient_ref || body.patient_uuid || actor.user_id,
      res,
      pdp,
      store,
      actor,
      resource: 'consent',
      action: 'create',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const { subjectRef, error } = resolveConsentSubject(
      actor,
      body.patient_ref || body.patient_uuid,
    )
    if (error) {
      sendProblem(res, error)
      return true
    }
    const lang = body.language === 'sw' ? 'sw' : 'en'
    const noticeHash = createHash('sha256')
      .update(JSON.stringify(BILINGUAL_NOTICES[lang]))
      .digest('hex')
    try {
      const consent = await consentService.registerConsent({
        consent_ref: body.consent_ref || `cr_${randomUUID()}`,
        patient_ref: subjectRef,
        tenant_id: actor.tenant_id || null,
        purpose: body.purpose,
        language: lang,
        method: isPatientActor(actor) ? 'self' : 'clinic_assisted',
        witness_staff_id: isPatientActor(actor)
          ? null
          : body.witness_staff_id || actor.user_id || actor.sub || null,
        guardian_ref: body.guardian_ref || null,
        recipient_ref: body.recipient_ref || null,
        recipients: Array.isArray(body.recipients) ? body.recipients : undefined,
        expires_at: body.expires_at || null,
        notice_hash: body.notice_hash || noticeHash,
      })
      if (actor.tenant_id && typeof store.appendCadAudit === 'function') {
        await store.appendCadAudit(actor.tenant_id, {
          actor_id: actor.user_id || actor.sub,
          actor_role: actor.app_role,
          action: 'CONSENT_GRANTED',
          mutation_type: 'create',
          resource_type: 'consent_register',
          resource_id: consent.consent_ref,
          subject_ref: subjectRef,
          reason: `Granted ${consent.purpose}`,
          purpose: consent.purpose,
          policy_ver: dec.policy_ver,
          policy_rule: dec.rule,
          policy_decision: 'allow',
        })
      }
      sendJson(res, 201, { ok: true, consent })
    } catch (err) {
      sendProblem(res, {
        status: err.statusCode || 400,
        code: err.code || 'CONSENT_GRANT_INVALID',
        detail: err.message,
      })
    }
    return true
  }

  if (path === '/bff/consent/revoke' && method === 'POST') {
    const body = await readJsonBody(req)
    const existing = await consentService.getConsent(body.consent_ref)
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'consent',
      subjectRef: existing?.patient_ref || actor.user_id,
      action: 'revoke',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    if (!existing) {
      sendProblem(res, {
        status: 404,
        code: 'CONSENT_NOT_FOUND',
        detail: 'Consent record not found',
      })
      return true
    }
    if (isPatientActor(actor) && existing.patient_ref !== (actor.user_id || actor.sub)) {
      sendProblem(res, {
        status: 403,
        code: 'SUBJECT_MISMATCH',
        detail: 'Authenticated patient cannot revoke another subject consent record',
      })
      return true
    }
    if (body.patient_ref && String(body.patient_ref) !== String(existing.patient_ref)) {
      sendProblem(res, {
        status: 403,
        code: 'SUBJECT_MISMATCH',
        detail: 'patient_ref does not match consent subject',
      })
      return true
    }
    if (
      !existing.tenant_id ||
      !actor.tenant_id ||
      String(existing.tenant_id) !== String(actor.tenant_id)
    ) {
      sendProblem(res, {
        status: 403,
        code: 'TENANT_MISMATCH',
        detail: 'Cross-tenant consent revocation prohibited',
      })
      return true
    }
    const revoked = await consentService.revokeConsent(body.consent_ref, new Date().toISOString())
    // Invariant I5: Only C1 revocation kills care DPT JTIs.
    // C2 revocation purges queued telemetry + flags telemetry_enabled=false while keeping C1 active.
    // C3 / C4 revocations affect payer sharing / aggregate cohorts only and never touch DPTs or C2.
    const revokedJtis = revoked.revoked_jtis ?? []
    if (actor.tenant_id && typeof store.appendCadAudit === 'function') {
      await store.appendCadAudit(actor.tenant_id, {
        actor_id: actor.user_id || actor.sub,
        actor_role: actor.app_role,
        action: 'CONSENT_REVOKED',
        mutation_type: 'update',
        resource_type: 'consent_register',
        resource_id: revoked.consent_ref,
        subject_ref: revoked.patient_ref,
        reason: `Revoked ${revoked.purpose}`,
        purpose: revoked.purpose,
        policy_ver: dec.policy_ver,
        policy_rule: dec.rule,
        policy_decision: 'allow',
      })
    }
    sendJson(res, 200, {
      ok: true,
      consent: revoked,
      purge_queued_events: revoked.purpose === 'C2',
      dpt_reissue_required: revoked.purpose === 'C2',
      telemetry_enabled: revoked.purpose === 'C2' ? false : undefined,
      revoked_jtis: revokedJtis,
    })
    return true
  }

  if (path === '/bff/consent/telemetry' && method === 'GET') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'telemetry_viewer',
      subjectRef:
        url.searchParams.get('patient_ref') ||
        url.searchParams.get('patient_uuid') ||
        actor.user_id,
      action: 'read',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    if (url.searchParams.get('shopper_ref')) {
      sendProblem(res, {
        status: 403,
        code: 'SUBJECT_MISMATCH',
        detail:
          'shopper_ref query override prohibited; viewer derives subject pseudonyms from session',
      })
      return true
    }
    const requestedSubject =
      url.searchParams.get('patient_ref') || url.searchParams.get('patient_uuid')
    const { subjectRef, error } = resolveConsentSubject(actor, requestedSubject)
    if (error) {
      sendProblem(res, error)
      return true
    }
    const cursor = url.searchParams.get('cursor') || '0'
    const limit = Number(url.searchParams.get('limit') || 25)
    const consents =
      typeof store.listConsentsByPatient === 'function'
        ? await store.listConsentsByPatient(subjectRef, actor.tenant_id)
        : []
    const consentRefs = consents
      .filter((c) => c.purpose === 'C2' && c.tenant_id === actor.tenant_id)
      .map((c) => c.consent_ref)
    const allEvents = await store.listPatientTelemetry({
      consentRefs,
      tenantId: actor.tenant_id,
      subjectRef,
    })
    sendJson(res, 200, projectPatientTelemetryViewer(allEvents, { cursor, limit }))
    return true
  }

  if (path === '/bff/consent/dsr' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      subjectRef: body.patient_ref || body.patient_uuid || actor.user_id,
      res,
      pdp,
      store,
      actor,
      resource: 'dsr',
      action: 'create',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const { subjectRef, error } = resolveConsentSubject(
      actor,
      body.patient_uuid || body.patient_ref,
    )
    if (error) {
      sendProblem(res, error)
      return true
    }
    const allowedTypes = new Set([
      'access',
      'rectification',
      'erasure',
      'restriction',
      'portability',
      'objection',
    ])
    if (!allowedTypes.has(body.request_type)) {
      sendProblem(res, { status: 400, code: 'INVALID_DSR_TYPE', detail: 'Invalid DSR type' })
      return true
    }
    const dsrId = randomUUID()
    const dueAt = new Date(Date.now() + 7 * 86400000).toISOString() // <=7d SLA
    const rec = {
      dsr_id: dsrId,
      tenant_id: actor.tenant_id || null,
      patient_uuid: subjectRef,
      request_type: body.request_type,
      status: 'received',
      sla_due_at: dueAt,
      created_at: new Date().toISOString(),
    }
    await inTenant(store.pool, actor.tenant_id, (db) =>
      appendRevision(db, actor.tenant_id, subjectRef, 'dsr', rec, dsrId),
    )
    sendJson(res, 201, rec)
    return true
  }

  if (path === '/bff/consent/dsr' && method === 'GET') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'dsr',
      subjectRef:
        url.searchParams.get('patient_uuid') ||
        url.searchParams.get('patient_ref') ||
        actor.user_id,
      action: 'read',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const requestedSubject =
      url.searchParams.get('patient_uuid') || url.searchParams.get('patient_ref')
    const { subjectRef, error } = resolveConsentSubject(actor, requestedSubject)
    if (error) {
      sendProblem(res, error)
      return true
    }
    const items = await inTenant(store.pool, actor.tenant_id, async (db) => {
      const { rows } = await db.query(
        "SELECT payload FROM clinical.revision_outbox WHERE tenant_id=$1 AND subject_ref=$2 AND kind='dsr' ORDER BY created_at DESC",
        [actor.tenant_id, subjectRef],
      )
      return rows.map((row) => row.payload)
    })
    sendJson(res, 200, { items })
    return true
  }

  // -------------------------------------------------------------------------
  // 4. /bff/enclave/* — Purpose-Isolated Zone 4 Enclave Gateway (Server-Only Inputs — RB-07)
  // -------------------------------------------------------------------------
  if (path === '/bff/enclave/t4/outcomes' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'enclave_payer',
      action: 'read',
      tenantId: actor.tenant_id,
      ...(await releasePolicy(store, actor, 'T4', body)),
      purpose: 'payer_outcome',
    })
    if (!dec) return true
    const norm = canonicalRoleOf(actor)
    if (
      ![
        'role:insurer_enclave_consumer',
        'role:lead_data_scientist',
        'role:security_privacy_lead',
        'role:independent_evaluator',
      ].includes(norm)
    ) {
      sendProblem(res, {
        status: 403,
        code: 'FORBIDDEN_ENCLAVE_PRINCIPAL',
        detail: `Role ${actor.app_role} is prohibited from T4 payer enclave (RB-07)`,
      })
      return true
    }
    if (
      body.cohort_records !== undefined ||
      body.report !== undefined ||
      body.ad_hoc_sql !== undefined
    ) {
      sendProblem(res, {
        status: 403,
        code: 'CALLER_ENCLAVE_INPUT_FORBIDDEN',
        detail:
          'T4 payer reports are strictly server-computed from approved enclave cohorts; caller-supplied cohort_records/report payloads are rejected (RB-07)',
      })
      return true
    }
    try {
      sendJson(res, 200, await releaseFor(store, actor, 'T4', body))
    } catch (err) {
      sendProblem(res, { status: 403, code: 'ENCLAVE_T4_GATE_BLOCKED', detail: err.message })
    }
    return true
  }

  if (path === '/bff/enclave/t5/retail-insights' && method === 'POST') {
    const body = await readJsonBody(req)
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'enclave_retail',
      action: 'read',
      tenantId: actor.tenant_id,
      ...(await releasePolicy(store, actor, 'T5', body)),
      purpose: 'retail_insight',
    })
    if (!dec) return true
    const norm = canonicalRoleOf(actor)
    if (
      ![
        'role:retailer_enclave_consumer',
        'role:lead_data_scientist',
        'role:security_privacy_lead',
        'role:independent_evaluator',
      ].includes(norm)
    ) {
      sendProblem(res, {
        status: 403,
        code: 'FORBIDDEN_ENCLAVE_PRINCIPAL',
        detail: `Role ${actor.app_role} is prohibited from T5 retail enclave (RB-07)`,
      })
      return true
    }
    if (
      body.category_stats !== undefined ||
      body.categories !== undefined ||
      body.cohort_records !== undefined ||
      body.report !== undefined
    ) {
      sendProblem(res, {
        status: 403,
        code: 'CALLER_ENCLAVE_INPUT_FORBIDDEN',
        detail:
          'T5 retail reports are strictly server-computed from approved enclave aggregates; caller-supplied category_stats/report payloads are rejected (RB-07)',
      })
      return true
    }
    try {
      sendJson(res, 200, await releaseFor(store, actor, 'T5', body))
    } catch (err) {
      sendProblem(res, { status: 403, code: 'ENCLAVE_T5_GATE_BLOCKED', detail: err.message })
    }
    return true
  }

  // -------------------------------------------------------------------------
  // 5. /bff/catalogue/* & /bff/sponsorship/* — Dual Reviewer (DD-8) & Clinical Veto (DD-3)
  // -------------------------------------------------------------------------
  if (path === '/bff/catalogue/products' && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'nutrition_catalogue',
      action: 'create',
      tenantId: actor.tenant_id,
      purpose: 'catalogue',
    })
    if (!dec) return true
    const body = await readJsonBody(req)
    const norm = canonicalRoleOf(actor)
    if (
      ![
        'role:cpg_brand_sponsor',
        'role:retailer_enclave_consumer',
        'role:catalogue_reviewer',
      ].includes(norm)
    ) {
      sendProblem(res, {
        status: 403,
        code: 'FORBIDDEN_ROLE',
        detail: 'Cannot submit catalogue SKU',
      })
      return true
    }
    if (!body.sku_id || !body.retailer_id || !body.product_name) {
      sendProblem(res, {
        status: 400,
        code: 'INVALID_CATALOGUE_SKU',
        detail: 'sku_id, retailer_id, product_name required',
      })
      return true
    }
    // P-12 / DD-8: Non-reviewers ALWAYS land in UNVERIFIED regardless of body.review_state
    if (
      norm !== 'role:catalogue_reviewer' &&
      body.review_state &&
      body.review_state !== 'UNVERIFIED'
    ) {
      sendProblem(res, {
        status: 403,
        code: 'P12_WALL',
        detail: 'Only role:catalogue_reviewer may set review_state above UNVERIFIED',
      })
      return true
    }
    const created = await store.upsertCatalogueEntry({
      sku_id: String(body.sku_id),
      retailer_id: String(body.retailer_id),
      product_name: String(body.product_name),
      nutrition_fields: body.nutrition_fields || {},
      review_state: 'UNVERIFIED',
      submitted_by: actor.user_id,
      reviewed_by_first: null,
      reviewed_by_second: null,
    })
    sendJson(res, 201, { ok: true, entry: created })
    return true
  }

  if (
    path.startsWith('/bff/catalogue/products/') &&
    path.endsWith('/review') &&
    method === 'POST'
  ) {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'nutrition_catalogue',
      action: 'approve',
      tenantId: actor.tenant_id,
      purpose: 'catalogue',
    })
    if (!dec) return true
    const norm = canonicalRoleOf(actor)
    if (norm !== 'role:catalogue_reviewer') {
      sendProblem(res, {
        status: 403,
        code: 'P12_WALL',
        detail: 'Only independent role:catalogue_reviewer may promote catalogue review_state',
      })
      return true
    }
    const skuId = decodeURIComponent(
      path.slice('/bff/catalogue/products/'.length, -'/review'.length),
    )
    const existing = await store.getCatalogueEntry(skuId)
    if (!existing) {
      sendProblem(res, { status: 404, code: 'SKU_NOT_FOUND', detail: 'Catalogue entry not found' })
      return true
    }
    const body = await readJsonBody(req)
    const targetState = body.target_state || 'ESTIMATED'
    if (targetState === 'HIGH_CONFIDENCE') {
      if (!existing.reviewed_by_first) {
        const staged = await store.upsertCatalogueEntry({
          ...existing,
          review_state: 'PENDING_SECOND_REVIEW',
          reviewed_by_first: actor.user_id,
        })
        sendJson(res, 202, { ok: true, status: 'PENDING_SECOND_REVIEW', entry: staged })
        return true
      }
      if (existing.reviewed_by_first === actor.user_id) {
        sendProblem(res, {
          status: 403,
          code: 'DUAL_REVIEW_REQUIRED',
          detail:
            'DD-8 requires a distinct second role:catalogue_reviewer to approve HIGH_CONFIDENCE',
        })
        return true
      }
      const verified = await store.upsertCatalogueEntry({
        ...existing,
        review_state: 'HIGH_CONFIDENCE',
        reviewed_by_second: actor.user_id,
      })
      sendJson(res, 200, { ok: true, entry: verified })
      return true
    }
    const updated = await store.upsertCatalogueEntry({
      ...existing,
      review_state: 'ESTIMATED',
      reviewed_by_first: existing.reviewed_by_first || actor.user_id,
    })
    sendJson(res, 200, { ok: true, entry: updated })
    return true
  }

  if (path === '/bff/sponsorship/slots' && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'sponsorship_slot',
      action: 'create',
      tenantId: actor.tenant_id,
      purpose: 'commercial',
    })
    if (!dec) return true
    if (canonicalRoleOf(actor) !== 'role:cpg_brand_sponsor') {
      sendProblem(res, {
        status: 403,
        code: 'FORBIDDEN_ROLE',
        detail: 'Only role:cpg_brand_sponsor may create sponsorship slots',
      })
      return true
    }
    const body = await readJsonBody(req)
    const entry = body.sku_id ? await store.getCatalogueEntry(String(body.sku_id)) : null
    if (!entry || !['ESTIMATED', 'HIGH_CONFIDENCE'].includes(entry.review_state)) {
      sendProblem(res, {
        status: 403,
        code: 'FAIL_CLOSED_UNVERIFIED_SKU',
        detail: 'Sponsorship cannot target unverified catalogue items (S10 / ADR-010 fail-closed)',
      })
      return true
    }
    const slot = await store.createSponsorshipSlot({
      slot_id: randomUUID(),
      sku_id: entry.sku_id,
      sponsor_id: actor.user_id,
      retailer_id: entry.retailer_id,
      placement_type: String(body.placement_type || 'swap_carousel'),
      status: 'active',
    })
    sendJson(res, 201, { ok: true, slot })
    return true
  }

  if (path.startsWith('/bff/sponsorship/slots/') && path.endsWith('/veto') && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'sponsorship_slot',
      action: 'veto',
      tenantId: actor.tenant_id,
      purpose: 'clinical_oversight',
    })
    if (!dec) return true
    if (canonicalRoleOf(actor) !== 'role:clinical_lead') {
      sendProblem(res, {
        status: 403,
        code: 'FORBIDDEN_ROLE',
        detail: 'Only role:clinical_lead may veto sponsorship slots (DD-3)',
      })
      return true
    }
    const slotId = decodeURIComponent(path.slice('/bff/sponsorship/slots/'.length, -'/veto'.length))
    const body = await readJsonBody(req)
    const vetoed = await store.vetoSponsorshipSlot(slotId, {
      vetoedBy: actor.user_id,
      reason: body.reason || 'Clinical safety veto (DD-3)',
    })
    if (!vetoed) {
      sendProblem(res, {
        status: 404,
        code: 'SLOT_NOT_FOUND',
        detail: 'Sponsorship slot not found',
      })
      return true
    }
    await recordPolicyAudit(store, actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'CLINICAL_VETO_SPONSORSHIP',
      mutation_type: 'update',
      resource_type: 'sponsorship_slots',
      resource_id: slotId,
      reason: vetoed.veto_reason,
      purpose: 'clinical_oversight',
      policy_ver: dec.policy_ver,
      policy_rule: dec.rule,
      policy_decision: 'allow',
    })
    sendJson(res, 200, { ok: true, slot: vetoed })
    return true
  }

  // -------------------------------------------------------------------------
  // 6. /bff/admin/break-glass/* & /bff/admin/key-ceremonies/* (DD-4, RB-09, P-11)
  // -------------------------------------------------------------------------
  if (path === '/bff/admin/break-glass/request' && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'org_admin',
      action: 'read',
      tenantId: actor.tenant_id,
      purpose: 'emergency_access',
    })
    if (!dec) return true
    const norm = canonicalRoleOf(actor)
    if (!['role:platform_operator', 'role:security_privacy_lead', 'role:cto'].includes(norm)) {
      sendProblem(res, {
        status: 403,
        code: 'FORBIDDEN_ROLE',
        detail: 'Role cannot request break-glass grant',
      })
      return true
    }
    const body = await readJsonBody(req)
    const reason = String(body.reason || '').trim()
    const ttlSeconds = Number(body.ttl_seconds || 3600)
    if (
      reason.length < 10 ||
      !Number.isFinite(ttlSeconds) ||
      ttlSeconds <= 0 ||
      ttlSeconds > 14400
    ) {
      sendProblem(res, {
        status: 400,
        code: 'INVALID_BREAK_GLASS_REQUEST',
        detail: 'DD-4 requires reason >= 10 chars and ttl_seconds <= 14400 (4h max)',
      })
      return true
    }
    const grant = await store.createBreakGlassGrant({
      grant_id: randomUUID(),
      tenant_id: body.tenant_id || actor.tenant_id || null,
      requester_id: actor.user_id,
      approver_id: null,
      patient_ref: body.patient_ref || null,
      scope: body.scope === 'zone2_read' ? 'zone2_read' : 'zone1_read',
      reason,
      ttl_seconds: ttlSeconds,
      status: 'pending_approval',
      alerted_at: new Date().toISOString(),
    })
    await recordPolicyAudit(store, grant.tenant_id || actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'ALERT_DPO_AND_COMPLIANCE_ADMIN:BREAK_GLASS_REQUESTED',
      mutation_type: 'break_glass',
      resource_type: 'break_glass_grants',
      resource_id: grant.grant_id,
      subject_ref: grant.patient_ref,
      reason,
      purpose: 'emergency_access',
      policy_ver: dec.policy_ver,
      policy_rule: 'p18_break_glass_requested',
      policy_decision: 'allow',
    })
    sendJson(res, 201, { ok: true, grant })
    return true
  }

  if (
    path.startsWith('/bff/admin/break-glass/') &&
    path.endsWith('/approve') &&
    method === 'POST'
  ) {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'org_admin',
      action: 'read',
      tenantId: actor.tenant_id,
      purpose: 'emergency_access',
    })
    if (!dec) return true
    const grantId = decodeURIComponent(
      path.slice('/bff/admin/break-glass/'.length, -'/approve'.length),
    )
    const grant = await store.getBreakGlassGrant(grantId)
    if (!grant) {
      sendProblem(res, {
        status: 404,
        code: 'GRANT_NOT_FOUND',
        detail: 'Break-glass grant not found',
      })
      return true
    }
    if (grant.requester_id === actor.user_id) {
      sendProblem(res, {
        status: 403,
        code: 'FOUR_EYES_VIOLATION',
        detail: 'DD-4 requires second approver distinct from break-glass requester',
      })
      return true
    }
    const grantedAt = new Date()
    const expiresAt = new Date(grantedAt.getTime() + grant.ttl_seconds * 1000)
    const updated = await store.updateBreakGlassGrant(grantId, {
      status: 'active',
      approver_id: actor.user_id,
      granted_at: grantedAt.toISOString(),
      expires_at: expiresAt.toISOString(),
    })
    sendJson(res, 200, { ok: true, grant: updated })
    return true
  }

  if (path.startsWith('/bff/admin/break-glass/') && path.endsWith('/review') && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'audit',
      action: 'read',
      tenantId: actor.tenant_id,
      purpose: 'audit',
    })
    if (!dec) return true
    const grantId = decodeURIComponent(
      path.slice('/bff/admin/break-glass/'.length, -'/review'.length),
    )
    const body = await readJsonBody(req)
    const updated = await store.updateBreakGlassGrant(grantId, {
      status: 'reviewed',
      reviewed_by: actor.user_id,
      reviewed_at: new Date().toISOString(),
      review_outcome: body.outcome || 'justified',
    })
    if (!updated) {
      sendProblem(res, {
        status: 404,
        code: 'GRANT_NOT_FOUND',
        detail: 'Break-glass grant not found',
      })
      return true
    }
    sendJson(res, 200, { ok: true, grant: updated })
    return true
  }

  if (path === '/bff/admin/key-ceremonies' && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'hsm_key',
      action: 'rotate',
      tenantId: actor.tenant_id,
      purpose: 'key_ceremony',
    })
    if (!dec) return true
    if (canonicalRoleOf(actor) !== 'role:platform_operator') {
      sendProblem(res, {
        status: 403,
        code: 'FORBIDDEN_ROLE',
        detail: 'Only role:platform_operator opens key ceremonies',
      })
      return true
    }
    const body = await readJsonBody(req)
    const ceremony = await store.openKeyCeremony({
      ceremony_id: randomUUID(),
      key_partition: body.partition === 'K_pay' ? 'K_pay' : 'K_ret',
      epoch: String(body.epoch || current90DayEpoch()),
      next_kid: String(body.next_kid || `ks-${Date.now()}`),
      opened_by: actor.user_id,
    })
    sendJson(res, 201, { ok: true, ceremony })
    return true
  }

  if (
    path.startsWith('/bff/admin/key-ceremonies/') &&
    path.endsWith('/approve') &&
    method === 'POST'
  ) {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'hsm_key',
      action: 'approve',
      tenantId: actor.tenant_id,
      purpose: 'key_ceremony',
    })
    if (!dec) return true
    if (canonicalRoleOf(actor) !== 'role:key_custodian') {
      sendProblem(res, {
        status: 403,
        code: 'FORBIDDEN_ROLE',
        detail: 'Only role:key_custodian may approve key ceremony shares',
      })
      return true
    }
    const ceremonyId = decodeURIComponent(
      path.slice('/bff/admin/key-ceremonies/'.length, -'/approve'.length),
    )
    const body = await readJsonBody(req)
    if (!['hospital_dpo', 'platform_security', 'independent'].includes(body.seat)) {
      sendProblem(res, {
        status: 400,
        code: 'INVALID_CUSTODIAN_SEAT',
        detail: 'seat must be hospital_dpo|platform_security|independent',
      })
      return true
    }
    const resApproval = await store.addKeyCeremonyApproval(ceremonyId, {
      custodianId: actor.user_id,
      seat: body.seat,
    })
    if (resApproval.error) {
      sendProblem(res, {
        status: 403,
        code: resApproval.error,
        detail: `Custodian approval rejected: ${resApproval.error}`,
      })
      return true
    }
    sendJson(res, 200, { ok: true, ceremony: resApproval.ceremony })
    return true
  }

  if (
    path.startsWith('/bff/admin/key-ceremonies/') &&
    path.endsWith('/complete') &&
    method === 'POST'
  ) {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'hsm_key',
      action: 'rotate',
      tenantId: actor.tenant_id,
      purpose: 'key_ceremony',
    })
    if (!dec) return true
    const ceremonyId = decodeURIComponent(
      path.slice('/bff/admin/key-ceremonies/'.length, -'/complete'.length),
    )
    const completed = await store.completeKeyCeremony(ceremonyId)
    if (completed.error) {
      sendProblem(res, {
        status: completed.error === 'NOT_FOUND' ? 404 : 403,
        code: completed.error,
        detail:
          '2-of-3 quorum across distinct custodian seats required to rotate HSM partition key',
      })
      return true
    }
    const rotated = signer.rotatePartitionedKey(
      completed.ceremony.key_partition,
      completed.ceremony.next_kid,
      completed.ceremony.approvals,
    )
    await recordPolicyAudit(store, actor.tenant_id, {
      actor_id: actor.user_id,
      actor_role: actor.app_role,
      session_id: actor.sid,
      action: 'ROTATE_HSM_KEY_QUORUM',
      mutation_type: 'update',
      resource_type: 'hsm_keys',
      resource_id: rotated.kid,
      reason: `Rotated ${rotated.partition} with 2-of-3 quorum`,
      purpose: 'key_ceremony',
      policy_ver: dec.policy_ver,
      policy_rule: 'p11_quorum_ok',
      policy_decision: 'allow',
    })
    sendJson(res, 200, { ok: true, rotated, ceremony: completed.ceremony })
    return true
  }

  return false
}
