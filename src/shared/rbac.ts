import {
  claimsFromRequest,
  type LegacyCadRole as CadRole,
  type CanonicalClaims,
  type VerifiedClaims,
  isVerifiedClaims,
} from './claims'
import { LEGACY_1TO1_ROLE_MAP } from './rbac-generated'

export type { CadRole, CanonicalClaims as CadClaims, VerifiedClaims }
export { isVerifiedClaims }

export function extractClaims(req: Request): CanonicalClaims | null {
  return claimsFromRequest(req)
}

export function requireRole(
  req: Request,
  allowedRoles: CadRole[],
  options?: {
    requireLicence?: boolean
    claims?: VerifiedClaims | CanonicalClaims
    requireVerified?: boolean
  },
): { claims: CanonicalClaims } | { errorResponse: Response } {
  const claims = options?.claims ?? extractClaims(req)
  if (!claims?.sub) {
    return {
      errorResponse: new Response(
        JSON.stringify({ error: 'unauthorized', message: 'Unauthorized' }),
        {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    }
  }

  if (options?.requireVerified && !isVerifiedClaims(claims)) {
    return {
      errorResponse: new Response(
        JSON.stringify({
          error: 'unauthorized',
          message: 'Cryptographically verified claims required',
        }),
        {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    }
  }

  const normalizedAllowed = allowedRoles.map((r) => LEGACY_1TO1_ROLE_MAP[r] || r)
  if (!normalizedAllowed.includes(claims.appRole)) {
    return {
      errorResponse: new Response(JSON.stringify({ error: 'forbidden', message: 'Forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    }
  }

  if (
    options?.requireLicence &&
    ((claims.appRole as string) === 'writing_clinician' ||
      claims.appRole === 'role:writing_clinician') &&
    !claims.licOk
  ) {
    return {
      errorResponse: new Response(JSON.stringify({ error: 'forbidden', message: 'Forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    }
  }

  return { claims }
}
