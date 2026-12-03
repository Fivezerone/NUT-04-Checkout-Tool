import type { ComponentChildren } from 'preact'

export interface RecordField {
  label: string
  value: ComponentChildren
}

export interface RecordItem {
  id: string
  title: ComponentChildren
  subtitle?: ComponentChildren
  badge?: ComponentChildren
  fields?: RecordField[]
  actions?: ComponentChildren
}

export interface RecordListProps {
  items: RecordItem[]
  emptyMessage?: string
  className?: string
}

export function RecordList({
  items,
  emptyMessage = 'No records found',
  className = '',
}: RecordListProps) {
  if (items.length === 0) {
    return (
      <div className="p-6 text-center text-muted-foreground text-[12px]">{emptyMessage}</div>
    )
  }

  return (
    <div className={`flex flex-col gap-3 w-full ${className}`}>
      {items.map((item) => (
        <article
          key={item.id}
          className="bg-surface rounded-2xl border border-border-subtle p-4 flex flex-col gap-3 shadow-xs"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5 min-w-0">
              <div className="text-[14px] font-semibold text-strong leading-tight break-words">
                {item.title}
              </div>
              {item.subtitle && (
                <div className="text-[12px] text-muted-foreground break-words">
                  {item.subtitle}
                </div>
              )}
            </div>
            {item.badge && <div className="shrink-0">{item.badge}</div>}
          </div>

          {item.fields && item.fields.length > 0 && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-border-subtle text-[12px] m-0">
              {item.fields.map((f, idx) => (
                <div key={`${f.label}-${idx}`} className="flex flex-col gap-0.5 min-w-0">
                  <dt className="text-muted-foreground font-semibold uppercase text-[12px] tracking-wider">
                    {f.label}
                  </dt>
                  <dd className="text-foreground break-words m-0">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {item.actions && (
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border-subtle">
              {item.actions}
            </div>
          )}
        </article>
      ))}
    </div>
  )
}
