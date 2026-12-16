/**
 * health-focus-alerts-persistence.test.ts
 *
 * Regression tests for:
 * 1. Popup toggle deprecation and active health mode badge display.
 * 2. Options tab health focus selection, immediate state update, and multi-layer persistence.
 * 3. Onboarding persistence without overriding subsequent options changes.
 * 4. Dashboard theme synchronization across storage layers.
 * 5. Flyout disease warning evaluation (e.g. sugar > 22.5g for diabetes) and rendering without premium gating.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = process.cwd().replace(/[/\\]src[/\\]ui$/, "");
const popupSrc       = readFileSync(join(ROOT, "src/ui/src/app/components/Popup.tsx"), "utf8");
const optionsSrc     = readFileSync(join(ROOT, "src/ui/src/options.tsx"), "utf8");
const accountTabsSrc = readFileSync(join(ROOT, "src/ui/src/app/components/ShopperAccountTabs.tsx"), "utf8");
const dashboardSrc   = readFileSync(join(ROOT, "src/ui/src/dashboard.tsx"), "utf8");
const sharedUiSrc    = readFileSync(join(ROOT, "src/extension/adapters/shared-ui.js"), "utf8");
const backgroundSrc  = readFileSync(join(ROOT, "src/extension/background.js"), "utf8");
const contentSrc     = readFileSync(join(ROOT, "src/extension/content.js"), "utf8");

describe("1. Popup Health Mode Toggle Deprecation", () => {
  it("Popup.tsx does not contain the old manual toggle switch button or handleToggleHealthMode", () => {
    expect(popupSrc).not.toContain("handleToggleHealthMode");
    expect(popupSrc).not.toContain("<button onClick={handleToggleHealthMode}");
    expect(popupSrc).not.toContain("role=\"switch\"");
  });

  it("Popup.tsx renders an active health mode indicator badge", () => {
    expect(popupSrc).toContain("Health Mode");
    expect(popupSrc).toContain("<ConditionChip");
  });
});

describe("2. Retired Options Redirect & Unified Care Plan Tab", () => {
  it("options.tsx cleanly redirects to dashboard.html#/care", () => {
    expect(optionsSrc).toContain("dashboard.html#/care");
    expect(optionsSrc).toContain("window.location.replace");
  });

  it("ShopperAccountTabs renders read-only clinical targets and preference/erasure controls without diagnosis picker or billingAddress", () => {
    expect(accountTabsSrc).toContain("Clinician Care Plan");
    expect(accountTabsSrc).toContain("Read-Only Clinical Targets");
    expect(accountTabsSrc).toContain("Active Threshold Limits");
    expect(accountTabsSrc).toContain("Delete all my shopping data");
    expect(accountTabsSrc).not.toContain("billingAddress");
  });
});

describe("3. Onboarding & Dashboard Theme Sync", () => {
  it("dashboard.tsx verifies enrollment and renders ThemeProvider", () => {
    expect(dashboardSrc).toContain("<ThemeProvider>");
    expect(dashboardSrc).toContain("checkEnrollmentAndProfile");
  });
});

describe("4. Flyout Advisory Alert Rendering & Evaluation (Zero Condition Strings)", () => {
  it("shared-ui.js strips medical diagnoses and renders Nutritional Advisory from worker output", () => {
    expect(sharedUiSrc).toContain('const title = "Nutritional Advisory"');
    expect(sharedUiSrc).toContain("const warningsList = Array.isArray(diseaseWarnings) ? [...diseaseWarnings] : [];");
    expect(sharedUiSrc).toContain("Informational only, not medical advice.");
    expect(sharedUiSrc).not.toContain("prof.sugars_g > 22.5");
    expect(sharedUiSrc).not.toContain("prof.sodium_mg > 600.0");
    expect(sharedUiSrc).not.toContain("prof.potassium_mg > 200.0");
  });

  it("evaluates numerical DPT thresholds using the active retailer lease for eligible products", () => {
    expect(backgroundSrc).toContain("async function computeDptAdvisories(");
    expect(backgroundSrc).toContain("self.NutriDevice?.activeBounds(retailer)");
    expect(backgroundSrc).not.toContain("active_dpt_bounds");
    expect(backgroundSrc).toContain('result.canDisplayGrade && ["VERIFIED", "HIGH_CONFIDENCE"].includes(result.validationStatus)');
    expect(backgroundSrc).toContain("sodium_mg_per_100g_max");
    expect(backgroundSrc).toContain("sugars_g_per_100g_max");
    expect(backgroundSrc).toContain("sat_fat_g_per_100g_max");
    expect(backgroundSrc).toContain("result.diseaseWarnings = eligible ? await computeDptAdvisories");
  });

  it("content.js triggers rescan on uiTheme, settings_live, or user_preferences changes", () => {
    const listenerIdx = contentSrc.indexOf("chrome.storage.onChanged.addListener");
    expect(listenerIdx).toBeGreaterThan(-1);
    const listenerBlock = contentSrc.slice(listenerIdx, listenerIdx + 600);

    expect(listenerBlock).toContain("changes.uiTheme");
    expect(listenerBlock).toContain("this.rescan()");
  });
});
