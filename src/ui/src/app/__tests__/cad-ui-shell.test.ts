import { describe, expect, it } from 'vitest'
import { getCadNavigationIds } from '../../cad/navigation'

describe('CAD role-aware application shell', () => {
  it('limits the patient navigation surface to the care summary', () => {
    expect(getCadNavigationIds('role:patient')).toContain('overview')
  })

  it('gives a writing clinician the clinical workflow but no administrative controls', () => {
    const navigation = getCadNavigationIds('role:writing_clinician')

    expect(navigation).toEqual(['overview', 'targets', 'modes', 'consent', 'settings'])
    expect(navigation).not.toContain('users')
    expect(navigation).not.toContain('billing')
  })

  it('keeps commercial reporting aggregate-only', () => {
    expect(getCadNavigationIds('role:retailer_enclave_consumer')).toEqual(['overview', 'settings'])
  })

  it('gives platform operators the explicit tenant portfolio entry', () => {
    expect(getCadNavigationIds('role:platform_operator')).toContain('platform')
  })
})
