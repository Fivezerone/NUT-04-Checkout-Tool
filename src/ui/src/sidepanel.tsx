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
  savingLabel?: string
  reviewStateVerified: boolean
}

interface BasketItem {
  id: string
  name: string
  price: number
  grade: Grade | 'UNKNOWN' | null
  scoringStatus?: ScoringStatus
  flags: string[]
  swapCandidate?: SwapCandidate | null
}

function isVerifiedSwap(candidate?: SwapCandidate | null): candidate is SwapCandidate {
  return Boolean(
    candidate &&
      candidate.reviewStateVerified === true &&
      (candidate.grade === 'A' || candidate.grade === 'B') &&
      candidate.name,
  )
}

export function SidePanelApp() {
  const [loading, setLoading] = useState(false)
  const [retailer, setRetailer] = useState<string>('Supermarket')
  const [basketGrade, setBasketGrade] = useState<Grade | null>(null)
  const [items, setItems] = useState<BasketItem[]>([])
  const [focusedItemKey, setFocusedItemKey] = useState<string | null>(null)

  const readSessionBasket = useCallback(() => {
    if (typeof chrome === 'undefined' || !chrome.storage?.session) return
    chrome.storage.session.get(['current_basket', 'basket_grade'], (data) => {
      setBasketGrade((data?.basket_grade as Grade | null) || null)
      if (Array.isArray(data?.current_basket)) {
        setItems(data.current_basket as BasketItem[])
      }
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
        if (changes['current_basket'] && Array.isArray(changes['current_basket'].newValue)) {
          setItems(changes['current_basket'].newValue as BasketItem[])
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
                          Verified Alternative
                        </span>
                        <span className="text-[12px] font-semibold text-strong break-words">
                          {item.swapCandidate.name}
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
