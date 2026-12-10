# NutriScore Android (NUT-04): End-to-End Design and Development Strategy

*Prepared 6 December 2026 from ANDROID\_PRODUCT\_AND\_TECH\_SPEC.md, repo\_arch.md and the earlier research report (Android App Development: Technical and Operational Requirements). Every decision carries a reference tag, and every conflict, gap and assumption is numbered so it can be closed in Phase 0.*

## 0. How to read this document

**Reference tags.** \[SPEC §n\] is section n of ANDROID\_PRODUCT\_AND\_TECH\_SPEC.md. \[ARCH §n\] is section n of repo\_arch.md. \[RES §n\] is section n of the earlier research report (its 1.1 is the compliance calendar). \[DECK sN\] is slide N of the NutriScore Checkout Tool deck in the project files. \[WEB: x\] is a source I checked on 6 Dec 2026. IDs: C-nn conflict, G-nn gap, D-nn decision, A-nn assumption.

**What the inputs actually contain.** repo\_arch.md is a tool-session log followed by a near-verbatim copy of the SPEC (same five sections and tables; wording differs in places, for example the 85% claim is grocery spend in one and transactions in the other). It has no Android module tree, no CI definition and no naming rules. The layout facts it does reveal are: an android/ root with app/, core/network/ and gradle/libs.versions.toml; package root ke.co.nutriscore with sources under src/main/kotlin; Docs/adr/ for decisions; compliance/manifest-permissions.lock.json for permission locking; scripts/check-budget.mjs for size budgets; infra/ for Caddy and Keycloak \[ARCH §2, §4\]. The companion plan and blueprint it cites, libs.versions.toml, 0001\_baseline.sql, dpt.ts and catalog-sync.js were read in that earlier session but are not in what I received. So I reuse only names the documents confirm, tag everything else as an assumption, and do not invent version numbers I have not verified.

## 1. Executive Architectural Blueprint

### 1.1 Tech stack lock-in

| Item | Lock | Basis |
| --- | --- | --- |
| minSdk | 26 | \[SPEC §5\]; 2 to 4 GB budget devices; java.time is native from API 26 so no desugaring; StrongBox used opportunistically (API 28+) |
| compileSdk | 37 (Android 17) | \[RES §3\]; build against current APIs while targeting 36 |
| targetSdk | 36 now; 37 on a Phase 4 branch, merged before Aug 2027. Never 34 | C-01; \[RES §1.1\] |
| Kotlin | 2.4.21, JVM toolchain 17; move to 2.5.x after Phase 2 | \[RES §4\]; 2.4.21 shipped 8 Oct 2026 and 2.5.0 on 2 Dec 2026 \[WEB: Kotlin releases\] |
| AGP and IDE | AGP 9.5.x, Android Studio Rabbit 2 (2026.2.2); Gradle wrapper at the minimum AGP 9.5 requires; JDK 17 | \[WEB: Studio releases\]; the AGP 9.2 table lists JDK 17 as the minimum. Gradle and JDK minimums for 9.5 are P0-VERIFY |
| UI | Jetpack Compose only, Material 3, Compose BOM current at lock date (2026.11.01 in Google’s setup guide; Compose 1.13.1 and Material 3 1.5.0 listed on 2 Dec); Glance for the widget; XML only for manifest resources | \[SPEC §3\] |
| Pattern | MVVM with unidirectional data flow and an MVI-style contract (UiState, UiEvent, UiEffect) | \[SPEC §3 names GradeBadge, bottom sheets, dialogs\]; \[RES §4\] |
| DI | Hilt with KSP; Provider and Lazy wrappers for Keystore, Tink and Room | \[RES §4\]; cold-start budget \[SPEC §5\] |
| Concurrency | Coroutines and Flow; injected dispatchers; StateFlow for state, Channel for effects | \[RES §4\] |
| Navigation | Navigation Compose with type-safe serializable routes; Navigation 3 re-evaluated at Phase 4 | \[RES §4\] |
| Storage | Room in two databases; typed DataStore with Tink AEAD serializers; no EncryptedSharedPreferences; no SQLCipher in v1 | D-03, D-11, D-13, C-07 |
| Network | OkHttp with okhttp-brotli (already in libs.versions.toml), Retrofit, kotlinx.serialization | \[SPEC §4\] |
| Auth | AppAuth-Android with Custom Tabs, wrapped in an AuthGateway interface | \[SPEC §4\]; C-20 |
| Crypto | Tink-android (Ed25519 verify, AES-GCM AEAD) and AndroidKeyStore ES256 | \[SPEC §3\] |
| Camera and decode | CameraX; BarcodeDecoder port; default engine ZXing-cpp | D-02 |
| Background | WorkManager with Hilt workers; no foreground services | \[SPEC §3, §5\] |
| Observability | No Firebase or Google analytics; first-party telemetry only; release builds log nothing | D-12 |
| Tests | JUnit4, kotlin.test, Turbine, MockK, Robolectric (sparingly), Compose test, MockWebServer, Macrobenchmark | \[SPEC §5\]; \[RES §8\] |
| Flavors | dev (emulator host 10.0.2.2 on :8080, cleartext only in debug), staging, prod; build types debug, release, benchmark | \[SPEC §4 dev port\] |

**Version catalog structure** (android/gradle/libs.versions.toml, already present \[ARCH §4\]). Sections: versions, libraries, bundles, plugins. Version keys: agp, kotlin, ksp, composeBom, hilt, room, datastore, workmanager, camerax, okhttp, retrofit, kotlinxSerialization, kotlinxCoroutines, tink, appauth, navigation, glance, biometric, profileinstaller, benchmark, leakcanary, turbine, mockk. Library aliases follow group-artifact kebab case (androidx-room-runtime). Bundles: compose, room, camerax, okhttp-stack, tink, unit-test, android-test. Only versions verified above are fixed here; every other pin is the latest stable at the Phase 0 lock date and is recorded with that date in a comment. Convention plugins live in an included build android/build-logic with ids nutriscore.android.application, .library, .feature, .compose, .hilt, .room and nutriscore.kotlin.jvm.

### 1.2 App architecture

**Layers.** Presentation: Compose screen, then a ViewModel extending MviViewModel. Domain: use cases (single operator invoke) and repository interfaces, pure Kotlin. Data: repository implementations over Room, DataStore, Retrofit and the sync engines. Dependencies point inward only. Use cases: ObserveProductByBarcode, ResolveSharedUrl, EvaluateProduct (engine plus DPT bounds), SearchCatalog, ObserveBasketReview, SuggestSwaps, CompleteShop, ObserveInsights, PairClinic, GrantConsent, RevokeConsent, EraseDevice.

**Modules** (names from \[SPEC §3\]: :core:model, :core:designsystem, :feature:scanner, :feature:search, :feature:cart, :core:network; the rest are my proposal, D-nn tagged where they matter).

| Module | Kind | Responsibility | May depend on |
| --- | --- | --- | --- |
| :app | Android app | Application, MainActivity (AppCompatActivity host), ShareReceiverActivity, ScanTileService, Glance widget, Hilt root, nav assembly | features, :core:data |
| :core:model | Kotlin JVM | Domain types, FSA-NPS 2023 engine, health-mode and DPT advisory evaluation | nothing |
| :core:common | Kotlin JVM | Clock and MonotonicClock interfaces, dispatcher provider, ULID, result types | :core:model |
| :core:domain | Kotlin JVM | Repository interfaces and use cases | :core:model, :core:common |
| :core:crypto | Android lib | Keystore keys, Tink keyset, Ed25519 verify, ES256 and DPoP proof builder, RFC 7638 thumbprint | :core:common |
| :core:database | Android lib (Room, KSP) | CatalogDatabase, UserDatabase, DAOs, migrations | :core:model |
| :core:datastore | Android lib | Typed DataStores with Tink serializers | :core:crypto, :core:model |
| :core:network | Android lib (exists) | OkHttp client, interceptors, Retrofit services, DTOs | :core:crypto, :core:common |
| :core:data | Android lib | Repository implementations, sync engines, workers, AuthSessionManager | domain, database, datastore, network, crypto |
| :core:designsystem | Android lib | Tokens, ColorScheme, GradeBadge, theme | nothing |
| :core:ui | Android lib | MviViewModel, shared composables, semantics helpers, en and sw strings | designsystem, model |
| :core:testing | Android lib | Fakes, dispatcher rule, golden-vector loader | test scope |
| :feature:onboarding, scanner, search, cart, product, insights, account | Android libs | Screens, ViewModels, nav entries | domain, ui, designsystem, model |
| :benchmark | Test module | Macrobenchmark and Baseline Profile generator | :app |

**Boundary rules, enforced by a verifyModuleGraph Gradle task in build-logic.** Features never depend on :core:data, network, database, datastore or crypto. :core:model, :core:common and :core:domain apply the Kotlin JVM plugin, so any android.\* import fails compilation. Only :app sees both features and :core:data (it hosts the Hilt bindings). The CAD is not ported \[SPEC §3\].

**DI and startup.** Singletons: OkHttpClient, Retrofit, both databases, DataStores and Keystore wrappers, each behind Provider or Lazy. ViewModel-scoped use cases; HiltWorker for jobs. Application.onCreate does only three things: StrictMode in debug, the on-demand WorkManager configuration, and nothing else. Keystore, Tink, Room and the catalog open lazily off the main thread so the 1.5 s cold-start target \[SPEC §5\] is reachable.

### 1.3 Conflict and gap audit

**Conflicts.**

| ID | Finding | Risk | Resolution | Ref |
| --- | --- | --- | --- | --- |
| C-01 | SPEC sets targetSdk 34+. Play requires target API 36 for new apps and updates since 31 Aug 2026; Android 17 shipped in June 2026 and target 37 is expected about Aug 2027 | Upload blocked | D-01: compileSdk 37, targetSdk 36 from day one; edge-to-edge, predictive back and window-size-class layouts in Phase 1; flip to 37 in Phase 4 after testing the local-network permission and per-app memory limits | SPEC §5; RES §1.1, §3 |
| C-02 | SPEC picks bundled ML Kit and says no images leave the device. ML Kit’s data disclosure says its SDKs, barcode scanning included, send device model, OS build, package name, performance metrics and per-install identifiers to Google over HTTPS. ADR-014 and SPEC §4 forbid SDKs that export device identifiers outside Kenya | Policy breach; reveals that a diet app is installed | D-02: decoding sits behind a BarcodeDecoder port. Default engine ZXing-cpp (offline, Apache-2.0, verify Maven coordinates and 16 KB alignment). ML Kit only after a signed DPO exception and a Data safety disclosure | SPEC §3, §4; WEB: ML Kit data disclosure |
| C-03 | The research report recommended Crashlytics, Firebase messaging and analytics. ADR-014 forbids them | Same breach | D-12: no Firebase or Google analytics SDK. Crash records come from an UncaughtExceptionHandler into the consented telemetry queue; stability also read from Play Console vitals; local notifications only | SPEC §4; RES §5, §11 |
| C-04 | flags-refresh runs every 5 min on the extension. WorkManager periodic work has a 15 min floor and Doze defers it | Kill-switch latency triples | D-07: foreground 5 min ticker while STARTED, a 15 min periodic worker, refresh on resume if older than 5 min; flags stay fail-static | SPEC §2, §3 |
| C-05 | SPEC §3 says Android keeps a persistent process during active sessions. It does not; the process can die at any time | Lost in-memory basket and state | Room and DataStore are the state of record; SavedStateHandle for UI; no memory-only basket | SPEC §3; RES §3 |
| C-06 | The 90-day ceiling is also described as 3 calendar months and the extension purges by calendar months (computeRetentionCutoff). They differ by up to 2 days | Retention longer than promised | Cutoff is the later of (now minus 90 days) and (now minus 3 calendar months); the UI says 90 days | SPEC §1, §2 |
| C-07 | SPEC says Encrypted DataStore with Tink. The Jetpack Security crypto library is deprecated | Dead dependency | D-13: Tink AEAD with a Keystore-wrapped keyset inside DataStore serializers; do not add security-crypto | SPEC §3; RES §6 |
| C-08 | SPEC names App Links as the intake for retailer URLs. An app cannot claim retailer domains; share intake is an ACTION\_SEND text/plain filter | Dead requirement | Share target uses the intent filter. Verified App Links only on our own domain (clinic pairing, OIDC redirect) | SPEC §1, §3 |
| C-09 | SPEC lists both ke.co.nutriscore://auth/callback and verified App Links as redirects. Custom schemes can be claimed by other apps | Code interception (PKCE limits it) | Primary redirect is a verified https App Link handled by an overridden RedirectUriReceiverActivity; custom scheme in dev only | SPEC §4; WEB: AppAuth README |
| C-10 | SPEC says port fsa-nps.js directly. DECK s8 lists open gaps: fibre points capped at 4.5 g (spec ceiling 7.4 g), beverage sweetener +4 missing, only 3 of 5 groups reachable, no 20-product reference suite | Wrong grades on a safety-adjacent feature (DECK s6) | Implement from the SPF algorithm and workbook, not from the JS. Write the 20-product golden test first; backport fixes to the extension | SPEC §3; DECK s6, s8 |
| C-11 | Sugar bound reads over 10 g or 22.5 g per 100 g in SPEC §1; DECK s6 lists 22.5 g only | Different advisories for one product | HealthModeDefaults holds one explicit value per mode with a source comment; the DPT bound always overrides; clinical lead confirms (A-01) | SPEC §1; DECK s6 |
| C-12 | Share sheet under 150 ms and cold start under 1.5 s on 2 GB devices cannot both hold for a cold launch from Chrome | Missed target | A-02: warm 150 ms, cold p50 800 ms. ShareReceiverActivity gets a minimal init path (no eager singletons, Room opened off-thread, skeleton sheet on first frame) | SPEC §3, §5 |
| C-13 | Decode under 100 ms per frame on 2 to 4 GB phones is unmeasured | Failed promise | Phase 1 bake-off on Tecno or Infinix and Galaxy A references; 1280x720 analysis, latest-frame-only, 15 fps gate; fail if p95 decode exceeds 100 ms | SPEC §5 |
| C-14 | A barcode-first product needs ean\_13 in the catalog, which does not exist. DECK s7 shows only 42 to 46 percent of records can display a grade and 54 percent are UNVERIFIED | Most scans end in not found or UNKNOWN | Phase 0 EAN coverage gate; scanner ships with name-search fallback and manual EAN entry; hit rate reported separately | SPEC §4; DECK s7 |
| C-15 | Scraping is dropped, so observed prices vanish, and no live-price endpoint exists. Smart Basket compares KES cost | Stale prices shown as fact | Prices come from catalog rows with price\_as\_of; the UI always shows the date; never the word live | SPEC §3, §4 |
| C-16 | The extension marks items purchased on order-confirmation detection. Android has no such signal | Ledger, Insights and the flagged-items metric have no input | D-08: explicit Finish shop action creates PURCHASED entries; metrics labelled declared | SPEC §1, §3, §5 |
| C-17 | Crash-free sessions of 99.5 percent or more is the SPEC target. Play’s lines are 1.09 percent user-perceived crash and 0.47 percent ANR of daily users, and telemetry covers only consenting users | Biased metric; visibility loss | Gate on both Play vitals and first-party crash-free sessions, reporting cohort size | SPEC §5; RES §8 |
| C-18 | Refresh tokens rotate with zero reuse and access tokens last 300 s. A lost refresh response on flaky 3G kills the session | Re-login loops | Single-flight refresh behind a Mutex; persist the rotated token before use; workers never refresh in parallel | SPEC §4 |
| C-19 | Offline consent revoke is unspecified; the extension wipes on C2\_REVOKED | Telemetry after revoke | Apply locally first (stop and wipe queue), queue the server call in pending\_consent\_op, also detect revocation through revoked JTIs from /bff/edge/keys | SPEC §2, §4 |
| C-20 | AppAuth is mandated. Its README documents API 16+ and a package-query requirement on API 30+, and its maintainer says release timing is uncertain | Breakage on API 36 or 37 | AuthGateway interface; fallback is a thin Custom Tabs plus PKCE client (about 300 lines) | SPEC §4; WEB: AppAuth README and issue 1039 |
| C-21 | Scaffold manifest has allowBackup true; Android 12+ also reads dataExtractionRules | Backup of health-adjacent ledger | allowBackup false plus dataExtractionRules excluding cloud backup and device transfer; permission and manifest lock in CI | SPEC §4 |
| C-22 | SPEC lists four permissions plus optional notifications. WorkManager and other libraries add their own to the merged manifest (typically WAKE\_LOCK and RECEIVE\_BOOT\_COMPLETED; confirm in Phase 1) | Permission lock fails or hidden permissions | Lock the merged manifest, allow-list library permissions with a justification each, and keep POST\_NOTIFICATIONS out of v1 (D-15) | SPEC §4; ARCH §2 |

**Gaps** (missing inputs or endpoints).

| ID | Missing | Impact and action |
| --- | --- | --- |
| G-01 | repo\_arch.md has no module tree, CI files or naming rules | Dump android/ tree, libs.versions.toml and CI definitions in Phase 0 and reconcile with 1.2 |
| G-02 | Catalog record schema (0001\_baseline.sql, PostgREST views) | Room columns below are tagged TBC until supplied |
| G-03 | Canonical serialisation for per-row SHA-256 and catalog\_hash\_v2, manifest signature envelope, key IDs | Catalogs cannot be verified; export golden vectors from catalog-sync.js |
| G-04 | DPT claim schema (ALLOWLISTED\_KEYS, DEVICE\_ONLY\_KEYS), JWS header rules, JWK manifest format | DPT cannot be verified; port dpt.ts vectors |
| G-05 | Endpoint-to-credential matrix (OIDC bearer, DPoP with DPT, none), DPoP proof rules (nonce, ath, htu normalisation), and which of the duplicate consent and flag paths Android should call | Auth interceptor undefined |
| G-06 | No endpoint for clinic pairing (QR or deep link), DSR status polling, or idempotency on consent POSTs | Pairing and DSR flows blocked; double submits |
| G-07 | Keycloak realm has only cad-web-ui; no nutriscore-android client; no assetlinks.json on Caddy | Login and verified redirects blocked |
| G-08 | ean\_13 absent; barcode coverage unknown | See C-14 |
| G-09 | Undefined terms: NME v2, shopper\_ref derivation, consent purposes C1, C3, C4, the nutriscore.telemetry/1.1 event catalogue, telemetry signature placement | Telemetry and lookup contracts guessed |
| G-10 | Notification use cases, catalog sync cadence and size budget, first-run seed policy, pack size per product (needed to accumulate nutrients) | Assumed in A-08, D-15 and the ledger design |
| G-11 | Governance: Play account type and owner, Data safety answers, DPO sign-off on the SDK list, legally reviewed Kiswahili consent text | Release blockers in Phase 5 |
| G-12 | No policy on product images; fetching retailer CDN images would reveal viewed products to a third party | D-10: no remote images in v1 |

## 2. Data Layer and Offline/Sync Strategy

### 2.1 Local persistence schema

**D-03: two Room databases.** CatalogDatabase (catalog.db) holds public data that can be rebuilt from signed releases; it is seeded with createFromAsset from a snapshot bundled at build time (still verified on first open) and is untouched by erasure. UserDatabase (user.db) holds the basket, ledger, telemetry queue and pending operations: health-adjacent, retention-bound, wiped on erasure. Both use WAL and exportSchema true into android/core/database/schemas/, with MigrationTestHelper tests. catalog.db may be rebuilt from the seed after a failed migration; user.db never uses destructive fallback. \[Ref: SPEC §2, §4 (ADR-005 retention, erasure); RES §6\]

**catalog.db entities**

| Entity (table) | Key and columns | Indices | Replaces |
| --- | --- | --- | --- |
| CatalogProductEntity (catalog\_product) | PK (retailer, product\_id); retailer is NAIVAS, CARREFOUR or QUICKMART. name, name\_norm, brand?, url, url\_slug, ean\_13? (new, G-08), kfct\_category (one of the 14 tags), fsa\_group (GENERAL\_FOOD, BEVERAGE, ADDED\_FAT, CHEESE, RED\_MEAT), nova? (1 to 4), basis (PER\_100G or PER\_100ML). Nullable REAL nutrients per basis: energy\_kcal, sugars\_g, sat\_fat\_g, sodium\_mg, fibre\_g, protein\_g, carbs\_g, potassium\_mg. provenance (direct\_label, kfct2018\_database, category\_reference, others TBC). review\_state as a rank: 0 REJECTED, 1 UNVERIFIED, 2 ESTIMATED, 3 VERIFIED, 4 HIGH\_CONFIDENCE. price\_cents?, price\_as\_of?, nme\_key? (G-09), seq, release\_seq, row\_sha256 BLOB. App-derived, written only after verification: grade\_code (A to E or U), fsa\_score?, engine\_ver | (retailer, url\_slug); (ean\_13); (nme\_key); (seq); (fsa\_group, grade\_code, review\_state); (kfct\_category, grade\_code) | naivasProducts, carrefourProducts, quickmartProducts, nme\_index, product\_cache, price\_cache |
| CatalogProductFts | Room Fts4 external-content table over name\_norm and brand, unicode61 tokenizer (A-03: FTS4 because Room only annotates FTS3 and FTS4) | n/a | Omni-search need \[SPEC §3\] |
| PremiumAssessmentEntity (premium\_assessment) | PK (retailer, product\_id); payload\_json, release\_seq, row\_sha256 (columns TBC, G-02) | (release\_seq) | premium\_assessments, premium\_staging |
| CatalogSyncStateEntity (catalog\_sync\_state) | Single row: last\_seq, release\_seq, catalog\_hash\_v2, manifest\_etag, verified\_at, state (IDLE or QUARANTINED), quarantine\_reason | n/a | dataset\_metadata (\_catalog), catalog\_hashes |
| catalog\_product\_staging | Same columns as catalog\_product, no FTS; used only for full-snapshot rebase | n/a | catalog\_staging |

Field list sources: \[SPEC §1, §2\]; \[DECK s7, s8\]; exact columns are TBC until G-02 closes. **Null rule:** nutrient columns are nullable and null never means zero; the engine returns Unknown if a required nutrient is null, and Unknown renders as U, never C \[SPEC §1, §3; DECK s8\].

**D-04: materialised grade.** grade\_code, fsa\_score and engine\_ver are computed by the engine over verified rows inside the sync transaction, so swap queries and sorting stay in SQL and the quick-view sheet needs no recomputation. They are excluded from row\_sha256. An engine\_ver bump runs RecomputeGradesWorker at 500 rows per transaction.

**user.db entities**

| Entity (table) | Key and columns | Indices | Replaces |
| --- | --- | --- | --- |
| BasketItemEntity (basket\_item) | PK autogenerated id; retailer, product\_id, qty, added\_at (epoch ms UTC), grade\_at\_add, flagged, override\_reason\_class?, override\_code? (values such as household\_member and clinician\_agreed \[SPEC §2\]) | Unique (retailer, product\_id); (added\_at) | current\_basket in storage.session; Room cart\_items \[SPEC §4\] |
| LedgerEntryEntity (ledger\_entry) | PK ULID id; episode\_id, retailer, product\_id, qty, status (PURCHASED or REMOVED), occurred\_at, seq, grade\_code, flag\_count, price\_cents\_snapshot?, per-100 snapshot of sodium\_mg, sugars\_g, sat\_fat\_g, energy\_kcal, pack\_size\_g\_or\_ml? (G-10) | (occurred\_at); (retailer, product\_id, status); (status); (episode\_id); (seq), mirroring by-addedAt, by-retailer-product-status, by-status, by\_episode, by\_seq | shopping\_ledger |
| TelemetryEventEntity (telemetry\_event) | PK ULID id; seq, envelope\_json, bytes, status (PENDING, INFLIGHT, DEAD), attempts, created\_at, dead\_at? | (status, seq) | telemetry\_queue |
| PendingConsentOpEntity (pending\_consent\_op), new for C-19 | PK ULID id; op (GRANT, REVOKE, DSR), purpose, payload\_json, attempts, next\_attempt\_at | (next\_attempt\_at) | none |

The telemetry enqueue transaction enforces 1,000 rows and 2 MB: it deletes the oldest PENDING rows until both limits hold; DEAD rows are pruned after 7 days \[SPEC §2\]. **Dropped:** pending\_cart\_syncs (scraper only), price\_cache and product\_cache (replaced by columns and an in-memory LruCache), nme\_index (column plus index), user\_settings (DataStore), nutri\_entitlement and paused\_\* keys (legacy and browser-only \[SPEC §3, §4\]).

**Key DAO queries.** CatalogDao: byEan, byUrlSlug(retailer, slug), search(matchExpr, limit 50), swapCandidates(fsaGroup, kfctCategory, worseThanGradeRank, minReviewState 3, limit 10) ordered by grade\_code then price\_cents, upsertAll, maxSeq. LedgerDao: windowAggregates(from, to, retailer?) as Flow, purgeOlderThan(cutoff). BasketDao: observeAll, upsert, remove. A swap candidate must have review\_state of at least VERIFIED, grade A or B, a strictly better grade than the current item, and no advisory breach against the active DPT bounds \[SPEC §2 side-panel rules, §3\].

**Typed DataStore files** (DataStore of T with a kotlinx-serialization serializer whose bytes are Tink AES-GCM ciphertext; associated data is file name plus install\_id; D-13). Proto DataStore is not required because the spec does not mandate protobuf and avoiding it removes protoc and R8 pitfalls.

| File | Contents | Replaces |
| --- | --- | --- |
| auth\_session | refresh\_token, refresh\_expires\_at, issuer, subject; the access token lives in memory only | nutri\_oidc\_session |
| dpt\_store | compact JWS, exp, jti, kid, derived bounds | nutri\_encrypted\_dpt\_v1, active\_dpt\_bounds |
| consent\_state | per purpose C1 to C4: granted, version, updated\_at; notice\_version; consent\_gate\_passed | patient\_consent\_accepted, telemetry\_consent\_c2\_active |
| user\_settings | language (en, sw, system), theme, onboarding\_completed, wifi\_only\_updates, widget options, cached public config | preferred\_language, uiTheme, theme\_mode, user\_preferences, onboarding\_completed |
| flag\_manifest | raw signed bytes, seq, fetched\_at | nutri\_flag\_manifest |
| device\_identity | install\_id (ULID), client\_seq (atomic updateData), time\_guard (wall\_high\_ms, elapsed\_at\_save, boot\_count) | nutri\_install\_id, ns\_client\_seq, nutri\_time\_guard |

Not stored: user\_account (read from ID-token claims) and per-site pause flags (no per-site pause on Android \[SPEC §3\]).

**Clock guard.** guardedNow() returns the larger of the wall clock and wall\_high\_ms plus (elapsedRealtime now minus elapsed\_at\_save) while Settings.Global.BOOT\_COUNT is unchanged. After a reboot the wall clock is compared against the server Date skew that DateSkewInterceptor last recorded. Retention, DPT expiry and telemetry timestamps all use guardedNow(), so rolling the clock back cannot resurrect expired rows \[SPEC §4 clock-rollback guard\]. Retention cutoff follows C-06.

### 2.2 Networking and API integration

**Client assembly (:core:network)** \[SPEC §4; RES §5, §6\]. Application interceptors in order: HostAllowlist (rejects any host not in the build-time list), Brotli (okhttp-brotli), DateSkew, Auth (reads a Retrofit tag: NONE, BEARER or DPOP\_DPT), Idempotency (adds the header from a call tag). Network settings: CertificatePinner on prod only (see 4.1), ConnectionSpec MODERN\_TLS, HTTP/2 with HTTP/1.1 fallback, timeouts of 10 s connect, 20 s read, 20 s write and 45 s call. No logging interceptor in release. An OkHttp Authenticator handles a 401 on BEARER calls with one refresh and one replay. Serialisation uses two Json instances: lenient-to-unknown-keys for catalog rows, and ignoreUnknownKeys false for DPT, manifest and flag DTOs so the allow-list semantics of ALLOWLISTED\_KEYS hold (G-04).

**Endpoint mapping** (credential column is an assumption until G-05 closes).

| Backend endpoint \[SPEC §4\] | Android client | Credential | Behaviour |
| --- | --- | --- | --- |
| GET /v1/config/public | ConfigApi.publicConfig | none | First run and every 24 h; the oidc\_issuer host must be in the compiled allow-list, otherwise discard (blocks login phishing through a spoofed config) |
| GET /api/catalog\_releases | CatalogApi.latestRelease | none (A-04) | PostgREST query order=release\_seq.desc and limit=1 |
| GET /api/catalog\_products | CatalogApi.productsPage | none (A-04) | seq=gt.{cursor}, order=seq.asc, limit=500 until a short page; PostgREST operators assumed (A-04) |
| GET /api/catalog\_premium | CatalogApi.premiumPage | none (A-04) | Same cursor scheme |
| GET /bff/edge/keys | EdgeApi.keys | none | ETag revalidation with each catalog sync and on resume if older than 15 min; carries revoked JTIs |
| POST /bff/edge/profile-token | EdgeApi.mintDpt | OIDC bearer plus DPoP proof | On enrolment, at 80 percent of DPT lifetime, and after revocation |
| POST /v1/telemetry/batch | TelemetryApi.batch | Authorization: DPoP with the DPT, plus DPoP header | At most 100 events and 240 KB per batch (server limit 256 KB); Idempotency-Key is the batch ULID |
| GET /api/bff/consent/state; POST /api/bff/consent/grant, /revoke, /dsr; GET /api/bff/consent/telemetry | ConsentApi | OIDC bearer | State refreshed on resume with a 15 min TTL; writes go through pending\_consent\_op |
| GET /v1/flags/manifest.json | FlagsApi.manifest | none | Signed Ed25519 manifest; /v1/canary/manifest is not called (A-05) |
| POST /v1/consent/register and /revoke; POST /bff/edge/telemetry | not called until G-05 | n/a | Duplicates of the BFF paths |

**Dropped and forbidden:** /functions/v1/entitlement, /v1/commerce/observed-orders and the three api/v1/products paths declared in NutriScoreApiService.kt, none of which exist on the server \[SPEC §4 gaps 2 and 3\]. **D-05:** rewrite NutriScoreApiService.kt into ConfigApi, CatalogApi, EdgeApi, TelemetryApi, ConsentApi and FlagsApi with DTOs under ke.co.nutriscore.core.network.dto.

**DPoP proof builder (:core:crypto).** JWT header typ dpop+jwt, alg ES256, jwk set to the public part of ns\_dpop\_es256\_v1. Claims: jti (ULID), htm, htu (https, lower-case host, no query or fragment), iat from guardedNow(), and ath (SHA-256 of the token) when a token is presented. Java’s Signature returns ASN.1 DER, so the builder converts it to the 64-byte R plus S form before base64url encoding. Signing runs off the main thread. It is checked against golden vectors exported from the TypeScript side (G-05). The cnf.jkt of every minted DPT must equal the RFC 7638 thumbprint of this key \[SPEC §4\].

**Sign-in via AuthGateway (AppAuth + Custom Tabs, never WebView).** Discovery from the validated issuer; authorization code with PKCE S256, no client secret (public client); scopes per G-05 (default openid); redirect is a verified https App Link on our own domain (C-09). The manifest declares a package query for https VIEW intents because AppAuth needs it on API 30 and above \[WEB: AppAuth README\]. After login the app mints a DPT and stores it. Logout ends the session in a Custom Tab, revokes the refresh token and wipes auth\_session and dpt\_store. Keycloak side (G-07): add a public client nutriscore-android to infra/keycloak-realm.json with standard flow on, direct access grants off, PKCE S256 required, and the App Link redirect; serve /.well-known/assetlinks.json from infra/caddy/Caddyfile.

**Token refresh (C-18).** AuthSessionManager.freshAccessToken() holds a Mutex; if expiry minus guardedNow() exceeds 30 s it returns the cached token; otherwise it refreshes, persists the rotated refresh token with an atomic DataStore update before returning, and surfaces invalid\_grant as SessionExpired. Workers call this method and never refresh themselves.

**Retry policy**

- Idempotent GET: up to 3 attempts at 500 ms, 1 s and 2 s with 20 percent jitter and an 8 s cap; honour Retry-After up to 60 s on 429 and 503; no retry on other 4xx except 408.
- Telemetry POST: no inline retry; the worker retries with the same Idempotency-Key, exponential backoff from 30 s (WorkManager allows 10 s minimum and 5 h maximum).
- Consent operations: rows in pending\_consent\_op, retried with backoff from 30 s doubling to a 1 h cap until acknowledged.
- Token refresh: one retry after 2 s on a network error; invalid\_grant is never retried.

### 2.3 State, caching and offline handling

**Single source of truth**

| Data | Source of truth | Cache | Written by |
| --- | --- | --- | --- |
| Catalog rows and grades | catalog.db | In-memory LruCache of 256 verdicts (mirrors the extension’s BoundedLru \[SPEC §2\]) | CatalogSyncEngine only |
| DPT and bounds | dpt\_store | StateFlow in DptRepository | The mint and verify path only |
| Consent | Server is authoritative; consent\_state is the local mirror | n/a | ConsentRepository; a local revoke applies first |
| Flags | Signed manifest in flag\_manifest | Parsed in memory | FlagsRepository |
| Basket, ledger, telemetry queue | user.db | none | One repository per table (single writer) |
| Settings | user\_settings | StateFlow | SettingsRepository |

The UI reads only repository Flows over Room or DataStore; the network never feeds the UI directly.

**Conflict rules**

- Catalog: server wins; accept only a release\_seq greater than the stored one (anti-rollback); any row-hash mismatch rejects the whole delta.
- Consent: the server wins by consent version on reconnect, but a stale server read never undoes a local revoke until the user re-grants.
- DPT: latest exp wins; a revoked jti removes it immediately.
- Flags: higher seq wins; an invalid signature keeps the last-good manifest (fail-static) \[SPEC §2\].
- Basket and ledger: device-local, no merge \[SPEC §4 sync boundary\].

**Catalog sync state machine (CatalogSyncEngine).** Idle, then FetchingManifest (latest release plus edge keys), then VerifyingManifest (pinned ECDSA P-256 signature; release\_seq greater than stored), then FetchingDelta (pages of 500 from last\_seq), then VerifyingDelta (per-row SHA-256 and the aggregate catalog\_hash\_v2), then Committing (one Room transaction that upserts rows, computes grades, updates catalog\_sync\_state and refreshes FTS), then Idle. Failure handling:

- Network error while fetching: return to Idle with state unchanged; the worker backoff applies.
- Signature or hash failure, or a non-increasing release\_seq: Quarantined. Keep last-good data, stop retrying until a newer release\_seq appears, and enqueue a catalog\_integrity\_failure telemetry event (target is zero \[SPEC §5\]).
- Process death mid-commit: SQLite rolls the transaction back, so Committing is atomic; the next run resumes from last\_seq.
- Full rebase (manifest says the base changed): load into catalog\_product\_staging, verify, then swap in one transaction.
- First open: verify the bundled snapshot with the same pipeline; if it fails, start with an empty catalog and a blocking sync.

**WorkManager jobs** (replacing chrome.alarms \[SPEC §2, §3\]; D-07, A-08)

| Job (replaces) | Type and interval | Constraints | Backoff | Other triggers |
| --- | --- | --- | --- | --- |
| FlagsRefreshWorker (flags-refresh, 5 min) | Periodic 15 min, unique, KEEP | CONNECTED | Exponential 30 s | Foreground 5 min ticker; resume if stale over 5 min |
| TelemetryFlushWorker (telemetry-flush, 15 min) | Periodic 15 min | CONNECTED, battery not low | Exponential 30 s | One-time on ProcessLifecycle ON\_STOP; only while C2 is active |
| CatalogSyncWorker (new) | Periodic 12 h with 2 h flex | CONNECTED; skipped when Data Saver restricts background data; full snapshots wait for Wi-Fi if wifi\_only\_updates | Exponential 1 min | App open if older than 6 h |
| MaintenanceWorker (cache-eviction and ledger-retention, 24 h each) | Periodic 24 h | Battery not low | Linear 10 min | Process start after the first frame |
| ConsentOpsWorker (replaces retry-cart-sync) | One-time per queued op | CONNECTED | Exponential 30 s | Each enqueue |
| RecomputeGradesWorker | One-time | none | none | engine\_ver change |

MaintenanceWorker runs the retention purge with guardedNow(), prunes DEAD telemetry, and executes wal\_checkpoint(TRUNCATE) and optimize on both databases. All workers are idempotent, and none holds a wake lock directly \[SPEC §5\].

**Network and device failure recovery**

| Failure | Behaviour |
| --- | --- |
| Offline at scan | Everything resolves from catalog.db; the UI shows catalog age; no spinner longer than 300 ms |
| Catalog older than 14 days | Banner that data may be out of date; grading and the fail-closed rules are unchanged |
| DPT expired and no refresh possible | Fall back to GENERAL\_WELLNESS defaults with an explicit banner; personalised bounds are never used past exp |
| invalid\_grant on refresh | SessionExpired; scanning and search continue; consent, pairing and DSR need sign-in; re-login through AppAuth |
| Keystore key lost (KeyPermanentlyInvalidated, UnrecoverableKey, InvalidKey) | Delete encrypted blobs, regenerate keys, re-mint the DPT, record a key rotation; no crash |
| Telemetry 4xx (schema or denylist) | Mark the batch DEAD after 3 attempts and keep a local counter |
| Telemetry 5xx or timeout | Retry with the same Idempotency-Key |
| Clock rollback detected | guardedNow() keeps retention and expiry correct; emit a clock\_suspect event |
| Storage full | Stop telemetry enqueue first, then refuse catalog commits (keep last-good) and surface the error |

**Device erasure sequence** (s.40, DELETE phrase \[SPEC §2\]). Confirm the phrase; write an erasure\_in\_progress marker (survives a crash and is resumed at the next start); cancel all WorkManager work; send the erasure DSR if online, else queue it; revoke the refresh token and end the session; delete user.db with its -wal and -shm files; clear every DataStore file; delete all Keystore aliases; clear caches; keep catalog.db; remove the marker; restart into onboarding.

## 3. UI/UX and Component Architecture

### 3.1 Navigation graph

MainActivity (an AppCompatActivity, D-14) hosts one NavHost with type-safe, serializable route classes. The extension surfaces map as follows: popup and side panel become Scan, Quick view and Basket; the four dashboard hash routes (overview, history, care, privacy) become Insights, History, Care and Privacy \[SPEC §2, §3\].

**Onboarding graph** (start destination when consent\_gate\_passed is false or there is no session): LanguageRoute, then ConsentRoute, then SignInRoute, then PairClinicRoute(code optional), then MainGraph. Consent cannot be skipped; back from SignIn returns to Consent; PairClinic can be skipped, which keeps GENERAL\_WELLNESS mode with a persistent banner in Account; on completion the graph is popped inclusively.

**Main graph** (NavigationSuiteScaffold: bottom bar on compact widths, rail on medium and expanded \[RES §3\]). Tabs: ScanRoute; SearchRoute(query optional); BasketRoute; InsightsRoute(window defaults to WEEK) with nested HistoryRoute; AccountRoute with nested CareRoute and PrivacyRoute. Each tab keeps its own back stack (saveState and restoreState on selection).

**Overlays as destinations** (so back and deep links behave): ProductQuickViewRoute(retailer, productId) as a ModalBottomSheet hosted by a dialog destination; ConfirmOverrideRoute(retailer, productId), an AlertDialog capturing reason\_class and override\_code \[SPEC §2\]; PreCheckoutReviewRoute, a sheet opened from Basket; SwapCandidatesRoute(basketItemId); EraseDeviceRoute (DELETE phrase); ConsentWithdrawRoute(purpose); DsrRoute(kind: ACCESS, ERASURE or PORTABILITY).

**ShareReceiverActivity** lives outside the NavHost: translucent theme, excludeFromRecents, empty taskAffinity, and it hosts the quick-view composable directly with its own ViewModel. Open in app launches MainActivity with the ProductQuickViewRoute deep link and NEW\_TASK; back or an outside tap finishes it. It follows the minimal-init path from C-12.

| Entry | Target | Gate |
| --- | --- | --- |
| ACTION\_SEND text/plain from Chrome or retailer apps \[SPEC §3\] | ShareReceiverActivity, then ResolveSharedUrl | None; works offline |
| Verified App Link on our own domain, path /pair with a code parameter | PairClinicRoute(code) | consent\_gate\_passed |
| Launcher shortcut and Quick Settings tile, action ke.co.nutriscore.action.SCAN | ScanRoute with auto-start | consent\_gate\_passed |
| Home-screen widget tap | BasketRoute | None |
| OIDC redirect, path /oauth/android/callback on our own domain | AppAuth RedirectUriReceiverActivity (not navigation) | n/a |

The app domain is ours (G-07). **Back-stack rules.** Sheets and dialogs pop first. A scan launched from the shortcut or tile is the root of its task, so back exits the app. Predictive back is on app-wide (enableOnBackInvokedCallback) and sheets use the system animation \[RES §3\]. **Gating.** Every main route needs consent\_gate\_passed; signing in is not needed to scan or search, which keeps aisle use offline-first.

**D-09 BiometricGate.** androidx.biometric BiometricPrompt with BIOMETRIC\_WEAK or DEVICE\_CREDENTIAL and no CryptoObject: it is a UI re-lock against a borrowed phone, not a defence against an offline attacker. Required on CareRoute, PrivacyRoute, EraseDeviceRoute and DsrRoute when more than 5 minutes have passed since the last success or the app was backgrounded for over 60 s (A-11). If no screen lock exists, allow with a one-time warning; DPT is never stored in plaintext either way. Credential Manager is out of scope for v1 (the spec mention is ambiguous; Keycloak passkeys would run inside the Custom Tab) \[SPEC §3\].

### 3.2 Screen-by-screen state contracts

Base contract in :core:ui. Composables collect state with collectAsStateWithLifecycle and collect effects inside repeatOnLifecycle(STARTED). SavedStateHandle keeps only in-flight inputs (search text, rationale flag); everything else is rebuilt from Room and DataStore (C-05).

```kotlin
interface UiState
interface UiEvent
interface UiEffect

abstract class MviViewModel<S : UiState, E : UiEvent, F : UiEffect>(initial: S) : ViewModel() {
    private val mutable = MutableStateFlow(initial)
    val state: StateFlow<S> = mutable.asStateFlow()
    private val channel = Channel<F>(Channel.BUFFERED)
    val effects: Flow<F> = channel.receiveAsFlow()
    abstract fun onEvent(event: E)
    protected fun reduce(block: S.() -> S) = mutable.update(block)
    protected fun emit(effect: F) { channel.trySend(effect) }
}
```

Shared domain types in :core:model. Grade is only A to E; a product that cannot be graded is a separate Unknown verdict and is never mapped to C \[SPEC §1, §3\].

```kotlin
enum class Grade { A, B, C, D, E }
enum class Severity { OK, CAUTION, EXCEEDS }
enum class ReviewState { REJECTED, UNVERIFIED, ESTIMATED, VERIFIED, HIGH_CONFIDENCE }
data class Advisory(val nutrient: Nutrient, val severity: Severity, val valuePer100: Double, val boundPer100: Double)

sealed interface ProductVerdict {
    data class Graded(
        val grade: Grade, val score: Int, val group: FsaGroup,
        val advisories: List<Advisory>, val provenance: Provenance, val review: ReviewState
    ) : ProductVerdict
    data class Unknown(val reason: UnknownReason) : ProductVerdict
}
```

**Scan** (:feature:scanner)

```kotlin
data class ScanUiState(
    val permission: CameraPermission,   // UNKNOWN, GRANTED, DENIED, DENIED_PERMANENTLY
    val phase: ScanPhase,               // IDLE, SCANNING, RESOLVING, HIT, MISS, ERROR
    val torchOn: Boolean,
    val result: ScanResult?,            // ean plus per-retailer matches and verdict
    val manualEntryOpen: Boolean,
    val catalogAgeDays: Int?
) : UiState

sealed interface ScanEvent : UiEvent {
    data class PermissionResult(val granted: Boolean, val rationale: Boolean) : ScanEvent
    data class Decoded(val raw: String, val format: BarcodeFormat, val frameTimeNanos: Long) : ScanEvent
    data object ToggleTorch : ScanEvent
    data class SubmitManualEan(val text: String) : ScanEvent
    data class OpenProduct(val retailer: Retailer, val productId: String) : ScanEvent
    data class AddToBasket(val retailer: Retailer, val productId: String) : ScanEvent
    data object DismissResult : ScanEvent
}

sealed interface ScanEffect : UiEffect {
    data class Haptic(val severity: Severity) : ScanEffect
    data class Announce(val textRes: Int) : ScanEffect
    data class ShowQuickView(val retailer: Retailer, val productId: String) : ScanEffect
    data object RequestCameraPermission : ScanEffect
    data object OpenAppSettings : ScanEffect
}
```

Scan phase machine: IDLE becomes SCANNING once permission is granted. SCANNING becomes RESOLVING after two consecutive identical decodes with a valid GTIN checksum within 1.5 s. RESOLVING queries byEan (a QR containing a pairing link is routed to PairClinic instead). The result is HIT or MISS, returning to SCANNING after 3 s or on dismiss. A CameraX error moves to ERROR with a retry button. Haptic severity comes from the worst advisory of the verdict; MISS and Unknown emit no haptic.

**Product quick view** (:feature:product; also hosted by ShareReceiverActivity)

```kotlin
data class QuickViewUiState(
    val loading: Boolean,
    val product: ProductSummary?,        // name, retailer, price with price_as_of
    val verdict: ProductVerdict?,
    val nutrients: List<NutrientRow>,    // per 100 g or ml, provenance tier shown
    val swaps: List<SwapCandidate>,      // VERIFIED or HIGH_CONFIDENCE, grade A or B only
    val inBasket: Boolean,
    val needsOverride: Boolean           // flagged item being added
) : UiState

sealed interface QuickViewEvent : UiEvent {
    data object AddToBasket : QuickViewEvent
    data class ConfirmOverride(val reasonClass: ReasonClass, val code: OverrideCode) : QuickViewEvent
    data class PickSwap(val candidate: SwapCandidate) : QuickViewEvent
    data object Dismiss : QuickViewEvent
}

sealed interface QuickViewEffect : UiEffect {
    data class Haptic(val severity: Severity) : QuickViewEffect
    data object OpenOverrideDialog : QuickViewEffect
    data object Close : QuickViewEffect
    data class Announce(val textRes: Int) : QuickViewEffect
}
```

**Remaining screens** (field names are the contract; the same MviViewModel base applies)

| Screen | UiState fields | UiEvents | UiEffects |
| --- | --- | --- | --- |
| Consent and onboarding (:feature:onboarding) | step, language, noticeVersion, purposes (C1 to C4 with granted and required), scrolledToEnd, signInStatus, pairing | SetLanguage, TogglePurpose, AcceptAndContinue, StartSignIn, SignInResult, SkipPairing | ApplyLocale, LaunchAuth, Navigate, Announce |
| Pair clinic | code, status (IDLE, REDEEMING, BOUND, FAILED), clinicName? | CodeEntered, QrScanned, Redeem, Retry | OpenScanner, Haptic, Navigate |
| Search (:feature:search) | query, retailers, minGrade?, sort (RELEVANCE, GRADE, PRICE), resultCount, catalogAgeDays; results exposed as a separate Paging flow (page size 30) | QueryChanged (250 ms debounce, minimum 2 chars, flatMapLatest), ToggleRetailer, SetMinGrade, SetSort, OpenProduct, AddToBasket | ShowQuickView, ScrollToTop, Announce(count) |
| Basket (:feature:cart) | lines (product, verdict, qty, flagged), basketGrade, meters (sodium, sugars, sat fat against DPT bounds, with an approximate flag when pack size is missing), swapsByLine, storeTotals (retailer, total, price\_as\_of, missingCount), finishShopOpen | Remove, SetQty, ShowSwaps, ApplySwap, OpenPreCheckoutReview, FinishShop(selected lines), ConfirmOverride | Haptic, ShowSwapSheet, ShowReview, Announce, ShopFinished(episodeId) |
| Insights and History (:feature:insights) | window (TODAY, WEEK, MONTH, THREE\_MONTHS only), retailerFilter?, kpis, meters, gradeDistribution, trendPoints, spendByCategory, recent, historyQuery, historySort, declaredBanner, empty or loading | SetWindow, SetRetailer, SearchHistory, SortHistory, DeleteRow, RequestDeleteAll, ConfirmDeleteAll | ConfirmDeleteDialog, Announce |
| Care (:feature:account) | mode (DIABETES, HYPERTENSION, KIDNEY, OBESITY, GENERAL\_WELLNESS), bounds (read-only rows), clinicName?, dptStatus (ACTIVE, EXPIRING, EXPIRED, NONE), locked, language, theme, hapticsOn | Unlock, RefreshDpt, SetLanguage, SetTheme, ToggleHaptics, StartPairing | LaunchBiometric, ApplyLocale, Navigate |
| Privacy (:feature:account) | retentionDays (90), oldestRecord, consents (per purpose: status and last change), telemetryPreview, dsrRequests (kind, status, submittedAt), eraseStep? | TogglePurpose (one-tap revoke), ViewTelemetry, RequestDsr(kind), BeginErase, ConfirmErase(phrase must equal DELETE exactly) | LaunchBiometric, ShowDsrSubmitted, ErasureFinished (restart to onboarding) |

**G-13 (found while writing these contracts).** The spec requires an aggregate basket grade A to E, but the aggregation rule lives in extension code I do not have. Until the PRD defines it, Basket shows the worst grade present plus a count of D and E items, and the rule is replaced when G-13 closes. Also, Insights meters need pack sizes (G-10); without them they are computed per item count and labelled approximate. **Smart Basket cross-store totals** sum each retailer’s catalog price for the lines that retailer stocks (matched by EAN or nme\_key), show how many lines are missing, always show price\_as\_of, and never claim live prices (C-15).

### 3.3 Hardware and OS integrations

**Camera and decoding (:feature:scanner)** \[SPEC §3, §5; RES §3\]

- Permission: CAMERA only, requested on first entry to Scan after a one-screen rationale, using the ActivityResult contract. Permanent denial shows an explanation and the application-details settings intent. Manual EAN entry is always available and is also the accessible path for TalkBack users.
- CameraX: a Preview plus an ImageAnalysis bound to the lifecycle inside a DisposableEffect. ResolutionSelector targets 1280x720 (closest lower, then higher); backpressure is keep-only-latest; analysis runs on a single-thread executor; only the Y plane goes to the decoder; frames are gated to 15 fps by timestamp. Formats: EAN-13, EAN-8, UPC-A, UPC-E, plus QR for pairing. Torch through CameraControl.enableTorch; tap to focus; unbind on ON\_PAUSE; CameraState.Error (camera in use) gets a retry.
- Decoder port: an interface BarcodeDecoder with a decode(luma, width, height, rotation) function returning DecodedBarcode items. ZxingCppDecoder is the default; MlKitDecoder exists only behind a build flavor and only after the DPO exception (D-02). The Phase 1 bake-off records p50 and p95 decode time, hit rate on 50 printed Kenyan product barcodes (A-13), CPU load and APK size; the engine must keep p95 under 100 ms (C-13).
- Validation: GTIN checksum (mod 10) before any lookup; two identical reads within 1.5 s; a 1.5 s dedupe window after a hit.
- Privacy: no frame is stored or transmitted \[SPEC §4\].

**Haptics.** Use VibratorManager on API 31 and above and the Vibrator service below; VIBRATE is a normal permission. Patterns: CAUTION is one 60 ms pulse; EXCEEDS is two 120 ms pulses with an 80 ms gap. Use createWaveform with amplitudes when hasAmplitudeControl() is true, otherwise timings only (many budget handsets lack amplitude control). Attributes use the accessibility usage so touch-feedback settings do not mute safety alerts (A-14, to verify on device). Haptics are always paired with a visual severity chip and a TalkBack announcement, on by default, with a toggle in Care \[SPEC §5\].

**Share intake** \[SPEC §3\]. Manifest: activity exported true, intent filter with ACTION\_SEND, DEFAULT category and mimeType text/plain. ResolveSharedUrl extracts the first http or https URL from EXTRA\_TEXT, parses it with java.net.URI, requires https and a host in the allow-list taken from the extension host scope (naivas.online, naivas.co.ke, carrefour.ke, carrefourkenya.com, quickmart.co.ke and subdomains \[SPEC §2\]), then maps retailer and path to url\_slug by porting the extension’s product-resolution rules (fixtures from specs/\*.json; G-02). The URL is never fetched; resolution is an offline catalog lookup. An unknown host or a shortened link shows a not-recognised message with a search shortcut.

**Quick Settings tile and shortcuts.** ScanTileService (TileService, API 24+) starts the scan intent with startActivityAndCollapse(PendingIntent) on API 34 and above and the Intent overload below that; the tile never touches the camera itself. A static launcher shortcut in res/xml/shortcuts.xml uses the same action. If CAMERA is not granted the activity asks for it.

**Widget (Jetpack Glance).** Shows the basket grade letter and item count only: no advisory text and no product names, because a home screen is visible to others and the content is health-adjacent (D-16). It updates from BasketRepository change callbacks through GlanceAppWidgetManager, not by polling, to hold the under 2 percent daily battery budget \[SPEC §5\]. Tap opens Basket.

**Notifications (D-15).** None in v1: POST\_NOTIFICATIONS is not requested and is absent from the permission lock, and there is no FCM (D-12). If the PRD later defines care-plan alerts, add a local channel driven by DPT or catalog refresh and request the permission in context.

**Per-app language (D-14).** MainActivity extends AppCompatActivity so AppCompatDelegate.setApplicationLocales works on API 26 to 32 as well as 33 and above. Add res/xml/locales\_config.xml with en and sw, set the localeConfig attribute, and register the AppLocalesMetadataHolderService with autoStoreLocales so the choice survives restarts. All strings live in values and values-sw; consent notices are legally reviewed text (G-11) \[SPEC §5; RES §7\].

**Adaptive layout and edge-to-edge** (required at target 36 \[RES §3\]). enableEdgeToEdge in every activity; insets handled in the scaffold; the scan preview ignores bottom insets while its controls respect them; window size classes drive layouts; foldable and tablet emulators are in the CI matrix.

**Connectivity.** registerDefaultNetworkCallback feeds a StateFlow for the offline indicator (no polling); Data Saver status informs background-sync decisions.

**Accessibility implementation** \[SPEC §5; RES §7\]. GradeBadge exposes a plain-language label (Everyday Choice through Limit Intake; the middle labels come from tokens/\*.json \[SPEC §3\]) plus the letter in its semantics, never colour alone. Contrast of 4.5:1 for text and 3:1 for control borders is asserted in a token unit test. All interactive elements meet 48 dp through the minimum-interactive-size modifier. Layout tests run at font scale 2.0 to prove no truncation. Scan results use a polite live region. TalkBack traversal order is tested on every core screen.

## 4. Security, Performance and Testing Matrix

### 4.1 Security hardening

**Manifest and platform settings** \[SPEC §4; RES §6\]

- allowBackup false plus dataExtractionRules that exclude both cloud backup and device transfer (C-21).
- networkSecurityConfig: base-config with cleartext not permitted and system CAs only. A debug-only override in src/debug/res/xml permits cleartext to 10.0.2.2 (dev on :8080) and trusts the bundled Caddy local CA for the :8443 internal TLS \[SPEC §4\].
- android:exported set explicitly on every component; only MainActivity, ShareReceiverActivity and the AppAuth redirect receiver are exported. enableOnBackInvokedCallback true; localeConfig set.
- FLAG\_SECURE on Care, Privacy, EraseDevice and DSR screens, plus setRecentsScreenshotEnabled(false) on API 33 and above, so DPT bounds and consent state never reach screenshots or the recents thumbnail.
- No WebView, no custom-scheme handlers in release, and a queries element limited to https VIEW (AppAuth).
- Permission lock: compliance/android-permissions.lock.json, the same pattern as manifest-permissions.lock.json \[ARCH §2\]. It lists the merged-manifest set: INTERNET, ACCESS\_NETWORK\_STATE, CAMERA, VIBRATE, plus each library-added permission with a written justification (C-22). CI fails on any addition. Forbidden: POST\_NOTIFICATIONS (v1), READ\_PHONE\_STATE, location, QUERY\_ALL\_PACKAGES, FOREGROUND\_SERVICE variants, storage and media permissions, and the advertising-ID permission.

**Keystore keys (D-06)**

| Alias | Algorithm and use | Parameters | Replaces |
| --- | --- | --- | --- |
| ns\_master\_aead\_v1 | AES-256-GCM; wraps the Tink keyset (AndroidKeysetManager) used by every DataStore file | No user-authentication requirement, because workers run while the device is locked | dpt-aes-gcm-v1 \[SPEC §2\] |
| ns\_dpop\_es256\_v1 | EC secp256r1, SIGN with SHA-256; DPoP proofs; its RFC 7638 thumbprint is cnf.jkt of the DPT | StrongBox requested first, falling back to TEE on StrongBoxUnavailableException; not user-auth gated | WebCrypto cnf.jkt key |
| ns\_telemetry\_es256\_v1 | EC secp256r1, SIGN with SHA-256; telemetry envelope signature | Same as above; deliberately a different key from DPoP (key separation) | install-ecdsa-v1 \[SPEC §2\] |

Ed25519 verification of the DPT and flag manifest uses pinned public keys with Tink Ed25519Verify and needs no Keystore key. ECDSA P-256 verification of catalog manifests uses pinned public keys with SHA256withECDSA. Pinned keys live in :core:crypto resources with key IDs; rotation through /bff/edge/keys is allowed only if that manifest chains to an app-pinned root (confirm in G-03 and G-04).

**Certificate pinning (prod only).** OkHttp CertificatePinner with SHA-256 SPKI pins for the issuing intermediate CA plus one offline-generated backup key; no leaf pinning, because leaf keys change at renewal. Pins live in ke.co.nutriscore.core.network.Pins with an expiry date; CI fails 45 days before the earliest pinned certificate expires; a rotation drill runs every 90 days. The production TLS chain is not described (Caddy on :8443 is internal TLS \[SPEC §4\]), so Phase 0 must supply it (G-01). If the DPO rejects pinning, fall back to the host allow-list plus the certificate-transparency default at target 37 \[RES §3\].

**R8 and obfuscation.** Release builds enable minification and resource shrinking with R8 full mode (confirm gradle.properties has no opt-out). Rules in android/app/proguard-rules.pro: assumenosideeffects for android.util.Log and Timber (no logging in release); no blanket keeps; kotlinx.serialization, Retrofit, OkHttp, Room and Hilt rely on consumer or generated rules; for Tink, keep GeneratedMessageLite fields only if the pinned Tink version lacks consumer rules, proven by a release-build test that decrypts a fixture keyset. Archive mapping.txt per release (it also reaches Play through the AAB); there is no third-party crash uploader (D-12). A minified benchmark build runs a scan, quick view and basket smoke test on API 26 and 36 to catch R8 breakage.

**PII and data handling** \[SPEC §1, §4\]

| Class | Examples | Rules |
| --- | --- | --- |
| Public | Catalog rows, flags, key manifests | May be logged in debug only; cached freely |
| Device-only | DEVICE\_ONLY\_KEYS, DPT bounds, health mode, basket, ledger | Never in telemetry, logs, crash records, widget text, share intents, clipboard, backups or screenshots; held in a Redacted value class whose toString returns a mask |
| Credential | Refresh token, DPT, key material | Tink-encrypted at rest; the access token lives in memory only; never in logs or exception messages |
| Telemetry-eligible | De-identified events under consent C2 | Allow-listed schema only; the client mirrors the server denylist of diagnostic and raw-nutrient keys from a shared fixture so both sides reject the same keys; events never carry health mode or bounds |

Crash records come from an UncaughtExceptionHandler and keep frame names, exception class, app and OS version only; exception messages are dropped because they can embed data. Proposed event catalogue for G-09, derived from the success metrics \[SPEC §5\]: scan\_result (hit, miss, unknown\_grade), quickview\_shown, swap\_accepted, basket\_review (items\_total, items\_flagged\_count), shop\_finished, catalog\_integrity\_failure, clock\_suspect, crash\_record and app\_session.

**D-11: no SQLCipher in v1.** Protection rests on the app sandbox, device encryption, allowBackup false, the 90-day cap and erasure. This is a risk to revisit with the DPO because user.db holds health-adjacent shopping records and some Android 8 to 9 budget phones use older encryption schemes. **Supply chain:** Gradle dependency verification metadata, an OSV or dependency-check scan in CI, and a CycloneDX SBOM per release (the repo is Apache-2.0 \[SPEC §5\]). **Tamper and root:** no root detection in v1; Play Integrity is deferred because it adds a Google dependency (record as an ADR if abuse appears) \[RES §6\].

### 4.2 Performance budgets

| Metric | Budget | Gate and tool | Source |
| --- | --- | --- | --- |
| FSA-NPS scoring | 20 ms or less per product (extension measured 1.8 ms) | JVM microbenchmark plus Macrobenchmark on the low-end reference device | SPEC §5 |
| Share-sheet render | Warm 150 ms or less; cold p50 800 ms or less (A-02) | Macrobenchmark startActivityAndWait with an ACTION\_SEND intent | SPEC §3; C-12 |
| MainActivity cold start (TTID) | p50 1.5 s or less on a 2 GB device; p90 2.2 s or less (A-02) | StartupTimingMetric, 10 iterations, partial compilation with the Baseline Profile; fail CI on a regression above 10 percent | SPEC §5; RES §8 |
| Barcode decode | p95 100 ms or less per frame | Bake-off, then nightly benchmark on reference devices | SPEC §5; C-13 |
| Frame pacing on Scan, Search list, Basket | Janky frames 5 percent or less at p95 (FrameTimingMetric) | Macrobenchmark | RES §8 |
| Memory | Peak PSS 180 MB or less while scanning, 100 MB or less idle (A-09); under 10 MB growth over 20 scan cycles | Benchmark plus LeakCanary in debug | RES §3 (Android 17 per-app memory limits) |
| Battery | Under 2 percent per day from WorkManager; no wake locks held by app code; no foreground service | 24 h soak with batterystats; static manifest check | SPEC §5 |
| Install size | Base AAB download 25 MB or less including a seed of 6 MB or less compressed (A-09) | scripts/check-android-budget.mjs, modelled on check-budget.mjs | ARCH §2 |
| Catalog commit | 500-row delta in 300 ms or less; seed verification 5 s or less, off the main thread (A-09) | Instrumented benchmark | SPEC §2 |
| Search | First results within 100 ms of the debounce on a catalog of about 11k rows today \[DECK s5\], growing with Quickmart | Instrumented benchmark on FTS4 | SPEC §3 |
| Stability | Crash-free sessions 99.5 percent or more (first party) and Play vitals under 1.09 and 0.47 percent | Telemetry plus Play Console | SPEC §5; C-17 |

**Compose frame safeguards.** Strong skipping is on by default with current Kotlin. Because :core:model has no Compose dependency and cannot use @Immutable, the Compose compiler gets a stability\_config.conf marking ke.co.nutriscore.core.model as stable. CI emits compiler reports and fails when a list-item composable is restartable but not skippable. LazyColumn items use keys and contentType; derived flags use derivedStateOf; screens collect with collectAsStateWithLifecycle.

**Baseline Profiles.** :benchmark generates profiles for cold start to Scan, Scan to quick view, Search typing and scrolling, Basket, and the ShareReceiverActivity path; profileinstaller ships them in the AAB; they regenerate nightly and on every release branch \[SPEC §5; RES §8\].

**Memory-leak prevention.** LeakCanary in debug only; no Context in singletons beyond the application context; camera and analyzer released on ON\_PAUSE; lifecycle-aware collection only; debug StrictMode with thread policy for disk and network on the main thread and VM policy for leaked closables and activities; an instrumented test opens and closes Scan 20 times and asserts no leaked Activity through the LeakCanary test rule.

### 4.3 Verification and testing strategy

| Critical path | Test type and location | Pass criterion |
| --- | --- | --- |
| FSA-NPS exactness | JVM golden and property tests in :core:model; boundary cases for fibre to 7.4 g and beverage sweeteners | 20 of 20 SPF reference products match exactly \[DECK s6, s8\] |
| Health-mode thresholds | Table tests per mode against the source list: Diabetes sugar over 22.5 g, carbohydrates over 60 g, energy over 400 kcal, fibre 6 g or more protective; Hypertension sodium over 600 mg, saturated fat over 5 g; Kidney sodium over 600 mg, potassium over 200 mg, protein over 15 g; Obesity energy over 400 kcal, sugar over 22.5 g, saturated fat over 5 g | All thresholds exact \[DECK s6\]; C-11 resolved |
| DPT verification | Golden vectors from dpt.ts: valid, expired, wrong kid, wrong cnf.jkt, unknown claim key, revoked jti, tampered signature | Valid accepted; every other case fails closed |
| Catalog sync integrity | MockWebServer scenarios: multi-page happy path, bad signature, bad row hash, rollback release\_seq, truncated page, process death mid-commit, seed verification | Last-good data preserved; quarantine entered; zero silent failures |
| Retention and clock | Unit tests for the cutoff across month ends and leap day plus clock rollback; instrumented MaintenanceWorker run | No row older than the cutoff survives; rollback cannot extend retention |
| Consent and erasure | Instrumented: offline revoke then sync; C2 revoke wipes the queue; erasure resumes after a simulated crash between steps | Telemetry stops immediately; erasure always completes |
| Telemetry | Unit: 1,000 rows and 2 MB caps, ULID monotonicity, denylist fixture parity, 100 events and 256 KB limits, idempotent retry | Matches gateway rules \[SPEC §4\] |
| Auth | MockWebServer plus a fake issuer: single-flight refresh under 10 concurrent callers, invalid\_grant, issuer allow-list rejection, DPoP DER to JOSE golden | One refresh call; correct proofs |
| Share intake | Table and fuzz tests: URL extraction from varied EXTRA\_TEXT, allow-list, lookalike hosts such as a retailer name followed by an attacker domain, shortened links | No unintended resolution; no network call |
| Scanner | Unit: GTIN checksum and debounce. Instrumented: recorded frame fixtures through the decoder port | Hit rate and latency per bake-off |
| UI | Compose tests per screen (state to semantics), GradeBadge labels, 48 dp targets, font scale 2.0, Kiswahili snapshots; TestNavHostController for back stack, deep links and tab-state restore | All green |
| Accessibility | Accessibility Test Framework checks inside Compose tests plus a manual TalkBack script every release | No blocking issues |
| Process death and rotation | Instrumented: scenario recreate and process kill with a non-empty basket | State restored from Room |
| Network egress audit | A recorded 20-minute release-build session through a proxy | Only allow-listed hosts contacted (this is the control for C-02 and C-03) |
| Release smoke | Minified benchmark build on API 26 and 36; 16 KB alignment check of all native libraries with zipalign (build-tools 35 or later) \[WEB: Android 16 KB page-size guide\]; Play pre-launch report | All pass |

Coverage gates (Kover, A-nn): :core:model 90 percent of lines; :core:crypto and the sync engines in :core:data 80 percent; no gate elsewhere.

**CI/CD alignment.** What exists: Node scripts under scripts/, a permission lock file under compliance/, ADRs under Docs/adr/ and a size-budget script \[ARCH §2\]. CI definitions were not provided (G-01); the plan assumes GitHub Actions in .github/workflows/android.yml (A-10).

- **android-check** (PRs touching android/, infra/keycloak-realm.json or src/shared/): JDK 17; lint, unit tests, verifyModuleGraph; scripts/check-android-permissions.mjs; scripts/check-android-budget.mjs; dependency verification; OSV scan.
- **android-contract** (also triggered by src/shared/ changes): scripts/export-golden-vectors.mjs regenerates fixtures from the TypeScript sources and fails on any diff against android/core/testing, so a backend or TypeScript change cannot silently break Android.
- **android-instrumented:** Gradle Managed Devices on API 26 and 36 images run the database, data and Compose tests.
- **android-benchmark** (nightly and release branches): physical low-end devices on a device farm with synthetic data only (the ADR-014 restriction concerns production data); results compared with section 4.2.
- **android-release** (tag): signed AAB with the upload key from the CI secret store, mapping.txt and SBOM as artifacts, upload to the Play internal track; promotion to closed testing is manual.

## 5. Phased Implementation Roadmap

Assumptions: two to three Android engineers plus part-time backend, DPO and clinical input (A-07); start Monday 7 Dec 2026, which puts the staged production rollout at about 21 May 2027. The 16 KB enforcement date (1 Feb 2027) and the memory and code-optimisation vitals (Feb 2027) fall inside Phase 3, so they are built in from Phase 1; the expected Aug 2027 target-37 deadline falls after launch and is prepared in Phase 4 \[RES §1.1\]. The Play account is assumed personal, so closed testing needs 12 testers for 14 days, until G-11 says otherwise (A-06) \[RES §10\].

### Phase 0: Pre-flight contracts (weeks 1 to 2)

- **Directories:** Docs/adr/ (new ADRs for target and toolchain, scanner engine and ML Kit exception, no Firebase, storage and key design); Docs/System documentation/ (the G-01 dump of the android/ tree, libs.versions.toml and CI files); infra/keycloak-realm.json (public client nutriscore-android); infra/caddy/Caddyfile (assetlinks.json); services/api/ (migration adding ean\_13 and an index to catalog\_products; pairing and DSR-status endpoints if approved; idempotency on consent writes); scripts/export-golden-vectors.mjs; android/core/testing/src/main/resources/golden/.
- **Deliverables:** closure or owner and date for G-01 to G-13; EAN coverage report; golden vectors for the SPF 20 set, DPT, catalog manifest and hashes, DPoP proof and the telemetry denylist; signed decisions D-01 to D-16; production TLS chain for pinning; reference devices procured (A-13).
- **DoD:** every C- and G- item closed or scheduled; an emulator logs in against local Keycloak; the EAN coverage number is published with a go or no-go on scanner prominence (if top-SKU coverage is below the product threshold, Search ships before Scan in Phase 3).
- **Blocked by:** backend owner (endpoints), DPO (D-02, D-11, pinning), clinical lead (C-11, G-13), product (EAN threshold).

### Phase 1: Core scaffolding and Auth (weeks 3 to 5)

- **Directories:** android/build-logic/convention/; android/gradle/libs.versions.toml (reconcile); android/app/src/main/ (hardened AndroidManifest.xml, MainActivity, theme, res/xml/locales\_config.xml and network\_security\_config.xml, src/debug/res/xml override); android/core/{common,model,domain,designsystem,ui,crypto,network,testing}; android/feature/onboarding; compliance/android-permissions.lock.json; scripts/check-android-permissions.mjs and check-android-budget.mjs; .github/workflows/android.yml; android/benchmark skeleton.
- **Deliverables:** toolchain per 1.1; verifyModuleGraph; a targetSdk 36 build with edge-to-edge and predictive back; Keystore aliases and Tink keyset; AuthGateway and AuthSessionManager; DPoP builder; DPT mint and verify; config bootstrap with the issuer allow-list; consent gate screens in en and sw; decoder port with two engines and the bake-off report.
- **DoD:** runs on API 26 and 36 emulators and one physical low-end phone; login, DPT mint and golden-vector verification pass; permission lock and manifest checks green; JVM modules contain no android imports; first cold-start measurement recorded as a baseline; D-02 engine chosen from data.
- **Blocked by:** Keycloak client and assetlinks (G-07), DPT and DPoP contracts (G-04, G-05), reference devices.

### Phase 2: Data and offline engine (weeks 6 to 10)

- **Directories:** android/core/model/src/main/kotlin/ke/co/nutriscore/core/model/scoring; android/core/database (schemas/); android/core/datastore; android/core/data/{catalog,flags,telemetry,consent,ledger,maintenance}; android/core/network/api and dto; android/app/src/main/assets/catalog\_seed.db built by scripts/build-android-seed.mjs.
- **Deliverables:** spec-first FSA-NPS engine; HealthModeDefaults with explicit values; Room schemas v1 for both databases; CatalogSyncEngine with verification, quarantine and seed; flags; telemetry queue and flush; consent operations; retention and clock guard; erasure; all workers; NutriScoreApiService replaced (D-05).
- **DoD:** SPF 20 of 20 exact; DPT, catalog and DPoP golden suites green; tamper and rollback tests pass; airplane-mode and process-death matrix passes; retention and erasure instrumented tests pass; WorkManager jobs verified with the test driver; egress audit shows only allow-listed hosts; a 24 h soak stays under 2 percent battery.
- **Blocked by:** G-02, G-03, the ean\_13 migration, and the manifest-signing public keys.

### Phase 3: Core feature flows (weeks 11 to 16)

- **Directories:** android/feature/{scanner,product,search,cart,insights,account}; android/app/src/main/kotlin/ke/co/nutriscore/app/ShareReceiverActivity.kt; res/values-sw; android/benchmark (profiles and metrics).
- **Deliverables:** every journey in the SPEC §1 table working offline: aisle scan, share intake, omni-search, basket with verified swaps and Finish shop, insights and history, care and privacy, clinic pairing; accessible GradeBadge; en and sw strings with legally reviewed consent text; Baseline Profiles; Compose and navigation tests; a closed-testing build uploaded at the end of week 16 to start the 14-day clock (A-06).
- **DoD:** every flow passes the TalkBack script and the font-scale test; budgets in 4.2 met on reference devices or carrying an approved waiver; crash-free sessions at or above 99.5 percent in the internal cohort; Data safety draft complete.
- **Blocked by:** Phase 2 DoD, reviewed Kiswahili consent text (G-11), the pairing endpoint (G-06), the basket-grade rule (G-13).

### Phase 4: Hardware, edge cases and hardening (weeks 17 to 20)

- **Directories:** android/app/src/main/kotlin/.../ScanTileService.kt; res/xml/shortcuts.xml; android/app/src/main/kotlin/.../widget (Glance); android/core/network (Pins); a targetSdk 37 branch of android/app and the version catalog; Docs/adr/ (SQLCipher decision).
- **Deliverables:** tile, shortcut and widget; haptic tuning on real devices (A-14); large-screen and foldable pass; a low-RAM profile (smaller analysis resolution and caches when the device reports low RAM); targetSdk 37 branch green, including the memory-limit behaviour; 16 KB verification on every native library; penetration test and DPO review; certificate-pin rotation drill.
- **DoD:** 16 KB check passes; no high-severity pen-test finding open; the targetSdk 37 build passes the full suite; closed test completed (12 or more testers for 14 days) with feedback triaged; Play pre-launch report clean.
- **Blocked by:** pen-test vendor, DPO, the closed-test cohort.

### Phase 5: Release and stabilise (weeks 21 to 24)

- **Directories:** android/app/src/main/play/ (listing text in en and sw for Gradle Play Publisher); Docs/ (privacy policy and account-deletion page); release notes.
- **Deliverables:** store listing, Data safety, content rating, target audience, account-deletion URL plus the in-app path; developer verification confirmed (identity and package registration) \[RES §10\]; production rollout at 1, 5, 20, 50 and 100 percent using the gates in RES §12.3; dashboards from first-party telemetry and Play vitals; an on-call runbook.
- **DoD:** production at 100 percent with crash-free sessions at or above 99.5 percent and Play vitals under their thresholds at every stage; zero PII-leakage findings; zero catalog integrity failures; barcode hit rate and verified-swap acceptance reported separately (C-14).
- **Blocked by:** Play account verification, closed-test completion, DPO sign-off.

## Appendix: decision and assumption register

**Decisions.** D-01 compileSdk 37 and targetSdk 36. D-02 BarcodeDecoder port with ZXing-cpp default. D-03 two Room databases. D-04 materialised grade columns. D-05 API surface rewrite to PostgREST and BFF. D-06 three Keystore keys with separation. D-07 sync cadence with foreground ticker. D-08 declared purchases through Finish shop. D-09 biometric gate policy. D-10 no remote images in v1. D-11 no SQLCipher in v1 pending DPO. D-12 no Firebase, analytics SDK or FCM. D-13 typed DataStore with Tink. D-14 AppCompatActivity host for per-app language. D-15 no notifications in v1. D-16 widget shows grade letter and count only.

**Assumptions to confirm.** A-01 clinical lead confirms where the 10 g sugar figure applies. A-02 warm share sheet 150 ms, cold p50 800 ms, startup p90 2.2 s. A-03 FTS4 is adequate for search. A-04 PostgREST default operators and public read on catalog endpoints. A-05 flags are fetched from /v1/flags/manifest.json. A-06 personal Play account. A-07 two to three engineers starting 7 Dec 2026. A-08 catalog sync every 12 h. A-09 memory, size and commit-time budgets in 4.2. A-10 GitHub Actions as CI. A-11 biometric timings of 5 min and 60 s. A-12 Quickmart rows exist in catalog\_products with the same schema as the other retailers. A-13 50 printed Kenyan barcodes and the reference devices are available for the bake-off. A-14 the accessibility vibration attributes keep safety haptics audible on target devices.
