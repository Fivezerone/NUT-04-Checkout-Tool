# Chrome extension release

**Hold publication.** [Current status](../PROJECT_STATUS.md) lists the missing evidence. Packaging and store submission are separate actions. This procedure starts from a clean clone with the [development prerequisites](DEVELOPMENT.md).

## 1. Freeze a candidate

1. Record `git rev-parse HEAD` and require empty `git status --porcelain`. Review [manifest version](../../src/extension/manifest.json) `1.1.0` against the last published version. Increment it for a new upload. Root `package.json` version `0.0.1` does not set the store version.
2. Review `alarms` for retention and scheduled work, `storage` for extension state and `sidePanel` for shopper UI. Reconcile the five retailer host patterns and API origin with the [permission lock](../../compliance/manifest-permissions.lock.json). Require a reviewed lock update for any change.
3. Confirm the intended API, issuer, public device key and product pack. The default Docker build does not inject a custom DPT pin or licensed feed. Verify actual compiled values and suppress unsupported claims.
4. Run `.\bin\nut.ps1 ci`, `docker compose --profile e2e run --build --rm e2e` and the catalogue checks in [development](DEVELOPMENT.md). Review live-site and clinical results separately against the [roadmap](../ROADMAP.md).
5. Run `docker compose --profile dev run --build --rm --no-deps toolchain npm run release:check`. Expect a nonzero exit while the filing, counsel and SVG registration gates remain open. Stop publication on any failure. This check is separate from signed qualification.

## 2. Build and inspect a local ZIP

Run in PowerShell 7 from the checkout root. Use a new empty output directory outside the checkout or the ignored `dist` tree as shown. The `builder` stage creates the ZIP. The `extension-artifact` stage exports unpacked files only.

```powershell
$sha = git rev-parse HEAD
docker buildx build --load --target builder -t "nut04-extension:$sha" .
if ($LASTEXITCODE) { throw 'Build failed' }
docker run --rm -v "${PWD}/dist:/out" -e BUILD_SHA=$sha "nut04-extension:$sha" sh -ec 'cd /app/dist && unzip -t nutriscore-extension.zip && unzip -p nutriscore-extension.zip manifest.json && cp nutriscore-extension.zip "/out/nut04-extension-$BUILD_SHA.zip" && cd /out && sha256sum "nut04-extension-$BUILD_SHA.zip"'
```

Record the hash. Inspect `unzip -l` inside the builder container. Require a root manifest, worker, four HTML pages, icons, UI assets, three catalogues, comparisons and catalogue lock. Reject parent directory nesting, dev key, loopback access, private material, test fixtures or CAD pages. Extract the exact candidate in a fresh directory and smoke-test as unpacked. Never assume a second ZIP with identical sources has the same bytes.

## 3. Verify the workflow artifact

[Container validation](../../.github/workflows/ci.yml) exercises migrations and packaging. [CI/CD](../../.github/workflows/ci-cd.yml) builds `extension-build-<full SHA>` with `nut04-extension-<full SHA>.zip`, `sbom-root.cdx.json`, `sbom-api.cdx.json` and `SHA256SUMS.txt`. Download the artifact for the recorded SHA from Actions. Extract its contents into a dedicated directory outside the repository. Set `NUT_ARTIFACT_DIR` to its absolute path in the PowerShell environment.

```powershell
$env:GITHUB_SHA = git rev-parse HEAD
docker run --rm -v "${env:NUT_ARTIFACT_DIR}:/artifacts:ro" -w /artifacts node:22-bookworm-slim sha256sum -c SHA256SUMS.txt
```

Require three successful checksum results. For an authorized candidate, have the evidence custodian inject `NUT_EVIDENCE_KEYS` and `NUT_SIGNED_EVIDENCE` as JSON via the secured runner. Keep private keys outside the runner. The [verifier](../../scripts/verify-qualification.mjs) expects a `LaunchEvidence/2` document and signatures from distinct privacy, clinical, counsel and security keys. It binds the exact commit, ZIP bytes and serialized registry. Reissue evidence if any changes.

```powershell
docker run --rm --network none --read-only -v "${PWD}:/app:ro" -v "${env:NUT_ARTIFACT_DIR}:/app/release-artifacts:ro" -w /app -e GITHUB_SHA -e NUT_EVIDENCE_KEYS -e NUT_SIGNED_EVIDENCE node:22-bookworm-slim node scripts/verify-qualification.mjs
```

Review the [control digests, safety metrics, store thresholds and capacity drill](../../scripts/launch-checks.mjs). A missing signature or scope mismatch blocks submission. Never substitute a local rebuild for the signed workflow ZIP.

## 4. Prepare the listing

- [ ] Verify publisher access, ownership, item ID and registration rights for the name and artwork. Inspect [icons](../../src/extension/icons/) at 16, 32, 48 and 128 px. Check the separate [Nutri-Score graphic manifest](../../src/shared/assets/nutriscore/manifest.json).
- [ ] Prepare a 128 px listing icon, 440 × 280 promotional image and one to five 1280 × 800 or 640 × 400 screenshots from the candidate using synthetic data. Show the popup, page badge and panel, including insufficient data. Follow [Chrome image requirements](https://developer.chrome.com/docs/webstore/images). Approved listing images are a release input.
- [ ] Provide the single purpose, accurate store coverage, support contact, privacy policy, permission and host justifications, data disclosures, retention, withdrawal procedure, distribution countries and reviewer instructions. Exclude clinical or price claims beyond the evidence.

## 5. Submit only after authorization

1. For a first listing, use the [developer dashboard submission process](https://developer.chrome.com/docs/webstore/publish). Upload the verified ZIP, complete listing, privacy and distribution fields, review warnings and record the assigned extension ID. Check that identity redirects and allowed origins match this ID.
2. For an existing listing choose one submission route. The workflow deploy job runs on a push to `main`. With `CWS_EXTENSION_ID`, `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` and `CWS_REFRESH_TOKEN` configured it verifies checksums and signed qualification, then uploads with `publish: true`. Missing store credentials skip publication and GitHub Release creation. Never trigger a duplicate manual upload.
3. Record the review outcome, live version, ZIP digest and release URL. The workflow derives `v<version>-<UTC date>-<time>` from the ZIP manifest and attaches the ZIP, SBOMs and checksums. Check actual store availability independently.
4. Test a clean install and an upgrade with synthetic state. On a regression pause distribution, preserve evidence and use [rollback procedures](../operations/rollback-procedures.md). A corrective upload needs a higher manifest version and fresh qualification.
