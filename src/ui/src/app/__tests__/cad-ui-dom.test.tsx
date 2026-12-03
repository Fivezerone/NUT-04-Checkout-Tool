// @vitest-environment jsdom
/**
 * src/ui/src/app/__tests__/cad-ui-dom.test.tsx
 *
 * Preact JSDOM + axe-core WCAG verification for CAD views:
 *   - `CadApp` unauthenticated Keycloak OIDC PKCE screen (no password inputs)
 *   - `AuditLogView` tri-state verification (`unavailable`, `verified`, `failed`) + retention
 *   - `PatientLinkingConsentView` native `<ConfirmDialog>` requiring typed `patientRef`
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/preact'
import axe from 'axe-core'

vi.mock('use-sync-external-store/shim/index.js', async () => {
  const compat = await import('preact/compat')
  return { useSyncExternalStore: compat.useSyncExternalStore }
})

vi.mock('use-sync-external-store/shim', async () => {
  const compat = await import('preact/compat')
  return { useSyncExternalStore: compat.useSyncExternalStore }
})

import { AuditLogView } from '../../cad/views/AuditLogView'
import { PatientLinkingConsentView } from '../../cad/views/PatientLinkingConsentView'
import { CadApp, getCadRouterBase } from '../../cad/CadApp'
import { cadApi } from '../../cad/api/cad-api'
import { computeCadAuditRowHash } from '../../../../../services/api/src/audit/verifier.mjs'
import type { AuditLogEntry } from '../../cad/types'

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
}

beforeEach(() => {
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function () {
      this.open = false
      this.removeAttribute('open')
    }
  }
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CAD UI Views Behavioral & Axe-Core DOM Verification', () => {
  it('CadApp unauthenticated screen renders Keycloak OIDC PKCE button with zero password inputs and zero axe violations', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ status: 401, title: 'Unauthorized', code: 'UNAUTHORIZED' }),
    }))
    const prevFetch = globalThis.fetch
    globalThis.fetch = fetchMock as unknown as typeof fetch

    try {
      const { container } = render(<CadApp />)
      await waitFor(() => {
        expect(screen.getByText(/Sign In with Keycloak SSO \(PKCE\)/i)).toBeTruthy()
      })
      expect(container.querySelector('input[type="password"]')).toBeNull()

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    } finally {
      globalThis.fetch = prevFetch
    }
  })

  it('AuditLogView renders tri-state SHA-256 verification ("unavailable", "verified", "failed") accurately in DOM', async () => {
    const verifySpy = vi.spyOn(cadApi, 'verifyAuditLedger').mockResolvedValue({
      status: 'unavailable',
      checked: 0,
      roots_verified: 0,
    })

    const getSpy = vi.spyOn(cadApi, 'getAuditLogs').mockResolvedValueOnce([])
    const { container, rerender } = render(<AuditLogView />)
    await waitFor(() => {
      expect(screen.getByText('Audit verification unavailable')).toBeTruthy()
      expect(container.textContent).toContain('20 years under DPA s.46')
    })

    const genesis = '0'.repeat(64)
    const entry1: AuditLogEntry = {
      event_id: 'ev-1',
      tenant_id: 'tenant-test-01',
      seq: 1,
      occurred_at: '2026-11-26T00:00:00.000Z',
      actor_id: 'clinician-test-01',
      actor_role: 'writing_clinician',
      action: 'PRESCRIBE_TARGET',
      mutation_type: 'create',
      resource_type: 'patient_targets',
      resource_id: 'target-01',
      subject_ref: 'patient-test-01',
      reason: 'Initial ceiling',
      prev_hash: genesis,
      row_hash: '',
    }
    entry1.row_hash = computeCadAuditRowHash(entry1, genesis)

    const entry2: AuditLogEntry = {
      ...entry1,
      event_id: 'ev-2',
      seq: 2,
      action: 'REVOKE_CONSENT',
      mutation_type: 'revoke',
      prev_hash: entry1.row_hash,
      row_hash: '',
    }
    entry2.row_hash = computeCadAuditRowHash(entry2, entry1.row_hash)

    getSpy.mockResolvedValueOnce([entry2, entry1])
    verifySpy.mockResolvedValueOnce({ status: 'verified', checked: 2, roots_verified: 0 })
    rerender(<AuditLogView />)
    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }))
    await waitFor(() => {
      expect(screen.getByText('SHA-256 chain verified')).toBeTruthy()
    })

    const tampered: AuditLogEntry = { ...entry2, reason: 'Tampered reason' }
    getSpy.mockResolvedValueOnce([tampered, entry1])
    verifySpy.mockResolvedValueOnce({ status: 'failed', checked: 2, roots_verified: 0 })
    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }))
    await waitFor(() => {
      expect(screen.getByText('Chain break detected')).toBeTruthy()
    })

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('PatientLinkingConsentView enforces typed confirmation string inside native ConfirmDialog before crypto-shredding', async () => {
    vi.spyOn(cadApi, 'getPatientLinksAndConsents').mockResolvedValue({
      links: [
        {
          code: 'LNK-TEST-01',
          patientRef: 'patient-test-01',
          clinicianName: 'clinician1@example.test',
          status: 'confirmed',
          expiresAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      consents: [
        {
          id: 'con-01',
          patientRef: 'patient-test-01',
          purpose: 'clinician_link',
          status: 'active',
          grantedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    })
    const shredSpy = vi.spyOn(cadApi, 'cryptoShredPatient').mockResolvedValue({
      success: true,
      shredToken: 'SHRED-TEST0001',
    })

    const { container } = render(<PatientLinkingConsentView />)
    await waitFor(() => {
      expect(screen.getAllByText('patient-test-01').length).toBeGreaterThan(0)
    })

    const shredBtn = screen.getByRole('button', { name: /Crypto-shred patient patient-test-01/i })
    fireEvent.click(shredBtn)

    await waitFor(() => {
      expect(container.querySelector('dialog[open]')).not.toBeNull()
    })

    const confirmBtn = screen.getByRole('button', { name: /^Crypto-Shred Patient$/i }) as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(true)

    const confirmInput = screen.getByPlaceholderText('patient-test-01') as HTMLInputElement
    fireEvent.input(confirmInput, { target: { value: 'patient-test-01' } })
    expect(confirmBtn.disabled).toBe(false)

    fireEvent.click(confirmBtn)
    await waitFor(() => {
      expect(shredSpy).toHaveBeenCalledWith('patient-test-01', expect.stringContaining('DPA s.40'))
      expect(screen.getByText(/crypto-shredded to SHRED-TEST0001/i)).toBeTruthy()
    })

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('getCadRouterBase resolves /cad only when mounted under /cad prefix', () => {
    const prevPath = window.location.pathname
    try {
      window.history.replaceState({}, '', '/')
      expect(getCadRouterBase()).toBe('')

      window.history.replaceState({}, '', '/cad/')
      expect(getCadRouterBase()).toBe('/cad')

      window.history.replaceState({}, '', '/cad/audit')
      expect(getCadRouterBase()).toBe('/cad')
    } finally {
      window.history.replaceState({}, '', prevPath || '/')
    }
  })
})
