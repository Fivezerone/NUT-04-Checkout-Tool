import type { ReactNode } from 'preact/compat'
import { useEffect, useRef } from 'preact/hooks'
import { Info, AlertCircle, AlertTriangle, ShieldAlert, X } from 'lucide-react'

export type AlertTier = 0 | 1 | 2 | 3

export interface BannerProps {
  tier?: AlertTier
  title?: string
  message: ReactNode
  blocking?: boolean
  action?: {
    label: string
    onClick: () => void
  }
  onDismiss?: () => void
  className?: string
}

export function Banner({
  tier = 0,
  title,
  message,
  blocking = false,
  action,
  onDismiss,
  className = '',
}: BannerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const actionBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (tier === 3 && blocking) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal()
        queueMicrotask(() => actionBtnRef.current?.focus())
      }
    } else if (dialog.open && typeof dialog.close === 'function') {
      dialog.close()
    }
  }, [tier, blocking])

  const config = {
    0: {
      icon: Info,
      wrapperClass: 'bg-status-info-subtle border-status-info/20 text-foreground',
      iconClass: 'text-status-info',
      role: 'status' as const,
    },
    1: {
      icon: AlertCircle,
      wrapperClass: 'bg-surface-raised border-border-control text-foreground',
      iconClass: 'text-strong',
      role: 'status' as const,
    },
    2: {
      icon: AlertTriangle,
      wrapperClass: 'bg-status-warning-subtle border-status-warning/30 text-foreground',
      iconClass: 'text-status-warning',
      role: 'status' as const,
    },
    3: {
      icon: ShieldAlert,
      wrapperClass: 'bg-status-critical-subtle border-status-critical/40 text-foreground',
      iconClass: 'text-status-critical',
      role: 'alert' as const,
    },
  }[tier]

  const Icon = config.icon

  if (tier === 3 && blocking) {
    return (
      <dialog
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="tier3-banner-title"
        aria-describedby="tier3-banner-desc"
        onCancel={(e) => {
          if (!onDismiss) e.preventDefault()
          else onDismiss()
        }}
        className={`fixed inset-0 m-auto max-w-lg w-full rounded-2xl border p-5 shadow-2xl ${config.wrapperClass} ${className}`}
      >
        <div className="flex items-start gap-3">
          <Icon className={`w-6 h-6 shrink-0 mt-0.5 ${config.iconClass}`} aria-hidden="true" />
          <div className="flex-1 min-w-0 space-y-2">
            <h2 id="tier3-banner-title" className="text-sm font-bold text-strong">
              {title || 'Action Required'}
            </h2>
            <p id="tier3-banner-desc" className="text-xs text-foreground leading-relaxed">
              {message}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              {onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  className="px-3 py-1.5 min-h-[32px] text-xs font-semibold rounded-xl border border-border-control text-strong hover:bg-surface cursor-pointer"
                >
                  Dismiss
                </button>
              )}
              {action && (
                <button
                  ref={actionBtnRef}
                  type="button"
                  onClick={action.onClick}
                  className="px-3 py-1.5 min-h-[32px] text-xs font-bold rounded-xl bg-critical text-on-critical hover:bg-critical-hover cursor-pointer"
                >
                  {action.label}
                </button>
              )}
            </div>
          </div>
        </div>
      </dialog>
    )
  }

  return (
    <div
      role={config.role}
      className={`rounded-xl border p-3 flex items-start gap-3 text-left transition-colors ${config.wrapperClass} ${className}`}
    >
      <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${config.iconClass}`} aria-hidden="true" />
      <div className="flex-1 min-w-0 flex flex-col gap-0.5">
        {title && <span className="text-[12px] font-semibold text-strong">{title}</span>}
        <div className="text-[12px] text-foreground leading-relaxed">{message}</div>
        {action && (
          <div className="mt-2">
            <button
              type="button"
              onClick={action.onClick}
              className="text-[12px] font-semibold underline underline-offset-2 hover:opacity-80 transition-opacity cursor-pointer text-strong"
            >
              {action.label}
            </button>
          </div>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss alert"
          className="text-muted-foreground hover:text-foreground min-w-[28px] min-h-[28px] inline-flex items-center justify-center p-1 rounded-lg hover:bg-surface transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
