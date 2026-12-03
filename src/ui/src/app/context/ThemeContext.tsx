import { createContext } from "preact";
import { useContext, useState, useEffect, useCallback } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { MultiLayerStorage } from "../../../../shared/storage";
import type { SurfaceMode, ThemeMode, ThemePreference } from "../../styles/tokens";

export type ThemeType = "diabetes" | "hypertension" | "kidney" | "obesity" | "general";

const PREFS_STORAGE_KEY = "ns.prefs";

interface PersistedPrefs {
  mode: ThemePreference;
}

function readStoredPrefs(): PersistedPrefs {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(PREFS_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        mode:
          parsed.mode === "light" || parsed.mode === "dark" || parsed.mode === "system"
            ? parsed.mode
            : "light",
      };
    }
  } catch (err) {
    console.debug("[ThemeContext] Ignoring storage parse failure:", err);
  }
  return { mode: "light" };
}

function resolveModeValue(pref: ThemePreference): ThemeMode {
  if (pref === "dark") return "dark";
  if (pref === "system" && typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

function applyDocumentTheme(resolved: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-mode", resolved);
  if (resolved === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
}

interface ThemeContextType {
  activeTheme: ThemeType;
  setTheme: (theme: ThemeType) => void;
  themePreference: ThemePreference;
  resolvedMode: ThemeMode;
  setThemePreference: (pref: ThemePreference) => void;
  surface: SurfaceMode;
}

export const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({
  children,
  surface: surfaceProp,
}: {
  children: ComponentChildren;
  surface?: SurfaceMode;
}) {
  const detectedSurface: SurfaceMode =
    surfaceProp ||
    (typeof document !== "undefined" &&
    document.querySelector('meta[name="ns-surface"]')?.getAttribute("content") === "clinical"
      ? "clinical"
      : "shopper");

  const initialPrefs = readStoredPrefs();
  const [activeTheme, setActiveThemeState] = useState<ThemeType>("general");
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(initialPrefs.mode);
  const [resolvedMode, setResolvedMode] = useState<ThemeMode>(() =>
    resolveModeValue(initialPrefs.mode),
  );

  // Persist & apply theme synchronously and sync resolved mode to chrome.storage.local
  const syncPrefs = useCallback(
    (nextPref: ThemePreference) => {
      const nextResolved = resolveModeValue(nextPref);
      setResolvedMode(nextResolved);
      applyDocumentTheme(nextResolved);
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-surface", detectedSurface);
      }
      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ mode: nextPref }));
        localStorage.setItem("nutriscore_theme_mode", nextPref);
      } catch (err) {
        console.debug("[ThemeContext] Ignoring storage write failure:", err);
      }
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local
          .set({
            ns_prefs: { mode: nextPref },
            theme_mode: nextResolved,
          })
          .catch(() => {});
      }
    },
    [detectedSurface],
  );

  useEffect(() => {
    syncPrefs(themePreference);
  }, [themePreference, syncPrefs]);

  // Listen to OS system theme changes when preference === 'system'
  useEffect(() => {
    if (themePreference !== "system" || typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const nextResolved = mq.matches ? "dark" : "light";
      setResolvedMode(nextResolved);
      applyDocumentTheme(nextResolved);
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.set({ theme_mode: nextResolved }).catch(() => {});
      }
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [themePreference]);

  // Read persisted extension storage prefs + read-only health condition state
  useEffect(() => {
    MultiLayerStorage.getLive().then((live) => {
      const theme = (live.uiTheme || "general") as ThemeType;
      setActiveThemeState(theme);
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-health-condition", theme);
      }
    });

    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      chrome.storage.local.get(["ns_prefs"], (res) => {
        const stored = res?.ns_prefs as PersistedPrefs | undefined;
        if (stored?.mode && stored.mode !== themePreference) {
          setThemePreferenceState(stored.mode);
        }
      });
    }

    const storageListener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName?: string,
    ) => {
      if (areaName === "local" && changes.ns_prefs?.newValue) {
        const nextMode = (changes.ns_prefs.newValue as PersistedPrefs).mode;
        if (nextMode === "light" || nextMode === "dark" || nextMode === "system") {
          setThemePreferenceState(nextMode);
        }
      }
    };
    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(storageListener);
    }

    const unsubscribe = MultiLayerStorage.subscribeLive((newLive) => {
      if (newLive && newLive.uiTheme) {
        setActiveThemeState(newLive.uiTheme as ThemeType);
        if (typeof document !== "undefined") {
          document.documentElement.setAttribute("data-health-condition", newLive.uiTheme);
        }
      }
    });

    return () => {
      unsubscribe();
      if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(storageListener);
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setTheme = (theme: ThemeType) => {
    MultiLayerStorage.updateDraft({ uiTheme: theme });
  };

  const setThemePreference = (pref: ThemePreference) => {
    setThemePreferenceState(pref);
    syncPrefs(pref);
  };

  return (
    <ThemeContext.Provider
      value={{
        activeTheme,
        setTheme,
        themePreference,
        resolvedMode,
        setThemePreference,
        surface: detectedSurface,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
