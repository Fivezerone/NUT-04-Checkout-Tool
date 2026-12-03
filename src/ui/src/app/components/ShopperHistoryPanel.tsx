import { Trash2 } from 'lucide-react'
import { DataTable } from './ui/DataTable'
import { Badge } from './ui/Badge'
import { GradeBadge } from './ui/GradeBadge'
import type { Grade, ShoppingLedgerRow } from '../lib/nutriscore'

export interface ShopperHistoryPanelProps {
  entries: ShoppingLedgerRow[]
  onRequestClear: () => void
  onDeleteItem: (id: string) => void
}

export default function ShopperHistoryPanel({
  entries,
  onRequestClear,
  onDeleteItem,
}: ShopperHistoryPanelProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-bold text-strong">Shopping History</h2>
          <p className="text-[13px] text-muted-foreground">
            IndexedDB device storage &bull; 3-calendar-month retention ceiling enforced
          </p>
        </div>
        <button
          type="button"
          onClick={onRequestClear}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl border border-status-critical/40 text-status-critical hover:bg-status-critical-subtle text-[12px] font-semibold transition-colors cursor-pointer self-start sm:self-auto"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          Clear shopping history
        </button>
      </div>

      <DataTable<ShoppingLedgerRow>
        columns={[
          {
            id: 'addedAt',
            header: 'Date',
            accessor: (r) => r.addedAt,
            cell: (v) => new Date(v).toLocaleDateString([], { month: 'short', day: 'numeric' }),
            sortable: true,
            priority: 2,
            kind: 'datetime',
          },
          {
            id: 'name',
            header: 'Product Name',
            accessor: (r) => r.name,
            priority: 1,
            sortable: true,
            kind: 'text',
          },
          {
            id: 'retailer',
            header: 'Store',
            accessor: (r) => r.retailer || 'Unknown',
            cell: (v) => <Badge variant="neutral">{v}</Badge>,
            sortable: true,
            priority: 2,
            kind: 'enum',
          },
          {
            id: 'grade',
            header: 'Grade',
            accessor: (r) => (r.gradeSnapshot || null) as Grade | null,
            cell: (v) => <GradeBadge grade={v} size="sm" />,
            sortable: true,
            priority: 1,
            kind: 'status',
          },
          {
            id: 'price',
            header: 'Price',
            accessor: (r) => (r.priceSnapshot || 0) * (r.quantity || 1),
            cell: (v) => `KES ${Number(v).toLocaleString()}`,
            sortable: true,
            priority: 2,
            kind: 'number',
          },
          {
            id: 'actions',
            header: 'Remove',
            accessor: (r) => r.id,
            cell: (id, row) => (
              <button
                type="button"
                onClick={() => onDeleteItem(id)}
                aria-label={`Delete ${row.name}`}
                className="p-1.5 rounded text-muted-foreground hover:text-status-critical hover:bg-status-critical-subtle transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            ),
            priority: 1,
            kind: 'actions',
          },
        ]}
        data={entries}
        keyExtractor={(r) => r.id}
        caption="Shopping ledger history"
        rowLabel={(r) => r.name}
        pageSize={25}
        searchable
        searchPlaceholder="Filter items by product or store..."
        emptyTitle="No shopping items recorded"
        emptyDescription="Your cart items scanned on Naivas, Carrefour, or Quickmart will appear here automatically."
      />
    </div>
  )
}
