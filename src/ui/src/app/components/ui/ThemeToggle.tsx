import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from '../../context/ThemeContext'
import type { ThemePreference } from '../../../styles/tokens'

export interface ThemeToggleProps {
  compact?: boolean
}

const MODE_OPTIONS: Array<{
  value: ThemePreference
  label: string
  icon: typeof Sun
}> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

export function ThemeToggle({ compact = false }: ThemeToggleProps) {
  const { themePreference, setThemePreference } = useTheme()

  return (
    <div
      role="group"
      aria-label="Color theme"
      className={`inline-flex flex-wrap items-center rounded-xl border border-border-control bg-surface shadow-xs w-fit ${
        compact ? 'p-0.5' : 'p-1 gap-1'
      }`}
    >
      {MODE_OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = themePreference === value
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            onClick={() => setThemePreference(value)}
            className={`inline-flex items-center gap-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus ${
              compact ? 'px-2.5 min-h-[28px]' : 'px-3 min-h-[32px]'
            } ${
              active
                ? 'bg-brand text-on-brand'
                : 'text-muted-foreground hover:text-strong hover:bg-surface-muted'
            }`}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            {!compact && <span>{label}</span>}
            {compact && <span className="sr-only">{label}</span>}
          </button>
        )
      })}
    </div>
  )
}
