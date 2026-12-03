import { Fragment, type ComponentChildren } from 'preact'
import { useId, useMemo, useState } from 'preact/hooks'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Search,
} from 'lucide-react'
import { Skeleton } from './Skeleton'
import { EmptyState } from './EmptyState'
import { RecordList, type RecordItem } from './RecordList'

export type ColumnKind =
  | 'id'
  | 'hash'
  | 'name'
  | 'email'
  | 'status'
  | 'number'
  | 'datetime'
  | 'enum'
  | 'text'
  | 'actions'

export interface DataTableColumn<T> {
  id: string
  header: string
  accessor: (row: T) => any
  cell?: (value: any, row: T) => ComponentChildren
  priority?: 1 | 2 | 3 // 1: high (always), 2: mid, 3: low (expands in details <960px)
  sortable?: boolean
  kind?: ColumnKind
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[]
  data: T[]
  keyExtractor: (row: T) => string
  isLoading?: boolean
  emptyTitle?: string
  emptyDescription?: string
  searchable?: boolean
  searchPlaceholder?: string
  searchFilter?: (row: T, query: string) => boolean
  className?: string
  caption?: string
  rowLabel?: (row: T) => string
  pageSize?: number
}

const COLUMN_HEADER_CLASSES: Record<ColumnKind, string> = {
  id: 'text-left min-w-[8rem]',
  hash: 'text-left min-w-[10rem]',
  email: 'text-left min-w-[10rem]',
  name: 'text-left min-w-[9rem]',
  text: 'text-left min-w-[10rem]',
  status: 'text-left whitespace-nowrap',
  enum: 'text-left whitespace-nowrap',
  datetime: 'text-left whitespace-nowrap',
  number: 'text-right w-[1%] whitespace-nowrap',
  actions: 'text-right w-[1%] whitespace-nowrap',
}

const COLUMN_CELL_CLASSES: Record<ColumnKind, string> = {
  id: 'font-mono [overflow-wrap:anywhere] break-all min-w-[8rem] max-w-[18rem]',
  hash: 'font-mono [overflow-wrap:anywhere] break-all min-w-[10rem] max-w-[18rem]',
  email: '[overflow-wrap:anywhere] break-words min-w-[10rem] max-w-[18rem]',
  name: 'font-medium text-strong break-words min-w-[9rem]',
  text: 'break-words min-w-[10rem]',
  status: 'whitespace-nowrap',
  enum: 'whitespace-nowrap',
  datetime: 'tabular-nums whitespace-nowrap',
  number: 'tabular-nums text-right w-[1%] whitespace-nowrap',
  actions: 'text-right w-[1%] whitespace-nowrap',
}

function renderCellValue<T>(col: DataTableColumn<T>, row: T): ComponentChildren {
  const val = col.accessor(row)
  if (col.cell) return col.cell(val, row)
  if (val === null || val === undefined || val === '') return '—'
  return String(val)
}

export function DataTable<T>({
  columns,
  data,
  keyExtractor,
  isLoading = false,
  emptyTitle = 'No records found',
  emptyDescription = 'There are no items matching this criteria.',
  searchable = false,
  searchPlaceholder = 'Search records...',
  searchFilter,
  className = '',
  caption,
  rowLabel,
  pageSize,
}: DataTableProps<T>) {
  const searchInputId = useId()
  const [search, setSearch] = useState('')
  const [sortCol, setSortCol] = useState<string | null>(null)
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(0)

  // Priority-3 columns collapsed in container range (640-959px)
  const p3Columns = useMemo(() => columns.filter((c) => c.priority === 3), [columns])

  const toggleRow = (id: string) => {
    setExpandedRows((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSort = (colId: string) => {
    setPage(0)
    if (sortCol === colId) {
      if (sortDir === 'asc') setSortDir('desc')
      else {
        setSortCol(null)
        setSortDir('asc')
      }
    } else {
      setSortCol(colId)
      setSortDir('asc')
    }
  }

  const handleSearchChange = (value: string) => {
    setSearch(value)
    setPage(0)
  }

  // Filtered data
  const filteredData = useMemo(() => {
    const trimmed = search.trim()
    if (!trimmed) return data
    const q = trimmed.toLowerCase()
    if (searchFilter) {
      return data.filter((row) => searchFilter(row, q))
    }
    return data.filter((row) =>
      columns.some((col) => {
        const val = col.accessor(row)
        return val != null && String(val).toLowerCase().includes(q)
      }),
    )
  }, [data, search, searchFilter, columns])

  // Sorted data
  const sortedData = useMemo(() => {
    if (!sortCol) return filteredData
    const col = columns.find((c) => c.id === sortCol)
    if (!col) return filteredData

    return [...filteredData].sort((a, b) => {
      const valA = col.accessor(a)
      const valB = col.accessor(b)
      if (valA == null) return 1
      if (valB == null) return -1
      if (typeof valA === 'number' && typeof valB === 'number') {
        return sortDir === 'asc' ? valA - valB : valB - valA
      }
      const strA = String(valA)
      const strB = String(valB)
      if (strA < strB) return sortDir === 'asc' ? -1 : 1
      if (strA > strB) return sortDir === 'asc' ? 1 : -1
      return 0
    })
  }, [filteredData, sortCol, sortDir, columns])

  const hasPagination = Boolean(pageSize && pageSize > 0 && sortedData.length > pageSize)
  const effectivePageSize = pageSize && pageSize > 0 ? pageSize : sortedData.length || 1
  const totalPages = Math.max(1, Math.ceil(sortedData.length / effectivePageSize))
  const safePage = Math.min(page, totalPages - 1)
  const startIdx = safePage * effectivePageSize
  const endIdx = Math.min(startIdx + effectivePageSize, sortedData.length)
  const visibleData = hasPagination ? sortedData.slice(startIdx, endIdx) : sortedData

  // Map rows into RecordList items for <640px containers
  const recordItems = useMemo<RecordItem[]>(() => {
    const titleCol =
      columns.find((c) => c.id !== 'actions' && c.kind !== 'actions' && c.priority === 1) ??
      columns.find((c) => c.id !== 'actions' && c.kind !== 'actions') ??
      columns[0]
    const badgeCol = columns.find(
      (c) => c !== titleCol && (c.kind === 'status' || c.kind === 'enum'),
    )
    const actionsCol = columns.find((c) => c.kind === 'actions' || c.id === 'actions')

    return visibleData.map((row) => {
      const rowKey = keyExtractor(row)
      const title = rowLabel
        ? rowLabel(row)
        : titleCol
          ? renderCellValue(titleCol, row)
          : rowKey
      const subtitle =
        rowLabel && titleCol ? renderCellValue(titleCol, row) : undefined

      return {
        id: rowKey,
        title,
        subtitle,
        badge: badgeCol ? renderCellValue(badgeCol, row) : undefined,
        actions: actionsCol ? renderCellValue(actionsCol, row) : undefined,
        fields: columns
          .filter(
            (c) =>
              c !== actionsCol &&
              c !== badgeCol &&
              (rowLabel || c !== titleCol),
          )
          .map((c) => ({
            label: c.header,
            value: renderCellValue(c, row),
          })),
      }
    })
  }, [visibleData, columns, keyExtractor, rowLabel])

  return (
    <div className={`@container flex flex-col gap-3 w-full text-left ${className}`}>
      {/* Top Search Bar */}
      {searchable && (
        <div className="flex items-center gap-2 max-w-sm px-3 py-2 bg-surface rounded-xl border border-border-control focus-within:ring-2 focus-within:ring-focus">
          <label htmlFor={searchInputId} className="sr-only">
            {searchPlaceholder}
          </label>
          <Search aria-hidden="true" className="w-4 h-4 text-muted-foreground shrink-0" />
          <input
            id={searchInputId}
            type="search"
            value={search}
            onInput={(e) => handleSearchChange((e.target as HTMLInputElement).value)}
            onChange={(e) => handleSearchChange((e.target as HTMLInputElement).value)}
            placeholder={searchPlaceholder}
            className="w-full bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground outline-none"
          />
        </div>
      )}

      {/* Loading Skeletons */}
      {isLoading ? (
        <div className="flex flex-col gap-2 p-4 bg-surface rounded-2xl border border-border-subtle">
          <Skeleton height={32} className="w-full mb-2" />
          <Skeleton height={24} className="w-full" />
          <Skeleton height={24} className="w-full" />
          <Skeleton height={24} className="w-full" />
        </div>
      ) : sortedData.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} />
      ) : (
        <>
          {/* Card View on narrow containers (< 640px) */}
          <div className="@[640px]:hidden">
            <RecordList items={recordItems} emptyMessage={emptyTitle} />
          </div>

          {/* Table View on >= 640px containers */}
          <div
            role="region"
            aria-label={caption || 'Data table'}
            className="hidden @[640px]:block w-full overflow-x-auto rounded-2xl border border-border-subtle bg-surface shadow-xs"
          >
            <table className="w-full text-[12px] border-collapse">
              {caption && <caption className="sr-only">{caption}</caption>}
              <thead>
                <tr className="border-b border-border-subtle bg-surface-raised">
                  {/* Expand button column for collapsed p3 rows on 640-959px */}
                  {p3Columns.length > 0 && (
                    <th scope="col" className="w-8 p-3 text-center @[960px]:hidden">
                      <span className="sr-only">Expand details</span>
                    </th>
                  )}
                  {columns.map((col) => {
                    const isSorted = sortCol === col.id
                    const ariaSort = isSorted
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : undefined
                    const isP3 = col.priority === 3
                    const kind: ColumnKind = col.kind ?? 'text'

                    return (
                      <th
                        key={col.id}
                        scope="col"
                        aria-sort={ariaSort}
                        className={`p-3 font-semibold text-strong select-none ${COLUMN_HEADER_CLASSES[kind]} ${
                          isP3 ? 'hidden @[960px]:table-cell' : ''
                        }`}
                      >
                        {col.sortable ? (
                          <button
                            type="button"
                            onClick={() => handleSort(col.id)}
                            className="inline-flex items-center gap-1.5 hover:text-strong cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus rounded-md px-1 py-0.5"
                          >
                            <span>{col.header}</span>
                            {isSorted ? (
                              sortDir === 'asc' ? (
                                <ArrowUp
                                  aria-hidden="true"
                                  className="w-3.5 h-3.5 text-brand shrink-0"
                                />
                              ) : (
                                <ArrowDown
                                  aria-hidden="true"
                                  className="w-3.5 h-3.5 text-brand shrink-0"
                                />
                              )
                            ) : (
                              <ArrowUpDown
                                aria-hidden="true"
                                className="w-3.5 h-3.5 opacity-60 shrink-0"
                              />
                            )}
                          </button>
                        ) : (
                          <span>{col.header}</span>
                        )}
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {visibleData.map((row) => {
                  const rowKey = keyExtractor(row)
                  const isExpanded = expandedRows.has(rowKey)
                  const expandLabel = rowLabel ? rowLabel(row) : rowKey

                  return (
                    <Fragment key={rowKey}>
                      <tr className="hover:bg-surface-raised transition-colors">
                        {p3Columns.length > 0 && (
                          <td className="w-8 p-3 text-center @[960px]:hidden">
                            <button
                              type="button"
                              onClick={() => toggleRow(rowKey)}
                              aria-expanded={isExpanded}
                              aria-label={`Toggle row details for ${expandLabel}`}
                              className="p-1 rounded-md text-muted-foreground hover:text-strong hover:bg-surface-raised transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
                            >
                              {isExpanded ? (
                                <ChevronDown aria-hidden="true" className="w-4 h-4" />
                              ) : (
                                <ChevronRight aria-hidden="true" className="w-4 h-4" />
                              )}
                            </button>
                          </td>
                        )}
                        {columns.map((col) => {
                          const rendered = renderCellValue(col, row)
                          const isP3 = col.priority === 3
                          const kind: ColumnKind = col.kind ?? 'text'

                          return (
                            <td
                              key={col.id}
                              className={`p-3 align-top leading-relaxed text-foreground ${COLUMN_CELL_CLASSES[kind]} ${
                                isP3 ? 'hidden @[960px]:table-cell' : ''
                              }`}
                            >
                              {rendered}
                            </td>
                          )
                        })}
                      </tr>

                      {/* Expandable row details for Priority-3 columns (640-959px) */}
                      {p3Columns.length > 0 && isExpanded && (
                        <tr className="bg-surface-raised @[960px]:hidden">
                          <td colSpan={columns.length + 1} className="p-3 pl-11">
                            <div className="flex flex-col gap-2 py-1">
                              {p3Columns.map((col) => (
                                <div key={col.id} className="flex items-start gap-2 text-[12px]">
                                  <span className="font-semibold text-muted-foreground min-w-[120px]">
                                    {col.header}:
                                  </span>
                                  <div className="text-foreground break-words">
                                    {renderCellValue(col, row)}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>

          {hasPagination && (
            <nav
              aria-label={caption ? `${caption} pagination` : 'Table pagination'}
              className="flex flex-wrap items-center justify-between gap-3 px-1 text-[12px] text-muted-foreground"
            >
              <span aria-live="polite">
                Showing {startIdx + 1}–{endIdx} of {sortedData.length}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={safePage === 0}
                  aria-label="Previous page"
                  className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-lg border border-border-control bg-surface text-strong font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <ChevronLeft aria-hidden="true" className="w-3.5 h-3.5" />
                  <span>Previous</span>
                </button>
                <span className="tabular-nums text-strong font-medium">
                  Page {safePage + 1} of {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={safePage >= totalPages - 1}
                  aria-label="Next page"
                  className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-lg border border-border-control bg-surface text-strong font-medium disabled:opacity-50 disabled:cursor-not-allowed hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <span>Next</span>
                  <ChevronRight aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              </div>
            </nav>
          )}
        </>
      )}
    </div>
  )
}
