import type { JSX } from 'preact'
import { useContext } from 'preact/hooks'
import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { ThemeContext } from '../../context/ThemeContext'

const Toaster = ({ ...props }: ToasterProps) => {
  const themeCtx = useContext(ThemeContext)
  let theme: 'light' | 'dark' = themeCtx?.resolvedMode ?? 'light'
  if (!themeCtx && typeof document !== 'undefined') {
    theme = document.documentElement.getAttribute('data-mode') === 'dark' ? 'dark' : 'light'
  }

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
        } as JSX.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
