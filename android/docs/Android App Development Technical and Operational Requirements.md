# Building an Android App from Planning to Deployment: Technical and Operational Requirements

*Prepared 6 December 2026. Android and Google Play rules change every year. Dates and thresholds below were checked against Google documentation where I could reach it. Where I relied on secondary sources I say so, and Section 15 lists what to re-verify before you commit.*

## 1. Executive summary

An Android product is five systems that must move together: the **client** (the app on the device), the **backend** (APIs, data, identity, messaging), the **platform contract** (Android versions, permissions, Play policy), the **delivery pipeline** (build, test, sign, release) and the **feedback loop** (telemetry, research, support). Projects usually fail by treating only the first as engineering.

Five points shape every decision:

1. **User evidence is a build input.** Device tier, connectivity, language, payment habits and accessibility needs decide minSdk, app size, offline behaviour, localisation and release cadence (Sections 2 and 12).
2. **The platform has an annual forcing function.** Since 31 August 2026, new apps and updates must target Android 16 (API 36). Android 17 (API 37) shipped in June 2026, and a target-37 requirement should be expected around August 2027.
3. **Quality is a distribution factor.** Play can lower visibility and show warnings for apps above crash and ANR thresholds, and memory and code-optimisation thresholds begin to bite in February 2027.
4. **Account set-up sits on the critical path.** New personal Play accounts need a 14-day closed test, and developer verification with app registration is now phasing in.
5. **Security and privacy are release gates, not hardening tasks:** Data safety form, privacy policy, account deletion, permission justification and, where relevant, age signals.

### 1.1 Compliance calendar (as of 6 December 2026)

| Date | Requirement | Applies to | Action |
| --- | --- | --- | --- |
| 31 Aug 2026 (in force) | Target API 36; Play Billing Library 8 or later | New apps and updates (the extension to 1 Nov 2026 has lapsed) | Raise compileSdk and targetSdk; upgrade billing |
| 30 Sep 2026 (live, phased) | Developer verification and app registration | Certified devices in Brazil, Indonesia, Singapore and Thailand first; global from 2027 | Verify identity; confirm every package is registered |
| Jan 2027 | Play Age Signals returns age range on a mandatory basis for California and Brazil (Texas already live) | Apps with users there | Integrate and honour the signal where relevant |
| 1 Feb 2027 | 16 KB page-size support, the date Google docs now cite for blocking non-compliant updates | Apps with native code | Rebuild native libraries; update SDKs |
| Feb 2027 | Memory, bitmap-memory and code-optimisation thresholds can affect visibility | All apps | Profile memory; enable R8 |
| About Aug 2027 (expected) | Target API 37 | New apps and updates | Read Android 17 behaviour changes now |

## 2. Planning: turning user needs into requirements

### 2.1 Discovery method

1. **Frame the problem and the user.** Write a one-paragraph problem statement, two to four personas or segments, and the jobs each is trying to get done.
2. **Gather evidence in layers.** Interviews (five to eight per segment usually surface most recurring themes), short surveys for sizing, mining of competitor store reviews, analytics from any existing web or app product, and observation of the real usage context.
3. **Turn findings into stories with acceptance criteria**, then prioritise with MoSCoW, RICE or Kano. Record which evidence supports each feature so it can be re-tested later.
4. **Prototype before building.** Clickable flows tested with about five users catch most navigation and comprehension problems at a fraction of the cost of code.

### 2.2 Context parameters that change the build

| Parameter | What to find out | Build implication |
| --- | --- | --- |
| Device tier and RAM | Share of entry-level devices (2 to 4 GB RAM) | Memory budget, image sizing, lighter libraries; keep a low-end reference device in the test set |
| OS spread | Android versions in your audience | Sets minSdk; each older API level adds compatibility code and test cost |
| Connectivity and data cost | Typical speed, outages, data-plan sensitivity | Offline-first design, small payloads, resumable uploads, a data-saver mode |
| Language, literacy, direction | Languages, reading level, right-to-left needs | Externalised strings from day one, plurals, per-app language support, icon-led design |
| Payment habits | Cards, mobile money, cash on delivery | Play Billing for digital goods; local processors for physical goods and services |
| Accessibility needs | Vision, motor, hearing, situational limits | TalkBack labels, contrast, 200% font scaling, 48 dp touch targets |
| Privacy sensitivity and law | Data types, minors, health or financial data | Data minimisation, consent UX, retention rules, hosting region |
| Usage context | One-handed, outdoors, shared devices, interruptions | Layout, contrast, state-recovery design |
| Distribution reach | Play only, or OEM stores and direct APK | Signing strategy, verification, update mechanism |

### 2.3 Non-functional requirements (write them as numbers)

Define measurable targets before design starts; they become test criteria and release gates. Typical starting points: cold start well clear of the Android vitals excessive-startup line (5 seconds or more), a crash rate far below Play’s 1.09% line, an ANR rate below 0.47%, a stated install-size ceiling, offline tolerance (for example, core flows usable for 24 hours without a network), a backend availability target with recovery-time and recovery-point objectives, and the security baselines in Section 6.

### 2.4 Technology approach

| Approach | Choose when | Trade-offs |
| --- | --- | --- |
| Native Kotlin with Jetpack Compose | Android is the main platform; you need top performance, new APIs and deep OS integration | A separate effort if iOS is needed |
| Kotlin Multiplatform (shared logic, native UI) | Android plus iOS with shared business logic | More tooling complexity; UI built twice |
| Flutter | One team, one UI codebase, custom visual design | Larger app size; new Android APIs arrive through plugins with a lag |
| React Native | Existing JavaScript or TypeScript team and code | Native modules for deep features; check version support for API 36 |
| PWA or Trusted Web Activity | Content-led product with few device features | Limited background and hardware access; still needs Play packaging if listed |

Whatever you choose, confirm the framework supports the current target API and 16 KB page sizes before committing.

## 3. Core platform parameters: characteristics and implications

| Parameter | Characteristics | Implications |
| --- | --- | --- |
| compileSdk | The API level you compile against; no runtime effect | Use the latest stable (36 or 37) for new APIs and lint checks; needs a matching AGP and Android Studio |
| targetSdk | Declares which Android behaviour you have tested for; opts you in to behaviour changes | Play sets a yearly floor (36 now); budget a test-and-fix cycle every year |
| minSdk | The lowest Android version you install on | Trades reach against code complexity; decide from audience data and library minimums |
| ABIs | arm64-v8a is the main target; armeabi-v7a remains on older low-end devices | App Bundles split by ABI; native libraries must support 64-bit |
| 16 KB page size | Newer devices may use 16 KB memory pages | Native code and SDKs must be 16 KB aligned; pure Kotlin and Java apps are already fine |
| Screens and form factors | Phones, foldables, tablets, ChromeOS, Wear, TV, Auto, XR | Build adaptive layouts with window size classes; at API 36 large-screen apps (600 dp and wider) lose the right to ignore resizing and orientation, with a temporary opt-out removed at API 37 |
| Permissions | Runtime, grouped, increasingly mediated by system pickers | Ask in context and only when needed; prefer the Photo Picker, Contact Picker and similar over broad permissions; Android 17 adds a local-network permission for apps targeting 37 |
| Background execution | Doze, App Standby, foreground-service types, battery limits | Use WorkManager for deferrable work; declare the right foreground-service type; never rely on long-lived background services |
| Storage | Scoped storage; app-private space by default | Use MediaStore or pickers for shared files; All files access is policy-restricted |
| Networking and TLS | Cleartext discouraged; network security config; certificate transparency on by default at target 37 | HTTPS everywhere; test any custom trust or pinning set-up |
| Edge-to-edge and back | Edge-to-edge cannot be opted out at API 36; predictive back is on by default | Handle window insets and adopt the back-callback APIs; legacy onBackPressed overrides stop firing |
| Memory | Android 17 introduces per-app memory limits based on device RAM | Set memory budgets; profile on low-RAM devices |

## 4. Client architecture and technology stack

Toolchain snapshot, early December 2026: Android Studio Rabbit 2 (2026.2.2) is stable and supports AGP up to 9.5; AGP 9.x needs Gradle 9.x and JDK 17; Kotlin 2.5.0 was released on 2 December 2026; stable Compose is on the 1.13 line with Material 3 1.5. Pin versions in a Gradle version catalogue, and let a brand-new Kotlin or AGP release settle for a few weeks before adopting it in production.

| Layer | Recommended default | Why and what to watch |
| --- | --- | --- |
| Language | Kotlin with coroutines and Flow | Google’s primary language; structured concurrency prevents leaks and ANR-prone patterns |
| UI | Jetpack Compose with Material 3 | Declarative, adaptive-layout support, fast iteration; keep Views only for legacy screens |
| Architecture | Unidirectional data flow: UI, ViewModel (StateFlow), repository, data sources | Testable and resilient to configuration change; save state for process death |
| Modularisation | Start with one module and clean packages; split by feature when teams or build times demand | Premature modules slow small teams |
| Dependency injection | Hilt, or Koin for simpler set-ups | Compile-time safety versus lower ceremony |
| Navigation | Navigation 3 or Navigation Compose with type-safe routes; define deep links early | Deep links and the back stack are product features, not plumbing |
| Networking | OkHttp with Retrofit or Ktor; kotlinx.serialization | Timeouts, retries with backoff, caching, request signing |
| Local persistence | Room for structured data; DataStore for preferences | The local database is the source of truth in offline-first apps |
| Background work | WorkManager; foreground services only for visible ongoing tasks | Respect battery restrictions; test under Doze |
| Images and media | Coil, Media3 | Downscale, cache, and request sizes matched to the screen |
| Client observability | Crashlytics or equivalent, Android vitals, structured logs, performance traces | Strip personal data from logs |
| Build | Gradle, R8 shrinking and obfuscation, Baseline Profiles | Directly affect size, startup and the code-optimisation vitals |

**Offline-first design.** Write to the local database first, sync in the background, resolve conflicts deliberately (last-write-wins, field-level merge or server authority), and show sync state honestly in the UI. This is the biggest single lever for users with unreliable connectivity.

## 5. Backend and data tier

| Component | Options | Decision factors |
| --- | --- | --- |
| Backend model | Backend-as-a-service (Firebase, Supabase), managed cloud services, or custom services | Team size, time to market, data-residency needs, lock-in, cost at scale |
| API style | REST with JSON by default; GraphQL or gRPC where justified | Pagination, versioning, idempotency keys, compact payloads for slow networks |
| Identity | Credential Manager with passkeys, Google sign-in, OIDC or OAuth, phone OTP | Fewer passwords and less fraud; short-lived access tokens with refresh rotation; always offer account deletion |
| Data stores | Relational for transactional data; document or cache layers where justified | Backups, migrations, retention policy, region |
| Sync and conflicts | Delta sync with change tokens and server timestamps | Define conflict rules up front |
| Push and messaging | Firebase Cloud Messaging | Notification-permission UX; channels so users control categories |
| Media and files | Object storage with signed URLs and a CDN | Resumable uploads, compression, scanning of user content |
| Payments | Play Billing for digital goods and subscriptions; local processors, cards or mobile money for physical goods and services | Server-side receipt validation and entitlements; webhooks; refund and reconciliation flows |
| Configuration and flags | Remote config and feature flags | Kill-switches and staged exposure without a store release |
| Analytics | A written event schema with privacy review | Measure the decisions you intend to make (Section 12) |
| Scale and reliability | Autoscaling, rate limiting, queues, health checks, backups, runbooks | Set targets from the NFRs; load-test before launch |

Design the API for the slowest realistic client: small responses, conditional requests, graceful degradation, and clear error codes the app can turn into helpful messages.

## 6. Security, privacy and legal compliance

**Security baseline (map to OWASP MASVS):**

- Keep secrets off the device. Never embed server credentials or private keys in the APK; anything shipped in the app is public.
- Store tokens with the Android Keystore. Jetpack Security’s crypto library is deprecated, so use Keystore-backed keys with Tink or platform APIs.
- Enforce TLS and use a network security configuration. Add certificate pinning only if you can run the rotation process.
- Shrink and obfuscate with R8; this is hardening, not protection for secrets.
- Use the Play Integrity API for sensitive actions (payments, promotions, anti-abuse) and verify the verdict on your server, never on the client.
- Minimise permissions, avoid unnecessary exported components, and validate every intent and deep link.
- Run dependency scanning and static analysis, and commission a penetration test before launch for apps handling money, health or identity data.
- Threat-model early: attackers, assets and abuse cases such as account takeover, scraping and fake receipts.

**Play privacy requirements:** an accurate Data safety form; a public privacy policy; an account-deletion path in the app and on the web if you offer accounts; justification for sensitive permissions; declarations for ads, target audience, financial features and, for EU distribution, trader status; and Families policy compliance if children are in the audience. Google’s 29 October 2026 policy announcement clarified several permission and accessibility rules, and secondary summaries report new policies on local-network access, contacts management and the AppFunctions API. Read the announcement in full.

**Age assurance.** The Play Age Signals API (beta) returns age ranges where the law requires it. Google does not force integration, but app-store accountability laws in several US states and in Brazil place obligations on developers, so take legal advice if minors may use your app.

**Data-protection law.** Map your data flows to the laws of your users’ countries: GDPR (EU and UK), CCPA and CPRA (California), Kenya’s Data Protection Act 2019, Nigeria’s NDPA 2023, South Africa’s POPIA, plus sector rules for health and finance. Typical duties are lawful basis and consent, purpose limitation, retention limits, breach notification, data-subject rights, cross-border transfer controls and regulator registration where required. This is general information, not legal advice.

## 7. UX, accessibility and localisation

- **Design system:** Material 3 components, light and dark themes, consistent spacing and typography tokens.
- **Adaptive layouts:** design for compact, medium and expanded window size classes and test on foldable and tablet emulators, because large-screen resizing is now mandatory behaviour at newer targets.
- **Accessibility:** content descriptions, logical focus order, TalkBack and Switch Access testing, 4.5:1 contrast for body text, 48 dp touch targets, 200% font scale, no colour-only meaning, captions for media.
- **Localisation:** externalise strings, handle plurals and gender, locale formats for dates, numbers and currency, right-to-left mirroring, longer translated text, per-app language preferences.
- **Low-bandwidth UX:** skeleton loading, explicit retry, cached content, image-quality control, queued actions with visible status.
- **Permissions and onboarding:** show value before asking, request at the moment of use, and explain what happens on denial.

## 8. Performance and quality engineering

**Targets and tools.** Set goals for startup (a cold start under about 2 seconds on a reference mid-range device is a sound internal goal), rendering smoothness, memory on low-RAM devices, install size and battery use. Use the Android Studio Profiler, Macrobenchmark and Baseline Profiles for startup and scrolling, LeakCanary in debug builds, StrictMode, and Perfetto for deep traces.

**Play’s Android vitals thresholds:**

| Metric | Overall bad-behaviour line | Per phone model |
| --- | --- | --- |
| User-perceived crash rate | 1.09% of daily users | 8% |
| User-perceived ANR rate | 0.47% of daily users | 8% |
| Excessive partial wake locks | 5% | Not applicable |
| Memory, bitmap memory, code optimisation | New thresholds affecting visibility from Feb 2027 | Check Play Console |

Play evaluates a rolling 28-day window. Crossing a line can reduce visibility and add store-listing warnings.

**Testing layers:**

1. Unit tests for business logic, ViewModels and repositories, run on the JVM.
2. Integration tests for Room, network calls against mock servers, and WorkManager.
3. UI tests with the Compose test APIs and Espresso on emulators and real devices.
4. Screenshot tests for visual regressions.
5. Device-matrix runs (Firebase Test Lab or similar) covering low-RAM, older-OS, foldable, 16 KB page-size and newest-release devices.
6. Non-functional tests: accessibility scanner, security tests, backend load tests, and network chaos (offline, slow, flaky).
7. The Play Console pre-launch report and an internal beta.

## 9. Build, CI/CD and release engineering

- **Branching:** trunk-based development with short-lived branches and feature flags; protect the main branch with required checks.
- **Build configuration:** Gradle version catalogue, debug, staging and release variants, no secrets in source control, reproducible builds, and a documented JDK, AGP and Gradle matrix.
- **CI pipeline:** lint, static analysis, unit tests, build an Android App Bundle, instrumentation tests, size and startup regression checks, dependency and licence scans, then automatic upload to internal testing (Gradle Play Publisher or Fastlane).
- **Signing:** use Play App Signing; keep the upload key in a secrets manager with backup and a documented rotation process.
- **Versioning:** semantic versionName, a strictly increasing versionCode, a changelog, and a rollback plan (halt the rollout and ship a fix with a higher versionCode; a lower one cannot be re-published).
- **Environments:** a separate staging backend and Firebase configuration, with seeded test accounts.
- **Cadence:** a fixed release train (for example every two weeks) and a defined hotfix path.

## 10. Deployment: Google Play and other channels

**Account and identity.** A Play developer account has a one-time US$25 registration fee, identity verification and contact details. Personal accounts created after 13 November 2023 must run a closed test with at least 12 testers opted in continuously for 14 days before applying for production access. Organisation accounts are exempt but need verification, typically including a D-U-N-S number that can take weeks to obtain. On a new personal account, plan roughly three weeks from first upload to launch.

**Developer verification and app registration.** Apps installed on certified Android devices are moving to a verified-developer model with two parts: confirm your identity, and register each package name with its signing key. Enforcement began on 30 September 2026 in Brazil, Indonesia, Singapore and Thailand, with global expansion planned from 2027. Most Play-distributed apps were registered automatically, but check Play Console for any unregistered package. If you distribute only outside Play, register through the Android Developer Console. Sideloading is not being removed; unregistered apps can still be installed through an advanced flow or ADB.

**Technical gates for every upload.** An Android App Bundle; target API 36 or higher; Billing Library 8 or later if you sell in-app; 16 KB page-size support and 64-bit libraries for native code; and a clean pre-launch report.

**Store listing and declarations.** Title, short and full descriptions, screenshots per form factor, icon and feature graphic, privacy policy URL, content-rating questionnaire, target audience, Data safety, ads declaration, reviewer access instructions with test credentials, financial-features declaration where relevant, and country availability. Use store listing experiments and custom listings once live.

**Release tracks and rollout.**

| Track | Purpose | Typical audience |
| --- | --- | --- |
| Internal testing | Fast checks without review delay | Team (up to 100 testers) |
| Closed testing | Structured beta; satisfies the 12-tester rule | Invited cohorts |
| Open testing | Public beta | Anyone who opts in |
| Production | Full release with staged rollout percentages | All eligible users |

Start production at 1 to 5% and ramp (for example 5, 20, 50, 100%) while watching the gates in Section 12. Halt the rollout from Play Console if a gate fails.

**Payments and fees.** Digital goods consumed in the app generally must use Play Billing, with alternative-billing programmes in some regions. Service-fee tiers have been changing, so read the current fee page before pricing.

**Other channels.** OEM stores (Samsung Galaxy Store, Huawei AppGallery, Xiaomi GetApps, Transsion’s Palm Store) and direct APK distribution can extend reach in some markets. Each has its own signing, review and policy rules, and non-Play channels fall under developer verification. Keep one signing strategy and use the Play In-App Updates API on Play builds.

**Review expectations.** Initial reviews can take from hours to several days. Rejections usually cite metadata, permissions, Data safety mismatches or deceptive behaviour. Test the exact release build and keep reviewer notes current.

## 11. Operations after launch

- **Monitoring:** Android vitals, Crashlytics, backend performance monitoring and uptime checks, with alerts on crash rate, ANR rate, API error rate and latency, payment failures and sync backlog. The Play Developer Reporting API can automate vitals alerts.
- **Incident response:** severity levels, a named on-call owner, kill-switch flags, status communication and blameless post-incident reviews.
- **Support and feedback intake:** an in-app feedback link that attaches device and app version, a monitored support inbox, replies to Play reviews, and triage tags linked to the roadmap.
- **Growth and retention:** funnel and cohort analytics (install, activation, retention), a notification strategy with opt-out controls, and store-listing optimisation.
- **Maintenance cycle:** budget every year for the new target API, Play policy changes, dependency and security updates, testing against Android betas, and SDK deprecations. A commonly cited planning heuristic is 15 to 25% of the original build cost per year.
- **End of life:** announce deprecation early, offer data export, and honour deletion requests.

## 12. Using user needs and responses to drive feature and build decisions

### 12.1 The loop

Instrument, observe, decide, release small, measure, repeat.

1. **Define success metrics per feature before building**, for example task completion rate, time to complete, activation rate, retention at day 7 and day 30, and support contacts per 1,000 users.
2. **Collect quantitative signals:** event analytics, Android vitals, funnel drop-offs, searches with no results, feature adoption.
3. **Collect qualitative signals:** interviews, usability sessions, store reviews, in-app feedback, support tickets, beta-tester diaries.
4. **Synthesise weekly.** Tag evidence to a problem or feature and rank by frequency, severity and strategic fit.
5. **Decide with a rule:** act when a signal repeats across sources, not on one loud voice.
6. **Ship behind a flag or a staged rollout and compare cohorts.**

### 12.2 Signal-to-decision map

| User signal | Likely decision |
| --- | --- |
| Many users on 2 to 3 GB RAM devices; crashes cluster there | Lower memory budgets, downscale images, drop heavy SDKs, add a low-RAM test device |
| Complaints about data cost or slow loads | Offline-first caching, smaller payloads, data-saver mode, lazy media |
| Users ask for local languages; reviews show confusion | Prioritise localisation and icon-led UI before new features |
| Payments abandoned at checkout | Add the payment methods users actually use, cut steps, show clear status |
| Drop-off at permission prompts | Move prompts to the point of use, explain the benefit, offer a no-permission alternative |
| Rising large-screen or foldable share | Invest in adaptive layouts and tablet testing |
| Tickets about forgotten passwords | Passkeys or phone-OTP sign-in |
| Old Android versions are a tiny share but cost heavy test effort | Raise minSdk with notice |
| Crash or ANR rate approaching Play thresholds | Freeze features and fix stability first |

### 12.3 Staged-rollout gates (starting values; tune to your app)

Advance a stage only if, after at least 24 to 48 hours at the current stage: crash-free users and ANR rate are no worse than the previous release; no new top crash exceeds an agreed share of sessions; key funnel conversions are within an agreed tolerance of the control; there is no spike in one-star reviews or support tickets; and backend error rate and latency are within target. If a gate fails, halt, fix, and ship a higher versionCode.

### 12.4 Keep the research honest

Treat personas and assumptions as hypotheses until validated with real users. Record sample sizes and limitations, obtain informed consent for research and telemetry, and collect no more data than the decision needs.

## 13. Team, timeline and budget

**Roles:** product owner; UX researcher and designer; one to three Android engineers; a backend engineer; QA; DevOps; a security and privacy reviewer (part-time); and a support or community owner. A small team can combine roles, but assign QA, security and privacy explicitly.

**Indicative phasing for an MVP of 4 to 8 months, depending on scope** (planning heuristics, not quotes):

| Phase | Output | Share of effort |
| --- | --- | --- |
| Discovery and requirements | Evidence pack, personas, prioritised backlog, NFRs | 10 to 15% |
| Design and prototype | Tested prototypes, design system | 10 to 15% |
| Architecture and set-up | Repository, CI, environments, backend skeleton | 5 to 10% |
| Build in iterations | Features, tests, accessibility, localisation | 40 to 50% |
| Hardening and beta | Security tests, performance tuning, closed testing | 10 to 15% |
| Launch and stabilise | Staged rollout, monitoring, quick fixes | 5 to 10% |

**Budget categories:** people; cloud and third-party services; developer accounts and design tools; test devices and device-farm credits; security testing and legal review; payment-processing and store fees; support; and annual maintenance.

## 14. Master checklist

**Planning:** problem and users defined; evidence gathered; prioritised backlog; NFRs with numbers; technology approach chosen; legal and data-protection review scoped; Play account type chosen and closed-test recruiting started.

**Build:** compileSdk and targetSdk set; minSdk justified by data; architecture and module plan; offline strategy; authentication and token handling; analytics schema; feature flags; localisation scaffolding; accessibility baseline.

**Quality:** unit, integration and UI tests green; low-end, older-OS, foldable and 16 KB devices tested; vitals within thresholds in beta; security review complete; memory, R8 and Baseline Profile checks done.

**Release:** signed bundle from CI; Play App Signing enabled; store listing and all declarations complete; privacy policy and account deletion live; reviewer access notes; Data safety matches real behaviour; developer verification and package registration confirmed; billing library current; staged rollout plan with gates.

**Operate:** dashboards and alerts live; on-call and incident plan; feedback intake wired to the backlog; annual platform-upgrade budget and calendar.

## 15. Sources and what to re-verify

**Primary sources consulted:** Google Play target API level requirements (support.google.com/googleplay/android-developer/answer/11926878); the Android developer verification announcement (Android Developers Blog, March 2026) and Android Developer Console help; Play Console app-testing requirements (support.google.com/googleplay/android-developer/answer/14151465); Support 16 KB page sizes (developer.android.com/guide/practices/page-sizes); Android 17 behaviour-change pages (developer.android.com/about/versions/17); Play Billing Library version deprecation notice (developer.android.com/google/play/billing); Play Console technical quality requirements and Android vitals; the Play policy announcement of 29 October 2026; Play Age Signals API documentation; and the Android Studio, Kotlin and Compose release pages.

**Secondary sources only (verify before relying):** the expected August 2027 target-37 requirement, the list of new policies in the October 2026 announcement, and regional details of developer-verification enforcement. Also re-check Play fee tiers, the 16 KB enforcement date shown in your own Play Console, and any law that applies to your users. Rules in this area change several times a year.
