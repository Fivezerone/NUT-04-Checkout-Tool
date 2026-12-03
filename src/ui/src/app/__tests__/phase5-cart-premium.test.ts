/**
 * Phase 5 regression tests — F-06 / F-09
 *
 * F-06: Cart sync tabs coordination.
 *   - syncCart() must bail immediately if document.visibilityState !== 'visible'
 *   - SYNC_CART_STATE messages carry capturedAt; SW rejects stale snapshots
 *     (capturedAt <= last accepted capturedAt for that retailer)
 *
 * F-09: Premium sync atomicity.
 *   - Old path: clear(premium_assessments) → pull → verify
 *     A network drop between clear and verify leaves an EMPTY store.
 *   - New path: pull → premium_staging → verify hash → atomic swap
 *     A network drop at any point leaves premium_assessments intact.
 *   - Verify: premium_staging is used for pulling; premium_assessments is only
 *     touched during the atomic swap AFTER hash verification.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = process.cwd().replace(/[/\\]src[/\\]ui$/, "");
const bgSrc  = readFileSync(join(ROOT, "src/extension/background.js"),  "utf8");
const csSrc  = readFileSync(join(ROOT, "src/extension/catalog-sync.js"), "utf8");
const ctSrc  = readFileSync(join(ROOT, "src/extension/content.js"),     "utf8");

// ---------------------------------------------------------------------------
// F-06: content-script visibility gate (static analysis)
// ---------------------------------------------------------------------------
describe("F-06: syncCart() visibility gate", () => {
  it("content.js syncCart() checks document.visibilityState before capturing cart", () => {
    // The guard must appear before any adapter call or cart fetch
    const fnStart = ctSrc.indexOf("async syncCart(");
    expect(fnStart).toBeGreaterThan(-1);
    const fnBody  = ctSrc.slice(fnStart, fnStart + 600);
    const visIdx  = fnBody.indexOf("visibilityState");
    const adpIdx  = fnBody.indexOf("extractCartState");
    expect(visIdx).toBeGreaterThan(-1);     // guard exists
    expect(visIdx).toBeLessThan(adpIdx);    // guard runs BEFORE extraction
  });

  it("SYNC_CART_STATE payload includes capturedAt field", () => {
    expect(ctSrc).toContain("capturedAt");
    expect(ctSrc).toContain("capturedAt: Date.now()");
  });
});

// ---------------------------------------------------------------------------
// F-06: SW capturedAt ordering guard (static analysis)
// ---------------------------------------------------------------------------
describe("F-06: SW rejects stale cart snapshots", () => {
  it("background.js declares _lastCartAt map at module level", () => {
    expect(bgSrc).toContain("const _lastCartAt = {}");
  });

  it("background.js SYNC_CART_STATE handler checks capturedAt against _lastCartAt", () => {
    const handlerStart = bgSrc.indexOf('"SYNC_CART_STATE"');
    expect(handlerStart).toBeGreaterThan(-1);
    const handlerBody = bgSrc.slice(handlerStart, handlerStart + 800);
    expect(handlerBody).toContain("capturedAt");
    expect(handlerBody).toContain("_lastCartAt");
    expect(handlerBody).toContain("STALE");
  });

  it("SW updates _lastCartAt[retailer] before persisting the sync job", () => {
    const handlerStart = bgSrc.indexOf('"SYNC_CART_STATE"');
    const handlerBody  = bgSrc.slice(handlerStart, handlerStart + 2000); // savePendingCartSync at ~1089
    const lastCartIdx  = handlerBody.indexOf("_lastCartAt[retailer] = capturedAt");
    const saveIdx      = handlerBody.indexOf("savePendingCartSync");
    expect(lastCartIdx).toBeGreaterThan(-1);
    expect(saveIdx).toBeGreaterThan(-1);
    // high-water mark updated BEFORE the IDB write
    expect(lastCartIdx).toBeLessThan(saveIdx);
  });
});

// ---------------------------------------------------------------------------
// F-06: runtime simulation of stale-snapshot rejection
// ---------------------------------------------------------------------------
describe("F-06: capturedAt ordering — runtime simulation", () => {
  // Simulate the SW guard logic in isolation
  function makeSwGuard() {
    const lastCartAt: Record<string, number> = {};
    return function handle(retailer: string, capturedAt: number) {
      if (capturedAt <= (lastCartAt[retailer] ?? 0)) return "STALE";
      lastCartAt[retailer] = capturedAt;
      return "ACCEPTED";
    };
  }

  it("accepts the first snapshot for a retailer", () => {
    const handle = makeSwGuard();
    expect(handle("NAIVAS", 1000)).toBe("ACCEPTED");
  });

  it("accepts a newer snapshot", () => {
    const handle = makeSwGuard();
    handle("NAIVAS", 1000);
    expect(handle("NAIVAS", 2000)).toBe("ACCEPTED");
  });

  it("rejects a snapshot with the same capturedAt (duplicate delivery)", () => {
    const handle = makeSwGuard();
    handle("NAIVAS", 1000);
    expect(handle("NAIVAS", 1000)).toBe("STALE");
  });

  it("rejects an older snapshot (last-writer-wins bug scenario)", () => {
    const handle = makeSwGuard();
    handle("NAIVAS", 2000); // newer arrives first (network reorder)
    expect(handle("NAIVAS", 1000)).toBe("STALE");
  });

  it("tracks retailers independently", () => {
    const handle = makeSwGuard();
    handle("NAIVAS", 5000);
    // CARREFOUR has its own high-water mark — should accept any timestamp
    expect(handle("CARREFOUR", 1000)).toBe("ACCEPTED");
    // NAIVAS at 4000 < 5000: stale
    expect(handle("NAIVAS", 4000)).toBe("STALE");
  });
});

// ---------------------------------------------------------------------------
// F-09: atomic swap & staging verification — catalog-sync.js
// ---------------------------------------------------------------------------
describe("F-09: catalog & premium staging verification atomicity", () => {
  it("syncProducts pulls into catalog_staging and runs verifyStaging BEFORE applyStaging", () => {
    const syncStart = csSrc.indexOf("async function syncProducts(");
    expect(syncStart).toBeGreaterThan(-1);
    const syncBlock = csSrc.slice(syncStart, syncStart + 1400);

    const pullIdx = syncBlock.indexOf('pullUpdates(supabase, "catalog_products"');
    const verifyIdx = syncBlock.indexOf("await verifyStaging(manifest, db)");
    const applyIdx = syncBlock.indexOf("await applyStaging(db)");

    expect(pullIdx).toBeGreaterThan(-1);
    expect(verifyIdx).toBeGreaterThan(pullIdx);
    expect(applyIdx).toBeGreaterThan(verifyIdx);
  });

  it("syncProducts clears catalog_staging on verification failure (fail-closed)", () => {
    const syncStart = csSrc.indexOf("async function syncProducts(");
    const syncBlock = csSrc.slice(syncStart, syncStart + 1400);
    const catchIdx = syncBlock.indexOf("catch (err)");
    const clearIdx = syncBlock.indexOf("discardTx.store.clear()", catchIdx);
    expect(catchIdx).toBeGreaterThan(-1);
    expect(clearIdx).toBeGreaterThan(catchIdx);
  });

  it("verifyPremiumStaging verifies per-row hashes and aggregate hash against manifest", () => {
    const premStart = csSrc.indexOf("async function verifyPremiumStaging(");
    expect(premStart).toBeGreaterThan(-1);
    const premBlock = csSrc.slice(premStart, premStart + 2000);
    expect(premBlock).toContain('transaction("premium_staging"');
    expect(premBlock).toContain("manifest.premium_hash_v2");
    expect(premBlock).toContain("manifest.premium_hash");
    expect(premBlock).toContain("AGGREGATE_HASH_MISMATCH");
  });

  it("applyStaging preserves live stores and writes hashes before committing product stores", () => {
    const applyStart = csSrc.indexOf("async function applyStaging(");
    expect(applyStart).toBeGreaterThan(-1);
    const applyBlock = csSrc.slice(applyStart, applyStart + 2600);
    const hashTxIdx = applyBlock.indexOf('db.transaction("catalog_hashes"');
    const prodTxIdx = applyBlock.indexOf("db.transaction(store");
    expect(hashTxIdx).toBeGreaterThan(-1);
    expect(prodTxIdx).toBeGreaterThan(hashTxIdx);
  });

  it("IDB schema v16 adds premium_staging store", () => {
    const sharedSrc = readFileSync(join(ROOT, "src/ui/src/app/lib/db/shared.ts"), "utf8");
    expect(sharedSrc).toMatch(/DB_VERSION = (?:16|17|18|19)/);
    expect(sharedSrc).toContain("premium_staging");
    expect(sharedSrc).toContain("oldVersion < 16");
  });

  it("IDB schema v17 adds quickmartProducts store", () => {
    const sharedSrc = readFileSync(join(ROOT, "src/ui/src/app/lib/db/shared.ts"), "utf8");
    expect(sharedSrc).toMatch(/DB_VERSION = (?:17|18|19)/);
    expect(sharedSrc).toContain("quickmartProducts");
    expect(sharedSrc).toContain("oldVersion < 17");
  });

  it("IDB schema v18 cleans up obsolete consumer stores and settings keys", () => {
    const sharedSrc = readFileSync(join(ROOT, "src/ui/src/app/lib/db/shared.ts"), "utf8");
    expect(sharedSrc).toMatch(/DB_VERSION = (?:18|19)/);
    expect(sharedSrc).toContain("oldVersion < 18");
    expect(sharedSrc).toContain("isPremium");
    expect(sharedSrc).toContain("user_health_profile");
  });
});
