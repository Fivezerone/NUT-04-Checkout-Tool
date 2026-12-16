// Query fixture for the BFF contract tests. PostgreSQL policy and rollback tests run in db-check.
import type { TelemetryStore } from '../../../../../../services/api/src/store.mjs'

export function clinicalFixture(store: TelemetryStore) {
  const profiles = new Map<string, unknown>()
  const outcomes = new Map<string, unknown>()
  const relationships = new Set<string>()
  const reviews = new Map<string, unknown>()
  const grants = new Set<string>()
  const result = (rows: unknown[]) => ({ rows, rowCount: rows.length })
  const pool = {
    async connect() {
      let tenant = ''
      return {
        release() {},
        async query(sql: string, args: any[] = []) {
          const statement = sql.replace(/\s+/g, ' ').trim()
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) return result([])
          if (statement.startsWith('SELECT set_config(')) {
            tenant = JSON.parse(args[0]).tenant_id
            return result([])
          }
          if (statement.startsWith('SELECT pg_advisory_xact_lock(') && args[0].startsWith(tenant + '/')) return result([])
          if (!tenant || tenant !== args[0]) throw new Error('UNSCOPED_TEST_QUERY')
          const key = JSON.stringify([tenant, args[1]])
          if (statement.startsWith('SELECT compiled FROM clinical.profile_revisions')) {
            return result(profiles.has(key) ? [{ compiled: profiles.get(key) }] : [])
          }
          if (statement.startsWith('INSERT INTO clinical.profile_revisions')) {
            profiles.set(key, args[3])
            return result([])
          }
          if (statement.startsWith('INSERT INTO clinical.revision_outbox')) {
            if (args[2] === 'outcome') outcomes.set(key, args[4])
            if (args[2] === 'dsr') store.saveDsrRequest(args[4])
            return result([])
          }
          if (statement.startsWith('SELECT payload FROM clinical.revision_outbox') && statement.includes("kind='outcome'")) {
            return result(outcomes.has(key) ? [{ payload: outcomes.get(key) }] : [])
          }
          if (statement.includes('FROM public.consent_register')) {
            const refs: string[] = Array.isArray(args[2]) ? args[2] : [args[2]]
            const receipts = await Promise.all(refs.map((ref) => store.getConsent(ref)))
            return result(receipts.filter((r) => r && r.tenant_id === tenant && r.patient_ref === args[1] &&
              (!statement.includes("purpose='C1'") || r.purpose === 'C1') && r.state === 'active' &&
              !r.revoked_at && Date.parse(r.granted_at) <= Date.now() && (!r.expires_at || Date.parse(r.expires_at) > Date.now())))
          }
          if (statement.startsWith('INSERT INTO exchange.device_grants')) {
            if (grants.has(key)) throw new Error('DUPLICATE_GRANT')
            grants.add(key)
            return result([])
          }
          if (statement.startsWith('INSERT INTO clinical.policy_reviews')) {
            reviews.set(JSON.stringify([tenant, args[2]]), args[4])
            return result([])
          }
          if (statement.startsWith('SELECT document FROM clinical.policy_reviews')) {
            return result(reviews.has(key) ? [{ document: reviews.get(key) }] : [])
          }
          if (statement.includes('FROM clinical.pipeline_runs') || statement.startsWith('WITH current_orders') ||
              statement.includes('FROM clinical.care_logs')) return result([])
          throw new Error('UNHANDLED_TEST_QUERY ' + statement.slice(0, 64))
        },
      }
    },
  }
  return Object.assign(store, {
    pool,
    assignClinician(tenant: string, clinician: string, subject: string) {
      relationships.add(JSON.stringify([tenant, clinician, subject]))
    },
    async treatmentRelationship(tenant: string, clinician: string, subject: string) {
      return relationships.has(JSON.stringify([tenant, clinician, subject]))
        ? { active: true, can_write: true } : null
    },
  })
}
