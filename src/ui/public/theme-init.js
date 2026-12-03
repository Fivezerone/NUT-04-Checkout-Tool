(function() {
  try {
    var surfaceMeta = document.querySelector('meta[name="ns-surface"]');
    var surface = (surfaceMeta && surfaceMeta.getAttribute('content')) || 'shopper';
    document.documentElement.setAttribute('data-surface', surface);

    var mode = 'light';
    var rawPrefs = localStorage.getItem('ns.prefs');
    if (rawPrefs) {
      var parsed = JSON.parse(rawPrefs);
      if (parsed && (parsed.mode === 'light' || parsed.mode === 'dark' || parsed.mode === 'system')) {
        mode = parsed.mode;
      }
    } else {
      var legacyMode = localStorage.getItem('nutriscore_theme_mode');
      if (legacyMode === 'light' || legacyMode === 'dark' || legacyMode === 'system') {
        mode = legacyMode;
      }
    }

    var resolved =
      mode === 'system'
        ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : mode;

    document.documentElement.setAttribute('data-mode', resolved);
    if (resolved === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  } catch (e) {
    console.debug('[ThemeInit] Error applying initial theme:', e);
    document.documentElement.setAttribute('data-mode', 'light');
  }
})();
