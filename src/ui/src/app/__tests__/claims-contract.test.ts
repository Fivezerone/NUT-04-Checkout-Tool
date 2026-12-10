import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OidcCodePkceProvider } from '../../../../shared/auth-provider'
import { claimsFromAccessToken, canonicalizeClaims } from '../../../../shared/claims'
import { BAN_UNTIL_ISO, CLAIM_SCHEMA_VERSION } from '../../../../shared/constants'

const ROOT = process.cwd().replace(/[/\\]src[/\\]ui$/, '')

function tokenFor(payload: object): string {
  return `header.${btoa(JSON.stringify(payload))}.signature`
}

describe('canonical claims contract', () => {
  it('maps Supabase aliases to the canonical app-role contract', () => {
    expect(
      canonicalizeClaims({
        sub: '11111111-1111-1111-1111-111111111111',
        session_id: 'supabase-session',
        tenant_id: '22222222-2222-2222-2222-222222222222',
        app_role: 'role:writing_clinician',
        lic_ok: true,
        aal: 'aal2',
        ver: CLAIM_SCHEMA_VERSION,
      }),
    ).toEqual({
      sub: '11111111-1111-1111-1111-111111111111',
      sid: 'supabase-session',
      tenantId: '22222222-2222-2222-2222-222222222222',
      orgKind: 'hospital',
      appRole: 'role:writing_clinician',
      licOk: true,
      acr: 'aal2',
      ver: CLAIM_SCHEMA_VERSION,
    })
  })

  it('accepts Keycloak-shaped canonical claims and rejects retired un-shimmed roles', () => {
    const claims = claimsFromAccessToken(
      tokenFor({
        sub: '11111111-1111-1111-1111-111111111111',
        sid: 'keycloak-session',
        tenant_id: '22222222-2222-2222-2222-222222222222',
        app_role: 'role:security_privacy_lead',
        org_kind: 'platform',
        lic_ok: false,
        acr: '2',
        ver: CLAIM_SCHEMA_VERSION,
      }),
    )
    expect(claims?.sid).toBe('keycloak-session')
    expect(claims?.appRole).toBe('role:security_privacy_lead')
    expect(claims?.orgKind).toBe('platform')
    // Retired roles without 1:1 shims must fail closed
    expect(
      canonicalizeClaims({
        sub: '11111111-1111-1111-1111-111111111111',
        sid: 'legacy-sa',
        app_role: 'super_admin',
        lic_ok: false,
        ver: CLAIM_SCHEMA_VERSION,
      }),
    ).toBeNull()
  })

  it('rejects a missing role, sid, or inappropriate auditor scope', () => {
    expect(canonicalizeClaims({ sub: 'user', sid: 'session', lic_ok: true })).toBeNull()
    expect(canonicalizeClaims({ sub: 'user', app_role: 'role:patient', lic_ok: false })).toBeNull()
    expect(
      canonicalizeClaims({
        sub: 'user',
        sid: 'session',
        app_role: 'role:patient',
        lic_ok: false,
        auditor_scope: 'tenant',
      }),
    ).toBeNull()
  })

  it('defines the application role and forbidden claims in the checked-in schema', () => {
    const schema = JSON.parse(readFileSync(join(ROOT, 'src/shared/claims.schema.json'), 'utf8'))
    expect(schema.required).toEqual(expect.arrayContaining(['sub', 'sid', 'app_role', 'lic_ok', 'ver']))
    expect(schema.properties).not.toHaveProperty('email')
    expect(schema.properties).not.toHaveProperty('diagnosis')
    expect(schema.properties).not.toHaveProperty('health_mode')
  })
})

describe('auth provider seam', () => {
  it('blocks direct password grant and enforces OIDC PKCE S256 authorization flow', async () => {
    const provider = new OidcCodePkceProvider()
    await expect(provider.currentClaims()).resolves.toBeNull()
    await expect(
      provider.signInWithClinicCredentials({ email: 'patient@example.test', password: 'password' }),
    ).rejects.toThrow('Direct password grant is disabled')

    const authUrl = await provider.buildAuthorizeUrl({
      issuerUrl: 'https://auth.example.test/realms/nutriscore',
      clientId: 'cad-web-ui',
      redirectUri: 'https://cad.example.test/callback',
      acrValues: 'aal2',
    })
    const parsed = new URL(authUrl)
    expect(parsed.searchParams.get('response_type')).toBe('code')
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256')
    expect(parsed.searchParams.get('code_challenge')).toBeTruthy()
    expect(parsed.searchParams.get('acr_values')).toBe('aal2')
  })
})

describe('single ban constant', () => {
  it('matches the SQL ban_until implementation exactly', () => {
    // STAGE A (A-07): repointed from supabase/migrations/ to db/migrations/
    const migration = readFileSync(
      resolve(ROOT, 'db/migrations/0001_baseline.sql'),
      'utf8',
    )
    expect(migration).toContain(`SELECT '${BAN_UNTIL_ISO}'::timestamptz`)
  })
})

describe('Stage B Keycloak realm and protocol mappers validation', () => {
  it('validates infra/keycloak-realm.json against canonical claims schema and roles', () => {
    const realmJsonPath = resolve(ROOT, 'infra/keycloak-realm.json')
    const realmData = JSON.parse(readFileSync(realmJsonPath, 'utf8'))

    expect(realmData.realm).toBe('nutriscore')
    expect(realmData.sslRequired).toBe('external')
    expect(realmData.bruteForceProtected).toBe(true)

    // Verify 18 canonical human realm roles & svc:* identities
    const roleNames = realmData.roles.realm.map((r: any) => r.name)
    const expectedRoles = [
      'role:patient',
      'role:writing_clinician',
      'role:clinical_staff_dietitian',
      'role:hospital_compliance_admin',
      'role:hospital_billing_admin',
      'role:insurer_enclave_consumer',
      'role:retailer_enclave_consumer',
      'role:cpg_brand_sponsor',
      'role:independent_evaluator',
      'role:safety_ethics_board_member',
      'role:cto',
      'role:lead_data_scientist',
      'role:clinical_lead',
      'role:catalogue_reviewer',
      'role:security_privacy_lead',
      'role:platform_operator',
      'role:key_custodian',
      'role:general_counsel',
    ]
    expect(roleNames).toEqual(expect.arrayContaining(expectedRoles))

    // Verify ns-core client scope protocol mappers (org_kind/org_id replace auditor_scope)
    const nsCoreScope = realmData.clientScopes.find((s: any) => s.name === 'ns-core')
    expect(nsCoreScope).toBeDefined()

    const mapperClaimNames = nsCoreScope.protocolMappers.map((m: any) => m.config['claim.name'])
    expect(mapperClaimNames).toEqual(
      expect.arrayContaining(['tenant_id', 'app_role', 'org_kind', 'org_id', 'lic_ok', 'ver', 'sid']),
    )
    expect(mapperClaimNames).not.toContain('auditor_scope')

    // Ensure zero forbidden claims are mapped
    expect(mapperClaimNames).not.toContain('email')
    expect(mapperClaimNames).not.toContain('diagnosis')
    expect(mapperClaimNames).not.toContain('health_mode')

    // Verify synthesized claims from mapper output parse cleanly through canonicalizeClaims
    const synthesizedClaims = {
      sub: '33333333-3333-3333-3333-333333333333',
      sid: 'kc-session-12345',
      tenant_id: '11111111-1111-1111-1111-111111111111',
      app_role: 'role:writing_clinician',
      org_kind: 'hospital',
      lic_ok: true,
      ver: 1,
    }
    const parsed = canonicalizeClaims(synthesizedClaims)
    expect(parsed).toEqual({
      sub: '33333333-3333-3333-3333-333333333333',
      sid: 'kc-session-12345',
      tenantId: '11111111-1111-1111-1111-111111111111',
      orgKind: 'hospital',
      appRole: 'role:writing_clinician',
      licOk: true,
      ver: 1,
    })
  })
})

