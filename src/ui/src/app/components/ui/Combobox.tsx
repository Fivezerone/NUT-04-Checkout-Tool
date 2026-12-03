import { useState, useRef, useMemo, useEffect, useId } from 'preact/hooks'
import type { JSX } from 'preact'
import { Check, ChevronsUpDown, Search } from 'lucide-react'

export interface ComboboxOption {
  value: string
  label: string
  description?: string
}

export interface ComboboxProps {
  options: ComboboxOption[]
  value?: string
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  label?: string
  ariaLabel?: string
  className?: string
  disabled?: boolean
}

export function Combobox({
  options,
  value,
  onChange,
  placeholder = 'Select option...',
  searchPlaceholder = 'Search...',
  label,
  ariaLabel,
  className = '',
  disabled = false,
}: ComboboxProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const uid = useId()
  const triggerId = `${uid}-trigger`
  const labelId = `${uid}-label`
  const searchId = `${uid}-search`
  const listboxId = `${uid}-listbox`

  const selectedOption = options.find((o) => o.value === value)

  const filteredOptions = useMemo(() => {
    if (!search.trim()) return options
    const query = search.toLowerCase()
    return options.filter(
      (o) => o.label.toLowerCase().includes(query) || o.description?.toLowerCase().includes(query),
    )
  }, [options, search])

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
        setSearch('')
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
    if (disabled) return

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        setIsOpen(true)
        setActiveIndex(0)
      }
      return
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        setActiveIndex((prev) => (prev < filteredOptions.length - 1 ? prev + 1 : 0))
        break
      case 'ArrowUp':
        e.preventDefault()
        setActiveIndex((prev) => (prev > 0 ? prev - 1 : filteredOptions.length - 1))
        break
      case 'Enter':
        e.preventDefault()
        if (activeIndex >= 0 && activeIndex < filteredOptions.length) {
          onChange(filteredOptions[activeIndex].value)
          setIsOpen(false)
          setSearch('')
        }
        break
      case 'Escape':
        e.preventDefault()
        setIsOpen(false)
        setSearch('')
        break
    }
  }

  return (
    <div ref={containerRef} className={`relative flex flex-col gap-1 text-left ${className}`}>
      {label && (
        <label id={labelId} htmlFor={triggerId} className="text-[12px] font-medium text-strong">
          {label}
        </label>
      )}

      <button
        id={triggerId}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-controls={listboxId}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-labelledby={label ? labelId : undefined}
        aria-label={!label ? ariaLabel || placeholder : undefined}
        aria-activedescendant={isOpen && activeIndex >= 0 ? `${uid}-opt-${activeIndex}` : undefined}
        onKeyDown={handleKeyDown}
        onClick={() => {
          if (!disabled) {
            setIsOpen((prev) => !prev)
            if (!isOpen) {
              setTimeout(() => inputRef.current?.focus(), 50)
            }
          }
        }}
        className="w-full min-h-[40px] px-3 py-2 bg-surface text-foreground text-[12px] rounded-xl border border-border-control outline-none focus-visible:ring-2 focus-visible:ring-focus flex items-center justify-between gap-2 disabled:opacity-50 disabled:bg-surface-raised cursor-pointer transition-colors"
      >
        <span className={selectedOption ? 'text-strong font-medium' : 'text-muted-foreground'}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronsUpDown className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
      </button>

      {isOpen && (
        <div className="absolute top-[calc(100%+4px)] left-0 w-full z-50 bg-surface rounded-xl border border-border-control shadow-md py-1 max-h-60 flex flex-col overflow-hidden">
          <div className="px-2 pb-1.5 border-b border-border-control/20 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
            <label htmlFor={searchId} className="sr-only">
              {label ? `Search ${label}` : searchPlaceholder}
            </label>
            <input
              id={searchId}
              ref={inputRef}
              type="text"
              value={search}
              onKeyDown={handleKeyDown}
              onInput={(e) => {
                setSearch((e.target as HTMLInputElement).value)
                setActiveIndex(0)
              }}
              onChange={(e) => {
                setSearch((e.target as HTMLInputElement).value)
                setActiveIndex(0)
              }}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground outline-none py-1"
            />
          </div>

          <div id={listboxId} role="listbox" aria-label={label || ariaLabel || placeholder} className="overflow-y-auto max-h-48 py-1">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-2 text-[12px] text-muted-foreground text-center">No options found</div>
            ) : (
              filteredOptions.map((opt, idx) => {
                const isSelected = opt.value === value
                const isActive = idx === activeIndex
                return (
                  <div
                    id={`${uid}-opt-${idx}`}
                    key={opt.value}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(opt.value)
                      setIsOpen(false)
                      setSearch('')
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onChange(opt.value)
                        setIsOpen(false)
                        setSearch('')
                      }
                    }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className={`px-3 py-2 text-[12px] flex items-center justify-between cursor-pointer transition-colors ${
                      isActive ? 'bg-surface-raised text-strong' : 'text-foreground'
                    }`}
                  >
                    <div className="flex flex-col">
                      <span className={isSelected ? 'font-semibold text-strong' : ''}>{opt.label}</span>
                      {opt.description && (
                        <span className="text-[12px] text-muted-foreground">{opt.description}</span>
                      )}
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-brand shrink-0 ml-2" aria-hidden="true" />}
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}
