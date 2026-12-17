// services/api/src/bff/errors.mjs
// RFC 9457 Problem Details error formatter for the NutriScore BFF.
// Reference: Blueprint §3.5, §4.3.

import { getRequestContext } from '../obs/observability.mjs'

export function createProblemDetails({
  type = 'about:blank',
  title,
  status = 500,
  code = 'INTERNAL_ERROR',
  traceId,
  supportId,
  detail,
  retryAfter,
}) {
  const ctx = getRequestContext()
  const resolvedTraceId = traceId || ctx?.trace_id || 'trace-unknown'
  const resolvedSupportId = supportId || ctx?.support_id || null

  const problem = {
    type,
    title: title || (status === 403 ? 'Forbidden' : status === 401 ? 'Unauthorized' : 'Error'),
    status,
    code,
    trace_id: resolvedTraceId,
  }

  if (resolvedSupportId) {
    problem.support_id = resolvedSupportId
  }
  if (detail) {
    problem.detail = detail
  }
  if (typeof retryAfter === 'number') {
    problem.retry_after_s = retryAfter
  }

  return problem
}

export function sendProblem(res, params) {
  const problem = createProblemDetails(params)
  const headers = { 'Content-Type': 'application/problem+json' }
  if (problem.support_id) {
    headers['X-Support-Id'] = problem.support_id
  }
  if (params.retryAfter) {
    headers['Retry-After'] = String(params.retryAfter)
  }
  res.writeHead(problem.status, headers)
  res.end(JSON.stringify(problem))
}
