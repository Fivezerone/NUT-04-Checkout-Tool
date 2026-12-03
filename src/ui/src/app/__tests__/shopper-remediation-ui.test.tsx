// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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

import { Popup } from '../components/Popup'
import { ConsentGate } from '../components/ConsentGate'
import { ShopperCarePlanTab } from '../components/ShopperAccountTabs'
import { ShopperShell } from '../components/ShopperShell'
import { SidePanelApp } from '../../sidepanel'
import { ThemeProvider } from '../context/ThemeContext'

// Mock indexedDB module for ShopperShell in JSDOM
vi.mock('../lib/db', async () => {
  const actual = await vi.importActual<typeof import('../lib/db')>('../lib/db')
  return {
    ...actual,
    purgeLedgerOlderThan: vi.fn().mockResolvedValue(0),
    getEntriesInRange: vi.fn().mockResolvedValue([]),
  }
})

beforeEach(() => {
  localStorage.clear()
  window.location.hash = '#/overview'
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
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
})

afterEach(() => {
  cleanup()
})

describe('UI/UX Layout & Component Remediation', () => {
  it('1. Popup header has Open Side Panel button and zero theme toggle with 0 axe violations', async () => {
    const { container } = render(
      <ThemeProvider>
        <Popup
          siteActive={false}
          siteName=""
          scoredCount={0}
          userData={null}
          onOpenDashboard={() => {}}
          hasActiveSession={false}
          isIncomplete={false}
          onboardingCompleted={false}
          onOpenAuth={() => {}}
        />
      </ThemeProvider>,
    )

    const sidePanelBtn = screen.getByRole('button', { name: 'Open Side Panel' })
    expect(sidePanelBtn).toBeDefined()
    expect(sidePanelBtn.className).toContain('min-h-[36px]')
    expect(sidePanelBtn.className).toContain('min-w-[36px]')
    expect(screen.queryByRole('button', { name: 'Care Settings' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Color theme' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Light' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Dark' })).toBeNull()

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('1b. SidePanelApp header renders Refresh and zero theme switcher with 0 axe violations', async () => {
    const { container } = render(
      <ThemeProvider>
        <SidePanelApp />
      </ThemeProvider>,
    )

    expect(screen.getByRole('button', { name: 'Refresh basket analysis' })).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Color theme' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Light' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Dark' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'System' })).toBeNull()

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('2. ConsentGate renders only ToS/Privacy checkboxes and Continue button without Notification frequency', async () => {
    const onAccept = vi.fn()
    const { container } = render(<ConsentGate onAccept={onAccept} />)

    expect(screen.getByText(/Terms of Service/i)).toBeDefined()
    expect(screen.getByText(/Privacy Policy/i)).toBeDefined()
    expect(screen.queryByLabelText(/Notification frequency/i)).toBeNull()
    expect(container.querySelector('#consent-notification-freq')).toBeNull()

    const continueBtn = screen.getByRole('button', { name: /Continue/i }) as HTMLButtonElement
    expect(continueBtn.disabled).toBe(true)

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(2)
    fireEvent.click(checkboxes[0])
    fireEvent.click(checkboxes[1])
    expect(continueBtn.disabled).toBe(false)

    fireEvent.click(continueBtn)
    expect(onAccept).toHaveBeenCalledTimes(1)
    const payload = onAccept.mock.calls[0][0]
    expect(payload).toMatchObject({ termsAccepted: true, privacyAccepted: true })
    expect(payload).not.toHaveProperty('notificationFrequency')

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('3. ShopperCarePlanTab displays "Display & Language Settings" with only Appearance and Language (no Density/Notification controls)', async () => {
    const { container } = render(
      <ThemeProvider>
        <ShopperCarePlanTab
          clinicName="Primary Care Clinical Unit"
          language="en"
          onLanguageChange={() => {}}
          onOpenLegal={() => {}}
        />
      </ThemeProvider>,
    )

    expect(screen.getByRole('heading', { name: 'Display & Language Settings' })).toBeDefined()
    expect(screen.queryByText(/Display, Alerts & Language Settings/i)).toBeNull()
    expect(screen.getByText('Appearance')).toBeDefined()
    expect(screen.getByRole('group', { name: 'Color theme' })).toBeDefined()
    expect(screen.getByLabelText(/Display Language/i)).toBeDefined()

    expect(screen.queryByRole('group', { name: 'Table density' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Comfortable/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Compact/i })).toBeNull()
    expect(screen.queryByLabelText(/Notification Frequency/i)).toBeNull()

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })

  it('4 & 5. ShopperShell restructures Header + Sub-header order and removes Adherence Score on Home', async () => {
    const { container } = render(
      <ThemeProvider>
        <ShopperShell onBack={() => {}} />
      </ThemeProvider>,
    )

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Shopping Analytics' })).toBeDefined()
    })

    const header = container.querySelector('header')!
    expect(header.textContent).toContain('Shopping Analytics')
    expect(header.textContent).toContain('General Wellness')
    expect(header.textContent).toContain('Primary Care Clinical Unit')
    expect(header.querySelector('nav')).toBeNull()
    expect(header.querySelector('[aria-label="Color theme"]')).toBeNull()
    expect(header.querySelector('[aria-label="Care plan and preferences"]')).toBeNull()

    const main = container.querySelector('main')!
    const timeframeGroup = screen.getByRole('tablist', { name: 'Timeframe' })
    const nav = screen.getByRole('navigation', { name: 'Primary destinations' })
    const retailerGroup = screen.getByRole('group', { name: 'Filter by retailer' })
    expect(main.contains(timeframeGroup)).toBe(true)
    expect(main.contains(nav)).toBe(true)
    expect(main.contains(retailerGroup)).toBe(true)

    // Assert exact DOM order in the sub-header band: Timeframe -> Primary nav -> Retailer filter
    expect(
      timeframeGroup.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      nav.compareDocumentPosition(retailerGroup) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    // Requirement 5: Adherence Score card completely purged
    expect(screen.queryByText(/Adherence Score/i)).toBeNull()
    expect(screen.queryByText(/No graded items in this window/i)).toBeNull()
    expect(screen.queryByText(/Target share of everyday Grade A & B picks/i)).toBeNull()

    const results = await axe.run(container)
    expect(results.violations).toEqual([])
  })
})
