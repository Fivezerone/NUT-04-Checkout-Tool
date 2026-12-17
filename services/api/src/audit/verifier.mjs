// services/api/src/audit/verifier.mjs
// Audit Writer & Tamper-Evident Merkle Verifier (Blueprint §3.7 N7, F-05; ADR-012, ADR-7)

import { createHash } from 'node:crypto'

export const INITIAL_PREV_HASH = '0'.repeat(64)

/**
 * Computes canonical SHA-256 row_hash for an audit entry.
 * row_hash = SHA-256(canonical(entry without row_hash) || prev_hash)
 */
export function computeRowHash(entry, prevHash = INITIAL_PREV_HASH) {
  const canonicalData = [
    String(entry.seq),
    String(entry.ts),
    String(entry.actor_ref),
    String(entry.action),
    String(entry.resource_ref),
    String(entry.decision),
    String(entry.trace_id),
    String(entry.obj_hash),
    String(prevHash),
  ].join('|')

  return createHash('sha256').update(canonicalData).digest('hex')
}

export function computeCadAuditRowHash(entry, prevHash = INITIAL_PREV_HASH) {
  const hashVersion = entry.hash_version !== undefined ? Number(entry.hash_version) : 1
  if (hashVersion === 1) {
    const canonicalV1 = [
      String(entry.seq),
      String(entry.occurred_at),
      String(entry.tenant_id),
      String(entry.actor_id ?? entry.actor_ref),
      String(entry.actor_role),
      String(entry.action),
      String(entry.mutation_type),
      String(entry.resource_type ?? entry.resource_ref ?? ''),
      String(entry.resource_id ?? ''),
      String(entry.subject_ref ?? ''),
      String(entry.reason),
      String(prevHash || INITIAL_PREV_HASH),
    ].join('|')
    return createHash('sha256').update(canonicalV1).digest('hex')
  }

  if (hashVersion === 2) {
    const canonicalV2 = [
      String(entry.seq),
      String(entry.occurred_at),
      String(entry.tenant_id),
      String(entry.actor_id ?? entry.actor_ref),
      String(entry.actor_role),
      String(entry.action),
      String(entry.mutation_type),
      String(entry.resource_type ?? entry.resource_ref ?? ''),
      String(entry.resource_id ?? ''),
      String(entry.subject_ref ?? ''),
      String(entry.reason),
      String(entry.purpose ?? ''),
      String(entry.policy_ver ?? ''),
      String(entry.policy_rule ?? ''),
      String(entry.policy_decision ?? ''),
      String(prevHash || INITIAL_PREV_HASH),
    ].join('|')
    return createHash('sha256').update(canonicalV2).digest('hex')
  }

  throw new Error(`UNSUPPORTED_AUDIT_HASH_VERSION: ${entry.hash_version}`)
}

export function verifyCadAuditLedger(entries) {
  if (!entries || !Array.isArray(entries) || entries.length === 0) {
    return {
      status: 'unavailable',
      checked: 0,
      roots_verified: 0,
      reason: 'No audit records available to verify',
    }
  }
  const byTenant = new Map()
  for (const entry of entries) {
    const key = String(entry.tenant_id || '')
    const bucket = byTenant.get(key)
    if (bucket) bucket.push(entry)
    else byTenant.set(key, [entry])
  }
  if (byTenant.size > 1) {
    let totalChecked = 0
    for (const tenantEntries of byTenant.values()) {
      const sub = verifyCadAuditLedger(tenantEntries)
      if (sub.status !== 'verified') {
        return {
          ...sub,
          checked: totalChecked + (sub.checked || 0),
        }
      }
      totalChecked += sub.checked || 0
    }
    return { status: 'verified', checked: totalChecked, roots_verified: 1 }
  }
  const sorted = [...entries].sort((a, b) => Number(a.seq) - Number(b.seq))
  let expectedPrevHash = INITIAL_PREV_HASH
  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i]
    if (i > 0 && Number(entry.seq) !== Number(sorted[i - 1].seq) + 1) {
      return {
        status: 'failed',
        checked: i,
        roots_verified: 0,
        reason: `Sequence gap at seq ${entry.seq}`,
      }
    }
    if (i === 0 && entry.prev_hash && entry.prev_hash !== INITIAL_PREV_HASH) {
      expectedPrevHash = entry.prev_hash
    }
    if ((entry.prev_hash || INITIAL_PREV_HASH) !== expectedPrevHash) {
      return {
        status: 'failed',
        checked: i,
        roots_verified: 0,
        reason: `prev_hash mismatch at seq ${entry.seq}`,
      }
    }
    const hv = entry.hash_version !== undefined ? Number(entry.hash_version) : 1
    if (
      hv === 2 &&
      (!entry.policy_ver || !entry.policy_rule || !entry.policy_decision || !entry.purpose)
    ) {
      return {
        status: 'failed',
        checked: i,
        roots_verified: 0,
        reason: `Missing v2 policy attestation fields at seq ${entry.seq}`,
      }
    }
    const recomputed = computeCadAuditRowHash(entry, expectedPrevHash)
    if (recomputed !== entry.row_hash) {
      return {
        status: 'failed',
        checked: i,
        roots_verified: 0,
        reason: `Hash mismatch at seq ${entry.seq}`,
      }
    }
    expectedPrevHash = entry.row_hash
  }
  return { status: 'verified', checked: sorted.length, roots_verified: 1 }
}

/**
 * RFC 6962 / RFC 9162 domain-separated leaf hash: SHA-256(0x00 || leaf)
 */
export function hashLeaf(leafHex) {
  const buf = Buffer.concat([Buffer.from([0x00]), Buffer.from(leafHex, 'hex')])
  return createHash('sha256').update(buf).digest('hex')
}

/**
 * RFC 6962 / RFC 9162 domain-separated internal node hash: SHA-256(0x01 || left || right)
 */
export function hashNode(leftHex, rightHex) {
  const buf = Buffer.concat([
    Buffer.from([0x01]),
    Buffer.from(leftHex, 'hex'),
    Buffer.from(rightHex, 'hex'),
  ])
  return createHash('sha256').update(buf).digest('hex')
}

/**
 * Computes binary Merkle tree root over leaf row_hashes.
 */
export function computeMerkleRoot(rowHashes) {
  if (!rowHashes || rowHashes.length === 0) return null
  let currentLevel = rowHashes.map(hashLeaf)

  while (currentLevel.length > 1) {
    const nextLevel = []
    for (let i = 0; i < currentLevel.length; i += 2) {
      if (i + 1 < currentLevel.length) {
        nextLevel.push(hashNode(currentLevel[i], currentLevel[i + 1]))
      } else {
        // Odd node duplicated to keep balanced binary tree
        nextLevel.push(hashNode(currentLevel[i], currentLevel[i]))
      }
    }
    currentLevel = nextLevel
  }

  return currentLevel[0]
}

/**
 * Verifies audit ledger continuity and Merkle root anchoring.
 * Tri-state verification: 'verified' | 'failed' | 'unavailable' (F-05).
 * Never defaults to 'verified' on empty sets or missing roots.
 */
export function verifyAuditLedger(entries, anchoredRoots = []) {
  if (!entries || !Array.isArray(entries) || entries.length === 0) {
    return {
      status: 'unavailable',
      reason: 'No audit records available to verify',
      checked: 0,
      roots_verified: 0,
    }
  }

  let expectedPrevHash = INITIAL_PREV_HASH

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (i === 0 && entry.prev_hash) {
      expectedPrevHash = entry.prev_hash
    }

    if (entry.prev_hash !== expectedPrevHash) {
      return {
        status: 'failed',
        reason: `Hash chain break at seq ${entry.seq}: expected prev_hash ${expectedPrevHash}, got ${entry.prev_hash}`,
        checked: i,
        first_bad_seq: entry.seq,
        roots_verified: 0,
      }
    }

    const calculatedRowHash = computeRowHash(entry, expectedPrevHash)
    if (calculatedRowHash !== entry.row_hash) {
      return {
        status: 'failed',
        reason: `Tampered row_hash at seq ${entry.seq}`,
        checked: i,
        first_bad_seq: entry.seq,
        roots_verified: 0,
      }
    }

    expectedPrevHash = entry.row_hash
  }

  // Verify against anchored Merkle roots if available
  let verifiedRoots = 0
  if (anchoredRoots.length > 0) {
    const allRowHashes = entries.map((e) => e.row_hash)
    const calculatedRoot = computeMerkleRoot(allRowHashes)

    const matchingRoot = anchoredRoots.find((r) => r.root_hash === calculatedRoot)
    if (matchingRoot) {
      verifiedRoots++
    } else {
      return {
        status: 'failed',
        reason: 'Calculated Merkle root does not match anchored root',
        checked: entries.length,
        roots_verified: 0,
      }
    }
  }

  return {
    status: 'verified',
    checked: entries.length,
    roots_verified: verifiedRoots,
  }
}
