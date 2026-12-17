// services/api/src/server.mjs
// Lightweight Node.js HTTP server for the NUT-04 ported API service.
// Hosts Telemetry Gateway, Consent Register & BFF routes with PDP enforcement.
// References: Golden Path 1; Blueprint §3.3 (N3), §3.5 (N5), §3.7 (N7), §3.9 (N9).

import { createServer } from 'node:http'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { defaultStore, TelemetryStore } from './store.mjs'
import { PostgresTelemetryStore } from './pg-store.mjs'
import { ConsentRegisterService, normalizePurpose } from './consent-register.mjs'
import { TelemetryGatewayService } from './telemetry-gateway.mjs'
import { SessionManager } from './bff/session.mjs'
import { PolicyDecisionPoint } from './bff/pdp.mjs'
import { computeCapabilitiesForSubject } from './bff/capabilities.mjs'
import { maskObject } from './bff/masks.mjs'
import {
  exchangeAuthorizationCode,
  normalizeVerifiedClaims,
  verifyKeycloakJwt,
  verifyTotpDigest,
} from './bff/oidc.mjs'
import { verifyAuditLedger, verifyCadAuditLedger } from './audit/verifier.mjs'
import { AuditMerkleAnchorer } from './audit/merkle-anchorer.mjs'
import { HsmSigner } from './crypto/hsm-signer.mjs'
import { sendProblem } from './bff/errors.mjs'
import { DEFAULT_POLICY_VER, enforcePdpWithAudit, recordPolicyAudit } from './bff/audit-pep.mjs'
import { createEnforcer, createOpaClient } from './bff/policy-middleware.mjs'
import { RealtimeHub } from './sse/hub.mjs'
import { CanaryController } from './canary/controller.mjs'
import { handleCadRoutes } from './routes/cad-routes.mjs'
import { handleBffRoutes } from './bff/router.mjs'
import { sendSmtpMail } from './bff/smtp-mailer.mjs'
import {
  ApiMetricsRegistry,
  emitJsonLog,
  getRequestContext,
  runWithRequestContext,
} from './obs/observability.mjs'

function encodeBase32(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let value = 0
  let out = ''
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31]
  return out
}

function maskEmail(email) {
  const [local = '', domain = ''] = String(email || '').split('@')
  if (!domain) return '***'
  const head = local.slice(0, Math.min(2, local.length))
  return `${head}***@${domain}`
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
    })
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', reject)
  })
}

export function createApiApp(options = {}) {
  const requirePersistent =
    options.requirePersistentStore === true || process.env.REQUIRE_PERSISTENT_STORE === 'true'
  if (requirePersistent && !options.store && !process.env.DATABASE_URL) {
    throw new Error(
      'PERSISTENT_STORE_REQUIRED: DATABASE_URL is missing while REQUIRE_PERSISTENT_STORE=true',
    )
  }
  const usePostgres =
    !options.store && Boolean(process.env.DATABASE_URL) && process.env.NODE_ENV !== 'test'
  const store =
    options.store ||
    (usePostgres ? new PostgresTelemetryStore() : defaultStore || new TelemetryStore())
  const storeMode = usePostgres || store instanceof PostgresTelemetryStore ? 'postgres' : 'memory'
  const metricsRegistry = options.metricsRegistry || new ApiMetricsRegistry()
  const consentService = options.consentService || new ConsentRegisterService(store)
  const gatewayService =
    options.gatewayService || new TelemetryGatewayService(store, consentService)
  const sessionManager = options.sessionManager || new SessionManager(store)
  const pdp = options.pdp || new PolicyDecisionPoint({ consentService, sessionManager })
  const signer = options.signer || new HsmSigner()
  const merkleAnchorer = options.merkleAnchorer || new AuditMerkleAnchorer({ store, signer })
  const realtimeHub = options.realtimeHub || new RealtimeHub()
  const canaryController =
    options.canaryController || new CanaryController({ store, ...(options.canaryOptions || {}) })

  const opaUrl = options.opaUrl || process.env.OPA_URL || null
  const opaClient = options.opa || (opaUrl ? createOpaClient({ url: opaUrl }) : null)
  const shadowDiffs = []
  const enforce =
    options.enforce ||
    createEnforcer({
      opa: opaClient,
      store,
      legacyPdp: pdp,
      enforceGroups: options.enforceGroups || {},
      relationships: {
        get: (tenant, clinician, subject) =>
          store.treatmentRelationship?.(tenant, clinician, subject),
      },
      grants: {
        activeFor: (actor, subject, tenant, zone) =>
          store.activeGrant?.(actor, subject, tenant, zone),
      },
      consents: {
        recordsFor: async (patientRef, need, consentRef, tenant) => {
          const records = []
          const nowMs = Date.now()
          const pushNormalized = (rec) => {
            if (
              !rec ||
              !tenant ||
              rec.tenant_id !== tenant ||
              rec.patient_ref !== patientRef ||
              normalizePurpose(rec.purpose) !== need
            )
              return
            const active =
              rec.state === 'active' &&
              !rec.revoked_at &&
              Date.parse(rec.granted_at) <= nowMs &&
              (!rec.expires_at || Date.parse(rec.expires_at) > nowMs)
            records.push({
              purpose: normalizePurpose(rec.purpose) || rec.purpose,
              active,
              patient_ref: rec.patient_ref,
              recipients: Array.isArray(rec.recipients)
                ? rec.recipients
                : rec.recipient_ref
                  ? [rec.recipient_ref]
                  : [],
            })
          }
          if (consentRef) {
            pushNormalized(await consentService.getConsent(consentRef))
          }
          if (!consentRef && patientRef && typeof store.listConsentsByPatient === 'function') {
            const rows = await store.listConsentsByPatient(patientRef, tenant)
            for (const row of rows || []) pushNormalized(row)
          }
          return records
        },
      },
      onShadowDiff: async (diff) => {
        shadowDiffs.push(diff)
        if (typeof options.onShadowDiff === 'function') {
          await options.onShadowDiff(diff)
        }
      },
    })

  // In-memory audit entries for testing and verification
  const auditEntries = options.auditEntries || []
  const auditRoots = options.auditRoots || []

  const requestListener = async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    const pathname = url.pathname

    return runWithRequestContext(req, pathname, async (reqCtx) => {
      if (typeof res.setHeader === 'function') {
        res.setHeader('X-Request-Id', reqCtx.request_id)
        res.setHeader('X-Support-Id', reqCtx.support_id)
      } else if (typeof res.writeHead === 'function') {
        const origWriteHead = res.writeHead.bind(res)
        res.writeHead = (statusCode, headersOrReason, maybeHeaders) => {
          const headers =
            headersOrReason && typeof headersOrReason === 'object'
              ? {
                  'X-Request-Id': reqCtx.request_id,
                  'X-Support-Id': reqCtx.support_id,
                  ...headersOrReason,
                }
              : maybeHeaders && typeof maybeHeaders === 'object'
                ? {
                    'X-Request-Id': reqCtx.request_id,
                    'X-Support-Id': reqCtx.support_id,
                    ...maybeHeaders,
                  }
                : { 'X-Request-Id': reqCtx.request_id, 'X-Support-Id': reqCtx.support_id }
          return typeof headersOrReason === 'string'
            ? origWriteHead(statusCode, headersOrReason, headers)
            : origWriteHead(statusCode, headers)
        }
      }

      const isStream = pathname === '/v1/events' || pathname === '/api/v1/events'
      let loggedCompletion = false
      const logTerminal = (outcomeOverride) => {
        if (loggedCompletion) return
        loggedCompletion = true
        const durationMs = Number(process.hrtime.bigint() - reqCtx.startedAtNs) / 1e6
        const status = res.statusCode || 200
        metricsRegistry.recordHttpRequest({
          surface: reqCtx.surface,
          route: reqCtx.route,
          method: reqCtx.method,
          status,
          durationMs,
        })
        emitJsonLog(status >= 500 ? 'ERROR' : status >= 400 ? 'WARN' : 'INFO', 'http.completed', {
          route: reqCtx.route,
          method: reqCtx.method,
          status,
          duration_ms: Number(durationMs.toFixed(2)),
          outcome:
            outcomeOverride ||
            (status >= 500 ? 'unavailable' : status >= 400 ? 'rejected' : 'completed'),
        })
      }
      if (!isStream && typeof res.once === 'function') {
        res.once('finish', () => logTerminal())
        res.once('close', () => {
          if (!res.writableEnded) logTerminal('aborted')
        })
      }

      // -------------------------------------------------------------------------
      // Health & Readiness Probes
      // -------------------------------------------------------------------------
      if (pathname === '/health' || pathname === '/healthz' || pathname === '/v1/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            status: 'ok',
            service: 'nutriscore-api',
            store_mode: storeMode,
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
          }),
        )
        return
      }

      // @public-route (Dependency-checked readiness probe with short timeout)
      if (pathname === '/v1/ready' || pathname === '/api/v1/ready') {
        const checks = {
          store: { ok: false, mode: storeMode },
          schema: { ok: false },
          opa: { ok: true, required: false },
        }
        const withTimeout = (promise, ms = 1500) =>
          Promise.race([
            promise,
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error('READINESS_TIMEOUT')), ms),
            ),
          ])
        try {
          if (typeof store.ping === 'function') {
            checks.store.ok = Boolean(await withTimeout(store.ping()))
          } else {
            checks.store.ok = store.healthy !== false
          }
          if (typeof store.pingSchema === 'function') {
            checks.schema.ok = Boolean(await withTimeout(store.pingSchema()))
          } else {
            checks.schema.ok = true
          }
        } catch (err) {
          metricsRegistry.dbErrorsTotal++
          emitJsonLog('ERROR', 'db.readiness.failed', {
            dependency: 'postgres',
            code: 'DB_NOT_READY',
            operation: 'ping',
          })
          checks.store.ok = false
          checks.store.code = err?.message === 'READINESS_TIMEOUT' ? 'DB_TIMEOUT' : 'DB_UNAVAILABLE'
        }
        if (opaUrl) {
          checks.opa.required = process.env.OPA_ENFORCE_AUTH === 'enforce'
          try {
            const resp = await withTimeout(fetch(`${opaUrl}/health`), 1500)
            checks.opa.ok = resp.ok
          } catch {
            checks.opa.ok = false
          }
        }
        const ready = checks.store.ok && checks.schema.ok && (!checks.opa.required || checks.opa.ok)
        metricsRegistry.apiReady = ready ? 1 : 0
        res.writeHead(ready ? 200 : 503, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        res.end(
          JSON.stringify({
            ready,
            status: ready ? 'ready' : 'not_ready',
            support_id: reqCtx.support_id,
            store_mode: storeMode,
            checks,
            timestamp: new Date().toISOString(),
          }),
        )
        return
      }

      if (pathname === '/v1/config/public' || pathname === '/api/v1/config/public') {
        const xfProto = String(req.headers['x-forwarded-proto'] || '')
          .split(',')[0]
          .trim()
        const proto = xfProto || (req.socket?.encrypted ? 'https' : 'http')
        const xfHost = String(req.headers['x-forwarded-host'] || '')
          .split(',')[0]
          .trim()
        const host = xfHost || req.headers.host || 'localhost:8080'
        const gatewayOrigin = `${proto}://${host}`
        const realm = (process.env.KEYCLOAK_REALM || 'nutriscore').trim()

        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        res.end(
          JSON.stringify({
            oidc_issuer:
              (process.env.PUBLIC_OIDC_ISSUER || '').trim() ||
              `${gatewayOrigin}/auth/realms/${encodeURIComponent(realm)}`,
            oidc_client_id: (process.env.OIDC_CLIENT_ID || '').trim() || 'cad-web-ui',
            api_url: (process.env.PUBLIC_API_URL || '').trim() || `${gatewayOrigin}/api`,
            realm,
          }),
        )
        return
      }

      // -------------------------------------------------------------------------
      // Session Verification Middleware for Protected Routes
      // -------------------------------------------------------------------------
      const sid = sessionManager.parseSessionCookie(req.headers.cookie)
      const currentSession = sid ? await sessionManager.getSession(sid) : null

      const resolveActorSession = async (request = req, response = res) => {
        if (currentSession) {
          const csrfCheck = sessionManager.validateCsrf(request, currentSession)
          if (!csrfCheck.valid) {
            sendProblem(response, {
              status: 403,
              code: 'CSRF_INVALID',
              title: 'Forbidden',
              detail: csrfCheck.reason,
            })
            return null
          }
          return currentSession
        }

        const authHeader = request.headers.authorization || request.headers.Authorization || ''
        if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
          const bearerToken = authHeader.slice(7).trim()
          try {
            const payload = await verifyKeycloakJwt(bearerToken, options.jwtVerifier)
            const claims = normalizeVerifiedClaims(payload)
            if (!claims.userId) {
              throw new Error('Missing subject in bearer token')
            }
            return {
              sid: payload.sid || 'bearer',
              user_id: claims.userId,
              email: claims.email,
              tenant_id: claims.tenantId,
              app_role: claims.appRole,
              org_kind: claims.orgKind,
              org_id: claims.orgId,
              roles: claims.roles,
              lic_ok: claims.licOk,
              acr: claims.acr,
              amr: claims.amr,
            }
          } catch (err) {
            sendProblem(response, {
              status: 401,
              code: 'INVALID_BEARER_TOKEN',
              title: 'Unauthorized',
              detail: err.message,
            })
            return null
          }
        }

        sendProblem(response, {
          status: 401,
          code: 'UNAUTHORIZED',
          title: 'Unauthorized',
          detail: 'Valid __Host-ns_sid session cookie or verified OIDC bearer token required',
        })
        return null
      }

      // RED Metrics (authenticated platform/compliance read)
      if (pathname === '/v1/metrics' || pathname === '/api/v1/metrics') {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const dec = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'audit_meta',
          action: 'read',
          tenantId: actor.tenant_id,
        })
        if (!dec) return
        let counts = {
          bronze_count: store.getBronzeCount ? await store.getBronzeCount() : 0,
          shadow_count: store.getShadowCount ? await store.getShadowCount() : 0,
          age_ms: 0,
        }
        if (typeof store.getCachedTelemetryCounts === 'function') {
          counts = await store.getCachedTelemetryCounts()
        }
        metricsRegistry.bronzeCount = counts.bronze_count
        metricsRegistry.shadowCount = counts.shadow_count
        metricsRegistry.countsAgeMs = counts.age_ms
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            metrics: gatewayService.metrics,
            bronze_count: counts.bronze_count,
            shadow_count: counts.shadow_count,
            counts_age_ms: counts.age_ms,
            store_mode: storeMode,
            timestamp: new Date().toISOString(),
          }),
        )
        return
      }

      // @public-route (Private internal Prometheus scrape endpoint; not exposed by Caddy public routes)
      if (pathname === '/v1/metrics/prometheus' || pathname === '/api/v1/metrics/prometheus') {
        if (typeof store.getCachedTelemetryCounts === 'function') {
          try {
            const counts = await store.getCachedTelemetryCounts()
            metricsRegistry.bronzeCount = counts.bronze_count
            metricsRegistry.shadowCount = counts.shadow_count
            metricsRegistry.countsAgeMs = counts.age_ms
          } catch {
            metricsRegistry.dbErrorsTotal++
          }
        }
        res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' })
        res.end(
          metricsRegistry.renderPrometheus({
            gatewayMetrics: gatewayService.metrics,
            canaryHeartbeatMs: canaryController.lastHeartbeatTimestamp,
          }),
        )
        return
      }

      // -------------------------------------------------------------------------
      // Telemetry Batch Ingestion: POST /v1/telemetry/batch
      // -------------------------------------------------------------------------
      // @public-route (Zone 3 Telemetry Gateway enforces C2 consent + schema PEP inside TelemetryGatewayService)
      if (
        (pathname === '/v1/telemetry/batch' || pathname === '/api/v1/telemetry/batch') &&
        req.method === 'POST'
      ) {
        return new Promise((resolve) => {
          let rawBody = ''
          req.on('data', (chunk) => {
            rawBody += chunk
          })
          req.on('end', async () => {
            try {
              const result = await gatewayService.handleBatch(rawBody, req.headers)
              const headers = { 'Content-Type': 'application/json' }
              if (result.cached) {
                headers['X-Cache'] = 'HIT'
              }
              res.writeHead(result.status || 200, headers)
              res.end(JSON.stringify(result.body))
            } catch (err) {
              const status = err.statusCode || 500
              const code = err.code || (status === 503 ? 'INGEST_UNAVAILABLE' : 'INTERNAL_ERROR')
              if (status >= 500) {
                metricsRegistry.dbErrorsTotal++
              }
              emitJsonLog(status >= 500 ? 'ERROR' : 'WARN', 'telemetry.batch.failed', {
                route: reqCtx.route,
                method: reqCtx.method,
                status,
                code,
                dependency: status === 503 ? 'postgres' : 'telemetry',
                retryable: status >= 500 || status === 429,
              })
              sendProblem(res, {
                status,
                code,
                title: status === 503 ? 'Service Unavailable' : 'Telemetry Rejected',
                detail: status >= 500 ? 'Telemetry ingestion temporarily unavailable' : err.message,
                retryAfter: err.retryAfter,
                supportId: reqCtx.support_id,
                traceId: reqCtx.trace_id,
              })
            } finally {
              resolve()
            }
          })
        })
      }

      // -------------------------------------------------------------------------
      // Consent Register Routes (Authenticated + PDP + Subject/Tenant Bound)
      // -------------------------------------------------------------------------
      if (
        (pathname === '/v1/consent/register' || pathname === '/api/v1/consent/register') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const dec = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'consent',
          action: 'create',
          subjectRef: actor.user_id,
          tenantId: actor.tenant_id,
        })
        if (!dec) return
        return new Promise((resolve) => {
          let rawBody = ''
          req.on('data', (chunk) => {
            rawBody += chunk
          })
          req.on('end', async () => {
            try {
              const body = JSON.parse(rawBody)
              const isPatient = actor.app_role === 'patient' || actor.app_role === 'role:patient'
              if (
                isPatient &&
                body.patient_ref &&
                String(body.patient_ref) !== String(actor.user_id)
              ) {
                sendProblem(res, {
                  status: 403,
                  code: 'SUBJECT_MISMATCH',
                  detail: 'Patient cannot register consent for another subject',
                })
                return
              }
              const registered = await consentService.registerConsent({
                ...body,
                patient_ref: isPatient ? actor.user_id : body.patient_ref || actor.user_id,
                tenant_id: actor.tenant_id,
              })
              res.writeHead(200, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ ok: true, consent: registered }))
            } catch (err) {
              res.writeHead(err.statusCode || 400, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ error: err.message, code: err.code || 'CONSENT_ERROR' }))
            } finally {
              resolve()
            }
          })
        })
      }

      if (
        (pathname === '/v1/consent/revoke' || pathname === '/api/v1/consent/revoke') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const dec = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'consent',
          action: 'revoke',
          subjectRef: actor.user_id,
          tenantId: actor.tenant_id,
        })
        if (!dec) return
        return new Promise((resolve) => {
          let rawBody = ''
          req.on('data', (chunk) => {
            rawBody += chunk
          })
          req.on('end', async () => {
            try {
              const body = JSON.parse(rawBody)
              const existing = await consentService.getConsent(body.consent_ref)
              if (!existing) {
                res.writeHead(404, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({ error: 'Consent record not found' }))
                return
              }
              const isPatient = actor.app_role === 'patient' || actor.app_role === 'role:patient'
              if (isPatient && String(existing.patient_ref) !== String(actor.user_id)) {
                sendProblem(res, {
                  status: 403,
                  code: 'SUBJECT_MISMATCH',
                  detail: 'Patient cannot revoke another subject consent record',
                })
                return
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
                return
              }
              const revoked = await consentService.revokeConsent(body.consent_ref)
              res.writeHead(200, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ ok: true, consent: revoked }))
            } catch (err) {
              res.writeHead(400, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ error: err.message }))
            } finally {
              resolve()
            }
          })
        })
      }

      if (
        (pathname.startsWith('/v1/consent/') || pathname.startsWith('/api/v1/consent/')) &&
        req.method === 'GET'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const dec = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'consent',
          action: 'read',
          subjectRef: actor.user_id,
          tenantId: actor.tenant_id,
        })
        if (!dec) return
        const parts = pathname.split('/')
        const consentRef = parts[parts.length - 1]
        try {
          const consent = await consentService.getConsent(consentRef)
          if (!consent || !actor.tenant_id || consent.tenant_id !== actor.tenant_id) {
            res.writeHead(404, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'Consent record not found' }))
            return
          }
          const isPatient = actor.app_role === 'patient' || actor.app_role === 'role:patient'
          if (isPatient && String(consent.patient_ref) !== String(actor.user_id)) {
            sendProblem(res, {
              status: 403,
              code: 'SUBJECT_MISMATCH',
              detail: 'Patient cannot inspect another subject consent record',
            })
            return
          }
          const payer = actor.app_role === 'role:insurer_enclave_consumer'
          const active = await consentService.hasActiveConsent(
            consentRef,
            consent.purpose,
            Date.now(),
            {
              tenantId: actor.tenant_id,
              subjectRef: consent.patient_ref,
              recipientRef: payer ? actor.org_id : consent.recipients?.[0],
            },
          )
          if (payer && (consent.purpose !== 'C3' || !active)) {
            sendProblem(res, {
              status: 404,
              code: 'CONSENT_NOT_FOUND',
              detail: 'Consent record not found',
            })
            return
          }
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true, consent, active }))
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: err.message }))
        }
        return
      }

      // -------------------------------------------------------------------------
      // BFF Authentication & Session Routes (ADR-004, F-01, F-02)
      // -------------------------------------------------------------------------
      if (
        (pathname === '/v1/auth/pkce-callback' || pathname === '/api/v1/auth/pkce-callback') &&
        req.method === 'POST'
      ) {
        try {
          const body = await readJsonBody(req)
          if (!body.code || !body.code_verifier || !body.redirect_uri) {
            sendProblem(res, {
              status: 400,
              code: 'INVALID_PKCE_REQUEST',
              detail: 'code, code_verifier, and redirect_uri are required',
            })
            return
          }

          const tokenRes =
            typeof options.codeExchanger === 'function'
              ? await options.codeExchanger({
                  code: body.code,
                  codeVerifier: body.code_verifier,
                  redirectUri: body.redirect_uri,
                })
              : await exchangeAuthorizationCode({
                  code: body.code,
                  codeVerifier: body.code_verifier,
                  redirectUri: body.redirect_uri,
                })

          const accessToken = tokenRes.access_token || tokenRes.id_token
          if (!accessToken) {
            sendProblem(res, {
              status: 401,
              code: 'MISSING_OIDC_TOKEN',
              detail: 'Identity provider returned no verified token',
            })
            return
          }

          const verifiedPayload = await verifyKeycloakJwt(accessToken, options.jwtVerifier)
          const verifiedClaims = normalizeVerifiedClaims(verifiedPayload)
          if (!verifiedClaims.userId) {
            sendProblem(res, {
              status: 401,
              code: 'INVALID_OIDC_SUBJECT',
              detail: 'Verified OIDC token is missing subject claim',
            })
            return
          }

          const session = await sessionManager.createSession({
            userId: verifiedClaims.userId,
            email: verifiedClaims.email,
            tenantId: verifiedClaims.tenantId,
            appRole: verifiedClaims.appRole,
            roles: verifiedClaims.roles,
            orgKind: verifiedClaims.orgKind,
            orgId: verifiedClaims.orgId,
            licOk: verifiedClaims.licOk,
            acr: verifiedClaims.acr,
            amr: verifiedClaims.amr,
            encryptedTokens: {
              access_token: tokenRes.access_token,
              refresh_token: tokenRes.refresh_token,
            },
          })

          const tenant = await store.ensureTenantRecord(verifiedClaims.tenantId)
          await store.appendCadAudit(verifiedClaims.tenantId, {
            actor_id: verifiedClaims.userId,
            actor_role: verifiedClaims.appRole,
            session_id: session.sid,
            action: 'AUTH_PKCE_SIGNIN',
            mutation_type: 'create',
            resource_type: 'auth_session',
            resource_id: session.sid,
            reason: `OIDC PKCE login (acr=${verifiedClaims.acr})`,
            purpose: 'auth',
            policy_ver: DEFAULT_POLICY_VER,
            policy_rule: 'allow_oidc_pkce_login',
            policy_decision: 'allow',
          })

          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': sessionManager.createSetCookieHeader(session.sid),
          })
          res.end(
            JSON.stringify({
              ok: true,
              csrf_token: session.csrf_secret,
              user: {
                id: verifiedClaims.userId,
                email: verifiedClaims.email,
              },
              claims: {
                userId: verifiedClaims.userId,
                email: verifiedClaims.email,
                tenantId: verifiedClaims.tenantId,
                role: verifiedClaims.appRole,
                licenceVerified: verifiedClaims.licOk,
                acr: String(verifiedClaims.acr),
                amr: verifiedClaims.amr,
              },
              tenant,
            }),
          )
        } catch (err) {
          sendProblem(res, {
            status: 401,
            code: 'PKCE_EXCHANGE_FAILED',
            detail: err.message,
          })
        }
        return
      }

      if (
        (pathname === '/v1/auth/logout' || pathname === '/api/v1/auth/logout') &&
        req.method === 'POST'
      ) {
        const logoutSid = sessionManager.parseSessionCookie(req.headers.cookie)
        if (logoutSid) {
          await sessionManager.revokeSession(logoutSid)
        }
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': sessionManager.createClearCookieHeader(),
        })
        res.end(JSON.stringify({ ok: true, message: 'Session logged out' }))
        return
      }

      // @public-route (Authenticated pre-step-up MFA email challenge prior to acr=2 elevation)
      if (
        (pathname === '/v1/auth/mfa/send-email' || pathname === '/api/v1/auth/mfa/send-email') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const email = String(actor.email || '').trim()
        if (!email || !email.includes('@')) {
          sendProblem(res, {
            status: 400,
            code: 'NO_REGISTERED_EMAIL',
            title: 'Missing Email Address',
            detail: 'Authenticated account has no registered email address for OTP delivery.',
          })
          return
        }

        try {
          const waitS =
            typeof store.getEmailOtpCooldownSeconds === 'function'
              ? await store.getEmailOtpCooldownSeconds(actor.sid, actor.user_id, 30)
              : 0
          if (waitS > 0) {
            sendProblem(res, {
              status: 429,
              code: 'OTP_COOLDOWN_ACTIVE',
              title: 'Please Wait',
              detail: `Wait ${waitS}s before requesting another verification email.`,
              retry_after_s: waitS,
            })
            return
          }

          const otpCode = String(randomInt(0, 1_000_000)).padStart(6, '0')
          const salt = randomBytes(16).toString('hex')
          const codeHash = createHash('sha256').update(`${salt}:${otpCode}`).digest('hex')

          if (typeof store.createEmailOtpChallenge === 'function') {
            await store.createEmailOtpChallenge({
              sid: actor.sid,
              userId: actor.user_id,
              email,
              salt,
              codeHash,
              ttlSeconds: 300,
            })
          }

          const mailer =
            typeof options.emailSender === 'function' ? options.emailSender : sendSmtpMail
          await mailer({
            to: email,
            subject: 'NutriScore CAD Security Verification Code',
            text: [
              'NutriScore Clinic Admin Dashboard — One-Time Verification Code',
              '',
              `Your 6-digit security code is: ${otpCode}`,
              '',
              'This code expires in 5 minutes and can only be used once.',
              'If you did not initiate this login, close your session and contact your clinical administrator.',
            ].join('\n'),
          })

          await store.appendCadAudit(actor.tenant_id, {
            actor_id: actor.user_id,
            actor_role: actor.app_role,
            session_id: actor.sid,
            action: 'MFA_EMAIL_OTP_SENT',
            mutation_type: 'create',
            resource_type: 'auth_session',
            reason: `Dispatched single-use 6-digit OTP to ${maskEmail(email)}`,
            purpose: 'auth',
            policy_ver: DEFAULT_POLICY_VER,
            policy_rule: 'allow_mfa_email_otp',
            policy_decision: 'allow',
          })

          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              sent: true,
              masked_email: maskEmail(email),
              expires_in_s: 300,
            }),
          )
        } catch (err) {
          sendProblem(res, {
            status: 502,
            code: 'EMAIL_DISPATCH_FAILED',
            title: 'Email Delivery Failed',
            detail: err.message,
          })
        }
        return
      }

      // @public-route (Authenticated pre-step-up MFA TOTP enrollment prior to acr=2 elevation)
      if (
        (pathname === '/v1/auth/mfa/totp/enroll' || pathname === '/api/v1/auth/mfa/totp/enroll') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        try {
          const secretBase32 = encodeBase32(randomBytes(20))
          if (typeof store.saveUserMfaSecret === 'function') {
            await store.saveUserMfaSecret(actor.user_id, secretBase32, false)
          } else {
            store.userMfaSecrets?.set(actor.user_id, secretBase32)
          }
          const label = encodeURIComponent(actor.email || actor.user_id)
          const otpauthUri = `otpauth://totp/NutriScore:${label}?secret=${secretBase32}&issuer=NutriScore&algorithm=SHA1&digits=6&period=30`

          await store.appendCadAudit(actor.tenant_id, {
            actor_id: actor.user_id,
            actor_role: actor.app_role,
            session_id: actor.sid,
            action: 'MFA_TOTP_ENROLLED',
            mutation_type: 'update',
            resource_type: 'auth_session',
            reason: 'Generated new TOTP authenticator enrollment key',
            purpose: 'auth',
            policy_ver: DEFAULT_POLICY_VER,
            policy_rule: 'allow_mfa_totp_enroll',
            policy_decision: 'allow',
          })

          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ secret: secretBase32, otpauth_uri: otpauthUri }))
        } catch (err) {
          sendProblem(res, {
            status: 500,
            code: 'TOTP_ENROLL_FAILED',
            detail: err.message,
          })
        }
        return
      }

      // @public-route (Authenticated pre-step-up MFA challenge verification prior to acr=2 elevation)
      if (
        (pathname === '/v1/auth/mfa/verify' || pathname === '/api/v1/auth/mfa/verify') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        try {
          const body = await readJsonBody(req)
          const code = String(body.code || '').trim()
          let verified = false
          let methodUsed = 'totp'
          if (typeof options.mfaVerifier === 'function') {
            verified = await options.mfaVerifier(actor, code)
          } else {
            const enrolledSecret =
              typeof store.getUserMfaSecret === 'function'
                ? await store.getUserMfaSecret(actor.user_id)
                : store.userMfaSecrets?.get(actor.user_id)
            if (enrolledSecret && verifyTotpDigest(enrolledSecret, code)) {
              verified = true
              await store.markUserMfaSecretVerified?.(actor.user_id)
            } else if (
              typeof store.verifyAndConsumeEmailOtp === 'function' &&
              (await store.verifyAndConsumeEmailOtp({
                sid: actor.sid,
                userId: actor.user_id,
                code,
              }))
            ) {
              verified = true
              methodUsed = 'email_otp'
            }
          }

          if (!verified) {
            await store.appendCadAudit(actor.tenant_id, {
              actor_id: actor.user_id,
              actor_role: actor.app_role,
              session_id: actor.sid,
              action: 'MFA_STEP_UP_DENIED',
              mutation_type: 'read',
              resource_type: 'auth_session',
              reason: 'Invalid or unenrolled TOTP / Email OTP verification code',
              purpose: 'auth',
              policy_ver: DEFAULT_POLICY_VER,
              policy_rule: 'deny_invalid_mfa_code',
              policy_decision: 'deny',
            })
            sendProblem(res, {
              status: 401,
              code: 'INVALID_MFA_CODE',
              title: 'MFA Verification Failed',
              detail: 'Invalid verification code.',
            })
            return
          }

          const updated =
            currentSession && actor.sid === currentSession.sid
              ? await sessionManager.updateSession(currentSession.sid, {
                  acr: 2,
                  amr: ['pwd', 'otp'],
                })
              : { ...actor, acr: 2, amr: ['pwd', 'otp'] }

          await store.appendCadAudit(actor.tenant_id, {
            actor_id: actor.user_id,
            actor_role: actor.app_role,
            session_id: actor.sid,
            action: 'MFA_STEP_UP_VERIFIED',
            mutation_type: 'update',
            resource_type: 'auth_session',
            reason: `Server-verified ${methodUsed} elevated session to acr=2`,
            purpose: 'auth',
            policy_ver: DEFAULT_POLICY_VER,
            policy_rule: 'allow_mfa_step_up',
            policy_decision: 'allow',
          })

          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              ok: true,
              acr: '2',
              amr: updated?.amr || ['pwd', 'otp'],
              mfaVerified: true,
            }),
          )
        } catch (err) {
          sendProblem(res, { status: 400, code: 'MFA_ERROR', detail: err.message })
        }
        return
      }

      if (
        (pathname === '/v1/auth/switch-tenant' || pathname === '/api/v1/auth/switch-tenant') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        let body
        try {
          body = await readJsonBody(req)
        } catch (err) {
          sendProblem(res, { status: 400, code: 'TENANT_SWITCH_ERROR', detail: err.message })
          return
        }
        const targetTenantId = String(body.tenantId || '').trim()
        let switchDecision
        try {
          // Only a server-side provider may atomically redeem an independently approved request.
          // Bind its lookup to the session, operator and both tenant IDs. Never accept body.approvals.
          const eligible =
            currentSession &&
            currentSession.sid === actor.sid &&
            actor.app_role === 'role:platform_operator' &&
            actor.org_kind === 'platform' &&
            sessionManager.validateMfaAssurance(actor).valid &&
            targetTenantId &&
            typeof body.approvalRef === 'string' &&
            body.approvalRef.trim()
          const approval = eligible
            ? await options.consumeTenantSwitchApproval?.({
                reference: body.approvalRef,
                sessionId: actor.sid,
                requester: actor.user_id,
                sourceTenant: actor.tenant_id,
                targetTenant: targetTenantId,
              })
            : null
          const verified =
            typeof approval?.user_id === 'string' &&
            approval.user_id.trim() &&
            approval.user_id !== actor.user_id &&
            ['role:platform_operator', 'role:security_privacy_lead'].includes(approval.role) &&
            Date.parse(approval.expires_at) > Date.now()
          switchDecision = await enforce({
            req,
            actor,
            resource: 'org_admin',
            action: 'update',
            path: pathname,
            tenantId: targetTenantId,
            approvals: verified ? [{ user_id: approval.user_id, role: approval.role }] : [],
            purpose: 'tenant_switch',
            failClosedOnAuditErr: true,
            legacyEvaluator: async () => {
              if (!verified) {
                return {
                  allow: false,
                  status: 403,
                  code: 'FORBIDDEN_TENANT_SWITCH',
                  rule: 'deny_non_platform_operator_tenant_switch',
                  policy_ver: DEFAULT_POLICY_VER,
                  reason:
                    'Only dual-control role:platform_operator can switch active tenant context',
                }
              }
              const mfaCheck = sessionManager.validateMfaAssurance(actor)
              if (!mfaCheck.valid) {
                return {
                  allow: false,
                  status: 403,
                  code: 'STEP_UP_REQUIRED',
                  rule: 'deny_mfa_step_up_required',
                  policy_ver: DEFAULT_POLICY_VER,
                  reason: mfaCheck.reason,
                }
              }
              return {
                allow: true,
                rule: 'allow_dual_control_tenant_switch',
                policy_ver: DEFAULT_POLICY_VER,
                reason: 'Permitted',
              }
            },
          })
          if (!verified) throw new Error('Independent tenant-switch approval required')
        } catch (err) {
          sendProblem(res, {
            status: err?.status || 403,
            code: err?.code || 'FORBIDDEN_TENANT_SWITCH',
            detail: err?.message || 'Tenant switch denied by policy engine',
          })
          return
        }

        try {
          const existingTenant =
            targetTenantId === '00000000-0000-0000-0000-000000000000'
              ? await store.ensureTenantRecord(targetTenantId)
              : await store.getTenant(targetTenantId)
          if (!existingTenant) {
            sendProblem(res, {
              status: 404,
              code: 'TENANT_NOT_FOUND',
              detail: 'Target tenant not found',
            })
            return
          }

          await store.appendCadAudit(targetTenantId, {
            actor_id: actor.user_id,
            actor_role: actor.app_role,
            session_id: actor.sid,
            action: 'SWITCH_TENANT',
            mutation_type: 'update',
            resource_type: 'auth_session',
            resource_id: targetTenantId,
            reason: `Platform administrator switched active tenant context`,
            purpose: 'tenant_switch',
            policy_ver: switchDecision.policy_ver,
            policy_rule: switchDecision.rule,
            policy_decision: 'allow',
          })
          await sessionManager.updateSession(currentSession.sid, { tenant_id: targetTenantId })

          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true, tenant: existingTenant, tenantId: targetTenantId }))
        } catch (err) {
          sendProblem(res, { status: 400, code: 'TENANT_SWITCH_ERROR', detail: err.message })
        }
        return
      }

      // -------------------------------------------------------------------------
      // Capabilities Endpoint: GET /v1/capabilities (Blueprint §3.5, §4.1)
      // -------------------------------------------------------------------------
      // @public-route (Authenticated self-session UI capability catalog derived from verified session)
      if (
        (pathname === '/v1/capabilities' || pathname === '/api/v1/capabilities') &&
        req.method === 'GET'
      ) {
        const session = await resolveActorSession(req, res)
        if (!session) return

        const tenant = await store.ensureTenantRecord(session.tenant_id)
        const capsResponse = computeCapabilitiesForSubject({
          role: session.app_role,
          acr: session.acr,
          tenantId: session.tenant_id,
          tenantLabel: tenant.name,
        })

        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            ...capsResponse,
            user: {
              id: session.user_id,
              email: session.email || '',
              licence_verified: Boolean(session.lic_ok),
              role: session.app_role,
              org_kind: session.org_kind || 'hospital',
              org_id: session.org_id || '',
              acr: String(session.acr),
              amr: session.amr,
            },
            tenant_record: tenant,
          }),
        )
        return
      }

      // -------------------------------------------------------------------------
      // Audit Ledger Verifier: GET /v1/audit/verify (Blueprint §3.7, F-05)
      // -------------------------------------------------------------------------
      if (
        (pathname === '/v1/audit/verify' || pathname === '/api/v1/audit/verify') &&
        req.method === 'GET'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const reqTenant = new URL(req.url, 'http://localhost').searchParams.get('tenantId')
        const crossTenantAuditRoles = [
          'role:platform_operator',
          'role:security_privacy_lead',
          'role:general_counsel',
          'role:cto',
          'role:independent_evaluator',
          'role:safety_ethics_board_member',
          'role:catalogue_reviewer',
          'role:key_custodian',
        ]
        const scopedTenant = crossTenantAuditRoles.includes(actor.app_role)
          ? reqTenant || actor.tenant_id
          : actor.tenant_id
        const dec = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'audit',
          action: 'read',
          tenantId: scopedTenant === 'all' ? '' : scopedTenant,
          purpose: 'audit',
        })
        if (!dec) return

        const cadEntries = await store.listCadAudit(scopedTenant, 1000)
        const verification =
          auditEntries.length > 0
            ? verifyAuditLedger(auditEntries, auditRoots)
            : verifyCadAuditLedger(cadEntries)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(verification))
        return
      }

      // -------------------------------------------------------------------------
      // Protected Resource: Patient Directory (Clinical Staff Only — RB-06)
      // -------------------------------------------------------------------------
      if (
        (pathname === '/v1/patients' || pathname === '/api/v1/patients') &&
        req.method === 'GET'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return

        const clinicalDirectoryRoles = new Set([
          'role:writing_clinician',
          'role:clinical_staff_dietitian',
          'role:clinical_lead',
        ])
        if (!clinicalDirectoryRoles.has(actor.app_role)) {
          await recordPolicyAudit(store, actor.tenant_id, {
            actor_id: actor.user_id,
            actor_role: actor.app_role,
            session_id: actor.sid,
            action: 'DENY:patient_directory:read',
            mutation_type: 'read',
            resource_type: 'patient_directory',
            reason: `${actor.app_role} is prohibited from clinical patient directory access`,
            purpose: 'care',
            policy_ver: DEFAULT_POLICY_VER,
            policy_rule: 'deny_non_clinical_patient_directory',
            policy_decision: 'deny',
          })
          sendProblem(res, {
            status: 403,
            code: 'ACCESS_DENIED',
            detail: `${actor.app_role} is prohibited from clinical patient directory access`,
          })
          return
        }

        const dec = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'patient_directory',
          action: 'read',
          level: 'directory',
          tenantId: actor.tenant_id,
          failClosedOnAuditErr: true,
        })
        if (!dec) return

        const patients = await store.getPatientDirectory(actor.tenant_id, actor)
        const masked = maskObject('patient_directory', actor.app_role, patients) || []
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ data: masked }))
        return
      }

      if (
        await handleBffRoutes({
          req,
          res,
          url,
          store,
          pdp,
          enforce,
          signer,
          consentService,
          gatewayService,
          resolveActorSession,
          readJsonBody,
        })
      ) {
        return
      }

      if (
        await handleCadRoutes({
          req,
          res,
          url,
          store,
          sessionManager,
          consentService,
          enforce,
          resolveActorSession,
          readJsonBody,
        })
      ) {
        return
      }

      // -------------------------------------------------------------------------
      // Real-Time Hub & SSE Streaming Routes (N6, F-07, G-06; ADR-2)
      // -------------------------------------------------------------------------
      // @public-route (Authenticated non-PHI tenant-scoped real-time SSE stream)
      if ((pathname === '/v1/events' || pathname === '/api/v1/events') && req.method === 'GET') {
        const session = await resolveActorSession(req, res)
        if (!session) return
        realtimeHub.handleSseConnection(req, res, session)
        return
      }

      // @public-route (Authenticated non-PHI tenant-scoped polling sync)
      if ((pathname === '/v1/sync' || pathname === '/api/v1/sync') && req.method === 'GET') {
        const session = await resolveActorSession(req, res)
        if (!session) return
        realtimeHub.handlePollingSync(req, res, session)
        return
      }

      // @public-route (Authenticated non-PHI tenant-scoped snapshot sync)
      if (
        (pathname === '/v1/sync/snapshot' || pathname === '/api/v1/sync/snapshot') &&
        req.method === 'GET'
      ) {
        const session = await resolveActorSession(req, res)
        if (!session) return
        realtimeHub.handleSnapshot(req, res, session)
        return
      }

      // -------------------------------------------------------------------------
      // Canary Controller & SLO Routes (N4, N8; Blueprint §3.4, §3.8, §5.3)
      // -------------------------------------------------------------------------
      // @public-route (Public rollout status probe)
      if (
        (pathname === '/v1/canary/status' || pathname === '/api/v1/canary/status') &&
        req.method === 'GET'
      ) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(canaryController.getStatus()))
        return
      }

      // @public-route (Public signed canary / feature flag rollout manifest)
      if (
        (pathname === '/v1/canary/manifest' ||
          pathname === '/api/v1/canary/manifest' ||
          pathname === '/v1/flags/manifest.json' ||
          pathname === '/api/v1/flags/manifest.json') &&
        req.method === 'GET'
      ) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify(canaryController.getSignedManifest()))
        return
      }

      if (
        (pathname === '/v1/canary/evaluate' || pathname === '/api/v1/canary/evaluate') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const decision = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'canary',
          action: 'write',
          tenantId: actor.tenant_id,
          purpose: 'ops',
        })
        if (!decision) return
        try {
          const body = await readJsonBody(req)
          const dryRun = url.searchParams.get('dryRun') === 'true' || body.dryRun === true
          const result = dryRun
            ? canaryController.evaluateMetricsDryRun(body)
            : canaryController.evaluateMetrics(body)
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ success: true, result }))
        } catch (err) {
          sendProblem(res, {
            status: 400,
            code: 'CANARY_EVALUATION_ERROR',
            title: 'Evaluation Error',
            detail: 'Canary evaluation failed',
          })
        }
        return
      }

      if (
        (pathname === '/v1/canary/disable' || pathname === '/api/v1/canary/disable') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const decision = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'canary',
          action: 'write',
          tenantId: actor.tenant_id,
          purpose: 'ops',
        })
        if (!decision) return
        try {
          const body = await readJsonBody(req)
          if (!body.flag) {
            sendProblem(res, {
              status: 400,
              code: 'MISSING_FLAG',
              title: 'Bad Request',
              detail: 'flag name is required for immediate disable',
            })
            return
          }
          const manifest = canaryController.disableFlagImmediately(
            body.flag,
            body.reason || 'emergency_kill_switch',
          )
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ success: true, manifest }))
        } catch (err) {
          sendProblem(res, {
            status: 400,
            code: 'KILL_SWITCH_ERROR',
            title: 'Kill Switch Error',
            detail: err?.message || 'Flag disable failed',
          })
        }
        return
      }

      if (
        (pathname === '/v1/canary/rollback' || pathname === '/api/v1/canary/rollback') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const decision = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'canary',
          action: 'write',
          tenantId: actor.tenant_id,
          purpose: 'ops',
        })
        if (!decision) return
        try {
          const body = await readJsonBody(req)
          if (!body.flag) {
            sendProblem(res, {
              status: 400,
              code: 'MISSING_FLAG',
              title: 'Bad Request',
              detail: 'flag name is required for rollback',
            })
            return
          }
          const manifest = canaryController.rollbackFlag(
            body.flag,
            body.reason || 'manual_rollback',
            true,
          )
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ success: true, manifest }))
        } catch (err) {
          sendProblem(res, {
            status: 400,
            code: 'ROLLBACK_ERROR',
            title: 'Rollback Error',
            detail: err.message,
          })
        }
        return
      }

      if (
        (pathname === '/v1/canary/cohort' || pathname === '/api/v1/canary/cohort') &&
        req.method === 'POST'
      ) {
        const actor = await resolveActorSession(req, res)
        if (!actor) return
        const decision = await enforcePdpWithAudit({
          req,
          res,
          pdp,
          enforce,
          path: pathname,
          store,
          actor,
          resource: 'canary',
          action: 'write',
          tenantId: actor.tenant_id,
          purpose: 'ops',
        })
        if (!decision) return
        try {
          const body = await readJsonBody(req)
          if (!body.flag || typeof body.stageIndex !== 'number') {
            sendProblem(res, {
              status: 400,
              code: 'INVALID_COHORT_REQUEST',
              title: 'Bad Request',
              detail: 'flag and numeric stageIndex are required',
            })
            return
          }
          const manifest = canaryController.setFlagCohort(
            body.flag,
            body.stageIndex,
            body.reason || 'manual_promotion',
            Boolean(body.bypassCooldown),
          )
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ success: true, manifest }))
        } catch (err) {
          sendProblem(res, {
            status: 400,
            code: 'COHORT_PROMOTION_ERROR',
            title: 'Promotion Error',
            detail: err.message,
          })
        }
        return
      }

      // Default 404
      sendProblem(res, {
        status: 404,
        code: 'ROUTE_NOT_FOUND',
        title: 'Not Found',
        detail: `No handler mounted for path: ${pathname}`,
      })
    })
  }

  const server = createServer((req, res) => {
    Promise.resolve(requestListener(req, res)).catch((err) => {
      const ctx = getRequestContext()
      emitJsonLog('ERROR', 'http.unhandled_error', {
        code: err?.code || 'INTERNAL_SERVER_ERROR',
        operation: 'requestListener',
      })
      if (!res.headersSent) {
        sendProblem(res, {
          status: 500,
          code: 'INTERNAL_SERVER_ERROR',
          title: 'Internal Server Error',
          detail: 'Unexpected server error',
          supportId: ctx?.support_id,
          traceId: ctx?.trace_id,
        })
      } else if (!res.writableEnded) {
        res.end()
      }
    })
  })
  return {
    server,
    store,
    storeMode,
    metricsRegistry,
    consentService,
    gatewayService,
    sessionManager,
    pdp,
    enforce,
    shadowDiffs,
    signer,
    merkleAnchorer,
    realtimeHub,
    canaryController,
    auditEntries,
    auditRoots,
    requestListener,
  }
}

// Standalone execution when started via `node src/server.mjs`
const isMain = process.argv[1] && process.argv[1].endsWith('server.mjs')
if (isMain) {
  const PORT = Number(process.env.PORT || 4000)
  const { server, merkleAnchorer, canaryController, store } = createApiApp()
  Promise.resolve(canaryController.hydrateFromStore?.()).catch(() => {})
  if (typeof store?.refreshTelemetryCounts === 'function') {
    setInterval(() => {
      store.refreshTelemetryCounts().catch(() => {})
    }, 15_000).unref?.()
  }
  merkleAnchorer.startScheduler(60_000)

  server.listen(PORT, '0.0.0.0', () => {
    emitJsonLog('INFO', 'server.started', {
      operation: 'listen',
      status: PORT,
    })
  })
}
