import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { afterEach, vi } from 'vitest'

afterEach(() => vi.unstubAllEnvs())

// Exercise the real signature, policy, privacy and replay code using per-test keys and storage.
export function releaseFixture(store: any, tenant: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  vi.stubEnv('NUT_RELEASES', 'approved')
  vi.stubEnv('NUT_RELEASE_PUBLIC_KEY', publicKey.export({ format: 'pem', type: 'spki' }).toString())
  const approvals = new Map<string, any>()
  const artifacts = new Map<string, any>()
  const subjects = new Map<string, string>()
  const connect = store.pool.connect.bind(store.pool)
  store.pool.connect = async () => {
    const client = await connect()
    return {
      ...client,
      async query(sql: string, args: any[] = []) {
        if (sql.startsWith('SELECT pg_advisory_xact_lock') && args[0].startsWith(tenant)) return { rows: [] }
        if (args[0] !== tenant) return client.query(sql, args)
        if (sql.includes('FROM commercial.release_approvals')) {
          return { rows: [approvals.get(JSON.stringify(args))].filter(Boolean) }
        }
        if (sql.includes('FROM public.consent_register') && sql.includes("purpose='C4'")) {
          return { rows: args[1].filter((ref: string) => subjects.has(ref))
            .map((ref: string) => ({ patient_ref: subjects.get(ref) })) }
        }
        if (sql.startsWith('SELECT artifact FROM')) {
          return { rows: artifacts.has(args[1]) ? [{ artifact: artifacts.get(args[1]) }] : [] }
        }
        if (sql.startsWith('SELECT COALESCE(sum(epsilon)')) {
          const used = [...artifacts.values()].filter(a => a.period.startsWith(args[1]))
            .reduce((sum, a) => sum + a.epsilon, 0)
          return { rows: [{ used }] }
        }
        if (sql.startsWith('INSERT INTO commercial.release_artifacts')) {
          if (artifacts.has(args[1])) throw new Error('DUPLICATE_RELEASE')
          artifacts.set(args[1], args[4])
          return { rowCount: 1 }
        }
        return client.query(sql, args)
      },
    }
  }
  return (tier: 'T4' | 'T5', recipient: string, period: string, values: any[]) => {
    const min = tier === 'T4' ? values.length : Math.min(...values.map(v => v.shopper_count))
    const receipts = Array.from({ length: min }, () => {
      const ref = randomUUID()
      subjects.set(ref, randomUUID())
      return ref
    })
    const meta = { preparedBy: randomUUID(), approvedBy: randomUUID() }
    if (tier === 'T4') store.seedEnclaveT4Cohorts(recipient, period, values, meta)
    else store.seedEnclaveT5CategoryStats(recipient, period, values, meta)
    const release_id = randomUUID()
    const expires_at = new Date(Date.now() + 60000)
    const document = JSON.stringify({ schema: 'ReleaseApproval/2', release_id, tenant_id: tenant,
      issued_at: new Date(), expires_at, tier, recipient, period, approver: meta.approvedBy,
      preparer: meta.preparedBy, evaluator_ref: randomUUID(), expert_cert_ref: randomUUID(),
      template_fixed: true, contributions_bounded: true, min_cell_shoppers: min,
      min_cell_orders: 10, linkage_risk: 0.08, receipts,
      input_sha256: createHash('sha256').update(JSON.stringify(values)).digest('hex') })
    const signature = sign(null, Buffer.from(document), privateKey).toString('base64url')
    approvals.set(JSON.stringify([tenant, recipient, tier, period]), {
      release_id, expires_at, evidence: { document, signature },
    })
    return { withdraw: () => subjects.delete(receipts[0]) }
  }
}
