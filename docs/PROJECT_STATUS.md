# Project status

**16 December 2026 · Release blocked on both platforms.** This is the current delivery record. All 16 transformation tickets have implementation work. None has complete end-to-end acceptance. [The roadmap](ROADMAP.md) defines the remaining tests and dependencies.

## What has been done

| Area                                        | Implemented and inspectable                                                                                                                                                                                                         | Evidence boundary                                                                                                                                                                                                                          |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Product scoring · N04-01/02                 | Shared category kernel, unit checks, display gate, three pinned snapshots, collision quarantine and Android asset generator                                                                                                         | [Conversion and catalogue checks](../scripts/verify-validation-suite.mjs) and [mutation tests](../src/ui/src/app/__tests__/transformation-v2.test.ts) exercise local inputs. Independent scoring workbook and licensed prices remain open. |
| Linking and clinical state · N04-03/04      | Single-use link, device proof, temporary signed limits, clinical revisions, review decisions and outbox                                                                                                                             | [Synthetic HTTP tests](../src/ui/src/app/__tests__/wave1-security-regressions.test.ts) cover competing redemptions with an in-memory store. [Tenant checks](../db/tests/tenant-boundaries.sql) use disposable PostgreSQL.                  |
| Consent and release controls · N04-05/06/07 | Purpose-specific receipts, withdrawal checks, signed events, role and zone policy, audited decisions and aggregate release budget                                                                                                   | [Policy examples](../policy/boundaries_test.rego) and [release tests](../src/ui/src/app/__tests__/wave4-enclaves-quorum-breakglass.test.ts) use synthetic decisions and keys. Four quarterly charges consume one annual tenant budget.     |
| Chrome · N04-08                             | Retailer adapters, scoped card rescans, cancellation of stale replies, protected paths, shopper pages and CAD                                                                                                                       | [Scanner tests](../e2e/acceptance-t03-t06-t08-t13.spec.ts) and [surface tests](../e2e/extension-and-surfaces.spec.ts) run in Chromium against fixtures.                                                                                    |
| Orders · N04-09                             | Signed imports, receipt and event checks, product and price versions, immutable order revisions and batch worker                                                                                                                    | [Worked basket](../src/ui/src/app/__tests__/p2-scoring-adaptation-bff.test.ts) yields AS 57.5 and VS 0.28 for seven 100 g units over seven days. This verifies arithmetic only.                                                            |
| Android · N04-10                            | [Shopper screen](../android/app/src/main/kotlin/ke/co/nutriscore/android/MainActivity.kt), shared text, barcode handoff, local quantity controls, purchase declaration, temporary linking, disabled backups and conditional signing | Source inspected. The web pipeline does not compile Kotlin or install an APK.                                                                                                                                                              |
| Care and alternatives · N04-11/12           | [Hospital review](../src/ui/src/cad/views/HospitalDigestAdaptationView.tsx) and [eligibility-first ranking](../services/api/src/analytics/recommender.mjs)                                                                          | Browser comparison currently presents one same-store option under restrictive ingredient, price, stock and pack checks. Clinical changes remain advisory.                                                                                  |
| Evaluation and reporting · N04-13–16        | [Qualification rules](../services/api/src/analytics/qualification.mjs), [quarterly recipient view](../src/ui/src/cad/views/CommercialInsightsView.tsx) and [signed evidence ingestion](../scripts/evidence.mjs)                     | Synthetic inputs exercise thresholds, review holds, withdrawals and reversals. No pilot outcomes, actual payments, load drill or model deployment are established.                                                                         |

## Verification record

| Local check        | Result                                                                                                                        | Limit                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `.\bin\nut.ps1 ci` | 1,046 Vitest tests in 81 files, 75 OPA checks, build and distribution gates passed. ESLint reported warnings and zero errors. | Includes the disposable migration and tenant check. Browser and Android runs are separate.                                                |
| Route inventory    | 70 PEP-guarded, 14 legacy-guarded, 32 public-reviewed, zero unguarded                                                         | Static classification cannot establish all role, request and field combinations.                                                          |
| Docker Playwright  | 7 passed. Measured p95 was 21.1 ms for the 100-card fixture with local scoring replies.                                       | Reused cards, teardown, sensitive paths, C2 purge directive, offline fallback, keyboard, layouts and axe checks. No live retailer timing. |
| Scoring            | 20 internal conversion cases with zero mismatches. Two sets of 10,000 unit or missing-field mutations tested.                 | The internal basket calculation uses supplied points. Independent grade validation is pending.                                            |

The previous [container workflow](https://github.com/Fivezerone/NUT-04-Checkout-Tool/actions/runs/49784156464) and [CI/CD workflow](https://github.com/Fivezerone/NUT-04-Checkout-Tool/actions/runs/49784156642) passed for `11ce4425`. Publication was skipped. Check [Actions](https://github.com/Fivezerone/NUT-04-Checkout-Tool/actions) by full commit ID for subsequent runs.

### Catalogue coverage

First 500 rows per store in file order, including incomplete records. Display requires a unique store ID, a score and permission to show it. Unknown mass is counted separately.

| Store     | Evaluated | Displayable | Confirmed | Ungraded | Unknown mass |
| --------- | --------: | ----------: | --------: | -------: | -----------: |
| Carrefour |       500 |    2 (0.4%) |         0 |      498 |          500 |
| Naivas    |       500 |   12 (2.4%) |         0 |      488 |          500 |
| Quickmart |       500 |      0 (0%) |         0 |      500 |          500 |

Only **14 of 1,500** sampled rows have a displayable grade. None of these samples reaches the 80% priority-listing target. No priority sample has been certified. Carrefour IDs `28347`, `28356`, `28357`, `28358` and `28360` remain excluded on both sides of each collision.

## In progress

- **Identity and authorization.** The production tenant-switch approval consumer, route-by-route shadow comparisons, actual restricted database connections, key custody and multi-replica behavior need proof. The local approval provider is a fixture.
- **Browser and pipeline integration.** Verify collection and deletion across offline devices, revocation routes and competing uploads. Reconcile corrected orders through all reporting layers for 14 populated days. Keep collection in shadow.
- **Android integration.** The `:feature:cart`, `:feature:search` and `:feature:settings` modules contain build scaffolding. The active UI lives in `:app`. Room, Retrofit and DataStore exist separately. The app lacks verified purchase upload parity, a dedicated Docker Android build target and device test evidence.

## Pending and blocked

| Decision                          | Required before proceeding                                                                                                                                                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clinical and partner use          | Independent workbook, licensed product and price evidence, hospital sandbox parity, consent drills and reviewed clinical guidance                                                                                                   |
| Chrome publication                | [Launch registry](../compliance/launch.json) has a pending DPIA and unresolved approvals. [Graphic registration](../src/shared/assets/nutriscore/manifest.json) is pending. Signed qualification and live page evidence are absent. |
| Android publication               | Signed APK/AAB evidence, two approved device tiers, target SDK migration and store review. See [release guide](android-app/RELEASE.md).                                                                                             |
| Data export, evaluation and scale | Independent statistics and privacy review, signed releases, controlled enrollment, observed outcomes, failover and restore evidence, and separate model decisions                                                                   |

Update this file with the commit, command, denominator, result and remaining uncertainty when evidence changes. Keep external approvals with their designated custodian.
