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
import { current90DayEpoch, deriveShopperId } from '../crypto/hsm-signer.mjs'
import { ingestCanonicalClinicalData } from '../cia/fhir-mapper.mjs'
import { compileClinicalProfile, proposeGuidelineConstraints } from '../cia/profile-compiler.mjs'
import { Zone2TokenExchangeService } from '../exchange/token-service.mjs'
import { computeWeeklyAdherence } from '../scoring/adherence-engine.mjs'
import { proposeAdaptation } from '../scoring/adaptation-engine.mjs'
import {
  buildEnclaveT4PayerReport,
  buildEnclaveT5RetailReport,
} from '../analytics/enclave-reports.mjs'
import {
  exportDigestAsFhirObservations,
  projectConsentStateDto,
  projectEdgeTokenResponse,
  projectEnclaveT4Report,
  projectEnclaveT5Insight,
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
  return actor?.app_role === 'patient' || actor?.app_role === 'role:patient'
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

function ensureBffState(store) {
  if (!store._bffState) {
    store._bffState = {
      profiles: new Map(), // patientUuid -> latest compiled profile
      careLogs: new Map(), // patientUuid -> array
      adaptations: new Map(), // proposalId -> object
      dsrRequests: new Map(), // dsrId -> object
      digests: new Map(), // patientUuid -> latest digest
      revokedJtis: new Set(),
      revocationsByPatient: new Map(),
    }
  }
  return store._bffState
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
  const state = ensureBffState(store)
  const exchange = new Zone2TokenExchangeService({ signer, consentService, store })

  // -------------------------------------------------------------------------
  // 1. /bff/edge/* — Zone 3 Chrome Extension Zero-Residue Gateway
  // -------------------------------------------------------------------------
  if (path === '/bff/edge/keys' && method === 'GET') {
    const keyManifest = await signer.getSignedKeyManifest()
    sendJson(res, 200, {
      schema: 'nutriscore.edge_keys/1.0',
      key_manifest: keyManifest,
      revoked_jtis: Array.from(state.revokedJtis),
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
          deviceJkt = body.device_jkt || null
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
        const link = await store.consumePatientLink?.(linkCode)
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
      const profile = state.profiles.get(patientUuid)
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
      })

      const keyManifest = await signer.getSignedKeyManifest()
      const dto = projectEdgeTokenResponse({
        token: issued.token,
        claims: issued.claims,
        keyManifest,
        revocations: Array.from(state.revokedJtis),
      })

      const list = state.revocationsByPatient.get(patientUuid) || []
      list.push(issued.jti)
      state.revocationsByPatient.set(patientUuid, list)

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
      const events = Array.isArray(body) ? body : body.events || [body]
      const result = await gatewayService.ingest(events, body.consent_ref, {
        strictEventTypes: true,
      })
      sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      sendProblem(res, { status: 400, code: 'EDGE_TELEMETRY_REJECTED', detail: err.message })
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
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'clinical_ingestion',
      action: 'write',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    try {
      const t0 = Date.now()
      const body = await readJsonBody(req)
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
      const prev = state.profiles.get(body.patient_uuid)
      const compiled = await compileClinicalProfile({
        patientUuid: body.patient_uuid,
        previousVersion: prev?.clinicalProfile?.version || body.previous_version || 0,
        canonicalClinical: body.canonical,
        clinicianConstraints: body.clinician_constraints,
        authoredBy: {
          practitioner_id: actor.user_id || actor.sub || 'clinician',
          timestamp: new Date().toISOString(),
        },
        householdAdultEq: body.household_adult_eq || 1.0,
        blockMode: body.block_mode || 'confirm',
        signer,
      })
      state.profiles.set(body.patient_uuid, compiled)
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
      action: 'read',
      tenantId: actor.tenant_id,
      subjectRef: patientRef,
      failClosedOnAuditErr: true,
    })
    if (!dec) return true
    try {
      const patientUuid = patientRef || 'patient-default'
      const adherence = computeWeeklyAdherence({
        items: body.items || [],
        constraints: body.constraints || [],
        householdAdultEq: body.household_adult_eq || 1.0,
        checkoutTimestampsMs: body.checkout_timestamps_ms || [],
        hardExclusionPurchasedAfterWarning: Boolean(body.hard_exclusion_purchased),
        previousEmaScore: body.previous_ema_score ?? null,
        priorWeeklyScores: body.prior_weekly_scores || [],
        nutrientVariancesOverride: body.nutrient_variances_override || null,
      })
      const digest = projectHospitalDigest({
        digest_id: randomUUID(),
        tenant_id: actor.tenant_id,
        patient_uuid: patientUuid,
        profile_version: state.profiles.get(patientUuid)?.clinicalProfile?.version || 1,
        window: {
          start:
            body.window_start || new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10),
          end: body.window_end || new Date().toISOString().slice(0, 10),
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
        recent_care_logs: state.careLogs.get(patientUuid) || [],
      })
      state.digests.set(patientUuid, digest)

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
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'care_log',
      action: 'write',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const body = await readJsonBody(req)
    const patientUuid = body.patient_uuid
    const entry = {
      log_id: randomUUID(),
      note_type: body.note_type || 'consultation',
      summary: String(body.summary || '').slice(0, 2000),
      profile_version: Number(body.profile_version || 1),
      author_id: actor.user_id || actor.sub || 'clinician',
      created_at: new Date().toISOString(),
    }
    const logs = state.careLogs.get(patientUuid) || []
    logs.unshift(entry)
    state.careLogs.set(patientUuid, logs)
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
    const logs = state.careLogs.get(patientUuid) || []
    const items = logs.slice(cursor, cursor + limit)
    sendJson(res, 200, {
      items,
      next_cursor: cursor + items.length < logs.length ? String(cursor + items.length) : null,
    })
    return true
  }

  if (path === '/bff/clinical/adaptation/evaluate' && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'adaptation_proposal',
      action: 'propose',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const body = await readJsonBody(req)
    const proposal = proposeAdaptation(body)
    const proposalId = randomUUID()
    const record = {
      proposal_id: proposalId,
      ...proposal,
      tenant_id: actor.tenant_id,
      created_at: new Date().toISOString(),
    }
    state.adaptations.set(proposalId, record)
    sendJson(res, 200, record)
    return true
  }

  if (path === '/bff/clinical/adaptation/decide' && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'adaptation_proposal',
      action: 'write',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const body = await readJsonBody(req)
    const existing = state.adaptations.get(body.proposal_id)
    if (!existing) {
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
        ? await store.listConsentsByPatient(subjectRef)
        : []
    const records = isPatientActor(actor)
      ? allForSubject
      : allForSubject.filter(
          (r) => !r.tenant_id || !actor.tenant_id || r.tenant_id === actor.tenant_id,
        )
    sendJson(res, 200, projectConsentStateDto(records, BILINGUAL_NOTICES[lang]))
    return true
  }

  if (path === '/bff/consent/grant' && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'consent',
      action: 'create',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const body = await readJsonBody(req)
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
        method: body.method || 'app',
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
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'consent',
      action: 'revoke',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const body = await readJsonBody(req)
    const existing = await consentService.getConsent(body.consent_ref)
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
      !isPatientActor(actor) &&
      existing.tenant_id &&
      actor.tenant_id &&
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
    let revokedJtis = []
    if (revoked.purpose === 'C1') {
      revokedJtis = [...(state.revocationsByPatient.get(revoked.patient_ref) || [])]
      for (const jti of revokedJtis) {
        state.revokedJtis.add(jti)
        if (typeof store.addRevokedJti === 'function') {
          await store.addRevokedJti(jti, {
            subjectRef: revoked.patient_ref,
            consentRef: revoked.consent_ref,
            reason: 'c1_consent_revoked',
          })
        }
      }
    }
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
        ? await store.listConsentsByPatient(subjectRef)
        : []
    const consentRefs = consents.map((c) => c.consent_ref)
    const shopperIds = []
    if (signer?.masterRetailKey && subjectRef) {
      const nowMs = Date.now()
      const epochs = [current90DayEpoch(nowMs), current90DayEpoch(nowMs - 90 * 24 * 60 * 60 * 1000)]
      for (const retailerId of ['naivas', 'carrefour', 'quickmart', 'chandarana']) {
        for (const ep of epochs) {
          shopperIds.push(deriveShopperId(signer.masterRetailKey, subjectRef, retailerId, ep))
        }
      }
    }
    const allEvents =
      typeof store.listPatientTelemetry === 'function'
        ? await store.listPatientTelemetry({ consentRefs, shopperIds })
        : []
    sendJson(res, 200, projectPatientTelemetryViewer(allEvents, { cursor, limit }))
    return true
  }

  if (path === '/bff/consent/dsr' && method === 'POST') {
    const dec = await enforceRoute({
      res,
      pdp,
      store,
      actor,
      resource: 'dsr',
      action: 'write',
      tenantId: actor.tenant_id,
    })
    if (!dec) return true
    const body = await readJsonBody(req)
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
    state.dsrRequests.set(dsrId, rec)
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
    const items = Array.from(state.dsrRequests.values()).filter(
      (d) =>
        d.patient_uuid === subjectRef &&
        (isPatientActor(actor) ||
          !d.tenant_id ||
          !actor.tenant_id ||
          d.tenant_id === actor.tenant_id),
    )
    sendJson(res, 200, { items })
    return true
  }

  // -------------------------------------------------------------------------
  // 4. /bff/enclave/* — Purpose-Isolated Zone 4 Enclave Gateway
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
      cohortEligibilityDecision: Boolean(body.cohort_eligibility_decision),
      purpose: 'payer_outcome',
    })
    if (!dec) return true
    try {
      const payload = Array.isArray(body.cohort_records)
        ? buildEnclaveT4PayerReport({
            payerOrgId: body.payer_org_id,
            periodQuarter: body.period_quarter,
            cohortRecords: body.cohort_records,
            expertCertRef: body.expert_cert_ref,
            epsilon: body.epsilon,
          })
        : body.report || body
      const dto = projectEnclaveT4Report(payload)
      sendJson(res, 200, dto)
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
      purpose: 'retail_insight',
    })
    if (!dec) return true
    try {
      const payload = Array.isArray(body.category_stats)
        ? buildEnclaveT5RetailReport({
            retailerId: body.retailer_id,
            window: body.window,
            categoryStats: body.category_stats,
            epsilon: body.epsilon,
          })
        : body.report || body
      const dto = projectEnclaveT5Insight(payload)
      sendJson(res, 200, dto)
    } catch (err) {
      sendProblem(res, { status: 403, code: 'ENCLAVE_T5_GATE_BLOCKED', detail: err.message })
    }
    return true
  }

  return false
}
