# Chrome extension development

## 1. Prepare a checkout

Use Git, Docker with Linux containers, Buildx, Compose v2 and Chrome 116 or newer. Use PowerShell 7 for the examples. The Docker toolchain supplies Node 22, npm, OPA 1.4.2 and Chromium. No local Node installation, database password or developer account is needed for the isolated build.

```powershell
git clone https://github.com/Fivezerone/NUT-04-Checkout-Tool.git
cd NUT-04-Checkout-Tool
docker version
docker buildx version
docker compose --profile ci config --quiet
docker compose --profile e2e config --quiet
git ls-files src/extension/data
```

Expect all three `*_products.json` inputs. Use the checkout root for every command. The [root Dockerfile](../../Dockerfile) builds the unpacked package. [Compose](../../compose.yaml) uses [the toolchain Dockerfile](../../docker/toolchain.Dockerfile) for development, CI and Playwright.

## 2. Choose the build

**Unpacked extension with distribution defaults**

```powershell
.\bin\nut.ps1 extension
```

On POSIX use `bash bin/nut extension`. The equivalent direct command is `docker buildx build --target extension-artifact --output type=local,dest=./dist/extension .`. Start with an empty output directory to avoid stale files. Expect `manifest.json`, `background.js`, `db.js`, the four HTML entry points, icons, packaged data and assets directly under `dist/extension/`.

**Development extension with the local gateway**

```powershell
docker compose --profile dev build toolchain
docker compose --profile dev run --rm --no-deps toolchain sh -ec 'npm run build:db && npm run build:tokens && npm run build:ext:dev'
```

[The dev script](../../scripts/build-ext-dev.mjs) adds localhost permission and a public manifest key for ID `adjcbphipfbnodpecceefndijfldgmkm`. It copies raw snapshots and builds a separate UI under `dist-dev/extension`. Use this variant to test the [local stack](../operations/environment-runbook.md). Use the distribution build for packaged catalogue and comparison checks.

| Input                                      | How it is used                                                                                                                                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_URL`, `VITE_OIDC_ISSUER`         | Root build arguments default to `https://api.nutriscore.co.ke/api` and `https://auth.nutriscore.co.ke/realms/nutriscore`. [Distribution assembly](../../scripts/build-ext.mjs) rejects missing or loopback values. |
| `VITE_OIDC_CLIENT_ID`                      | Dev build sets `nutriscore-extension` with `https://localhost:8443/api` and `https://localhost:8443/auth/realms/nutriscore`.                                                                                       |
| `DPT_PUBLIC_JWK`                           | Optional public JSON for distribution assembly. Requires `kty=OKP`, `crv=Ed25519`, a 43-character `x` and `kid`. Check the built config before testing personalization.                                            |
| `NUT_APPROVED_FEED`, `NUT_FEED_PUBLIC_KEY` | Optional signed enrichment read inside the build container. Pass a read-only external mount and public key explicitly. The root Dockerfile exposes only the two Vite arguments above.                              |

Compose interpolation and Vite inputs have different scopes. A host `.env` does not automatically forward arbitrary variables to a container. Keep private keys, production credentials and raw event files outside the checkout.

## 3. Understand the build and runtime

| Path                                                                                 | Role                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Manifest](../../src/extension/manifest.json)                                        | MV3, `document_end` injection, host allowlist and path exclusions. Shared scripts load before the retailer adapter, then `scanner.js` and `content.js`.                                              |
| [Adapters](../../src/extension/adapters/), [scanner](../../src/extension/scanner.js) | Match and rescan visible products. Shared UI defaults to closed Shadow DOM via `ns.ui.closed_shadow`. Keep stale replies off reused cards and disconnect pending work on teardown.                   |
| [Worker](../../src/extension/background.js)                                          | Loads flags, config, token storage, device lease, database, catalogue sync and health modes. The `ledger-retention` alarm runs daily.                                                                |
| [Database source](../../src/ui/src/app/lib/db.ts)                                    | `npm run build:db` bundles the TypeScript implementation as `src/extension/db.js`. Commit generated changes with the source. Inspect `nut04-nutriscore` v19 in extension-origin IndexedDB.           |
| [Shopper UI](../../src/ui/src/app/), [CAD](../../src/ui/src/cad/)                    | `build:ui` generates tokens, then Vite builds `dist-ui/extension` and `dist-ui/cad`. `build:cad` prepares separate hosting. `build:ext` assembles the shopper package and calls the shared packager. |

The [full build](../../package.json) runs `build:db` → `build:ui` → `build:cad` → `build:ext`. Edit source files, rebuild and reload the extension. The development service mounts the checkout at `/app` and a separate dependency volume at `/app/node_modules`. CI and Playwright copy their source at image build time.

## 4. Load and debug

1. Use an isolated Chrome profile. In `chrome://extensions` enable Developer mode, click **Load unpacked** and select exactly one output folder. Check the name, ID and version. Use **Reload** after each rebuild and refresh the retailer tab.
2. Open the popup, side panel and dashboard. Test the options redirect, keyboard focus, themes and narrow layouts. Inspect each page separately with DevTools.
3. On the extension card select the service worker inspection link. Check startup errors, extension-origin IndexedDB and alarm behavior. Close older extension pages if a database upgrade is blocked. Close the inspector when testing worker suspension.
4. Use the loopback suite for page scenarios. Verify repeated scans do not duplicate badges, Escape restores focus and an incomplete record stays ungraded. Check login, account, payment, M-Pesa and card paths for zero capture or injection. Avoid interacting with real checkouts.
5. Test offline public lookup, temporary-link expiry and independent C2 withdrawal with synthetic data. Record browser version, build hash and fixture. Never paste tokens or user records into logs.

## 5. Verify changes

```powershell
docker compose --profile dev run --rm --no-deps toolchain node scripts/verify-validation-suite.mjs
docker compose --profile dev run --rm --no-deps toolchain npm run test
docker compose --profile dev run --rm --no-deps toolchain npm run check:opa
.\bin\nut.ps1 ci
docker compose --profile e2e run --build --rm e2e
git diff --check
git status --short
```

For a single test file use `docker compose --profile dev run --rm --no-deps toolchain npx vitest run --no-cache src/ui/src/app/__tests__/transformation-v2.test.ts`. The package test script also supplies the entire test directory. Use `bash bin/nut ci` on POSIX. CI checks disposable migrations, policy and route coverage, formatting, lint, types, build, tests, contrast, distribution and budgets. Playwright rebuilds the extension and CAD, then runs [scanner scenarios](../../e2e/acceptance-t03-t06-t08-t13.spec.ts) and [surface scenarios](../../e2e/extension-and-surfaces.spec.ts).

| Failure                                 | Recovery                                                                                                                                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing or altered snapshot             | Inspect `git status --short src/extension/data` and compare the pinned hashes in [the packager](../../scripts/catalogue-v2.mjs). Restore the reviewed inputs in a clean checkout. Never silently change a digest. |
| Localhost rejected or local login fails | Use `build:ext:dev`, verify the dev ID and local CA, then inspect the issuer, redirect and gateway logs.                                                                                                          |
| Empty badges or comparisons             | Check route exclusions, adapter match, catalogue lock, review state, lease, ingredients, stock and price expiry. Suppression may be correct.                                                                      |
| Stale test result                       | Rebuild the copied-source image with `--build`. For a changed dependency lock use a fresh Compose project and dependency volume. Avoid deleting shared volumes.                                                   |
| Database bundle drift                   | Regenerate `build:db` in the mounted toolchain and review `git diff -- src/extension/db.js`.                                                                                                                      |

Continue to [release verification](RELEASE.md) only after the local checks pass.
