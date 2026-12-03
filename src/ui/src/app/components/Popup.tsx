import { useState, useEffect } from 'preact/hooks'
import { BarChart3, LogIn, ShoppingBasket, Pause, Play, Clock, PanelRightOpen } from 'lucide-react'
import { ChromeExtensionStorage } from '../../services/storage'
import { GradeBadge } from './ui/GradeBadge'
import { ConditionChip } from './ui/ConditionChip'
import type { Grade } from '../lib/nutriscore'

interface PopupProps {
  siteActive: boolean
  siteName: string
  retailerCode?: string
  scoredCount: number
  totalCount?: number
  basketGrade?: Grade | null
  userData: Partial<ChromeExtensionStorage> | null
  onOpenDashboard: () => void
  hasActiveSession: boolean
  isIncomplete: boolean
  onboardingCompleted: boolean
  onOpenAuth: () => void
}

export function Popup({
  siteActive,
  siteName,
  retailerCode,
  scoredCount,
  totalCount = 0,
  basketGrade = null,
  userData,
  onOpenDashboard,
  hasActiveSession,
  isIncomplete,
  onOpenAuth,
}: PopupProps) {
  const [isPaused, setIsPaused] = useState(false)
  const [pauseMenuOpen, setPauseMenuOpen] = useState(false)

  // Normalized retailer pause key matching content.js (`paused_${retailerCode.toLowerCase()}`)
  const pauseScopeKey = (retailerCode || siteName || '').trim().toLowerCase()

  useEffect(() => {
    if (!pauseScopeKey || typeof chrome === 'undefined' || !chrome.storage?.local) return
    const key = `paused_${pauseScopeKey}`
    chrome.storage.local.get([key, 'paused_all'], (data) => {
      const val = data?.[key]
      const activePause =
        data?.paused_all === true ||
        val === true ||
        (typeof val === 'number' && val > Date.now())
      setIsPaused(activePause)
      if (!activePause && typeof val === 'number' && val <= Date.now()) {
        chrome.storage.local.remove([key]).catch(() => {})
      }
    })
  }, [pauseScopeKey])

  const displayName = userData?.user_account?.fullName?.split(' ')[0] ?? null

  const selectedTags = userData?.user_preferences?.selectedTags
  const activeFocusTag =
    (Array.isArray(selectedTags) && typeof selectedTags[0] === 'string' && selectedTags[0]) ||
    userData?.user_account?.condition ||
    'general'

  const handlePause = (durationMinutes: number) => {
    setIsPaused(true)
    setPauseMenuOpen(false)
    if (pauseScopeKey && typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({
        [`paused_${pauseScopeKey}`]: Date.now() + durationMinutes * 60 * 1000,
      })
    }
  }

  const handleResume = () => {
    setIsPaused(false)
    setPauseMenuOpen(false)
    if (pauseScopeKey && typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ [`paused_${pauseScopeKey}`]: false, paused_all: false })
    }
  }

  const handleOpenSidePanel = () => {
    const sidePanelApi = (
      chrome as unknown as {
        sidePanel?: { open: (opts: { tabId?: number; windowId?: number }) => Promise<void> | void }
      }
    )?.sidePanel
    if (typeof chrome !== 'undefined' && sidePanelApi?.open) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tabId = tabs?.[0]?.id
        const windowId = tabs?.[0]?.windowId
        if (tabId) {
          Promise.resolve(sidePanelApi.open({ tabId })).catch(() => {
            if (windowId) Promise.resolve(sidePanelApi.open({ windowId })).catch(() => {})
          })
        } else if (windowId) {
          Promise.resolve(sidePanelApi.open({ windowId })).catch(() => {})
        }
      })
    }
  }

  return (
    <main
      className="flex min-h-[460px] w-[360px] flex-col bg-surface text-foreground font-sans text-xs select-none"
      data-surface="shopper"
    >
      {/* 3px Brand gradient hairline */}
      <div className="h-[3px] w-full bg-gradient-to-r from-brand via-status-info to-brand-hover shrink-0" />

      <div className="flex flex-1 flex-col justify-between p-4 gap-4">
        <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand text-on-brand shadow-xs font-black text-[16px]"
              aria-hidden="true"
            >
              N
            </div>
            <div className="min-w-0">
              <h1 className="font-extrabold text-[14px] leading-tight text-strong">
                NutriScore
              </h1>
              {displayName ? (
                <p className="text-[12px] font-medium text-muted-foreground">Hi, {displayName}</p>
              ) : (
                <p className="text-[12px] text-muted-foreground">Shopping Care Monitor</p>
              )}
            </div>
          </div>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              title="Open Side Panel"
              aria-label="Open Side Panel"
              onClick={handleOpenSidePanel}
              className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-border-control text-strong hover:bg-surface-raised transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <PanelRightOpen className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-raised p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span
                className={`inline-block size-2.5 rounded-full ${
                  siteActive && !isPaused ? 'bg-status-success animate-pulse' : 'bg-surface-muted'
                }`}
                aria-hidden="true"
              />
              <span className="text-[12px] font-semibold text-strong">
                {siteActive ? siteName : 'Not a supported supermarket'}
              </span>
            </div>
            {siteActive && (
              <span
                className={`text-[12px] font-bold uppercase tracking-wider ${
                  isPaused ? 'text-status-warning' : 'text-status-success'
                }`}
              >
                {isPaused ? 'Paused' : 'Monitoring'}
              </span>
            )}
          </div>

          {siteActive && (
            <div className="flex items-center justify-between pt-1.5 border-t border-border-subtle text-[12px]">
              <span className="text-muted-foreground">Extension scanning:</span>
              {isPaused ? (
                <button
                  type="button"
                  onClick={handleResume}
                  className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-brand text-on-brand text-[12px] font-semibold hover:bg-brand-hover cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  <span>Resume</span>
                </button>
              ) : (
                <div className="relative">
                  <button
                    type="button"
                    aria-expanded={pauseMenuOpen}
                    onClick={() => setPauseMenuOpen((p) => !p)}
                    className="inline-flex items-center gap-1 min-h-[32px] px-2 rounded-lg border border-border-control text-[12px] font-medium text-strong hover:bg-surface-muted cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <Pause className="w-3 h-3" aria-hidden="true" />
                    <span>Pause monitoring...</span>
                  </button>
                  {pauseMenuOpen && (
                    <div className="absolute right-0 bottom-full mb-1 w-44 bg-surface rounded-xl border border-border-control shadow-md py-1 z-50 flex flex-col text-[12px]">
                      <button
                        type="button"
                        onClick={() => handlePause(60)}
                        className="px-3 min-h-[32px] text-left hover:bg-surface-raised text-foreground cursor-pointer flex items-center gap-1.5"
                      >
                        <Clock className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                        <span>Pause for 1 hour</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePause(24 * 60)}
                        className="px-3 min-h-[32px] text-left hover:bg-surface-raised text-foreground cursor-pointer flex items-center gap-1.5"
                      >
                        <Pause className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                        <span>Pause for today</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-b border-border-subtle px-1 py-1 text-[12px]">
          <span className="font-semibold text-strong">Health Mode</span>
          <ConditionChip condition={activeFocusTag} size="sm" />
        </div>

        <div className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-xs flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[12px] font-bold text-strong">
              <ShoppingBasket className="w-4 h-4 text-brand" aria-hidden="true" />
              <span>Current Basket</span>
            </div>
            {scoredCount > 0 && (
              <span className="text-[12px] font-semibold text-strong tabular-nums">
                {scoredCount} {scoredCount === 1 ? 'item' : 'items'}
              </span>
            )}
          </div>

          {scoredCount > 0 ? (
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3">
                {basketGrade ? (
                  <GradeBadge grade={basketGrade} size="md" />
                ) : (
                  <div className="w-9 h-9 rounded-lg bg-surface-raised border border-border-control flex items-center justify-center font-bold text-strong text-[14px]">
                    {scoredCount}
                  </div>
                )}
                <div>
                  <p className="text-[12px] font-bold text-strong">
                    {basketGrade ? `Live Grade: ${basketGrade}` : `${scoredCount} items graded`}
                  </p>
                  <p className="text-[12px] text-muted-foreground">
                    {totalCount > scoredCount
                      ? `${scoredCount} of ${totalCount} items rated`
                      : 'All items analyzed against limits'}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-3 text-center text-[12px] text-muted-foreground leading-relaxed">
              Add products to your cart to see real-time Nutri-Score grades and clinical threshold guidance.
            </div>
          )}
        </div>

        <div className="pt-2">
          {hasActiveSession && !isIncomplete ? (
            <button
              id="open-dashboard-btn"
              type="button"
              onClick={onOpenDashboard}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand text-on-brand px-4 min-h-[44px] text-[12px] font-bold shadow-xs hover:bg-brand-hover transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <BarChart3 className="w-4 h-4" aria-hidden="true" />
              <span>Open Shopper Dashboard</span>
            </button>
          ) : (
            <button
              id="open-auth-btn"
              type="button"
              onClick={onOpenAuth}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand text-on-brand px-4 min-h-[44px] text-[12px] font-bold shadow-xs hover:bg-brand-hover transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              <span>
                {isIncomplete ? 'Complete Care Consent' : 'Sign in with Clinic Credentials'}
              </span>
            </button>
          )}
        </div>
      </div>
    </main>
  )
}

export default Popup
