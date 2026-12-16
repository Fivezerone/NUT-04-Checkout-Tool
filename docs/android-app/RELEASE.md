# Android signing and release

**Release is on hold.** The [app configuration](../../android/app/build.gradle.kts) targets API 34. Google's [Play target API requirements](https://developer.android.com/google/play/requirements/target-sdk) specify API 36 for new phone apps and updates from 31 August 2026. Recheck eligibility before submission. Upgrade the SDK and compatible build tools and rerun behavior tests before a Play candidate. No GitHub workflow in this repository submits an Android build.

## 1. Select the variant

| Variant | Application ID                   | Signing and optimization                                                                                                     | Intended output                                               |
| ------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Debug   | `ke.co.nutriscore.android.debug` | Debug signing, minification off                                                                                              | Local test APK                                                |
| Release | `ke.co.nutriscore.android`       | Conditional `production` signing, R8 full mode and resource shrinking with [app rules](../../android/app/proguard-rules.pro) | Signed APK for authorized direct distribution or AAB for Play |

The current `versionCode` is 1 and `versionName` is `1.0.0`. Check the last distributed code for this application ID. Increase the integer for a new version, update the display name of the version and release notes, and record the reviewed commit. A debug install does not test a release upgrade.

## 2. Prepare signing inputs

1. Use a clean clone, the [SDK volumes and PowerShell argument array](DEVELOPMENT.md) and an isolated authorized runner. Run `git status --porcelain`, `git rev-parse HEAD` and `.\bin\nut.ps1 ci` from the root. Run the Android unit and lint commands separately.
2. Identify the existing app signing certificate or Play upload certificate from the custodian. For a new app follow [Android signing guidance](https://developer.android.com/studio/publish/app-signing) and have the custodian create, escrow and back up the key. Never generate a replacement for an existing app as a build workaround.
3. For Play App Signing, use the registered upload key for the AAB. Play signs delivered APKs with the app signing key. Direct updates require the certificate compatible with existing installations. An upload-key APK cannot be assumed to upgrade a Play installation.
4. Mount the approved keystore read-only from outside the repository. The following values must come from the authorized secret store. Keep them out of shell history, build logs, Git and the Docker build context.

| Variable                                      | Value                                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `NUT_KEYSTORE_PATH`                           | Absolute host path to the existing keystore. Used only by the Docker command below.                                            |
| `NUT_ANDROID_STORE`                           | Container path `/run/keys/upload.keystore`. Without this variable Gradle does not create the production signing configuration. |
| `NUT_ANDROID_STORE_PASSWORD`                  | Keystore password                                                                                                              |
| `NUT_ANDROID_KEY_ALIAS`                       | Approved alias in the mounted store                                                                                            |
| `NUT_ANDROID_KEY_PASSWORD`                    | Password for that alias                                                                                                        |
| `NUT_ANDROID_ORIGIN`, `NUT_ANDROID_ED25519_X` | Verified public exchange origin and signing pin for linked builds. These are separate from APK signing.                        |

## 3. Generate, sign and verify

Use PowerShell 7 in the same session as `$androidArgs`. Build a single candidate per signing identity. The example produces both formats with the same key. Distribute only the format appropriate for that key. Stop after any nonzero exit.

```powershell
foreach ($name in 'NUT_KEYSTORE_PATH','NUT_ANDROID_STORE_PASSWORD','NUT_ANDROID_KEY_ALIAS','NUT_ANDROID_KEY_PASSWORD') {
  if (-not [Environment]::GetEnvironmentVariable($name)) { throw "Missing $name" }
}
$signArgs = @('-v',"${env:NUT_KEYSTORE_PATH}:/run/keys/upload.keystore:ro",'-e','NUT_ANDROID_STORE=/run/keys/upload.keystore','-e','NUT_ANDROID_STORE_PASSWORD','-e','NUT_ANDROID_KEY_ALIAS','-e','NUT_ANDROID_KEY_PASSWORD')
docker run @androidArgs gradle:8.7-jdk17 gradle --no-daemon clean
if ($LASTEXITCODE) { throw 'Clean failed' }
docker compose --profile dev run --build --rm --no-deps toolchain npm run build:android-catalogue
if ($LASTEXITCODE) { throw 'Missing catalogue' }
docker run @androidArgs @signArgs gradle:8.7-jdk17 gradle --no-daemon --no-configuration-cache --no-build-cache test :app:lintRelease :app:assembleRelease :app:bundleRelease
if ($LASTEXITCODE) { throw 'Release build failed' }
docker run @androidArgs gradle:8.7-jdk17 sh -ec 'cd app/build/outputs && apk=apk/release/app-release.apk && aab=bundle/release/app-release.aab && /sdk/build-tools/34.0.0/apksigner verify --verbose --print-certs "$apk" && /sdk/build-tools/34.0.0/aapt dump badging "$apk" && jarsigner -verify -verbose -certs "$aab" && keytool -printcert -jarfile "$aab" && jar tf "$apk" | grep -Fx assets/catalogue.json && jar tf "$aab" | grep -Fx base/assets/catalogue.json && sha256sum "$apk" "$aab"'
```

1. Inspect verification output for a valid APK signature and a verified JAR with the expected AAB signer. Reject unsigned, debug, unknown or mismatched certificates even if a tool exits successfully. Compare SHA-256 fingerprints with the independent custody record.
2. Confirm application ID, version, min/target SDK, merged permissions, launcher and share intent. Check `allowBackup=false` and `usesCleartextTraffic=false` in the merged manifest. Verify the generated catalogue digest and the compiled public settings.
3. Retain hashes, CI and Android test reports, release notes, signed packages and `android/app/build/outputs/mapping/release/mapping.txt` in restricted release storage. End the signing session and remove its temporary secret access. Never archive the keystore with artifacts.

## 4. Run release QA on two approved device tiers

Use the [device connection procedure](DEVELOPMENT.md) without signing secrets. In that container run `adb -s "$NUT_ADB_DEVICE" install -r app/build/outputs/apk/release/app-release.apk` and `adb -s "$NUT_ADB_DEVICE" shell am start -n ke.co.nutriscore.android/.MainActivity`. Test clean installation and a same-signer upgrade separately. For Play, repeat against the Play-delivered build.

| Exercise                                                                                    | Pass condition                                                                                                                                        |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Airplane mode, all stores, text sharing and manual input                                    | Search works offline. Unknown grades and stale or absent prices remain explicit. Shared fixtures agree with the extension.                            |
| 50 printed codes                                                                            | Record attempts, hits and misses. No camera prompt before scan intent. Permission refusal, unsupported camera and cancellation preserve manual entry. |
| Basket, rotation, restart and purchase declaration                                          | Quantities persist as intended. Completion is local. Verify 90-day cleanup, lost-key recovery and disconnect erasure with synthetic records.          |
| Pairing, wrong audience, replay, clock skew, revocation, retailer change and offline expiry | Verify Ed25519 availability and safe failure. No stale advice. Test care and shopping consent separately. Hold linked release on missing evidence.    |
| English, Kiswahili, large fonts, TalkBack and narrow screens                                | Verify accessible labels, readable values, focus order, contrast and recovery from errors in the minified build.                                      |

If the package is unsigned, inspect the four Gradle signing inputs and container file permissions. If an update reports an incompatible signature, stop and compare certificates. Preserve installed state. If only release crashes, retain the trace and matching R8 mapping for diagnosis.

## 5. Distribute only with approval

1. **Play.** Resolve the target SDK blocker. Confirm the application ID, Play App Signing setup, upload certificate and version code in Play Console. Complete the store listing, artwork, support and privacy URLs, data safety, health declarations, access instructions and content rating. Upload the signed AAB to internal testing. Review processing and pre-launch results.
2. **Promotion.** Collect QA evidence for the delivered artifact, complete any required testing track and obtain release authorization. Promote the same reviewed artifact through the agreed tracks, choose a staged audience and record rollout status. Monitor crashes, ANRs, link failures and catalogue availability.
3. **Direct APK.** Through the approved restricted channel, supply the signed APK, version, checksum and independently verifiable signer fingerprint. Confirm each recipient's installation and update path. This channel requires its own authorization.
4. **Recovery.** Halt expansion or withdraw the download on regressions. Preserve evidence. Issue a corrected, compatible, higher-code build under the proper signing identity. Retest migration and expiry before resuming. Follow [incident procedures](../operations/rollback-procedures.md).
