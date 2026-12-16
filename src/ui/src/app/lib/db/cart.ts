/**
 * db/cart.ts
 *
 * Shopping-ledger write path: cart event logging, active-cart de-duplication,
 * full cart sync, Ledger v2 snapshot application, and pending-cart-sync retry helpers.
 * Reference: Blueprint §2.3 (C5; E-08, E-09, E-10, E-13, ADR-005)
 * Flag: ns.ledger.v2
 */
import type { Grade, ShoppingLedgerRow, LedgerRow } from "../nutriscore";
import { getDB } from "./shared";
import { resolveProductMatch } from "./product-resolution";
import { interpretProduct, computeGradeFromProduct, resolveDisplayCategory } from "./grading";
import { retentionCutoff } from "../timeframes";
import { stageCartObservation } from "./telemetry";

export type { LedgerRow };

export type CartItemInput = {
  productId: string;
  product_name: string | null;
  quantity: number;
  priceSnapshot: number | null;
  retailer: string | null;
};

export function getRetentionCutoff(now = new Date()): number {
  return retentionCutoff(now);
}

// ── Feature Flag Evaluation ───────────────────────────────────────────────────
export function isLedgerV2Enabled(): boolean {
  if (typeof self !== "undefined" && (self as any).NutriFlags?.isEnabled) {
    return Boolean((self as any).NutriFlags.isEnabled("ns.ledger.v2"));
  }
  if (typeof globalThis !== "undefined" && (globalThis as any).__NUTRI_FLAGS__?.["ns.ledger.v2"] !== undefined) {
    return Boolean((globalThis as any).__NUTRI_FLAGS__["ns.ledger.v2"]);
  }
  return false;
}

export function validateCartItem(v: unknown): CartItemInput {
  if (!v || typeof v !== "object") throw new Error("INVALID_CART_ITEM");
  const i = v as Record<string, unknown>;
  if (typeof i.productId !== "string" || !i.productId.trim()) throw new Error("INVALID_PRODUCT_ID");
  const q = i.quantity == null ? 1 : Number(i.quantity);
  if (!Number.isFinite(q) || q <= 0) throw new Error("INVALID_QUANTITY");
  const p = i.priceSnapshot == null ? null : Number(i.priceSnapshot);
  if (p !== null && (!Number.isFinite(p) || p < 0)) throw new Error("INVALID_PRICE");
  return {
    productId: i.productId.trim(),
    product_name: typeof i.product_name === "string" ? i.product_name : null,
    quantity: q,
    priceSnapshot: p === 0 ? null : p,
    retailer: typeof i.retailer === "string" ? i.retailer : null,
  };
}

/**
 * Normalizes a stored ledger row on read, applying non-breaking defaults for
 * legacy records created prior to IndexedDB v19 (Blueprint §2.3 item 5).
 */
export function normalizeLedgerRow(row: any): LedgerRow {
  if (!row) return row;
  const gradeSnapshot = row.gradeSnapshot === "UNKNOWN" ? null : (row.gradeSnapshot ?? null);
  const scoringStatus = row.scoringStatus === "unmatched" ? "unmatched" :
    gradeSnapshot && ["scored", "computed", undefined].includes(row.scoringStatus) ? "scored" : "unscored";
  const unitPriceMinor =
    row.unitPriceMinor ?? (row.priceSnapshot != null ? Math.round(row.priceSnapshot * 100) : null);
  const priceSnapshot = row.priceSnapshot ?? (unitPriceMinor != null ? unitPriceMinor / 100 : null);
  const firstSeenAt = row.firstSeenAt || row.addedAt || Date.now();
  const updatedAt = row.updatedAt || row.addedAt || firstSeenAt;

  return {
    ...row,
    retailerProductId: row.retailerProductId || row.productId,
    productId: row.productId ?? null,
    quantity: row.quantity ?? 1,
    status: row.status || "in_cart",
    scoringStatus,
    gradeSnapshot,
    unitPriceMinor,
    priceSnapshot,
    category: row.category || "General",
    cartEpisodeId: row.cartEpisodeId || "legacy-episode",
    clientSeq: row.clientSeq ?? 0,
    versions: row.versions || { scoring: "v4", catalogue: "legacy", profile: null },
    firstSeenAt,
    updatedAt,
    addedAt: row.addedAt || firstSeenAt,
  };
}

/**
 * Atomically generates monotonic client sequence number per installation.
 * Uses Web Locks API ('ns-seq') to guarantee race-free serialization across tabs.
 */
export async function getNextClientSeq(): Promise<number> {
  const getAndIncrement = async (): Promise<number> => {
    let current: number;
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      const res = await chrome.storage.local.get("ns_client_seq");
      current = (Number(res?.ns_client_seq) || 0) + 1;
      await chrome.storage.local.set({ ns_client_seq: current });
    } else if (typeof localStorage !== "undefined") {
      const res = localStorage.getItem("ns_client_seq");
      current = (Number(res) || 0) + 1;
      localStorage.setItem("ns_client_seq", String(current));
    } else {
      if (!(globalThis as any).__NS_CLIENT_SEQ__) (globalThis as any).__NS_CLIENT_SEQ__ = 0;
      (globalThis as any).__NS_CLIENT_SEQ__ += 1;
      current = (globalThis as any).__NS_CLIENT_SEQ__;
    }
    return current;
  };

  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request("ns-seq", async () => {
      return getAndIncrement();
    });
  }
  return getAndIncrement();
}

/**
 * Generates or retrieves stable episode ID for the retailer shopping session.
 */
export function getOrCreateCartEpisodeId(retailer: string): string {
  const key = `ns_cart_episode_${retailer.toLowerCase()}`;
  if (typeof sessionStorage !== "undefined") {
    let ep = sessionStorage.getItem(key);
    if (!ep) {
      ep = `ep-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      sessionStorage.setItem(key, ep);
    }
    return ep;
  }
  if (typeof globalThis !== "undefined") {
    const g = globalThis as any;
    if (!g.__NS_EPISODES__) g.__NS_EPISODES__ = {};
    if (!g.__NS_EPISODES__[key]) {
      g.__NS_EPISODES__[key] = `ep-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    }
    return g.__NS_EPISODES__[key];
  }
  return `ep-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

// ── In-Memory Hysteresis Tracker for Removed Cart Items ───────────────────────
export const _consecutiveAbsentMap = new Map<string, number>();

export function resetConsecutiveAbsentTracker(): void {
  _consecutiveAbsentMap.clear();
}

// ── Ledger v2: applyCartSnapshot (Blueprint §2.3) ─────────────────────────────
/**
 * Applies adapter cart snapshot as a derived, versioned, bounded projection.
 *
 * Invariants Enforced:
 * 1. Single readwrite transaction over shopping_ledger.
 * 2. Set (not add) quantity for matched rows (E-08).
 * 3. Insert new rows (whether scored, unscored or unmatched; never skipped - E-09).
 * 4. Mark rows absent from two consecutive snapshots as 'removed' (hysteresis stops flapping).
 * 5. Monotonic clientSeq and episodeId recorded on each row (E-10).
 */
export async function applyCartSnapshot(
  retailer: string,
  snapshot: CartItemInput[] | any[],
  partial = false
): Promise<{ added: number; updated: number; removed: number }> {
  const db = await getDB();
  const ret = retailer?.trim().toUpperCase();
  if (!ret) throw new Error("INVALID_RETAILER");
  const now = Date.now();
  const clientSeq = await getNextClientSeq();
  if (!Array.isArray(snapshot)) throw new Error("INVALID_SNAPSHOT");
  const validatedItems = Array.from(new Map(snapshot.map(validateCartItem).map(i => [i.productId, i] as const)).values());
  // Finish all asynchronous lookups before opening a write transaction.
  const matches = await Promise.all(validatedItems.map(i =>
    resolveProductMatch(ret, i.productId, null, i.product_name).catch(() => null)));
  const lease = await (globalThis as any).NutriDevice?.current(ret);
  const snapshotProductIds = new Set(validatedItems.map(i => i.productId));

  let added = 0;
  let updated = 0;
  let removed = 0;

  const tx = db.transaction(["shopping_ledger", "telemetry_queue", "user_settings"], "readwrite");
  const store = tx.objectStore("shopping_ledger");
  const settings = tx.objectStore("user_settings");
  const episodeId = await settings.get("episode:" + ret) || crypto.randomUUID();
  await settings.put(episodeId, "episode:" + ret);

  // Query existing in_cart items
  const allActive: ShoppingLedgerRow[] = await (store.index("by-status") as any).getAll("in_cart");
  const activeInCart = allActive.filter(r => (r.retailer || "").toUpperCase() === ret);

  const activeMap = new Map<string, ShoppingLedgerRow>();
  for (const row of activeInCart) {
    const key = (row as any).retailerProductId || row.productId;
    activeMap.set(key, row);
  }

  // 2. Set (not add) quantity for matched rows; insert new rows
  for (const [index, item] of validatedItems.entries()) {
    const existing = activeMap.get(item.productId);
    if (existing) {
      existing.quantity = item.quantity; // SET, NEVER ADD (E-08)
      existing.priceSnapshot = item.priceSnapshot;
      (existing as any).unitPriceMinor = item.priceSnapshot == null ? null : Math.round(item.priceSnapshot * 100);
      (existing as any).updatedAt = now;
      (existing as any).clientSeq = clientSeq;
      (existing as any).cartEpisodeId = episodeId;
      await store.put(existing);
      updated++;
      _consecutiveAbsentMap.delete(`${ret}:${item.productId}`);
    } else {
      let scoringStatus: "scored" | "unscored" | "unmatched";
      let productId: string | null = null;
      let gradeSnapshot: Grade | null = null;
      let name = item.product_name || "Unknown Product";
      let category = "General";
      let nutrition = null;

      try {
        const matchResult = matches[index];
        if (matchResult?.matched && matchResult.product &&
            ["product_id", "url", "M1", "M2"].includes(matchResult.matchMethod)) {
          const p = matchResult.product;
          productId = String(p.Identity?.ProductID || p.productId || item.productId);
          name = p.Identity?.ProductName || p.GroceryProductName || p.name || item.product_name || name;
          category = resolveDisplayCategory(p);
          nutrition = {
            sodiumMg: p.Nutrition?.SodiumMG ?? null,
            sugarsG: p.Nutrition?.SugarsG ?? null,
            satFatG: p.Nutrition?.SaturatedFatG ?? null,
            potassiumMg: p.Nutrition?.PotassiumMG ?? p.Nutrition?.Potassium?.ValueMG ?? null,
            energyKcal: p.Nutrition?.EnergyKcal ?? (p.Nutrition?.EnergyKJ ? p.Nutrition?.EnergyKJ / 4.184 : null),
          };
          const interpretation = interpretProduct(p);
          if (interpretation.canDisplayGrade) {
            const gradeResult = computeGradeFromProduct(p);
            if (gradeResult.grade && gradeResult.grade !== "UNKNOWN") {
              scoringStatus = "scored";
              gradeSnapshot = gradeResult.grade;
            } else {
              scoringStatus = "unscored";
            }
          } else {
            scoringStatus = "unscored";
          }
        } else {
          scoringStatus = "unmatched";
        }
      } catch {
        scoringStatus = "unmatched";
      }

      const newRow: LedgerRow = {
        id: crypto.randomUUID(),
        retailer: ret,
        retailerProductId: item.productId,
        productId,
        name,
        quantity: item.quantity,
        status: "in_cart",
        scoringStatus,
        gradeSnapshot,
        unitPriceMinor: item.priceSnapshot != null ? Math.round(item.priceSnapshot * 100) : null,
        priceSnapshot: item.priceSnapshot,
        category,
        cartEpisodeId: episodeId,
        clientSeq,
        versions: {
          scoring: "v5",
          catalogue: "current",
          profile: null,
        },
        firstSeenAt: now,
        updatedAt: now,
        addedAt: now,
        nutritionSnapshot: nutrition,
      };

      const product = matches[index]?.product;
      await store.put({ ...newRow, verifiedSolid: scoringStatus === "scored" &&
        ["VERIFIED", "HIGH_CONFIDENCE"].includes(product?.Validation?.ReviewState) &&
        ["g", "kg"].includes(product?.Packaging?.PackSizeUnit?.toLowerCase()) } as any);
      added++;
      _consecutiveAbsentMap.delete(`${ret}:${item.productId}`);
    }
  }

  // 3. Mark rows absent from two consecutive snapshots as 'removed' (hysteresis stops flapping)
  for (const [prodId, existing] of activeMap.entries()) {
    if (!partial && !snapshotProductIds.has(prodId)) {
      const absentKey = `${ret}:${prodId}`;
      const count = (_consecutiveAbsentMap.get(absentKey) || 0) + 1;
      if (count >= 2) {
        existing.status = "removed";
        (existing as any).updatedAt = now;
        (existing as any).clientSeq = clientSeq;
        await store.put(existing);
        _consecutiveAbsentMap.delete(absentKey);
        removed++;
      } else {
        _consecutiveAbsentMap.set(absentKey, count);
      }
    }
  }

  const active = await store.index("by-status").getAll("in_cart");
  await stageCartObservation(tx, lease, ret, episodeId, clientSeq, "snapshot",
    active.filter(r => r.retailer?.toUpperCase() === ret));
  await tx.done;
  return { added, updated, removed };
}

/**
 * Persists an individual cart event.
 * Fixed under E-08: Sets quantity to last known instead of summing.
 */
export async function logCartEvent(row: ShoppingLedgerRow): Promise<void> {
  const db = await getDB();
  if (row.status === "in_cart") {
    const existing = await db.getFromIndex(
      "shopping_ledger",
      "by-retailer-product-status",
      [row.retailer, row.productId, "in_cart"] as any
    );
    if (existing && existing.id !== row.id) {
      // E-08: Set quantity (last known, never summed)
      existing.quantity = row.quantity || 1;
      if (row.priceSnapshot != null) existing.priceSnapshot = row.priceSnapshot;
      if ((row as any).unitPriceMinor != null) (existing as any).unitPriceMinor = (row as any).unitPriceMinor;
      (existing as any).updatedAt = (row as any).updatedAt || Date.now();
      await db.put("shopping_ledger", existing);
      return;
    }
  }
  await db.put("shopping_ledger", row);
}

export async function getAllEntries(): Promise<ShoppingLedgerRow[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex("shopping_ledger", "by-addedAt");
  return all.filter(r => r.addedAt >= retentionCutoff()).map(normalizeLedgerRow).reverse() as any;
}

export async function getEntriesInRange(start: number, end: number): Promise<ShoppingLedgerRow[]> {
  const db = await getDB();
  start = Math.max(start, retentionCutoff());
  if (end < start) return [];
  const range =
    typeof IDBKeyRange !== "undefined"
      ? IDBKeyRange.bound(start, end)
      : ({ lower: start, upper: end, lowerOpen: false, upperOpen: false } as any);
  const rows = await db.getAllFromIndex("shopping_ledger", "by-addedAt", range);
  return rows.map(normalizeLedgerRow).reverse() as any;
}

export async function getAllLedgerRows(): Promise<LedgerRow[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex("shopping_ledger", "by-addedAt");
  return all.filter(r => r.addedAt >= retentionCutoff()).map(normalizeLedgerRow).reverse();
}

// ── LOGIC-004: Cart diffing extracted as pure functions ─────────────────────

export type CartDiffResult = {
  updates: Array<{ row: ShoppingLedgerRow; newQuantity: number; newPrice: number | null; changed: boolean }>;
  processedIds: Set<string>;
};

export function diffCartState(
  activeInCart: ShoppingLedgerRow[],
  cartItems: CartItemInput[]
): CartDiffResult {
  const processedIds = new Set<string>();
  const updates: CartDiffResult["updates"] = [];

  for (const row of activeInCart) {
    const cartMatch = cartItems.find(c => c.productId === row.productId);
    if (!cartMatch) continue;

    const changed =
      row.quantity !== cartMatch.quantity ||
      row.priceSnapshot !== cartMatch.priceSnapshot;

    updates.push({
      row,
      newQuantity: cartMatch.quantity,
      newPrice: cartMatch.priceSnapshot ?? null,
      changed,
    });
    processedIds.add(cartMatch.productId);
  }

  return { updates, processedIds };
}

export async function syncCart(retailer: string, cartItems: any[]): Promise<void> {
  await applyCartSnapshot(retailer, cartItems);
}

async function transition(retailer: string, status: "removed" | "purchased", productId?: string) {
  const ret = retailer?.trim().toUpperCase();
  if (!ret) throw new Error("INVALID_RETAILER");
  const db = await getDB();
  const lease = await (globalThis as any).NutriDevice?.current(ret);
  const seq = await getNextClientSeq();
  const tx = db.transaction(["shopping_ledger", "telemetry_queue", "user_settings"], "readwrite");
  const ledger = tx.objectStore("shopping_ledger");
  const settings = tx.objectStore("user_settings");
  const rows = (await ledger.index("by-status").getAll("in_cart")).map(normalizeLedgerRow)
    .filter(r => r.retailer?.toUpperCase() === ret && (r.addedAt ?? 0) >= retentionCutoff() &&
      (productId === undefined || r.retailerProductId === productId || r.productId === productId));
  for (const row of rows) {
    await ledger.put({ ...row, status, clientSeq: seq, updatedAt: Date.now(),
      purchaseEvidence: status === "purchased" ? "inferred" : null } as any);
    _consecutiveAbsentMap.delete(ret + ":" + row.retailerProductId);
  }
  if (rows.length) {
    const episode = await settings.get("episode:" + ret) || rows[0].cartEpisodeId;
    await stageCartObservation(tx, lease, ret, episode, seq, status === "purchased" ? "inferred" : "removed", rows);
    if (!productId) await settings.delete("episode:" + ret);
  }
  await tx.done;
  return rows.length;
}

export function removeCartItem(retailer: string, productId: string) {
  if (!productId?.trim()) throw new Error("INVALID_PRODUCT_ID");
  return transition(retailer, "removed", productId);
}

export function clearCartItems(retailer: string) {
  return transition(retailer, "removed");
}

export function markCartPurchased(retailer: string) {
  return transition(retailer, "purchased");
}

/**
 * Deduplicates active in_cart items.
 * Fixed under E-08: Keeps the last-writer row by updatedAt instead of summing quantities.
 */
export async function dedupeActiveCartItems(dbInstance?: any): Promise<void> {
  const db = dbInstance || await getDB();
  const activeItems: ShoppingLedgerRow[] = await db.getAllFromIndex(
    "shopping_ledger",
    "by-status",
    "in_cart" as any
  );

  const map = new Map<string, ShoppingLedgerRow>();
  const toDelete: string[] = [];

  for (const item of activeItems) {
    const key = `${item.retailer}-${item.productId}`;
    if (map.has(key)) {
      const existing = map.get(key)!;
      // E-08: Keep the last-writer row by updatedAt/addedAt instead of summing
      const itemTime = (item as any).updatedAt || item.addedAt || 0;
      const existingTime = (existing as any).updatedAt || existing.addedAt || 0;
      if (itemTime > existingTime) {
        toDelete.push(existing.id);
        map.set(key, item);
      } else {
        toDelete.push(item.id);
      }
    } else {
      map.set(key, item);
    }
  }

  if (toDelete.length > 0) {
    const tx = db.transaction("shopping_ledger", "readwrite");
    const store = tx.store;
    for (const existing of map.values()) {
      await store.put(existing);
    }
    for (const id of toDelete) {
      await store.delete(id);
    }
    await tx.done;
  }
}

export async function deleteLedgerEntry(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("shopping_ledger", id);
}

/**
 * ADR-005, Decision 4 & §4.10: 3 Calendar Months Device Storage Ceiling
 * Purges shopping ledger entries older than the cutoff timestamp (default: 3 calendar months).
 * The boundary row is kept. Also purges matching expired pending_cart_syncs and shopping_history.
 */
export async function purgeLedgerOlderThan(cutoff?: number): Promise<number> {
  const db = await getDB();
  const actualCutoff = Math.max(cutoff ?? 0, retentionCutoff());
  const range =
    typeof IDBKeyRange !== "undefined"
      ? IDBKeyRange.upperBound(actualCutoff, true)
      : ({ upper: actualCutoff, upperOpen: true } as any);
  const tx = db.transaction("shopping_ledger", "readwrite");
  const index = tx.store.index("by-addedAt");
  let cursor = await index.openCursor(range);
  let count = 0;
  while (cursor) {
    await cursor.delete();
    count++;
    cursor = await cursor.continue();
  }
  await tx.done;

  // Multi-store retention cleanup across auxiliary caches
  try {
    if (db.objectStoreNames.contains("pending_cart_syncs")) {
      const syncTx = db.transaction("pending_cart_syncs", "readwrite");
      let syncCursor = await syncTx.store.openCursor();
      while (syncCursor) {
        if (syncCursor.value.savedAt && syncCursor.value.savedAt < actualCutoff) {
          await syncCursor.delete();
        }
        syncCursor = await syncCursor.continue();
      }
      await syncTx.done;
    }
    if (db.objectStoreNames.contains("shopping_history" as any)) {
      const histTx = db.transaction("shopping_history" as any, "readwrite");
      let histCursor = await histTx.store.openCursor();
      while (histCursor) {
        if (histCursor.value.viewedAt && histCursor.value.viewedAt < actualCutoff) {
          await histCursor.delete();
        }
        histCursor = await histCursor.continue();
      }
      await histTx.done;
    }
  } catch (err) {
    console.debug("[Cart] Auxiliary store purge skipped:", err);
  }

  return count;
}

/**
 * Retrieves shopping ledger entries added on or after the start timestamp.
 */
export async function getEntriesSince(start: number): Promise<ShoppingLedgerRow[]> {
  const db = await getDB();
  start = Math.max(start, retentionCutoff());
  const range =
    typeof IDBKeyRange !== "undefined"
      ? IDBKeyRange.lowerBound(start)
      : ({ lower: start, lowerOpen: false } as any);
  const all = await db.getAllFromIndex("shopping_ledger", "by-addedAt", range);
  return all.map(normalizeLedgerRow).reverse() as any; // newest first
}

/**
 * Computes Coverage C and unscored spend share for the Adherence and Variance Engine
 * (Blueprint §2.3 item 4, §3.1, §3.3).
 */
export function computeCartCoverage(rows: Array<ShoppingLedgerRow | LedgerRow>): {
  status: "insufficient_data" | "measured";
  coverageC: number;
  unscoredShare: number;
  totalSpendMinor: number;
  scoredSpendMinor: number;
  unscoredSpendMinor: number;
  unmatchedSpendMinor: number;
} {
  let totalSpendMinor = 0;
  let scoredSpendMinor = 0;
  let unscoredSpendMinor = 0;
  let unmatchedSpendMinor = 0;

  let missingPrice = false;
  for (const row of rows) {
    const qty = row.quantity || 1;
    const priceMinor =
      (row as any).unitPriceMinor ??
      (row.priceSnapshot != null ? Math.round(row.priceSnapshot * 100) : 0);
    if (!Number.isFinite(priceMinor) || priceMinor <= 0) { missingPrice = true; continue; }
    const itemSpend = qty * priceMinor;
    totalSpendMinor += itemSpend;

    const status = normalizeLedgerRow(row).scoringStatus;
    if (status === "scored") {
      scoredSpendMinor += itemSpend;
    } else if (status === "unscored") {
      unscoredSpendMinor += itemSpend;
    } else if (status === "unmatched") {
      unmatchedSpendMinor += itemSpend;
    } else {
      unscoredSpendMinor += itemSpend;
    }
  }

  const coverageC = totalSpendMinor > 0 && !missingPrice ? Number((scoredSpendMinor / totalSpendMinor).toFixed(4)) : 0;
  const unscoredShare =
    totalSpendMinor > 0 ? Number(((unscoredSpendMinor + unmatchedSpendMinor) / totalSpendMinor).toFixed(4)) : 0;

  return {
    status: coverageC < 0.7 ? "insufficient_data" : "measured",
    coverageC,
    unscoredShare,
    totalSpendMinor,
    scoredSpendMinor,
    unscoredSpendMinor,
    unmatchedSpendMinor,
  };
}

// ── M2: Pending cart-sync helpers (SW-termination-resilient alarm retry) ─────

export async function savePendingCartSync(
  payload: { retailer: string; items: any[] }
): Promise<string> {
  const db = await getDB();
  const id = payload.retailer; // stable, bounded key
  await db.put("pending_cart_syncs", {
    id,
    retailer: payload.retailer,
    items: payload.items,
    savedAt: Date.now(),
  });
  return id;
}

export async function clearPendingCartSync(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("pending_cart_syncs", id);
}

export async function getPendingCartSyncs(): Promise<
  Array<{ id: string; retailer: string; items: any[]; savedAt: number }>
> {
  const db = await getDB();
  return db.getAll("pending_cart_syncs");
}
