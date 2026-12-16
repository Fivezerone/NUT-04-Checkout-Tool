import { render } from 'preact'
import { useState, useEffect, useCallback } from 'preact/hooks'
import { ShoppingBag, AlertTriangle, ArrowRight, ShieldCheck, RefreshCw } from 'lucide-react'
import { GradeBadge } from './app/components/ui/GradeBadge'
import { EnvErrorScreen } from './app/components/EnvErrorScreen'
import { ThemeProvider } from './app/context/ThemeContext'
import type { Grade, ScoringStatus } from './app/lib/nutriscore'
import { validateEnvironment } from './env'
import './styles/sidepanel.css'

interface SwapCandidate {
  name: string
  grade: 'A' | 'B'
  priceMinor: number
  savingMinor: number
  packGrams: number
  until: number
}

interface BasketItem {
  id: string
  name: string
  price: number | null
  grade: Grade | 'UNKNOWN' | null
  scoringStatus?: ScoringStatus
  flags: string[]
  swapCandidate?: SwapCandidate | null
}

function isVerifiedSwap(candidate?: SwapCandidate | null): candidate is SwapCandidate {
  return Boolean(
    candidate &&
      candidate.until > Date.now() &&
      Number.isSafeInteger(candidate.priceMinor) && candidate.priceMinor > 0 &&
      Number.isSafeInteger(candidate.savingMinor) && candidate.savingMinor >= 0 &&
      Number.isFinite(candidate.packGrams) && candidate.packGrams > 0 &&
      (candidate.grade === 'A' || candidate.grade === 'B') &&
      candidate.name,
  )
}

function PairDevice() {
  const [message, setMessage] = useState('')
  async function submit(event: Event) {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    const payload = Object.fromEntries(new FormData(form))
    form.reset()
    const result = await chrome.runtime.sendMessage({ action: 'PAIR_DEVICE', payload }).catch(() => null)
    setMessage(result?.ok ? 'Linked for up to five minutes. Reconnect to refresh advice.' :
      'Could not verify this link. General product information is still available.')
  }
  return <details className="rounded-xl border border-border-subtle p-3">
    <summary>Link care plan</summary>
    <form className="flex flex-col gap-2" autoComplete="off" onSubmit={submit}>
      <label>Store <select name="store">
        <option value="naivas">Naivas</option><option value="carrefour">Carrefour</option>
        <option value="quickmart">Quickmart</option>
      </select></label>
      <label>Single-use code <input name="code" type="password" required /></label>
      <label>Care receipt <input name="care" type="password" required /></label>
      <label>Optional shopping receipt <input name="upload" type="password" /></label>
      <p>Leave the shopping receipt blank to keep this basket on your device.</p>
      <button type="submit">Verify link</button>
      <button type="button" onClick={async () => {
        const result = await chrome.runtime.sendMessage({ action: 'UNPAIR_DEVICE' })
        setMessage(result?.ok ? 'Disconnected on this device.' : 'Could not disconnect.')
      }}>Disconnect device</button>
      <p role="status">{message}</p>
    </form>
  </details>
}

export function SidePanelApp() {
  const [loading, setLoading] = useState(false)
  const [retailer, setRetailer] = useState<string>('Supermarket')
  const [basketGrade, setBasketGrade] = useState<Grade | null>(null)
  const [items, setItems] = useState<BasketItem[]>([])
  const [focusedItemKey, setFocusedItemKey] = useState<string | null>(null)

  useEffect(() => {
    const deadlines = items.flatMap((item) => item.swapCandidate ? [item.swapCandidate.until] : [])
    if (!deadlines.length) return
    const timer = setTimeout(() => setItems((rows) => rows.map((row) =>
      isVerifiedSwap(row.swapCandidate) ? row : { ...row, swapCandidate: null }
    )), Math.max(0, Math.min(...deadlines) - Date.now()))
    return () => clearTimeout(timer)
  }, [items])

  const readSessionBasket = useCallback(() => {
    if (typeof chrome === 'undefined' || !chrome.storage?.session) return
    chrome.storage.session.get(['current_basket', 'basket_grade'], (data) => {
      setBasketGrade((data?.basket_grade as Grade | null) || null)
      setItems(Array.isArray(data?.current_basket) ? data.current_basket as BasketItem[] : [])
    })
  }, [])

  const handleRefresh = useCallback(() => {
    setLoading(true)
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      try {
        chrome.runtime.sendMessage({ action: 'SYNC_CART_NOW' }, () => {
          readSessionBasket()
          setLoading(false)
        })
      } catch {
        readSessionBasket()
        setLoading(false)
      }
    } else {
      readSessionBasket()
      setLoading(false)
    }
  }, [readSessionBasket])

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const url = tabs[0]?.url || ''
        if (url.includes('carrefour')) {
          setRetailer('Carrefour Kenya')
        } else if (url.includes('naivas')) {
          setRetailer('Naivas Supermarket')
        } else if (url.includes('quickmart')) {
          setRetailer('Quickmart')
        } else {
          setRetailer('Active Supermarket')
        }
      })
    }

    readSessionBasket()

    const storageListener = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (area === 'session') {
        if (changes['basket_grade']) {
          setBasketGrade((changes['basket_grade'].newValue as Grade | null) || null)
        }
        if (changes['current_basket']) {
          const rows = changes['current_basket'].newValue
          setItems(Array.isArray(rows) ? rows as BasketItem[] : [])
        }
      }
    }

    const msgListener = (msg: { action?: string; payload?: { productId?: string; productName?: string } }) => {
      if (msg.action === 'FOCUS_SWAP_CANDIDATES') {
        const targetKey = msg.payload?.productId || msg.payload?.productName || null
        setFocusedItemKey(targetKey)
        readSessionBasket()
      }
    }

    if (typeof chrome !== 'undefined') {
      chrome.storage?.onChanged?.addListener(storageListener)
      chrome.runtime?.onMessage?.addListener(msgListener)
    }

    return () => {
      if (typeof chrome !== 'undefined') {
        chrome.storage?.onChanged?.removeListener(storageListener)
        chrome.runtime?.onMessage?.removeListener(msgListener)
      }
    }
  }, [readSessionBasket])

  return (
    <div className="@container min-h-screen bg-canvas text-foreground p-4 flex flex-col gap-4 font-sans text-xs">
      <div className="h-[3px] -mx-4 -mt-4 bg-gradient-to-r from-brand via-status-info to-brand-hover" />

      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
        <div>
          <h1 className="text-[12px] font-semibold text-strong tracking-wide block">
            NutriScore Assistant
          </h1>
          <span className="text-[12px] text-muted-foreground">{retailer}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-2.5 min-h-[32px] rounded-lg border border-border-control text-strong hover:bg-surface-raised text-[12px] transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
            aria-label="Refresh basket analysis"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col gap-4">
      <PairDevice />
      <section className="bg-surface rounded-2xl border border-border-subtle p-4 shadow-xs">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
              Live Basket Quality
            </h2>
            <p className="text-[14px] font-bold text-strong mt-0.5">
              {basketGrade ? `Grade ${basketGrade} Overall` : 'No basket grade yet'}
            </p>
          </div>
          <GradeBadge grade={basketGrade} size="lg" />
        </div>
      </section>

      <section className="flex-1 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-[12px] font-semibold text-strong">
            Items in Basket ({items.length})
          </h3>
          <span className="text-[12px] text-muted-foreground">Auto-scanned</span>
        </div>

        {items.length === 0 ? (
          <div className="bg-surface rounded-xl border border-dashed border-border-control p-6 text-center flex flex-col items-center justify-center gap-2">
            <ShoppingBag className="w-8 h-8 text-muted-foreground" aria-hidden="true" />
            <p className="text-[12px] font-medium text-strong">No basket items detected</p>
            <p className="text-[12px] text-muted-foreground max-w-[240px]">
              Add products to your cart on {retailer} to inspect nutrition flags and verified swap recommendations.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {items.map((item) => {
              const isFocused =
                focusedItemKey && (item.id === focusedItemKey || item.name === focusedItemKey)
              return (
                <li
                  key={item.id}
                  className={`bg-surface rounded-xl border p-3 flex flex-col gap-2 ${
                    isFocused ? 'border-brand ring-2 ring-focus' : 'border-border-subtle'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[12px] font-medium text-strong leading-snug break-words">
                      {item.name}
                    </span>
                    <GradeBadge
                      grade={item.grade}
                      scoringStatus={item.scoringStatus}
                      size="sm"
                      className="shrink-0"
                    />
                  </div>

                  {item.flags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {item.flags.map((flag, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[12px] bg-status-warning-subtle text-status-warning border border-status-warning/30"
                        >
                          <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                          <span>{flag}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {isVerifiedSwap(item.swapCandidate) && (
                    <div className="mt-1 bg-surface-raised rounded-lg p-2.5 border border-border-subtle flex items-center justify-between gap-2">
                      <div className="flex flex-col min-w-0">
                        <span className="text-[12px] text-muted-foreground font-medium">
                          Compare per pack and per 100 g
                        </span>
                        <span className="text-[12px] font-semibold text-strong break-words">
                          {item.swapCandidate.name}
                        </span>
                        <span className="text-xs">
                          KES {(item.swapCandidate.priceMinor / 100).toFixed(2)} for {item.swapCandidate.packGrams} g
                          {' · '}KES {(item.swapCandidate.priceMinor / item.swapCandidate.packGrams).toFixed(2)} per 100 g
                          {' · '}Save KES {(item.swapCandidate.savingMinor / 100).toFixed(2)} per pack
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[12px] font-bold text-status-success shrink-0">
                        <span>Grade {item.swapCandidate.grade}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
      </main>

      <footer className="mt-auto pt-3 border-t border-border-subtle flex items-center justify-between text-muted-foreground text-[12px]">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-status-success" aria-hidden="true" />
          <span>Local token analysis</span>
        </div>
        <span>Fail-closed safety</span>
      </footer>
    </div>
  )
}

const container = document.getElementById('root')
if (container) {
  const envError = validateEnvironment()
  render(
    <ThemeProvider>
      {envError ? (
        <EnvErrorScreen message={envError} surfaceName="NutriScore Side Panel" />
      ) : (
        <SidePanelApp />
      )}
    </ThemeProvider>,
    container,
  )
}
