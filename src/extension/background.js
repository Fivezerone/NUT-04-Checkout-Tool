/* @license SPDX-License-Identifier: Apache-2.0
 * BackgroundServiceWorker — Extension Service Worker
 * Orchestrates NutriScoreDB, signed CatalogSync, safe 90-day retention,
 * live session basket summaries, and plain-language DPT threshold advisories.
 */

importScripts(
  "flags.js",
  "obs/obs.js",
  "config.js",
  "secure-token-store.js",
  "device-lease.js",
  "db.js",
  "catalog-sync.js",
  "health-modes.js"
);

const DEBUG = typeof self !== "undefined" && self.NUTRISCORE_DEBUG === true;
const MAX_BATCH_ITEMS = 64;
const OIDC_SESSION_KEY = "nutri_oidc_session";

function computeRetentionCutoff(base = new Date()) {
  return base.getTime() - 90 * 86_400_000;
}

function getSwApiClient() {
  const apiRoot = (typeof NUTRI_CONFIG !== "undefined" && NUTRI_CONFIG.API_URL ? NUTRI_CONFIG.API_URL : "")
    .replace(/\/+$/, "")
    .replace(/\/rest\/v1$/i, "");

  async function getSession() {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      return { data: { session: null } };
    }
    try {
      const res = await chrome.storage.local.get(OIDC_SESSION_KEY);
      const raw = res?.[OIDC_SESSION_KEY];
      if (!raw) return { data: { session: null } };
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return { data: { session: parsed || null } };
    } catch {
      return { data: { session: null } };
    }
  }

  return {
    auth: {
      getSession,
      setSession: async () => ({ error: null }),
    },
    from: (table) => {
      const params = new URLSearchParams();
      let wantSingle = false;
      let signalRef = null;
      const builder = {
        select: (cols = "*") => { params.set("select", cols); return builder; },
        eq: (col, val) => { params.set(col, `eq.${val}`); return builder; },
        gt: (col, val) => { params.set(col, `gt.${val}`); return builder; },
        lte: (col, val) => { params.set(col, `lte.${val}`); return builder; },
        order: (col, opts) => {
          params.set("order", `${col}.${opts?.ascending === false ? "desc" : "asc"}`);
          return builder;
        },
        range: (fromIdx, toIdx) => {
          params.set("offset", String(fromIdx));
          params.set("limit", String(toIdx - fromIdx + 1));
          return builder;
        },
        abortSignal: (sig) => { signalRef = sig; return builder; },
        single: () => { wantSingle = true; return exec(); },
        then: (resolve, reject) => exec().then(resolve, reject),
      };

      async function exec() {
        try {
          if (!apiRoot) return { data: wantSingle ? null : [], error: { message: "API_URL unconfigured" } };
          const { data: { session } } = await getSession();
          const headers = { Accept: wantSingle ? "application/vnd.pgrst.object+json" : "application/json" };
          if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
          const url = `${apiRoot}/${table}?${params.toString()}`;
          const resp = await fetch(url, { headers, signal: signalRef || undefined });
          if (resp.status === 404 || resp.status === 406) {
            return { data: wantSingle ? null : [], error: wantSingle ? { code: "PGRST116", message: "Not found" } : null };
          }
          if (resp.status === 401 || resp.status === 403) {
            return { data: wantSingle ? null : [], error: { code: "42501", message: "Permission denied" } };
          }
          if (!resp.ok) return { data: wantSingle ? null : [], error: { message: `HTTP ${resp.status}` } };
          const data = await resp.json();
          return { data, error: null };
        } catch (err) {
          return { data: wantSingle ? null : [], error: err };
        }
      }

      return builder;
    },
  };
}

const _lastCartAt = {};
let storageReadyPromise = null;

function ensureStorageReady() {
  if (!storageReadyPromise) {
    storageReadyPromise = (async () => {
      if (typeof NutriScoreDB === "undefined") throw new Error("LOCAL_DB_UNAVAILABLE");
      await NutriScoreDB.ensureReady?.();
    })().catch((e) => {
      storageReadyPromise = null;
      throw e;
    });
  }
  return storageReadyPromise;
}

let catalogReadyPromise = null;
function ensureCatalogReady() {
  if (!catalogReadyPromise) {
    catalogReadyPromise = (async () => {
      await ensureStorageReady();
      try {
        if (typeof NutriCatalogSync !== "undefined" && NutriCatalogSync.ensureReady) {
          await NutriCatalogSync.ensureReady();
        }
      } catch (e) {
        console.warn("[NutriScore SW] catalog sync unavailable; local DB remains usable:", e);
      }
    })();
  }
  return catalogReadyPromise;
}

async function runRetentionPurge() {
  try {
    await ensureStorageReady();
    if (typeof NutriScoreDB !== "undefined" && NutriScoreDB.purgeLedgerOlderThan) {
      await NutriScoreDB.purgeLedgerOlderThan(computeRetentionCutoff());
    }
  } catch (err) {
    console.warn("[NutriScore SW] Ledger retention purge failed:", err);
  }
}

async function cleanObsoleteKeysAndPurge() {
  try {
    const obsoleteKeys = [
      "nutri_entitlement",
      "nutriscore_is_premium",
      "activePaymentRef",
      "activePaymentMethod",
      "partial_onboarding",
      "user_payment",
      "user_health_profile",
      "payment_reference",
      "last_payment_timestamp",
    ];
    if (chrome?.storage?.local) {
      await chrome.storage.local.remove(obsoleteKeys);
    }
  } catch (err) {
    console.warn("[NutriScore SW] Error cleaning storage:", err);
  }
  await runRetentionPurge();
}

if (typeof chrome !== "undefined" && chrome.runtime) {
  chrome.runtime.onInstalled?.addListener(() => {
    cleanObsoleteKeysAndPurge().catch((e) => console.warn("[NutriScore SW] onInstalled error:", e));
  });
  chrome.runtime.onStartup?.addListener(() => {
    runRetentionPurge().catch((e) => console.warn("[NutriScore SW] onStartup error:", e));
  });
}

async function computeDptAdvisories(prof, retailer) {
  const bounds = await self.NutriDevice?.activeBounds(retailer);
  if (!bounds) return [];

  const warnings = [];
  if (prof?.sodium_mg != null && bounds.sodium_mg_per_100g_max != null && prof.sodium_mg > bounds.sodium_mg_per_100g_max) {
    warnings.push({
      nutrient: "sodium",
      condition: `Sodium (${prof.sodium_mg} mg/100g) exceeds ${bounds.sodium_mg_per_100g_max} mg ceiling`,
      triggerQuantity: `${prof.sodium_mg} mg`,
    });
  }
  if (prof?.sugars_g != null && bounds.sugars_g_per_100g_max != null && prof.sugars_g > bounds.sugars_g_per_100g_max) {
    warnings.push({
      nutrient: "sugars",
      condition: `Sugars (${prof.sugars_g} g/100g) exceed ${bounds.sugars_g_per_100g_max} g ceiling`,
      triggerQuantity: `${prof.sugars_g} g`,
    });
  }
  if (prof?.sat_fat_g != null && bounds.sat_fat_g_per_100g_max != null && prof.sat_fat_g > bounds.sat_fat_g_per_100g_max) {
    warnings.push({
      nutrient: "saturated fat",
      condition: `Saturated fat (${prof.sat_fat_g} g/100g) exceeds ${bounds.sat_fat_g_per_100g_max} g ceiling`,
      triggerQuantity: `${prof.sat_fat_g} g`,
    });
  }
  if (prof?.potassium_mg != null && bounds.potassium_mg_per_100g_max != null && prof.potassium_mg > bounds.potassium_mg_per_100g_max) {
    warnings.push({
      nutrient: "potassium",
      condition: `Potassium (${prof.potassium_mg} mg/100g) exceeds ${bounds.potassium_mg_per_100g_max} mg ceiling`,
      triggerQuantity: `${prof.potassium_mg} mg`,
    });
  }
  return warnings;
}

const GRADE_SCORE_WEIGHTS = { A: 1, B: 2, C: 3, D: 4, E: 5 };
const VALID_LETTER_GRADES = ["A", "B", "C", "D", "E"];

let packagedComparisons;
async function readComparisons() {
  if (!packagedComparisons) {
    packagedComparisons = fetch(chrome.runtime.getURL("data/comparisons.json"))
      .then((response) => response.json()).then((rows) => Array.isArray(rows) ? rows : [])
      .catch(() => []);
  }
  return packagedComparisons;
}

async function syncSessionBasketSummary(scopeRetailer = null) {
  if (typeof chrome === "undefined" || !chrome.storage?.session) return;
  try {
    await ensureStorageReady();
    if (typeof NutriScoreDB === "undefined" || !NutriScoreDB.getAllEntries) return;
    const all = await NutriScoreDB.getAllEntries();
    const active = all.filter(
      (r) =>
        r.status === "in_cart" &&
        (!scopeRetailer || (r.retailer || "").toUpperCase() === scopeRetailer.toUpperCase()),
    );

    const lease = await self.NutriDevice?.current();
    const comparisons = lease ? await readComparisons() : [];
    const basketItems = [];
    let gradeSum = 0;
    let gradedCount = 0;
    let alertCount = 0;

    for (const row of active) {
      const snap = row.nutritionSnapshot || {};
      const advisories = row.verifiedSolid ? await computeDptAdvisories({
        sodium_mg: snap.sodiumMg ?? null,
        sugars_g: snap.sugarsG ?? null,
        sat_fat_g: snap.satFatG ?? null,
        potassium_mg: snap.potassiumMg ?? null,
      }, row.retailer) : [];
      const flags = advisories.map((a) => a.condition);
      if (flags.length > 0) alertCount++;

      const rawGrade = (row.gradeSnapshot || "").toUpperCase();
      const validGrade = VALID_LETTER_GRADES.includes(rawGrade) ? rawGrade : null;
      if (validGrade) {
        gradeSum += GRADE_SCORE_WEIGHTS[validGrade];
        gradedCount++;
      }

      basketItems.push({
        id: row.retailerProductId || row.productId || row.id,
        name: row.name || "Unknown Product",
        price: row.priceSnapshot > 0 ? row.priceSnapshot * row.quantity : null,
        grade: validGrade || "UNKNOWN",
        scoringStatus: row.scoringStatus || (validGrade ? "computed" : "not_attempted"),
        flags,
        swapCandidate: lease && NutriScoreDB.compareBasketLine
          ? NutriScoreDB.compareBasketLine(row, comparisons, lease) : null,
      });
    }

    const avgGrade =
      gradedCount > 0
        ? VALID_LETTER_GRADES[Math.min(Math.max(Math.round(gradeSum / gradedCount), 1), 5) - 1]
        : null;

    if (lease && (await self.NutriDevice.current())?.jti !== lease.jti) return;
    await chrome.storage.session.set({
      current_basket: basketItems,
      basket_grade: avgGrade,
      basket_alert_count: alertCount,
    });
  } catch (err) {
    console.warn("[NutriScore SW] syncSessionBasketSummary failed:", err);
  }
}

if (typeof chrome !== "undefined" && chrome.alarms) {
  chrome.alarms.onAlarm?.addListener(async (alarm) => {
    if (alarm.name === "retry-cart-sync") {
      try {
        await ensureStorageReady();
        const pending = await NutriScoreDB.getPendingCartSyncs?.();
        if (!pending?.length) return;
        for (const job of pending) {
          try {
            await NutriScoreDB.syncCart(job.retailer, job.items);
            await NutriScoreDB.clearPendingCartSync(job.id);
            await syncSessionBasketSummary(job.retailer);
            chrome.runtime.sendMessage({ action: "CART_UPDATED" }).catch(() => {});
          } catch (e) {
            console.warn("[NutriScore SW] Alarm cart-sync retry failed:", e.message);
          }
        }
      } catch (e) {
        console.warn("[NutriScore SW] Alarm retry aborted:", e.message);
      }
      return;
    }

    if (alarm.name === "cache-eviction") {
      try {
        await ensureStorageReady();
        await NutriScoreDB.evictStaleCacheEntries?.();
      } catch (e) {
        console.warn("[NutriScore SW] Cache eviction alarm failed:", e.message);
      }
      return;
    }

    if (alarm.name === "ledger-retention") {
      await runRetentionPurge();
      return;
    }

    if (alarm.name === "flags-refresh") {
      try {
        await self.NutriFlags?.refreshFlags?.();
      } catch (e) {
        console.warn("[NutriScore SW] Flags refresh alarm failed:", e.message);
      }
      return;
    }

    if (alarm.name === "telemetry-flush") {
      try {
        await ensureStorageReady();
        await self.NutriDevice.expire();
        await NutriScoreDB.pruneDeadLetters();
        await NutriScoreDB.flushTelemetryQueue();
      } catch (e) {
        console.warn("[NutriScore SW] Telemetry flush alarm failed:", e.message);
      }
    }
  });

  chrome.alarms.create?.("cache-eviction", { periodInMinutes: 24 * 60 });
  chrome.alarms.create?.("ledger-retention", { periodInMinutes: 24 * 60 });
  chrome.alarms.create?.("flags-refresh", { periodInMinutes: 5 });
  chrome.alarms.create?.("telemetry-flush", { periodInMinutes: 1 });
}

if (typeof NutriFlags !== "undefined") {
  NutriFlags.loadFlags?.().catch(() => {});
}

if (typeof NutriCatalogSync !== "undefined" && NutriCatalogSync.init) {
  NutriCatalogSync.init(getSwApiClient);
}

ensureCatalogReady();

function buildNutritionalProfileDisplay(nutrition) {
  const parseNumeric = (val) => {
    if (val == null) return null;
    const parsed = parseFloat(val);
    return isNaN(parsed) ? null : parsed;
  };
  const round0 = (v) => (v == null ? null : Math.round(v));
  return {
    energy_kj: round0(parseNumeric(nutrition.EnergyKJ ?? (nutrition.EnergyKcal != null ? nutrition.EnergyKcal * 4.184 : null))),
    fat_g: parseNumeric(nutrition.FatG),
    sat_fat_g: parseNumeric(nutrition.SaturatedFatG),
    carbs_g: parseNumeric(nutrition.CarbohydratesG),
    sugars_g: parseNumeric(nutrition.SugarsG),
    fibre_g: parseNumeric(nutrition.FibreG),
    protein_g: parseNumeric(nutrition.ProteinG),
    sodium_mg: parseNumeric(nutrition.SodiumMG ?? nutrition.Sodium?.ValueMG),
    potassium_mg: parseNumeric(nutrition.PotassiumMG ?? nutrition.Potassium?.ValueMG),
  };
}

async function getBatchContext() {
  await ensureCatalogReady();
  const settings = await (NutriScoreDB.getSettings
    ? NutriScoreDB.getSettings()
    : { activeTheme: "general" });
  return { settings };
}

async function appendThresholdAdvisories(result) {
  result = { ...result, activeTheme: "general", diseaseAssessment: {} };
  const eligible = result.canDisplayGrade && ["VERIFIED", "HIGH_CONFIDENCE"].includes(result.validationStatus)
    && ["g", "kg"].includes(result.packSizeUnit?.toLowerCase());
  result.diseaseWarnings = eligible ? await computeDptAdvisories(result.nutritional_profile_display, result.retailer) : [];
  result.diseaseDisclaimer =
    result.diseaseWarnings.length > 0
      ? "Assesses dietary composition against numerical benchmarks. Informational only, not medical advice."
      : "";
  return result;
}

async function getProductInfo(payload, retailerCode, ctx = null) {
  let settings;
  if (ctx) {
    ({ settings } = ctx);
  } else {
    ({ settings } = await getBatchContext());
  }

  const product_name = payload.product_name || payload.name || "";
  const retailer_product_id = payload.retailer_product_id || payload.id || null;
  const url = payload.url || null;
  const catalogMeta = await NutriScoreDB.getCatalogMeta?.().catch(() => null);
  const cacheKey = retailer_product_id && catalogMeta?.version
    ? JSON.stringify([retailerCode, retailer_product_id, payload.packSize ?? null, product_name, catalogMeta.version, "v5.1"])
    : null;

  if (cacheKey && typeof NutriScoreDB !== "undefined" && NutriScoreDB.getCachedProduct) {
    const cached = await NutriScoreDB.getCachedProduct(cacheKey);
    if (cached) {
      return await appendThresholdAdvisories(cached, settings.activeTheme);
    }
  }

  const matchResult = await NutriScoreDB.resolveProductMatch(
    retailerCode,
    retailer_product_id || null,
    url || null,
    product_name || null,
  );

  if (!matchResult.matched) {
    throw new Error(`Product not found: "${product_name}" [${retailerCode}]`);
  }

  const groceryProduct = matchResult.product;
  const interpretation = NutriScoreDB.interpretProduct(groceryProduct);
  const nutrition = groceryProduct.Nutrition || {};
  const identity = groceryProduct.Identity || {};

  const exact = ["product_id", "url", "M1", "M2"].includes(matchResult.matchMethod);
  const isExcluded = !exact || !interpretation.canDisplayGrade;
  let score = null;
  let grade = "UNKNOWN";
  let scoringStatus = interpretation.scoringStatus || "not_attempted";
  let plausibleFields = [];
  if (!isExcluded) {
    const gradeResult = NutriScoreDB.computeGradeFromProduct(groceryProduct);
    score = gradeResult.score ?? null;
    grade = gradeResult.grade;
    scoringStatus = gradeResult.status;
    plausibleFields = gradeResult.plausibleFields || [];
  }


  const result = {
    productId: identity.ProductID || groceryProduct.GroceryProductID || payload.retailer_product_id,
    product_name: identity.ProductName || product_name,
    retailer: retailerCode,
    nutriscore_grade: grade,
    scoringStatus: exact ? scoringStatus : "insufficient_data",
    plausibleFields,
    score,
    score_details: {},
    fsaCategory: interpretation.nutrientAlgorithmVariant || "GENERAL_FOOD",
    displayCategory: interpretation.foodCategory || "Uncategorized",
    isExcluded,
    algorithmVersion: "FSA-NPS-2023",
    catalogVersion: catalogMeta?.version || "local",
    nutritional_profile_display: buildNutritionalProfileDisplay(nutrition),
    confidence: interpretation.evidenceTier,
    canDisplayGrade: !isExcluded && grade !== "UNKNOWN",
    validationStatus: interpretation.validationStatus,
    evidenceTier: interpretation.evidenceTier,
    evidenceLevel: interpretation.evidenceLevel,
    valueSpecificity: interpretation.valueSpecificity,
    categoryPlausibilityCheck: interpretation.categoryPlausibilityCheck,
    energyConsistencyCheck: interpretation.energyConsistencyCheck,
    saltSodiumConsistencyCheck: interpretation.saltSodiumConsistencyCheck,
    dataQualityFlags: interpretation.dataQualityFlags,
    sourceReference: interpretation.sourceReference,
    packSizeUnit: groceryProduct.Packaging?.PackSizeUnit ?? null,
    matchInfo: {
      matched: matchResult.matched,
      matchMethod: matchResult.matchMethod,
      confidence: matchResult.confidence,
    },
  };

  if (cacheKey && typeof NutriScoreDB !== "undefined" && NutriScoreDB.saveProduct) {
    NutriScoreDB.saveProduct(cacheKey, structuredClone(result)).catch(() => {});
  }

  return await appendThresholdAdvisories(result, settings.activeTheme);
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "PAIR_DEVICE" || message.action === "UNPAIR_DEVICE") {
      if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
      const operation = message.action === "PAIR_DEVICE" ? self.NutriDevice.pair(message.payload) : self.NutriDevice.disconnect();
      operation.then(async () => {
        if (message.action === "PAIR_DEVICE") await syncSessionBasketSummary(message.payload.store);
        sendResponse({ ok: true });
      }).catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (DEBUG) console.log("[NutriScore SW] Action:", message.action);

    if (message.action === "OPEN_SIDE_PANEL_SWAPS") {
      const tabId = sender.tab?.id;
      if (chrome.sidePanel?.open && tabId) {
        chrome.sidePanel.open({ tabId }, () => {
          chrome.runtime
            .sendMessage({
              action: "FOCUS_SWAP_CANDIDATES",
              payload: message.payload || message,
            })
            .catch(() => {});
        });
      }
      return false;
    }

    if (message.action === "SYNC_CART_NOW") {
      (async () => {
        try {
          await syncSessionBasketSummary();
          sendResponse?.({ status: "SUCCESS" });
        } catch (err) {
          sendResponse?.({ status: "ERROR", error: err.message });
        }
      })();
      return true;
    }

    if (message.action === "CHECK_PRODUCT_SCORE") {
      const retailerCode = message.retailer || message.payload?.retailer || "NAIVAS";
      const payload = message.payload;
      if (!payload) {
        sendResponse({ status: "ERROR", error: "Missing payload" });
        return false;
      }

      if (Array.isArray(payload.items)) {
        (async () => {
          try {
            const ctx = await getBatchContext();
            const results = [];
            for (const item of payload.items) {
              const p = {
                product_name: item.product_name || item.name || "",
                retailer_product_id: item.retailer_product_id || item.id || null,
                price: item.price ?? null,
                url: item.url ?? null,
                name_hash: item.name_hash ?? null,
              };
              if (p.retailer_product_id && p.price && NutriScoreDB?.savePrice) {
                await NutriScoreDB.savePrice(p.retailer_product_id, p.price);
              }
              try {
                const data = await getProductInfo(p, retailerCode, ctx);
                results.push({ status: "SUCCESS", data });
              } catch (err) {
                results.push({
                  status: "NOT_FOUND",
                  data: { product_name: p.product_name, nutriscore_grade: "UNKNOWN" },
                  error: err.message,
                });
              }
            }
            sendResponse({ status: "SUCCESS", results });
          } catch (err) {
            sendResponse({ status: "ERROR", error: err.message });
          }
        })();
        return true;
      }

      const prodId = payload.retailer_product_id || payload.id;
      if (prodId && payload.price && NutriScoreDB?.savePrice) {
        NutriScoreDB.savePrice(prodId, payload.price).catch(() => {});
      }

      getProductInfo(payload, retailerCode)
        .then((prod) => sendResponse({ status: "SUCCESS", data: prod }))
        .catch((err) => {
          sendResponse({
            status: "NOT_FOUND",
            data: { product_name: payload.product_name || payload.name, nutriscore_grade: "UNKNOWN" },
            error: err.message,
          });
        });

      return true;
    }

    if (message.action === "CHECK_PRODUCT_SCORES_BATCH") {
      const retailerCode = message.retailer || message.payload?.retailer || "NAIVAS";
      const payloads = message.payloads || message.payload?.items || message.items || [];

      if (!Array.isArray(payloads) || payloads.length === 0) {
        sendResponse({ status: "ERROR", error: "payloads must be a non-empty array" });
        return false;
      }
      if (payloads.length > MAX_BATCH_ITEMS) {
        sendResponse({ status: "ERROR", error: `Batch size ${payloads.length} exceeds MAX_BATCH_ITEMS (${MAX_BATCH_ITEMS})` });
        return false;
      }

      (async () => {
        try {
          const ctx = await getBatchContext();
          const results = [];
          for (const payload of payloads) {
            try {
              const prodId = payload.retailer_product_id || payload.id;
              if (prodId && payload.price && NutriScoreDB?.savePrice) {
                await NutriScoreDB.savePrice(prodId, payload.price);
              }
              const data = await getProductInfo(payload, retailerCode, ctx);
              results.push({ status: "SUCCESS", data });
            } catch (err) {
              results.push({
                status: "NOT_FOUND",
                data: { product_name: payload.product_name || payload.name, nutriscore_grade: "UNKNOWN" },
                error: err.message,
              });
            }
          }
          sendResponse({ status: "SUCCESS", results });
        } catch (err) {
          sendResponse({ status: "ERROR", error: err.message });
        }
      })();
      return true;
    }

    if (message.action === "LOG_CART_ADD") {
      (async () => {
        try {
          await ensureStorageReady();
          const item = message.payload;
          if (!item || !item.productId) return;
          const retailerCode = (item.retailer || "NAIVAS").toUpperCase();
          await NutriScoreDB.applyCartSnapshot(retailerCode, [item], true);
          await syncSessionBasketSummary(retailerCode);
          chrome.runtime.sendMessage({ action: "CART_UPDATED" }).catch(() => {});
        } catch (err) {
          console.error("LOG_CART_ADD failed:", err);
        }
      })();
      return true;
    }

    if (message.action === "SYNC_CART_STATE") {
      (async () => {
        try {
          await ensureStorageReady();
          const retailer = message.payload.retailer;
          const capturedAt = message.payload.capturedAt ?? 0;
          if (capturedAt <= (_lastCartAt[retailer] ?? 0)) {
            sendResponse?.({ status: "STALE" });
            return;
          }
          _lastCartAt[retailer] = capturedAt;

          const jobId = await NutriScoreDB.savePendingCartSync(message.payload);
          chrome.alarms.create("retry-cart-sync", { delayInMinutes: 0.5 });

          try {
            await NutriScoreDB.syncCart(message.payload.retailer, message.payload.items);
            await NutriScoreDB.clearPendingCartSync(jobId);
            chrome.alarms.clear("retry-cart-sync");
            await syncSessionBasketSummary(retailer);
            chrome.runtime.sendMessage({ action: "CART_UPDATED" }).catch(() => {});
            sendResponse?.({ status: "SUCCESS" });
          } catch (err) {
            console.error("Cart sync failed:", err);
            sendResponse?.({ status: "ERROR", error: err.message });
          }
        } catch (err) {
          console.error("Cart sync setup failed:", err);
          sendResponse?.({ status: "ERROR", error: err.message });
        }
      })();
      return true;
    }

    if (message.action === "REMOVE_CART_ITEM") {
      (async () => {
        try {
          await ensureStorageReady();
          const { retailer, productId } = message.payload;
          await NutriScoreDB.removeCartItem(retailer, productId);
          await syncSessionBasketSummary(retailer);
          chrome.runtime.sendMessage({ action: "CART_UPDATED" }).catch(() => {});
          sendResponse({ status: "SUCCESS" });
        } catch (err) {
          console.error("REMOVE_CART_ITEM failed:", err);
          sendResponse({ status: "ERROR", error: "CART_TRANSITION_FAILED" });
        }
      })();
      return true;
    }

    if (message.action === "CART_CLEARED") {
      (async () => {
        try {
          await ensureStorageReady();
          const retailer = message.retailer;
          await NutriScoreDB.clearCartItems(retailer);
          await syncSessionBasketSummary(retailer);
          chrome.runtime.sendMessage({ action: "CART_UPDATED" }).catch(() => {});
          sendResponse({ status: "SUCCESS" });
        } catch (err) {
          console.error("CART_CLEARED failed:", err);
          sendResponse({ status: "ERROR", error: "CART_TRANSITION_FAILED" });
        }
      })();
      return true;
    }

    if (message.action === "ORDER_PLACED") {
      (async () => {
        try {
          await ensureStorageReady();
          const retailer = message.retailer;
          await NutriScoreDB.markCartPurchased(retailer);
          await syncSessionBasketSummary(retailer);
          await NutriScoreDB.flushTelemetryQueue?.();
          chrome.runtime.sendMessage({ action: "CART_UPDATED" }).catch(() => {});
          sendResponse({ status: "SUCCESS" });
        } catch (err) {
          console.error("ORDER_PLACED failed:", err);
          sendResponse({ status: "ERROR", error: "CART_TRANSITION_FAILED" });
        }
      })();
      return true;
    }
    if (
      message.action === "C2_REVOKED" ||
      message.action === "C1_REVOKED" ||
      message.type === "token_revoked"
    ) {
      (async () => {
        try {
          await ensureStorageReady();
          const isC1Revoke =
            message.action === "C1_REVOKED" ||
            (message.type === "token_revoked" && (!message.purpose || message.purpose === "C1"));
          if (isC1Revoke) {
            await self.NutriDevice.disconnect();
          } else if (message.action === "C2_REVOKED" || message.purpose === "C2") {
            await chrome.storage.local.set({ telemetry_consent_c2_active: false });
            await NutriScoreDB.purgeTelemetryQueue();
          }
        } catch (err) {
          console.error("Revocation purge failed:", err);
        }
      })();
      return true;
    }
    return false;
  });
}
