import { createHash, createPublicKey } from 'node:crypto'
import { qualifyCapacity } from '../services/api/src/analytics/qualification.mjs'
import { verifiedDocument } from './signed-input.mjs'

const seats = ['privacy', 'clinical', 'counsel', 'security']
const controls = [
  'registration',
  'contracts',
  'providerClassification',
  'originFirewall',
  'residency',
  'hsm',
  'restore',
  'regulatorPath',
  'retention',
  'incidentDrill',
  'clinicalWorkbook',
  'policyApproval',
  'partnerApproval',
  'independentEvaluation',
]
const eligible = (value, minimum, maximum = Infinity) =>
  Number.isFinite(value) && value >= minimum && value <= maximum

export function verifyLaunch({ registry, keys, envelope, sha, artifact, now = Date.now() }) {
  const requireCheck = (ok, reason) => {
    if (!ok) throw new Error(reason)
  }
  const dpia = registry.dpia
  const submitted = Date.parse(dpia.submitted_on)
  const planned = Date.parse(registry.planned_launch_on)
  requireCheck(
    registry.environment === 'production' &&
      dpia.odpc_reference &&
      dpia.counsel_name &&
      dpia.counsel_signoff &&
      dpia.status === 'APPROVED' &&
      Math.min(planned, now) - submitted >= 60 * 86400000,
    'DPIA_NOT_CLEARED',
  )
  const gates = registry.governance_gates
  for (const prefix of ['oq_003_', 'oq_004_', 'oq_006_', 'oq_007_', 'oq_008_']) {
    requireCheck(
      Object.keys(gates).some((k) => k.startsWith(prefix) && gates[k].status === 'RESOLVED'),
      'UNRESOLVED_' + prefix,
    )
  }
  const used = new Set()
  let evidence
  for (const seat of seats) {
    const key = keys[seat]
    const id = createPublicKey(key).export({ format: 'jwk' }).x
    requireCheck(!used.has(id), 'REUSED_SIGNING_KEY')
    used.add(id)
    evidence = verifiedDocument(
      { document: envelope.document, signature: envelope.signatures[seat] },
      key,
      'LaunchEvidence/2',
      now,
    )
  }
  const digest = (v) => createHash('sha256').update(v).digest('hex')
  requireCheck(
    /^[0-9a-f]{40}$/.test(sha) &&
      evidence.commit === sha &&
      evidence.zip_sha256 === digest(artifact) &&
      evidence.registry_sha256 === digest(JSON.stringify(registry)),
    'EVIDENCE_SCOPE_MISMATCH',
  )
  requireCheck(
    controls.every((name) => /^[0-9a-f]{64}$/.test(evidence.controls?.[name])),
    'MISSING_CONTROL_EVIDENCE',
  )
  const m = evidence.metrics
  requireCheck(
    m.referenceGradesCorrect === 20 &&
      m.referenceGradesTotal === 20 &&
      Number.isSafeInteger(m.missingCases) &&
      m.missingCases >= 10000 &&
      m.falseSafe === 0 &&
      m.clientDifferences === 0 &&
      m.humanRoles === 18 &&
      m.serviceContracts === 11 &&
      m.conflictPairs === 18 &&
      m.unguardedRoutes === 0 &&
      m.unauthorizedEgress === 0 &&
      m.unauthorizedEvents === 0 &&
      eligible(m.auditAlarmSeconds, 0, 300) &&
      eligible(m.greenDays, 14) &&
      m.lineage === 1,
    'SAFETY_EVIDENCE_INCOMPLETE',
  )
  for (const store of ['naivas', 'carrefour', 'quickmart']) {
    const s = evidence.stores[store]
    requireCheck(
      eligible(s.priority, 500) &&
        eligible(s.coverage, 0.8, 1) &&
        eligible(s.exactPrecision, 0.995, 1) &&
        eligible(s.fuzzyPrecision, 0.97, 1) &&
        eligible(s.fuzzyThreshold, 0.92, 1) &&
        eligible(s.pages, 100) &&
        eligible(s.badgeP95Ms, 0, 200) &&
        eligible(s.layoutShift, 0, 0.01) &&
        eligible(s.selectorFailures, 0, 0.02) &&
        s.criticalAxe === 0 &&
        s.blockedActions === 0 &&
        s.forbiddenRequests === 0,
      'STORE_NOT_QUALIFIED_' + store,
    )
  }
  const capacity = qualifyCapacity(evidence.plan, evidence.drill)
  requireCheck(capacity.ready, 'CAPACITY_NOT_QUALIFIED')
  return { commit: sha, tier: capacity.tier, qualified: true }
}
