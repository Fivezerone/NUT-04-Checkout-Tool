import { AlertTriangle } from 'lucide-react'

export function EnvErrorScreen({
  message,
  surfaceName = 'NutriScore',
}: {
  message: string
  surfaceName?: string
}) {
  return (
    <main
      role="alert"
      className="min-h-screen bg-canvas text-foreground flex items-center justify-center p-6 font-sans"
    >
      <div className="max-w-md w-full rounded-2xl border border-status-critical bg-surface p-6 shadow-sm space-y-3">
        <div className="flex items-center gap-2 text-status-critical">
          <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
          <h1 className="text-base font-bold text-strong">{surfaceName} Configuration Error</h1>
        </div>
        <p className="text-sm text-foreground leading-relaxed">{message}</p>
        <p className="text-xs text-muted-foreground">
          Contact your clinic administrator or rebuild with valid environment configuration.
        </p>
      </div>
    </main>
  )
}
