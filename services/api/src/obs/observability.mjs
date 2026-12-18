// services/api/src/obs/observability.mjs
// Per-request correlation context, allowlisted JSON-line logging, and bounded-label Prometheus metrics.

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes, randomUUID } from 'node:crypto'

const requestStorage = new AsyncLocalStorage()

const ALLOWED_LOG_FIELDS = new Set([
  'ts',
  'level',
  'event',
  'service',
  'env',
  'schema_version',
  'release',
  'git_sha',
  'deployment_id',
  'catalog_version',
  'flag_seq',
  'request_id',
  'trace_id',
  'span_id',
  'parent_span_id',
  'support_id',
  'route',
  'method',
  'status',
  'duration_ms',
  'outcome',
  'code',
  'dependency',
  'operation',
  'retryable',
  'attempt',
])

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/
const HTTP_HIST_BOUNDARIES_MS = Object.freeze([
  5, 10, 25, 50, 100, 120, 200, 300, 500, 1000, 2500, 5000,
])

export function sanitizeLogValue(val) {
  if (val === null || val === undefined) return val
  if (typeof val === 'number' || typeof val === 'boolean') return val
  let cleaned = ''
  const raw = String(val)
  for (let i = 0; i < raw.length && cleaned.length < 256; i++) {
    const code = raw.charCodeAt(i)
    cleaned += code < 32 || code === 127 ? ' ' : raw[i]
  }
  return cleaned.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
}

export function parseTraceparent(headerVal) {
  const raw = typeof headerVal === 'string' ? headerVal.trim().toLowerCase() : ''
  const match = raw.match(TRACEPARENT_RE)
  if (match && !/^0+$/.test(match[1]) && !/^0+$/.test(match[2])) {
    return {
      traceId: match[1],
      parentSpanId: match[2],
      spanId: randomBytes(8).toString('hex'),
    }
  }
  return {
    traceId: randomBytes(16).toString('hex'),
    parentSpanId: null,
    spanId: randomBytes(8).toString('hex'),
  }
}

export function routeTemplate(pathname) {
  return String(pathname || '/')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
    .replace(/\/[0-9]{2,}(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{24,}(?=\/|$)/gi, '/:hash')
}

export function routeSurface(pathname) {
  const p = String(pathname || '/')
  if (
    p.startsWith('/bff/edge') ||
    p.startsWith('/api/bff/edge') ||
    p.startsWith('/v1/flags') ||
    p.startsWith('/api/v1/flags') ||
    p.startsWith('/v1/telemetry') ||
    p.startsWith('/api/v1/telemetry')
  ) {
    return 'edge'
  }
  if (p.startsWith('/bff/') || p.startsWith('/api/bff/')) return 'bff'
  if (p.startsWith('/v1/canary') || p.startsWith('/api/v1/canary')) return 'canary'
  if (p.startsWith('/v1/auth') || p.startsWith('/api/v1/auth')) return 'auth'
  if (p.startsWith('/v1/') || p.startsWith('/api/v1/')) return 'cad'
  return 'system'
}

export function getRequestContext() {
  return requestStorage.getStore() || null
}

export function runWithRequestContext(req, pathname, fn) {
  const trace = parseTraceparent(req?.headers?.traceparent)
  const reqIdHeader =
    typeof req?.headers?.['x-request-id'] === 'string'
      ? sanitizeLogValue(req.headers['x-request-id']).slice(0, 64)
      : ''
  const requestId = reqIdHeader || `req-${randomUUID().slice(0, 12)}`
  const supportId = `sup-${trace.traceId.slice(0, 12)}`
  const ctx = {
    request_id: requestId,
    trace_id: trace.traceId,
    span_id: trace.spanId,
    parent_span_id: trace.parentSpanId,
    support_id: supportId,
    route: routeTemplate(pathname),
    surface: routeSurface(pathname),
    method: String(req?.method || 'GET').toUpperCase(),
    startedAtNs: process.hrtime.bigint(),
  }
  return requestStorage.run(ctx, fn, ctx)
}

export function emitJsonLog(level, event, fields = {}) {
  const ctx = getRequestContext()
  const record = {
    ts: new Date().toISOString(),
    level: String(level || 'INFO').toUpperCase(),
    event: sanitizeLogValue(event),
    service: 'api',
    env: sanitizeLogValue(process.env.NUT_ENV || process.env.NODE_ENV || 'development'),
    schema_version: '1.0',
    release: sanitizeLogValue(process.env.NUT_RELEASE_VERSION || process.env.GIT_SHA || 'dev'),
  }
  if (ctx) {
    record.request_id = ctx.request_id
    record.trace_id = ctx.trace_id
    record.span_id = ctx.span_id
    if (ctx.parent_span_id) record.parent_span_id = ctx.parent_span_id
    record.support_id = ctx.support_id
  }
  for (const [k, v] of Object.entries(fields)) {
    if (!ALLOWED_LOG_FIELDS.has(k) || v === undefined || v === null) continue
    record[k] = sanitizeLogValue(v)
  }
  if (process.env.NUT_JSON_LOGS !== 'false') {
    process.stdout.write(JSON.stringify(record) + '\n')
  }
  return record
}

export class ApiMetricsRegistry {
  constructor() {
    this.httpRequests = new Map()
    this.httpDurationBuckets = new Map()
    this.httpDurationSum = new Map()
    this.httpDurationCount = new Map()
    this.dbErrorsTotal = 0
    this.idempotencySaveErrorsTotal = 0
    this.apiReady = 1
    this.bronzeCount = 0
    this.shadowCount = 0
    this.countsAgeMs = 0
  }

  recordHttpRequest({ surface, route, method, status, durationMs, release }) {
    const statusClass =
      status >= 500 ? '5xx' : status >= 400 ? '4xx' : status >= 300 ? '3xx' : '2xx'
    const rel = sanitizeLogValue(release || process.env.NUT_RELEASE_VERSION || 'dev')
    const key = `${surface}|${route}|${method}|${statusClass}|${rel}`
    this.httpRequests.set(key, (this.httpRequests.get(key) || 0) + 1)

    const hKey = `${surface}|${route}|${rel}`
    let buckets = this.httpDurationBuckets.get(hKey)
    if (!buckets) {
      buckets = new Array(HTTP_HIST_BOUNDARIES_MS.length + 1).fill(0)
      this.httpDurationBuckets.set(hKey, buckets)
    }
    for (let i = 0; i < HTTP_HIST_BOUNDARIES_MS.length; i++) {
      if (durationMs <= HTTP_HIST_BOUNDARIES_MS[i]) buckets[i]++
    }
    buckets[HTTP_HIST_BOUNDARIES_MS.length]++
    this.httpDurationSum.set(hKey, (this.httpDurationSum.get(hKey) || 0) + durationMs)
    this.httpDurationCount.set(hKey, (this.httpDurationCount.get(hKey) || 0) + 1)
  }

  renderPrometheus({ gatewayMetrics, canaryHeartbeatMs } = {}) {
    const env = sanitizeLogValue(process.env.NUT_ENV || process.env.NODE_ENV || 'development')
    const lines = [
      '# HELP nut04_api_ready API readiness status (1=ready, 0=degraded)',
      '# TYPE nut04_api_ready gauge',
      `nut04_api_ready{env="${env}"} ${this.apiReady}`,
      '# HELP nut04_db_errors_total Total database dependency errors',
      '# TYPE nut04_db_errors_total counter',
      `nut04_db_errors_total{env="${env}"} ${this.dbErrorsTotal}`,
      '# HELP nut04_idempotency_save_errors_total Telemetry batch idempotency persistence errors',
      '# TYPE nut04_idempotency_save_errors_total counter',
      `nut04_idempotency_save_errors_total{env="${env}"} ${this.idempotencySaveErrorsTotal}`,
      '# HELP nut04_store_bronze_count Cached telemetry_bronze row count',
      '# TYPE nut04_store_bronze_count gauge',
      `nut04_store_bronze_count{env="${env}"} ${this.bronzeCount}`,
      '# HELP nut04_store_shadow_count Cached telemetry_shadow row count',
      '# TYPE nut04_store_shadow_count gauge',
      `nut04_store_shadow_count{env="${env}"} ${this.shadowCount}`,
      '# HELP nut04_store_counts_age_ms Age in ms of cached store counts',
      '# TYPE nut04_store_counts_age_ms gauge',
      `nut04_store_counts_age_ms{env="${env}"} ${this.countsAgeMs}`,
    ]

    if (typeof canaryHeartbeatMs === 'number') {
      lines.push(
        '# HELP nut04_canary_last_heartbeat_seconds Unix epoch seconds of last canary heartbeat',
        '# TYPE nut04_canary_last_heartbeat_seconds gauge',
        `nut04_canary_last_heartbeat_seconds{env="${env}"} ${Math.floor(canaryHeartbeatMs / 1000)}`,
      )
    }

    if (gatewayMetrics) {
      const accepted = Number(gatewayMetrics.eventsAccepted || 0)
      const duplicate = Number(gatewayMetrics.eventsDuplicate || 0)
      const rejectedMap = gatewayMetrics.eventsRejected || {}
      const rejectedTotal = Object.values(rejectedMap).reduce((a, b) => a + Number(b || 0), 0)
      lines.push(
        '# HELP nut04_telemetry_events_submitted_total Total telemetry events processed',
        '# TYPE nut04_telemetry_events_submitted_total counter',
        `nut04_telemetry_events_submitted_total{env="${env}"} ${accepted + duplicate + rejectedTotal}`,
        '# HELP nut04_telemetry_events_accepted_total Accepted telemetry events',
        '# TYPE nut04_telemetry_events_accepted_total counter',
        `nut04_telemetry_events_accepted_total{env="${env}"} ${accepted}`,
        '# HELP nut04_telemetry_events_duplicate_total Duplicate telemetry events',
        '# TYPE nut04_telemetry_events_duplicate_total counter',
        `nut04_telemetry_events_duplicate_total{env="${env}"} ${duplicate}`,
        '# HELP nut04_telemetry_events_rejected_total Rejected telemetry events by reason',
        '# TYPE nut04_telemetry_events_rejected_total counter',
      )
      for (const [reason, count] of Object.entries(rejectedMap)) {
        lines.push(
          `nut04_telemetry_events_rejected_total{env="${env}",reason="${reason}"} ${Number(count || 0)}`,
        )
      }
    }

    lines.push(
      '# HELP nut04_http_requests_total Total completed HTTP requests',
      '# TYPE nut04_http_requests_total counter',
    )
    for (const [k, count] of this.httpRequests.entries()) {
      const [surface, route, method, statusClass, release] = k.split('|')
      lines.push(
        `nut04_http_requests_total{env="${env}",surface="${surface}",route="${route}",method="${method}",status_class="${statusClass}",release="${release}"} ${count}`,
      )
    }

    lines.push(
      '# HELP nut04_http_request_duration_ms HTTP request duration in ms',
      '# TYPE nut04_http_request_duration_ms histogram',
    )
    for (const [hKey, buckets] of this.httpDurationBuckets.entries()) {
      const [surface, route, release] = hKey.split('|')
      for (let i = 0; i < HTTP_HIST_BOUNDARIES_MS.length; i++) {
        lines.push(
          `nut04_http_request_duration_ms_bucket{env="${env}",surface="${surface}",route="${route}",release="${release}",le="${HTTP_HIST_BOUNDARIES_MS[i]}"} ${buckets[i]}`,
        )
      }
      lines.push(
        `nut04_http_request_duration_ms_bucket{env="${env}",surface="${surface}",route="${route}",release="${release}",le="+Inf"} ${buckets[HTTP_HIST_BOUNDARIES_MS.length]}`,
      )
      lines.push(
        `nut04_http_request_duration_ms_sum{env="${env}",surface="${surface}",route="${route}",release="${release}"} ${(this.httpDurationSum.get(hKey) || 0).toFixed(2)}`,
      )
      lines.push(
        `nut04_http_request_duration_ms_count{env="${env}",surface="${surface}",route="${route}",release="${release}"} ${this.httpDurationCount.get(hKey) || 0}`,
      )
    }

    return lines.join('\n') + '\n'
  }
}
