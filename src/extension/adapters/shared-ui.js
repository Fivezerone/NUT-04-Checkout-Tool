// shared-ui.js — NUT-04 Checkout Tool
// Renders product badges, accessible flyout dialogs, checkout callouts, and paused status pill
// inside Shadow DOM roots styled by generated portal-tokens.css + self.NutriScoreSvgs.

const _shadowRoots = new WeakMap();
const VALID_LETTER_GRADES = new Set(["A", "B", "C", "D", "E"]);

const NutriSharedUI = {
  _shadowRoots,

  __getShadowRoot(el) {
    return _shadowRoots.get(el) || el?.shadowRoot || null;
  },

  parsePrice(text) {
    if (!text) return 0;
    const match = text.match(/\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?/);
    if (match) {
      return parseFloat(match[0].replace(/,/g, ""));
    }
    return 0;
  },

  generateIdFromName(name) {
    if (!name) return "";
    return "synth_" + name.toLowerCase().replace(/[^a-z0-9]/g, "").substring(0, 32);
  },

  escapeHTML(str) {
    if (typeof str !== "string") return String(str ?? "");
    return str.replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c]));
  },

  _safeRuntimeSend(message) {
    try {
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
      Promise.resolve(chrome.runtime.sendMessage(message)).catch((err) => {
        console.debug("[SharedUI] sendMessage suppressed:", err);
      });
    } catch (err) {
      console.debug("[SharedUI] sendMessage invalidated context:", err);
    }
  },

  async fetchWithRetry(url, options = {}, maxRetries = 3) {
    let delay = 1000;
    for (let i = 0; i < maxRetries; i++) {
      try {
        let timeoutSignal = null;
        if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
          timeoutSignal = AbortSignal.timeout(4000);
        }
        const fetchOptions = { ...options };
        if (timeoutSignal && !fetchOptions.signal) {
          fetchOptions.signal = timeoutSignal;
        }
        const res = await fetch(url, fetchOptions);
        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
          return res;
        }
        if (res.status === 429 || res.status === 503) {
          const retryAfter = res.headers?.get?.("Retry-After");
          if (retryAfter) {
            const parsedSeconds = parseInt(retryAfter, 10);
            if (!Number.isNaN(parsedSeconds) && parsedSeconds > 0) {
              delay = Math.min(60000, parsedSeconds * 1000);
            }
          }
        }
      } catch (e) {
        if (i === maxRetries - 1) throw e;
      }
      const jittered = Math.random() * Math.min(60000, delay * Math.pow(2, i));
      await new Promise((r) => setTimeout(r, jittered));
    }
    throw new Error(`fetchWithRetry failed after ${maxRetries} attempts`);
  },

  async firstNonEmpty(strategies) {
    for (const strategy of strategies) {
      try {
        const result = await strategy();
        if (result && result.length > 0) return result;
      } catch (e) {
        console.debug("[SharedUI] Strategy execution failed, trying next:", e);
      }
    }
    return [];
  },

  _closeActiveFlyout() {
    const { restoreFocus = false } = arguments.length > 0 && arguments[0] ? arguments[0] : {};
    if (window._nutriscoreActiveFlyout) {
      if (window._nutriscoreActiveFlyout._nsEscHandler) {
        document.removeEventListener("keydown", window._nutriscoreActiveFlyout._nsEscHandler);
      }
      window._nutriscoreActiveFlyout.remove();
      window._nutriscoreActiveFlyout = null;
    }
    if (window._nutriscoreOutside) {
      document.removeEventListener("click", window._nutriscoreOutside, true);
      window._nutriscoreOutside = null;
    }
    if (window._nutriscoreActiveTrigger) {
      window._nutriscoreActiveTrigger.setAttribute("aria-expanded", "false");
      if (restoreFocus && window._nutriscoreActiveTrigger.isConnected) {
        try {
          window._nutriscoreActiveTrigger.focus?.({ preventScroll: true });
        } catch (e) {
          console.debug("[SharedUI] Focus restore prevented:", e);
        }
      }
      window._nutriscoreActiveTrigger = null;
    }
  },

  _renderWarning(w) {
    const title = "Nutritional Advisory";
    const detail = w.nutrient
      ? `High in ${this.escapeHTML(w.nutrient)}: above recommended limit`
      : w.condition
      ? this.escapeHTML(w.condition)
      : w.message
      ? this.escapeHTML(w.message)
      : "Above recommended threshold";
    return `<div style="margin-bottom:4px;line-height:1.35;"><div style="color:var(--ns-status-advisory-text);font-size:12px;font-weight:700;">${title}</div><div style="color:var(--ns-status-advisory-text);font-size:12px;font-weight:400;">${detail}</div></div>`;
  },

  _repositionFlyout(flyoutEl, trigger) {
    if (!flyoutEl || !trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const flyoutWidth = 288;

    let leftPos = rect.left;
    if (leftPos + flyoutWidth > window.innerWidth - margin) {
      leftPos = window.innerWidth - flyoutWidth - margin;
    }
    if (leftPos < margin) leftPos = margin;
    flyoutEl.style.left = leftPos + "px";

    const flyoutHeight = flyoutEl.offsetHeight || 260;
    const spaceBelow = window.innerHeight - rect.bottom;
    if (spaceBelow < flyoutHeight + margin && rect.top > flyoutHeight + margin) {
      flyoutEl.style.bottom = window.innerHeight - rect.top + 6 + "px";
      flyoutEl.style.top = "auto";
    } else {
      flyoutEl.style.top = rect.bottom + 6 + "px";
      flyoutEl.style.bottom = "auto";
    }
  },

  _attachTokenStyles(shadow, extraCss = "") {
    if (typeof chrome !== "undefined" && chrome.runtime?.getURL) {
      const tokenLink = document.createElement("link");
      tokenLink.rel = "stylesheet";
      tokenLink.href = chrome.runtime.getURL("styles/portal-tokens.css");
      shadow.appendChild(tokenLink);

      const fontStyle = document.createElement("style");
      fontStyle.textContent = `@font-face {
        font-family: "Inter Variable";
        font-style: normal;
        font-weight: 100 900;
        font-display: swap;
        src: url("${chrome.runtime.getURL("assets/inter-variable.woff2")}") format("woff2");
      }
      ${extraCss}`;
      shadow.appendChild(fontStyle);
      return;
    }

    // Lightweight inline fallback only when running outside extension runtime (JSDOM unit harnesses)
    const fallbackStyle = document.createElement("style");
    fallbackStyle.textContent = `:host{--ns-surface:#FFFFFF;--ns-surface-muted:#EAF1F4;--ns-border:#D6E3E8;--ns-border-control:#6B8794;--ns-text:#234B5A;--ns-text-strong:#073A4B;--ns-text-muted:#46636F;--ns-brand:#04785A;--ns-on-brand:#FFFFFF;--ns-focus:#0B6E91;--ns-grade-a:#038141;--ns-grade-b:#85bb2f;--ns-grade-c:#fecb02;--ns-grade-d:#ee8100;--ns-grade-e:#e63e11;--ns-on-grade-a:#ffffff;--ns-on-grade-b:#14320a;--ns-on-grade-c:#3a2e00;--ns-on-grade-d:#331c00;--ns-on-grade-e:#ffffff;--ns-status-advisory-bg:#FFF0EA;--ns-status-advisory-text:#9A3412;--ns-status-advisory-border:#f78c6a;--ns-radius-control:8px;}\n${extraCss}`;
    shadow.appendChild(fallbackStyle);
  },

  _ensureGlobalPortal() {
    if (window._nutriscoreGlobalPortal?.isConnected) return window._nutriscoreGlobalPortal;

    const host = document.createElement("div");
    host.id = "nutriscore-global-portal-host";
    host.style.cssText = [
      "position:fixed",
      "top:0",
      "left:0",
      "width:100vw",
      "height:100vh",
      "pointer-events:none",
      "z-index:2147483647",
      "overflow:visible",
    ].join(";");

    if (window._nutriscoreCurrentThemeMode === "dark") {
      host.setAttribute("data-theme", "dark");
    }

    (document.body || document.documentElement).appendChild(host);
    const useClosed = typeof NutriFlags !== "undefined" ? NutriFlags.isEnabled("ns.ui.closed_shadow", true) : true;
    const shadow = host.attachShadow({ mode: useClosed ? "closed" : "open" });
    NutriSharedUI._shadowRoots.set(host, shadow);

    this._attachTokenStyles(
      shadow,
      `:host { box-sizing: border-box; font-family: var(--ns-font-body, "Inter Variable", sans-serif); font-size: 12px; }`,
    );

    const portal = document.createElement("div");
    portal.id = "nutriscore-global-portal";
    shadow.appendChild(portal);

    window._nutriscoreGlobalPortalHost = host;
    window._nutriscoreGlobalPortal = portal;

    if (!window._nutriscoreScrollBound) {
      window._nutriscoreScrollBound = true;
      window._nutriscoreScrollRaf = 0;
      window._nutriscoreScrollHandler = () => {
        if (window._nutriscoreScrollRaf) return;
        window._nutriscoreScrollRaf = requestAnimationFrame(() => {
          window._nutriscoreScrollRaf = 0;
          if (!window._nutriscoreActiveFlyout || !window._nutriscoreActiveTrigger) return;
          if (!window._nutriscoreActiveTrigger.isConnected) {
            NutriSharedUI._closeActiveFlyout({ restoreFocus: false });
            return;
          }
          const rect = window._nutriscoreActiveTrigger.getBoundingClientRect();
          const inViewport =
            rect.bottom > 0 &&
            rect.top < window.innerHeight &&
            rect.right > 0 &&
            rect.left < window.innerWidth;
          if (!inViewport) {
            NutriSharedUI._closeActiveFlyout({ restoreFocus: false });
            return;
          }
          NutriSharedUI._repositionFlyout(window._nutriscoreActiveFlyout, window._nutriscoreActiveTrigger);
        });
      };
      window.addEventListener("scroll", window._nutriscoreScrollHandler, {
        passive: true,
        capture: true,
      });
    }

    return portal;
  },

  injectNeutral(card, placementStyle) {
    this.injectBadge(
      card,
      {
        nutriscore_grade: "UNKNOWN",
        scoringStatus: "not_attempted",
      },
      0,
      placementStyle,
    );
  },

  injectBadge(card, productResult, price, placementStyle) {
    if (!card || !productResult) return null;

    if (productResult.status === "NOT_FOUND" || productResult.scoringStatus === "not_found") {
      return null;
    }
    if (
      productResult.isExcluded &&
      (!productResult.nutriscore_grade || productResult.nutriscore_grade === "UNKNOWN") &&
      productResult.scoringStatus === "not_attempted"
    ) {
      return null;
    }

    let targetAnchor = card;
    let insertionMode = "append";
    let computedStyle = placementStyle;

    if (!computedStyle) {
      const pagePath = typeof location !== "undefined" ? (location.pathname || "").toLowerCase() : "";
      const isKnownPdpUrl = pagePath.includes("/p/") || pagePath.includes("/product/") || pagePath.includes("/products/view/");
      const isKnownCategoryUrl =
        pagePath.includes("/c/") ||
        pagePath.includes("/category/") ||
        pagePath.includes("/categories/") ||
        pagePath.includes("/search") ||
        pagePath.includes("/collection/");

      const isPdpBuyBox =
        !isKnownCategoryUrl &&
        (card.matches?.(".product-info-main, [class*='pdp'], [data-testid*='pdp'], .product-detail, #product-detail, [data-slot='product-detail']") ||
          (isKnownPdpUrl &&
            !!card.querySelector?.("h1.page-title, h1[class*='title'], [data-testid='product-title'], h1") &&
            !card.matches?.(".group, .product-item, [class*='card']")));

      const hasTrashBtn = !!card.querySelector?.("[data-testid='trash-icon'], [data-testid='remove-item'], [aria-label*='remove'], [aria-label*='delete']");
      const hasWireRemove = !!card.querySelector?.("[wire\\:click^='remove(']");
      const hasQtyStepper = !!card.querySelector?.("button[role='combobox'], input[name*='qty'], input[name*='quantity'], [data-testid*='quantity']");
      const isCartOrList =
        card.matches?.("li[class*='cart'], tr, [class*='cart-item'], [data-testid*='cart-item'], [data-testid*='item-row']") ||
        hasTrashBtn ||
        hasWireRemove ||
        hasQtyStepper;

      const titleEl = card.querySelector?.("[data-testid='product-title'], h1, h2, h3, h4, .line-clamp-2, .line-clamp-1, [class*='title'], [class*='name']");

      if (isPdpBuyBox && titleEl) {
        targetAnchor = titleEl;
        insertionMode = "afterend";
        computedStyle = "display:inline-flex;align-items:center;margin:8px 0 12px 0;clear:both;position:relative;z-index:10;width:fit-content;";
      } else if (isCartOrList && titleEl) {
        targetAnchor = titleEl;
        insertionMode = "afterend";
        computedStyle = "display:block;margin:4px 0 6px 0;width:fit-content;position:relative;z-index:10;";
      } else {
        // Non-mutating PLP anchor: never write card.style.position / card.style.overflow on host DOM
        const img = card.querySelector?.("img");
        let mediaWrapper = null;
        if (img) {
          if (typeof img.closest === "function") {
            mediaWrapper = img.closest("a, div.relative, div[class*='image'], div[class*='img'], div[class*='thumb'], div[class*='photo'], div[class*='picture'], div.group");
            if (mediaWrapper && mediaWrapper === card) {
              mediaWrapper = null;
            }
          }
          if (!mediaWrapper) {
            let el = img.parentElement;
            while (el && el !== card) {
              const cls = el.className || "";
              if (
                cls.includes("relative") ||
                cls.includes("image") ||
                cls.includes("img") ||
                cls.includes("thumb") ||
                cls.includes("photo") ||
                cls.includes("picture") ||
                el.tagName === "A"
              ) {
                mediaWrapper = el;
                break;
              }
              el = el.parentElement;
            }
            if (!mediaWrapper && img.parentElement && img.parentElement !== card) {
              mediaWrapper = img.parentElement;
            }
          }
        }
        if (!mediaWrapper) mediaWrapper = card;
        targetAnchor = mediaWrapper;
        insertionMode = "append";
        computedStyle = "position:absolute;top:8px;right:8px;z-index:10;pointer-events:auto;";
      }
    }

    card.querySelectorAll?.(".nutriscore-isolated-root")?.forEach?.((b) => b.remove());
    if (targetAnchor && targetAnchor !== card) {
      targetAnchor.querySelectorAll?.(".nutriscore-isolated-root")?.forEach?.((b) => b.remove());
      const nextSib = targetAnchor.nextElementSibling;
      if (nextSib?.classList?.contains("nutriscore-isolated-root")) nextSib.remove();
    }
    const cardParent = card.parentElement;
    if (cardParent && cardParent !== document.body && cardParent !== document.documentElement) {
      Array.from(cardParent.children || []).forEach((sibling) => {
        if (sibling !== card && sibling.classList?.contains("nutriscore-isolated-root")) {
          sibling.remove();
        }
      });
    }

    const badgeContainer = document.createElement("div");
    badgeContainer.className = "nutriscore-isolated-root";
    badgeContainer.style.cssText = computedStyle;
    if (window._nutriscoreCurrentThemeMode === "dark") {
      badgeContainer.setAttribute("data-theme", "dark");
    }

    const useClosed = typeof NutriFlags !== "undefined" ? NutriFlags.isEnabled("ns.ui.closed_shadow", true) : true;
    const shadow = badgeContainer.attachShadow({ mode: useClosed ? "closed" : "open" });
    NutriSharedUI._shadowRoots.set(badgeContainer, shadow);

    const gradeColors = {
      A: { bg: "var(--ns-grade-a)", txt: "var(--ns-on-grade-a)", label: "Very Good" },
      B: { bg: "var(--ns-grade-b)", txt: "var(--ns-on-grade-b)", label: "Good" },
      C: { bg: "var(--ns-grade-c)", txt: "var(--ns-on-grade-c)", label: "Moderate" },
      D: { bg: "var(--ns-grade-d)", txt: "var(--ns-on-grade-d)", label: "Poor" },
      E: { bg: "var(--ns-grade-e)", txt: "var(--ns-on-grade-e)", label: "Unfavourable" },
    };

    const rawGrade = String(productResult.nutriscore_grade || "UNKNOWN").toUpperCase();
    const scoringStatus = productResult.scoringStatus || "computed";
    const isScored =
      VALID_LETTER_GRADES.has(rawGrade) &&
      scoringStatus !== "not_attempted" &&
      scoringStatus !== "insufficient_data";

    const grade = isScored ? rawGrade : "—";
    const info = isScored
      ? gradeColors[grade]
      : {
          bg: scoringStatus === "insufficient_data" ? "var(--ns-surface)" : "var(--ns-surface-muted)",
          txt: scoringStatus === "insufficient_data" ? "var(--ns-text-strong)" : "var(--ns-text-muted)",
          label: scoringStatus === "insufficient_data" ? "Limited Info" : "Not Rated",
        };

    this._attachTokenStyles(
      shadow,
      `*{box-sizing:border-box;margin:0;padding:0}
      .badge-trigger{
        font-family:var(--ns-font-body,sans-serif);
        cursor:pointer;
        display:inline-flex;
        align-items:center;
        justify-content:center;
        min-height:32px;
        min-width:32px;
        padding:2px;
        border-radius:6px;
        user-select:none;
        transition:transform .15s ease,box-shadow .15s ease;
      }
      .badge-trigger:hover{transform:scale(1.04)}
      .badge-trigger:focus-visible{outline:2px solid var(--ns-focus);outline-offset:2px}
      .ns-svg-wrap{display:inline-flex;align-items:center;height:28px;}
      .ns-svg-wrap svg{height:28px;width:auto;display:block;}`,
    );

    const trigger = document.createElement("div");
    trigger.className = "badge-trigger";

    if (!isScored) {
      if (scoringStatus === "insufficient_data") {
        trigger.innerHTML = `<span class="ns-neutral-chip" style="display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border-radius:6px;font-size:12px;font-weight:600;background:var(--ns-surface);color:var(--ns-text-strong);border:1px solid var(--ns-border-control);box-shadow:var(--ns-shadow-card);"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg><span>Limited Info</span></span>`;
      } else {
        trigger.innerHTML = `<span class="ns-neutral-chip not-rated" style="display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border-radius:6px;font-size:12px;font-weight:600;background:var(--ns-surface-muted);color:var(--ns-text-muted);border:1px solid var(--ns-border-subtle);box-shadow:var(--ns-shadow-card);"><span>Not Rated</span></span>`;
      }
      shadow.appendChild(trigger);
    } else {
      // Keep decorative SVG scale sibling separate from role="button" trigger so WCAG 2.5.3 label-in-name stays clean
      const badgeShell = document.createElement("div");
      badgeShell.style.cssText =
        "position:relative;display:inline-flex;align-items:center;justify-content:center;min-height:32px;min-width:32px;";
      const visualEl = document.createElement("span");
      visualEl.setAttribute("aria-hidden", "true");
      visualEl.style.cssText = "pointer-events:none;display:inline-flex;align-items:center;";
      if (typeof self !== "undefined" && self.NutriScoreSvgs && self.NutriScoreSvgs[grade]) {
        visualEl.innerHTML = `<span class="ns-svg-wrap">${self.NutriScoreSvgs[grade]}</span>`;
      } else {
        const grades = ["A", "B", "C", "D", "E"];
        const scaleBoxes = grades
          .map((g) => {
            const isActive = g === grade;
            const gInfo = gradeColors[g];
            return `<span class="ns-scale-box ns-${g.toLowerCase()}${isActive ? " active" : ""}" style="display:inline-flex;align-items:center;justify-content:center;width:${isActive ? "20px" : "14px"};height:${isActive ? "24px" : "18px"};font-size:${isActive ? "13px" : "12px"};font-weight:${isActive ? "900" : "700"};background:${isActive ? gInfo.bg : "var(--ns-surface-muted)"};color:${isActive ? gInfo.txt : "var(--ns-text-muted)"};border-radius:${isActive ? "4px" : "2px"};">${g}</span>`;
          })
          .join("");
        visualEl.innerHTML = `<div class="ns-scale-module" style="display:inline-flex;align-items:center;gap:1px;background:var(--ns-surface);border:1px solid var(--ns-border-subtle);border-radius:6px;padding:2px;box-shadow:var(--ns-shadow-card);height:28px;">${scaleBoxes}</div>`;
      }
      trigger.style.cssText = "position:absolute;inset:0;width:100%;height:100%;";
      badgeShell.appendChild(visualEl);
      badgeShell.appendChild(trigger);
      shadow.appendChild(badgeShell);
    }

    trigger.setAttribute("role", "button");
    trigger.setAttribute("tabindex", "0");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute(
      "aria-label",
      isScored ? `NutriScore ${grade} - ${info.label}. Press Enter to inspect details.` : `${info.label}. Press Enter to inspect details.`,
    );
    trigger.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        trigger.click();
      }
    });

    trigger.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (window._nutriscoreActiveFlyout && window._nutriscoreActiveTrigger === trigger) {
        NutriSharedUI._closeActiveFlyout({ restoreFocus: true });
        return;
      }

      NutriSharedUI._closeActiveFlyout({ restoreFocus: false });

      const portal = NutriSharedUI._ensureGlobalPortal();
      trigger.setAttribute("aria-expanded", "true");
      window._nutriscoreActiveTrigger = trigger;

      const name = this.escapeHTML(productResult.product_name || "Unknown Product");
      const prof = productResult.nutritional_profile_display || {};
      const diseaseWarnings = productResult.diseaseWarnings || [];

      const rawRows = [
        { label: "Energy", val: prof.energy_kj, unit: "kJ" },
        { label: "Fat", val: prof.fat_g, unit: "g" },
        { label: "Saturated Fat", val: prof.sat_fat_g, unit: "g" },
        { label: "Carbohydrates", val: prof.carbs_g, unit: "g" },
        { label: "Sugars", val: prof.sugars_g, unit: "g" },
        { label: "Fibre", val: prof.fibre_g, unit: "g" },
        { label: "Protein", val: prof.protein_g, unit: "g" },
        { label: "Sodium", val: prof.sodium_mg, unit: "mg" },
      ];

      const rows = rawRows
        .filter((r) => r.val !== null && r.val !== undefined && r.val !== "")
        .map((r) => ({ label: r.label, value: `${this.escapeHTML(String(r.val))} ${r.unit}` }));

      const conf = productResult.evidenceTier || productResult.confidence || "";
      const SVG_ICONS = {
        check: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`,
        info: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`,
        alert: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`,
        shield: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"></path><polyline points="9 12 11 14 15 10"></polyline></svg>`,
      };
      let confLabel = "";
      if (conf === "high_confidence") confLabel = `${SVG_ICONS.shield}<span>High confidence</span>`;
      else if (conf === "confirmed") confLabel = `${SVG_ICONS.check}<span>Verified</span>`;
      else if (conf === "estimated") confLabel = `${SVG_ICONS.info}<span>Category est.</span>`;
      else if (conf === "not_rated") confLabel = `${SVG_ICONS.alert}<span>Not enough data</span>`;
      else if (conf) confLabel = `${SVG_ICONS.info}<span>Estimated</span>`;

      const provLevel = productResult.evidenceLevel || "unknown";
      const EVIDENCE_LABEL = {
        direct_label: "Product label",
        retailer_product_page: "Retailer website",
        manufacturer: "Manufacturer data",
        kfct2018_database: "KFCT 2018 reference",
        international_fct_database: "Matched reference",
        derived: "Derived from ingredients",
        category_reference: "Category estimate",
        unknown: "Unknown provenance",
      };
      const provCaption = EVIDENCE_LABEL[provLevel] || "Unknown provenance";

      const flyoutEl = document.createElement("div");
      flyoutEl.style.cssText = [
        "position:absolute",
        "width:288px",
        "background:var(--ns-surface)",
        "border-radius:16px",
        "box-shadow:var(--ns-shadow-flyout)",
        "overflow:hidden",
        "font-family:var(--ns-font-body)",
        "color:var(--ns-text)",
        "font-size:12px",
        "border:1px solid var(--ns-border)",
        "pointer-events:auto",
        "z-index:999999",
        "visibility:hidden",
      ].join(";");

      const sectionTitle = this.escapeHTML(
        productResult.packSizeUnit ? "Per 100 " + productResult.packSizeUnit : "Per 100g / 100ml",
      );

      let rowsHTML = "";
      if (scoringStatus === "insufficient_data" && productResult.plausibleFields && productResult.plausibleFields.length > 0) {
        rowsHTML = productResult.plausibleFields
          .map(
            (r) => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--ns-surface-muted);">
            <span style="color:var(--ns-text-muted);font-size:12px;font-style:italic;">${this.escapeHTML(r.field)}</span>
            <span style="font-weight:600;font-size:12px;color:var(--ns-text);opacity:0.8;font-variant-numeric:tabular-nums;">${this.escapeHTML(String(r.value))} ${this.escapeHTML(String(r.unit || ""))} (plausible)</span>
          </div>`,
          )
          .join("");
      } else {
        rowsHTML = rows
          .map(
            (r) => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--ns-surface-muted);">
            <span style="color:var(--ns-text-muted);font-size:12px;">${r.label}</span>
            <span style="font-weight:600;font-size:12px;color:var(--ns-text-strong);font-variant-numeric:tabular-nums;">${r.value}</span>
          </div>`,
          )
          .join("");
      }

      const warningsList = Array.isArray(diseaseWarnings) ? [...diseaseWarnings] : [];
      let advisoryHTML = "";
      if (warningsList.length > 0) {
        advisoryHTML = warningsList.map((w) => this._renderWarning(w)).join("");
        advisoryHTML += `<div style="font-size:12px;color:var(--ns-text-muted);margin:4px 0 0;font-style:italic;">Informational only, not medical advice.</div>`;
      }

      const escapedGrade = this.escapeHTML(grade);
      flyoutEl.innerHTML = `
        <div style="background:var(--ns-surface);border-bottom:1px solid var(--ns-border-subtle);padding:14px 16px 12px 16px;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
          <div style="flex:1;min-width:0;">
            <div style="font-weight:700;font-size:14px;line-height:1.3;color:var(--ns-text-strong);word-break:break-word;">${name}</div>
            <div style="font-size:12px;font-weight:500;color:var(--ns-text-muted);margin-top:2px;">
              ${!isScored ? this.escapeHTML(info.label) : `NutriScore ${escapedGrade} &middot; ${this.escapeHTML(info.label)}`}
            </div>
          </div>
          <button data-ns-close style="min-width:32px;min-height:32px;padding:6px;display:flex;align-items:center;justify-content:center;background:transparent;border:none;border-radius:var(--ns-radius-control);color:var(--ns-text-muted);cursor:pointer;font-size:20px;line-height:1;flex-shrink:0;" aria-label="Close details">&times;</button>
        </div>
        <div style="padding:14px 16px;">
          ${advisoryHTML ? `<div class="ns-alert-advisory" style="background:var(--ns-status-advisory-bg);border:1px solid var(--ns-status-advisory-border);border-radius:8px;padding:10px 12px;margin-bottom:12px;">${advisoryHTML}</div>` : ""}
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:var(--ns-text-muted);margin:0 0 6px;">${sectionTitle}</div>
          ${rowsHTML}
          ${confLabel ? `<div style="font-size:12px;color:var(--ns-text-muted);margin-top:10px;display:flex;align-items:center;gap:4px;">${confLabel} <span>&middot; ${this.escapeHTML(provCaption)}</span></div>` : ""}
          <button data-ns-open-sidepanel style="width:100%;margin-top:12px;min-height:38px;padding:8px 12px;border:1px solid var(--ns-brand);border-radius:var(--ns-radius-control);background:var(--ns-brand);color:var(--ns-on-brand, #FFFFFF);font-size:12px;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="16 3 21 3 21 8"></polyline>
              <line x1="4" y1="20" x2="21" y2="3"></line>
              <polyline points="21 16 21 21 16 21"></polyline>
              <line x1="15" y1="15" x2="21" y2="21"></line>
              <line x1="4" y1="4" x2="9" y2="9"></line>
            </svg>
            <span>Compare Better Swaps in Side Panel</span>
          </button>
        </div>
      `;

      portal.appendChild(flyoutEl);
      window._nutriscoreActiveFlyout = flyoutEl;

      // Non-modal popover dialog — omit aria-modal="true" because host page remains interactive
      flyoutEl.setAttribute("role", "dialog");
      flyoutEl.setAttribute("aria-label", productResult?.product_name || "Product details");
      flyoutEl.setAttribute("tabindex", "-1");

      const escHandler = (ev) => {
        if (ev.key === "Escape") {
          NutriSharedUI._closeActiveFlyout({ restoreFocus: true });
        }
      };
      document.addEventListener("keydown", escHandler);
      flyoutEl._nsEscHandler = escHandler;

      flyoutEl.addEventListener("keydown", (ev) => {
        if (ev.key === "Tab") {
          const focusables = Array.from(flyoutEl.querySelectorAll('button:not([disabled]), [tabindex="0"]'));
          if (focusables.length === 0) return;
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = flyoutEl.getRootNode().activeElement;
          if (ev.shiftKey && (active === first || active === flyoutEl)) {
            ev.preventDefault();
            last.focus();
          } else if (!ev.shiftKey && active === last) {
            ev.preventDefault();
            first.focus();
          }
        }
      });

      const closeBtn = flyoutEl.querySelector("[data-ns-close]");
      if (closeBtn) {
        closeBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          NutriSharedUI._closeActiveFlyout({ restoreFocus: true });
        });
      }

      const swapsCta = flyoutEl.querySelector("[data-ns-open-sidepanel]");
      if (swapsCta) {
        swapsCta.addEventListener("click", () => {
          this._safeRuntimeSend({
            action: "OPEN_SIDE_PANEL_SWAPS",
            payload: {
              productId: productResult.productId || null,
              productName: productResult.product_name || "",
              grade: productResult.nutriscore_grade || null,
            },
          });
        });
      }

      NutriSharedUI._repositionFlyout(flyoutEl, trigger);
      flyoutEl.style.visibility = "visible";

      requestAnimationFrame(() => {
        NutriSharedUI._repositionFlyout(flyoutEl, trigger);
        const firstFocusable = flyoutEl.querySelector('button,[tabindex="0"]');
        (firstFocusable || flyoutEl).focus?.({ preventScroll: true });
      });

      window._nutriscoreOutside = (ev) => {
        const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
        if (!path.includes(flyoutEl) && !path.includes(trigger)) {
          NutriSharedUI._closeActiveFlyout({ restoreFocus: false });
        }
      };
      setTimeout(() => {
        if (window._nutriscoreActiveFlyout === flyoutEl && window._nutriscoreOutside) {
          document.addEventListener("click", window._nutriscoreOutside, true);
        }
      }, 0);
    });

    card.setAttribute("data-nutriscore-id", productResult.productId || "");
    if (insertionMode === "afterend" && targetAnchor && targetAnchor.insertAdjacentElement) {
      targetAnchor.insertAdjacentElement("afterend", badgeContainer);
    } else if (targetAnchor) {
      targetAnchor.appendChild(badgeContainer);
    }
    return shadow;
  },

  showStorePausedPill(retailerName, onResume) {
    const portal = this._ensureGlobalPortal();
    const existing = portal.querySelector("#nutriscore-store-paused-pill");
    if (existing) existing.remove();

    const pill = document.createElement("div");
    pill.id = "nutriscore-store-paused-pill";
    pill.setAttribute("role", "status");
    pill.setAttribute("aria-live", "polite");
    pill.style.cssText = [
      "position:fixed",
      "bottom:20px",
      "right:20px",
      "background:var(--ns-surface)",
      "color:var(--ns-text-strong)",
      "border:1px solid var(--ns-border-control)",
      "border-radius:9999px",
      "padding:8px 16px",
      "box-shadow:var(--ns-shadow-raised)",
      "display:flex",
      "align-items:center",
      "gap:10px",
      "font-family:var(--ns-font-body)",
      "font-size:12px",
      "font-weight:600",
      "z-index:999999",
      "pointer-events:auto",
    ].join(";");

    pill.innerHTML = `
      <span>NutriScore paused on ${this.escapeHTML(retailerName || "store")}</span>
      <button data-ns-resume style="background:var(--ns-brand);color:var(--ns-on-brand, #FFFFFF);border:none;border-radius:9999px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;min-height:28px;min-width:44px;">Resume</button>
    `;

    pill.querySelector("[data-ns-resume]")?.addEventListener("click", () => {
      pill.remove();
      onResume?.();
    });

    portal.appendChild(pill);
    return pill;
  },

  showCheckoutCallout(basketSummary) {
    const portal = this._ensureGlobalPortal();
    const existing = portal.querySelector("#nutriscore-checkout-callout");
    if (existing) existing.remove();

    const callout = document.createElement("div");
    callout.id = "nutriscore-checkout-callout";
    callout.setAttribute("role", "status");
    callout.setAttribute("aria-live", "polite");
    callout.setAttribute("aria-label", "Pre-Checkout Health Review");
    callout.style.cssText = [
      "position:fixed",
      "bottom:24px",
      "left:24px",
      "width:320px",
      "background:var(--ns-surface)",
      "color:var(--ns-text-strong)",
      "border:1px solid var(--ns-brand)",
      "border-radius:16px",
      "padding:16px",
      "box-shadow:var(--ns-shadow-raised)",
      "font-family:var(--ns-font-body)",
      "z-index:999999",
      "pointer-events:auto",
    ].join(";");

    const itemCount = basketSummary?.itemCount ?? 0;
    const alertCount = basketSummary?.alertCount ?? 0;
    const avgGrade = basketSummary?.averageGrade || null;
    const syncCaption = basketSummary?.catalogVersion ? `Catalog ${this.escapeHTML(basketSummary.catalogVersion)}` : "Verified local catalog";

    callout.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
        <div style="font-weight:700;font-size:14px;color:var(--ns-text-strong);">Pre-Checkout Health Review</div>
        <button data-ns-close-callout style="background:none;border:none;cursor:pointer;color:var(--ns-text-muted);font-size:18px;line-height:1;min-width:24px;min-height:24px;display:inline-flex;align-items:center;justify-content:center;padding:0;" aria-label="Dismiss">&times;</button>
      </div>
      <div style="font-size:12px;color:var(--ns-text);margin:8px 0 6px;">
        ${
          itemCount > 0 && avgGrade
            ? `Your cart has ${itemCount} items with an average Nutri-Score of <strong>${this.escapeHTML(avgGrade)}</strong>${alertCount > 0 ? ` (${alertCount} advisory flags)` : ""}.`
            : itemCount > 0
            ? `Your cart has ${itemCount} items ready for nutrition review.`
            : "Review your cart health and swap suggestions before completing checkout."
        }
      </div>
      <div style="font-size:12px;color:var(--ns-text-muted);margin-bottom:10px;">${syncCaption}</div>
      <button data-ns-open-panel style="width:100%;min-height:36px;background:var(--ns-brand);color:var(--ns-on-brand, #FFFFFF);border:none;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;">Open Side Panel Review</button>
    `;

    callout.querySelector("[data-ns-close-callout]")?.addEventListener("click", () => callout.remove());
    callout.querySelector("[data-ns-open-panel]")?.addEventListener("click", () => {
      callout.remove();
      this._safeRuntimeSend({ action: "OPEN_SIDE_PANEL_SWAPS" });
    });

    portal.appendChild(callout);
    return callout;
  },

  /**
   * Spec §6.4 / Decision #5 (OQ-007): Confirm-and-override dialog inside Closed Shadow DOM.
   * Uses safe DOM construction (textContent, zero raw innerHTML interpolation).
   */
  showConfirmOverrideDialog({ reasonClass = "clinical_soft", productTitle = "", onConfirm, onCancel } = {}) {
    const portal = this._ensureGlobalPortal();
    if (!portal) return null;

    const VALID_REASONS = new Set(["safety_hard", "clinical_soft", "confidence_low"]);
    const safeReason = VALID_REASONS.has(reasonClass) ? reasonClass : "clinical_soft";
    const OVERRIDE_CODES = [
      { code: "household_member", label: "For another household member" },
      { code: "clinician_agreed", label: "Discussed with my clinician" },
      { code: "special_occasion", label: "Occasional / small portion" },
      { code: "no_alternative", label: "No suitable alternative available" },
    ];

    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "Nutritional Safety Confirmation");
    overlay.style.cssText =
      "pointer-events:auto;position:fixed;inset:0;background:rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;padding:16px;z-index:2147483647;";

    const card = document.createElement("div");
    card.style.cssText =
      "max-width:360px;width:100%;background:var(--ns-surface,#fff);color:var(--ns-text,#0f172a);border:1px solid var(--ns-border,#e2e8f0);border-radius:14px;padding:16px;box-shadow:0 20px 25px -5px rgba(0,0,0,0.18);font-family:inherit;";

    const title = document.createElement("div");
    title.style.cssText = "font-weight:700;font-size:14px;margin-bottom:6px;";
    title.textContent =
      safeReason === "safety_hard"
        ? "Safety Confirmation Required"
        : "Nutritional Advisory — Confirm Before Adding";

    const desc = document.createElement("p");
    desc.style.cssText = "font-size:12px;margin:0 0 10px;line-height:1.45;color:var(--ns-text-muted,#475569);";
    desc.textContent =
      safeReason === "safety_hard"
        ? `${productTitle || "This product"} matches a declared hard exclusion in your care plan.`
        : `${productTitle || "This item"} exceeds one of your active thresholds (${safeReason}).`;

    const selectLabel = document.createElement("label");
    selectLabel.style.cssText = "display:block;font-size:12px;font-weight:600;margin-bottom:4px;";
    selectLabel.textContent = "Reason for proceeding";

    const select = document.createElement("select");
    select.style.cssText =
      "width:100%;min-height:36px;padding:6px 8px;border-radius:8px;border:1px solid var(--ns-border,#cbd5e1);font-size:12px;margin-bottom:12px;";
    for (const opt of OVERRIDE_CODES) {
      const o = document.createElement("option");
      o.value = opt.code;
      o.textContent = opt.label;
      select.appendChild(o);
    }

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.style.cssText =
      "min-height:36px;padding:0 12px;border-radius:8px;border:1px solid var(--ns-border,#cbd5e1);background:transparent;font-size:12px;font-weight:600;cursor:pointer;";
    cancelBtn.textContent = "Keep Looking";
    cancelBtn.addEventListener("click", () => {
      overlay.remove();
      if (typeof onCancel === "function") onCancel({ reason_class: safeReason });
    });

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.style.cssText =
      "min-height:36px;padding:0 12px;border-radius:8px;border:none;background:var(--ns-brand,#0f766e);color:#fff;font-size:12px;font-weight:600;cursor:pointer;";
    confirmBtn.textContent = "Add Anyway";
    confirmBtn.addEventListener("click", () => {
      const overrideCode = select.value;
      overlay.remove();
      if (typeof onConfirm === "function") {
        onConfirm({ reason_class: safeReason, override_code: overrideCode });
      }
    });

    actions.append(cancelBtn, confirmBtn);
    card.append(title, desc, selectLabel, select, actions);
    overlay.appendChild(card);
    portal.appendChild(overlay);
    return overlay;
  },

  _teardownPortal() {
    if (window._nutriscoreScrollRaf) {
      cancelAnimationFrame(window._nutriscoreScrollRaf);
      window._nutriscoreScrollRaf = 0;
    }
    if (window._nutriscoreScrollHandler) {
      window.removeEventListener("scroll", window._nutriscoreScrollHandler, { capture: true });
      window._nutriscoreScrollBound = false;
      window._nutriscoreScrollHandler = null;
    }
    window._nutriscoreGlobalPortalHost?.remove();
    window._nutriscoreGlobalPortal = null;
    window._nutriscoreGlobalPortalHost = null;
  },
};

if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
  try {
    chrome.storage.local.get(["uiTheme", "theme_mode", "settings_live", "user_preferences"], (res) => {
      const theme =
        res?.uiTheme ||
        res?.settings_live?.uiTheme ||
        (res?.user_preferences?.selectedTags && res.user_preferences.selectedTags[0]) ||
        "general";
      window._nutriscoreCurrentTheme = theme;
      const mode = res?.theme_mode || res?.settings_live?.theme_mode;
      if (mode) {
        window._nutriscoreCurrentThemeMode = mode;
        if (window._nutriscoreGlobalPortalHost) {
          if (mode === "dark") window._nutriscoreGlobalPortalHost.setAttribute("data-theme", "dark");
          else window._nutriscoreGlobalPortalHost.removeAttribute("data-theme");
        }
      }
    });
  } catch (e) {
    console.debug("[SharedUI] Theme init storage read failed:", e);
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local") {
      const newTheme =
        changes.uiTheme?.newValue ??
        changes.settings_live?.newValue?.uiTheme ??
        (changes.user_preferences?.newValue?.selectedTags && changes.user_preferences.newValue.selectedTags[0]);
      if (newTheme !== undefined) {
        window._nutriscoreCurrentTheme = newTheme || "general";
      }
      const newMode = changes.theme_mode?.newValue ?? changes.settings_live?.newValue?.theme_mode;
      if (newMode !== undefined) {
        window._nutriscoreCurrentThemeMode = newMode;
        if (window._nutriscoreGlobalPortalHost) {
          if (newMode === "dark") window._nutriscoreGlobalPortalHost.setAttribute("data-theme", "dark");
          else window._nutriscoreGlobalPortalHost.removeAttribute("data-theme");
        }
      }
      if (changes.uiTheme || changes.theme_mode || changes.settings_live || changes.user_preferences) {
        if (window._nutriscoreActiveFlyout && NutriSharedUI._closeActiveFlyout) {
          NutriSharedUI._closeActiveFlyout({ restoreFocus: false });
        }
      }
    }
  });
}

if (typeof self !== "undefined") {
  self.NutriSharedUI = NutriSharedUI;
}
