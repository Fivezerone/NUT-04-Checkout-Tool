// @vitest-environment jsdom
/**
 * src/ui/src/app/__tests__/primitives.test.tsx
 *
 * Real DOM rendering, ARIA verification, keyboard navigation, and
 * axe-core accessibility audits on mounted design system primitives (F-11, D-32).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/preact'
import axe from 'axe-core'
import { NUTRISCORE_GRADE_META } from '../../../../shared/assets/nutriscore'
import { GradeBadge } from '../components/ui/GradeBadge'
import { KpiCard } from '../components/ui/KpiCard'
import { TargetMeter } from '../components/ui/TargetMeter'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { ConsentDocModal } from '../components/ConsentDocModal'
import { ConditionChip } from '../components/ui/ConditionChip'
import { DataTable, type DataTableColumn } from '../components/ui/DataTable'
import { Combobox } from '../components/ui/Combobox'
import { Banner } from '../components/ui/Banner'
import { LineTrend } from '../components/charts/Charts'
import type { LegalDoc } from '../legal/decoyLegalDocs'

// Polyfill HTMLDialogElement.showModal and close in JSDOM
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
})

afterEach(() => {
  cleanup()
})

describe('Design System Primitives Contract (DOM & A11y Verification)', () => {
  describe('GradeBadge', () => {
    it('renders all grades A through E using CSS variable tokens and official Grade E metadata', async () => {
      const { container, rerender } = render(<GradeBadge grade="A" />)
      const badgeA = screen.getByLabelText(/Grade A/i)
      expect(badgeA.style.backgroundColor).toBe('var(--sem-grade-a)')
      expect(badgeA.style.color).toBe('var(--sem-on-grade-a)')

      rerender(<GradeBadge grade="B" />)
      const badgeB = screen.getByLabelText(/Grade B/i)
      expect(badgeB.style.backgroundColor).toBe('var(--sem-grade-b)')
      expect(badgeB.style.color).toBe('var(--sem-on-grade-b)')

      rerender(<GradeBadge grade="C" />)
      const badgeC = screen.getByLabelText(/Grade C/i)
      expect(badgeC.style.backgroundColor).toBe('var(--sem-grade-c)')
      expect(badgeC.style.color).toBe('var(--sem-on-grade-c)')

      rerender(<GradeBadge grade="D" />)
      const badgeD = screen.getByLabelText(/Grade D/i)
      expect(badgeD.style.backgroundColor).toBe('var(--sem-grade-d)')
      expect(badgeD.style.color).toBe('var(--sem-on-grade-d)')

      rerender(<GradeBadge grade="E" />)
      const badgeE = screen.getByLabelText(/Grade E/i)
      expect(badgeE.style.backgroundColor).toBe('var(--sem-grade-e)')
      expect(badgeE.style.color).toBe('var(--sem-on-grade-e)')
      expect(NUTRISCORE_GRADE_META.E.bgVar).toBe('var(--sem-grade-e)')

      rerender(<GradeBadge grade="E" showGraphic={true} />)
      expect(container.querySelector('svg')).not.toBeNull()
      expect(container.innerHTML).toContain('#e63e11')

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })

    it('fails closed for null, unknown, insufficient_data, or not_attempted without defaulting to B or C', async () => {
      const { container, rerender } = render(<GradeBadge grade={null} />)
      const placeholder = screen.getByLabelText(/Product Unscored/i)
      expect(placeholder.textContent).toBe('—')

      rerender(<GradeBadge grade={undefined} />)
      expect(screen.getByLabelText(/Product Unscored/i)).toBeDefined()

      rerender(<GradeBadge grade="UNKNOWN" />)
      expect(screen.getByLabelText(/Product Unscored/i)).toBeDefined()

      rerender(<GradeBadge grade="B" scoringStatus="insufficient_data" />)
      expect(screen.getByLabelText(/Limited nutritional info/i)).toBeDefined()

      rerender(<GradeBadge grade="C" scoringStatus="not_attempted" />)
      expect(screen.getByLabelText(/Product Unscored/i)).toBeDefined()

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })

    it('renders full scale with accessible current grade indicator when showScale is true', async () => {
      const { container } = render(<GradeBadge grade="B" showScale={true} />)
      const group = screen.getByRole('group', { name: /Nutri-Score Scale, current grade B/i })
      expect(group).toBeDefined()

      const activeBadge = group.querySelector('[aria-current="true"]')
      expect(activeBadge).not.toBeNull()
      expect(activeBadge?.textContent).toBe('B')

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })

  describe('ConditionChip', () => {
    it('renders neutral indicator with accessible label and icon without surface recoloring', async () => {
      const { container, rerender } = render(<ConditionChip condition="diabetes" />)
      const chip = screen.getByLabelText(/Active health focus: Type 2 Diabetes/i)
      expect(chip).toBeDefined()
      expect(chip.className).toContain('bg-surface-raised')
      expect(chip.className).toContain('text-strong')

      rerender(<ConditionChip condition="hypertension" />)
      expect(screen.getByLabelText(/Active health focus: Hypertension/i)).toBeDefined()

      rerender(<ConditionChip condition="general" />)
      expect(screen.getByLabelText(/Active health focus: General Wellness/i)).toBeDefined()

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })

  describe('KpiCard', () => {
    it('renders numeric KPI, unit, label, and favorable delta direction', async () => {
      const { container } = render(
        <KpiCard
          label="Nutri-Score A/B Ratio"
          value={82}
          unit="%"
          delta={{ value: 5, label: 'vs last week', favorableDirection: 'up' }}
        />,
      )
      expect(screen.getByText('Nutri-Score A/B Ratio')).toBeDefined()
      expect(screen.getByText('82')).toBeDefined()
      expect(screen.getByText('%')).toBeDefined()
      expect(screen.getByLabelText(/5% increase vs last week/i)).toBeDefined()

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })

  describe('TargetMeter', () => {
    it('renders target adherence meter with accessible group role and limit status', async () => {
      const { container, rerender } = render(
        <TargetMeter label="Sodium Ceiling" current={450} max={600} unit="mg" />,
      )
      expect(screen.getByRole('group', { name: /Sodium Ceiling target adherence/i })).toBeDefined()
      expect(screen.getByText(/On Target/i)).toBeDefined()

      rerender(<TargetMeter label="Sodium Ceiling" current={550} max={600} unit="mg" />)
      expect(screen.getByText(/Near Limit/i)).toBeDefined()

      rerender(<TargetMeter label="Sodium Ceiling" current={650} max={600} unit="mg" />)
      expect(screen.getByText(/Exceeded/i)).toBeDefined()

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })

  describe('ConfirmDialog', () => {
    it('uses native <dialog>, defaults focus to Cancel, and enforces typed confirmation', async () => {
      const onConfirm = vi.fn()
      const onCancel = vi.fn()

      const { container } = render(
        <ConfirmDialog
          isOpen={true}
          title="Crypto-Shred Patient Key"
          description="This action is irreversible. All cached health records will become undecryptable."
          expectedPhrase="SHRED"
          confirmButtonText="Execute Shred"
          onConfirm={onConfirm}
          onCancel={onCancel}
        />,
      )

      const dialog = container.querySelector('dialog')
      expect(dialog).not.toBeNull()
      expect(dialog?.hasAttribute('open')).toBe(true)

      await Promise.resolve()
      const cancelBtn = screen.getByRole('button', { name: /Cancel/i })
      expect(document.activeElement).toBe(cancelBtn)

      const confirmBtn = screen.getByRole('button', { name: /Execute Shred/i }) as HTMLButtonElement
      expect(confirmBtn.disabled).toBe(true)

      const input = screen.getByPlaceholderText('SHRED')
      fireEvent.input(input, { target: { value: 'WRONG' } })
      expect(confirmBtn.disabled).toBe(true)

      fireEvent.input(input, { target: { value: 'SHRED' } })
      expect(confirmBtn.disabled).toBe(false)

      fireEvent.click(confirmBtn)
      expect(onConfirm).toHaveBeenCalledTimes(1)
      await waitFor(() => {
        expect((screen.getByRole('button', { name: /Execute Shred/i }) as HTMLButtonElement).disabled).toBe(false)
      })

      fireEvent.click(cancelBtn)
      expect(onCancel).toHaveBeenCalledTimes(1)

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })

  describe('ConsentDocModal', () => {
    it('renders legal document inside native <dialog> without div backdrop stubs', async () => {
      const onClose = vi.fn()
      const doc: LegalDoc = {
        title: 'NutriScore Privacy Notice',
        version: '1.0',
        lastUpdated: '2026-11-01',
        isDraft: false,
        sections: [{ heading: 'Local Retention', content: 'Data retained locally for up to 3 months.' }],
      }

      const { container } = render(<ConsentDocModal doc={doc} isOpen={true} onClose={onClose} />)
      const dialog = container.querySelector('dialog')
      expect(dialog).not.toBeNull()
      expect(dialog?.hasAttribute('open')).toBe(true)
      expect(screen.getByText('NutriScore Privacy Notice')).toBeDefined()

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })

  describe('DataTable', () => {
    interface Row {
      id: string
      name: string
      amount: number
    }

    const cols: DataTableColumn<Row>[] = [
      { id: 'id', header: 'ID', kind: 'id', priority: 1, accessor: (r) => r.id },
      { id: 'name', header: 'Product', kind: 'name', priority: 1, sortable: true, accessor: (r) => r.name },
      { id: 'amount', header: 'Sodium', kind: 'number', priority: 3, sortable: true, accessor: (r) => r.amount },
    ]
    const rows: Row[] = [
      { id: 'r-1', name: 'Low-Sodium Broth', amount: 120 },
      { id: 'r-2', name: 'Wholemeal Bread', amount: 340 },
      { id: 'r-3', name: 'Fresh Mango', amount: 2 },
    ]

    it('renders accessible table + RecordList fallback, search label, pagination, and zero truncation', async () => {
      const { container } = render(
        <DataTable
          columns={cols}
          data={rows}
          keyExtractor={(r) => r.id}
          caption="Test items"
          searchable={true}
          searchPlaceholder="Filter test items"
          rowLabel={(r) => r.name}
          pageSize={2}
        />,
      )

      // No truncate / line-clamp anywhere
      expect(container.innerHTML).not.toContain('truncate')
      expect(container.innerHTML).not.toContain('line-clamp')

      // Search input has an accessible label
      const searchInput = screen.getByLabelText('Filter test items')
      expect(searchInput).toBeDefined()

      // RecordList cards are rendered inside mobile container
      expect(container.querySelectorAll('article').length).toBe(2)

      // Pagination shows page 1 of 2 and advances cleanly
      expect(screen.getByText('Page 1 of 2')).toBeDefined()
      fireEvent.click(screen.getByRole('button', { name: /Next page/i }))
      expect(screen.getByText('Page 2 of 2')).toBeDefined()
      expect(screen.getAllByText('Fresh Mango').length).toBeGreaterThanOrEqual(1)

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })

  describe('Combobox & Banner', () => {
    it('Combobox supports keyboard navigation and selection with zero axe violations', async () => {
      const onChange = vi.fn()
      const { container } = render(
        <Combobox
          label="Retailer"
          options={[
            { value: 'carrefour', label: 'Carrefour Kenya' },
            { value: 'naivas', label: 'Naivas' },
          ]}
          onChange={onChange}
        />,
      )

      const trigger = screen.getByRole('combobox')
      fireEvent.keyDown(trigger, { key: 'ArrowDown' })
      expect(screen.getByRole('listbox')).toBeDefined()
      fireEvent.keyDown(trigger, { key: 'Enter' })
      expect(onChange).toHaveBeenCalledWith('carrefour')

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })

    it('Banner renders non-blocking and Tier 3 blocking dialog with accessible roles', async () => {
      const { container, rerender } = render(<Banner tier={2} title="Sync delay" message="Retrying soon." />)
      expect(screen.getByRole('status')).toBeDefined()

      rerender(
        <Banner
          tier={3}
          blocking={true}
          title="Session expired"
          message="Re-authenticate to continue."
          action={{ label: 'Sign in', onClick: vi.fn() }}
        />,
      )
      expect(screen.getByRole('alertdialog')).toBeDefined()

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })

  describe('Charts (LineTrend null-gap & token purity)', () => {
    it('breaks SVG line path across null gaps without bridging missing periods and uses zero hex colors', async () => {
      const { container } = render(
        <LineTrend
          size={{ width: 420, height: 220 }}
          showSodium={true}
          showSugar={false}
          data={[
            { id: 'd1', label: 'Mon', sodium: 300, sugar: null, satFat: null, hasData: true },
            { id: 'd2', label: 'Tue', sodium: 420, sugar: null, satFat: null, hasData: true },
            { id: 'd3', label: 'Wed', sodium: null, sugar: null, satFat: null, hasData: false },
            { id: 'd4', label: 'Thu', sodium: 250, sugar: null, satFat: null, hasData: true },
            { id: 'd5', label: 'Fri', sodium: 210, sugar: null, satFat: null, hasData: true },
          ]}
        />,
      )

      const path = container.querySelector('svg path[fill="none"]')
      expect(path).not.toBeNull()
      const dAttr = path?.getAttribute('d') ?? ''
      const moveCommands = dAttr.match(/\bM\b/g) ?? []
      expect(moveCommands.length).toBe(2)

      // Ensure SVG attributes use CSS variables rather than raw hex colors
      expect(container.querySelector('svg')?.outerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}/)

      const results = await axe.run(container)
      expect(results.violations).toEqual([])
    })
  })
})
