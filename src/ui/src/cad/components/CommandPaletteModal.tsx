import * as React from 'preact/compat';
import { useEffect, useRef } from 'preact/hooks';
import { Search, X } from 'lucide-react'
import { TAB_LABELS } from './AppShell'

interface CommandPaletteModalProps {
  isOpen: boolean
  onClose: () => void
  currentTab: string
  onSelectTab: (tabId: string) => void
  searchQuery: string
  onSearchChange: (q: string) => void
  filteredItems: string[]
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  currentTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
  filteredItems,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal()
      }
      setTimeout(() => inputRef.current?.focus(), 50)
    } else {
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [isOpen])

  if (!isOpen) return null

  return (
    <dialog
      ref={dialogRef}
      aria-label="Command Palette"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start justify-center pt-20 p-4 border-0 w-full h-full m-0 max-w-none max-h-none bg-transparent"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close command palette backdrop"
        onClick={onClose}
        className="fixed inset-0 w-full h-full border-0 bg-transparent p-0 m-0 cursor-default"
      />
      <div className="relative z-10 w-full max-w-lg bg-surface rounded-2xl border border-border-control shadow-xl overflow-hidden flex flex-col">
        <div className="p-3 border-b border-border-control/20 flex items-center gap-2">
          <Search size={16} className="text-muted-foreground shrink-0" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Jump to clinical view or command"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.currentTarget.value)}
            placeholder="Jump to clinical view or command..."
            className="w-full bg-transparent text-[14px] text-strong placeholder:text-muted-foreground outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-muted-foreground hover:text-strong"
            aria-label="Close command palette"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-2 max-h-64 overflow-y-auto flex flex-col gap-1">
          <span className="px-2 py-1 text-[12px] font-bold uppercase tracking-wider text-muted-foreground">
            Available Views
          </span>
          {filteredItems.length === 0 ? (
            <div className="p-4 text-center text-muted-foreground text-[12px]">No matching views</div>
          ) : (
            filteredItems.map((tabId) => (
              <button
                key={tabId}
                type="button"
                onClick={() => {
                  onSelectTab(tabId)
                  onClose()
                }}
                className={`flex items-center justify-between p-2.5 rounded-xl text-[12px] font-medium transition-colors cursor-pointer ${
                  currentTab === tabId
                    ? 'bg-surface-raised font-bold text-strong'
                    : 'text-foreground hover:bg-surface-raised/60'
                }`}
              >
                <span>{TAB_LABELS[tabId] || tabId}</span>
                <span className="text-[12px] font-mono text-muted-foreground">Jump →</span>
              </button>
            ))
          )}
        </div>
      </div>
    </dialog>
  )
}
