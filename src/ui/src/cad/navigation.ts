import type { CadRole } from './types'
import { ROLE_NAV_ITEMS } from '../../../shared/rbac-generated'

export type CadNavigationId =
  | 'overview'
  | 'targets'
  | 'modes'
  | 'consent'
  | 'users'
  | 'audit'
  | 'billing'
  | 'settings'
  | 'platform'

export function getCadNavigationIds(role: CadRole): CadNavigationId[] {
  return ((ROLE_NAV_ITEMS[role] as readonly CadNavigationId[] | undefined) || ['overview']).slice()
}

/**
 * Derives dynamic navigation items from server-computed capabilities (Blueprint §4.1).
 * Eliminates static role-to-screen assumptions and closes authorization discrepancy gaps.
 */
export function deriveNavigationFromCapabilities(can: (capability: string) => boolean): CadNavigationId[] {
  const nav: CadNavigationId[] = ['overview']

  if (can('patients.targets.read') || can('patients.targets.write')) {
    nav.push('targets')
  }

  if (can('modes.read') || can('modes.propose') || can('modes.approve')) {
    nav.push('modes')
  }

  if (can('consent.status.read') || can('consent.record')) {
    nav.push('consent')
  }

  if (can('patients.directory.read')) {
    nav.push('users')
  }

  if (can('audit.verify')) {
    nav.push('audit')
  }

  nav.push('settings')
  return nav
}
