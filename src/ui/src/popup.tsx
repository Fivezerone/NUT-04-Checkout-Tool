import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { Popup } from './app/components/Popup'
import { EnvErrorScreen } from './app/components/EnvErrorScreen'
import { ThemeProvider } from './app/context/ThemeContext'
import type { ChromeExtensionStorage } from './services/storage'
import { SESSION_STORAGE_KEY } from '../../shared/session-key.mjs'
import { validateEnvironment } from './env'
import './styles/popup.css'

type PopupAuthState = 'checking' | 'loggedIn' | 'incomplete' | 'returning' | 'new'

function deriveRetailerFromHostname(hostname: string): string {
  const lower = hostname.toLowerCase()
  if (lower.includes('carrefour')) return 'carrefour'
  if (lower.includes('naivas')) return 'naivas'
  if (lower.includes('quickmart')) return 'quickmart'
  return lower.replace(/^www\./, '')
}

function PopupRoot() {
  const [siteActive, setSiteActive] = useState(false)
  const [siteName, setSiteName] = useState('')
  const [retailerCode, setRetailerCode] = useState('')
  const [scoredCount, setScoredCount] = useState(0)
  const [totalCount, setTotalCount] = useState(0)
  const [basketGrade, setBasketGrade] = useState<'A' | 'B' | 'C' | 'D' | 'E' | null>(null)

  const [authState, setAuthState] = useState<PopupAuthState>('checking')
  const [userData, setUserData] = useState<Partial<ChromeExtensionStorage> | null>(null)

  async function resolveAuthState() {
    try {
      const local =
        typeof chrome !== 'undefined' && chrome.storage?.local
          ? await (chrome.storage.local.get([
              SESSION_STORAGE_KEY,
              'partial_onboarding',
              'user_preferences',
              'user_account',
              'onboarding_completed',
              'patient_consent_accepted',
            ]) as Promise<Record<string, unknown>>)
          : ({} as Record<string, unknown>)

      const session = local[SESSION_STORAGE_KEY] || null
      const storageData: Partial<ChromeExtensionStorage> = {
        partial_onboarding: local.partial_onboarding as Record<string, unknown> | undefined,
        user_preferences: local.user_preferences as Record<string, unknown> | undefined,
        user_account: local.user_account as ChromeExtensionStorage['user_account'],
      }

      const isOnboarded = Boolean(local.onboarding_completed || local.patient_consent_accepted)

      setUserData({
        ...storageData,
        onboarding_completed: isOnboarded,
      })

      if (session) {
        setAuthState(isOnboarded ? 'loggedIn' : 'incomplete')
      } else {
        setAuthState(isOnboarded ? 'returning' : 'new')
      }
    } catch (e) {
      console.warn('[popup] resolveAuthState error:', e)
      setAuthState('returning')
    }
  }

  useEffect(() => {
    resolveAuthState()

    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      chrome.storage.session.get(['basket_grade'], (data) => {
        if (data?.basket_grade) setBasketGrade(data.basket_grade as 'A' | 'B' | 'C' | 'D' | 'E')
      })
    }

    const storageListener = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName?: string,
    ) => {
      if (areaName === 'session') {
        if (changes.basket_grade) {
          setBasketGrade((changes.basket_grade.newValue as 'A' | 'B' | 'C' | 'D' | 'E' | null) || null)
        }
      }
      if (!areaName || areaName === 'local') {
        const authKeyChanged = Object.keys(changes).some(
          (k) =>
            k === SESSION_STORAGE_KEY ||
            k === 'onboarding_completed' ||
            k === 'patient_consent_accepted',
        )
        if (authKeyChanged || changes.user_account || changes.user_preferences) {
          resolveAuthState()
        }
      }
    }

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(storageListener)
    }

    function fetchStats() {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const tab = tabs[0]
          if (tab?.id && tab.url) {
            let url: URL
            try {
              url = new URL(tab.url)
            } catch {
              return
            }
            chrome.tabs.sendMessage(tab.id, { action: 'GET_PAGE_STATS' }, (response) => {
              if (chrome.runtime.lastError) {
                setSiteActive(false)
              } else if (response) {
                setSiteActive(true)
                const cleanHost = url.hostname.replace(/^www\./, '')
                setSiteName(cleanHost)
                setRetailerCode(
                  String(response.retailer || deriveRetailerFromHostname(url.hostname)).toLowerCase(),
                )
                setScoredCount(response.count || 0)
                setTotalCount(response.total || 0)
              }
            })
          }
        })
      }
    }

    fetchStats()

    const msgListener = (msg: { action?: string }) => {
      if (msg.action === 'POPUP_STATS_UPDATE') fetchStats()
    }

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(msgListener)
    }

    return () => {
      if (typeof chrome !== 'undefined') {
        chrome.runtime?.onMessage?.removeListener(msgListener)
        chrome.storage?.onChanged?.removeListener(storageListener)
      }
    }
  }, [])

  if (authState === 'checking') return null

  const openDashboardUrl = (hashPath = '#/overview') => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${hashPath}`) })
    } else {
      window.open(`dashboard.html${hashPath}`, '_blank')
    }
  }

  return (
    <ThemeProvider>
      <Popup
        siteActive={siteActive}
        siteName={siteName}
        retailerCode={retailerCode}
        scoredCount={scoredCount}
        totalCount={totalCount}
        basketGrade={basketGrade}
        userData={userData}
        onOpenDashboard={() => openDashboardUrl('#/overview')}
        hasActiveSession={authState === 'loggedIn' || authState === 'incomplete'}
        isIncomplete={authState === 'incomplete'}
        onboardingCompleted={authState === 'returning' || authState === 'loggedIn'}
        onOpenAuth={() => openDashboardUrl('#/overview')}
      />
    </ThemeProvider>
  )
}

const popupRootEl = document.getElementById('root')
if (popupRootEl) {
  const envError = validateEnvironment()
  render(
    envError ? (
      <EnvErrorScreen message={envError} surfaceName="NutriScore Popup" />
    ) : (
      <PopupRoot />
    ),
    popupRootEl,
  )
}
