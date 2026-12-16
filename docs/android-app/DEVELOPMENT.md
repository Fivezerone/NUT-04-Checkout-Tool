# Android development

The shopper app lives in [android/](../../android/). The repository has no Android Docker target or Linux `gradlew` launcher. This guide uses a Gradle container matching the [wrapper version](../../android/gradle/wrapper/gradle-wrapper.properties). Treat the instructions as a build procedure pending verification on an Android runner. The web CI job supplies no Android result.

## 1. Prepare a clean checkout

Use Git, PowerShell 7, Docker with Linux x86-64 containers and Compose v2. Provide enough memory for the configured 4 GiB Gradle JVM plus Kotlin, Android tooling and Docker. Allow the container to reach Google Maven, Maven Central and the Gradle Plugin Portal.

```powershell
git clone https://github.com/Fivezerone/NUT-04-Checkout-Tool.git
cd NUT-04-Checkout-Tool
docker compose version
docker pull gradle:8.7-jdk17
docker run --rm gradle:8.7-jdk17 gradle --version
```

| Component                                                  | Repository setting                                                                                    |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| JDK and Gradle                                             | Java 17 and Gradle 8.7                                                                                |
| Android                                                    | Compile and target SDK 34, minimum SDK 26. Use Android Build Tools 34.0.0 and platform-tools.         |
| [Version catalog](../../android/gradle/libs.versions.toml) | Android Gradle Plugin 8.5.0, Kotlin 2.0.0, KSP 2.0.0-1.0.21, Compose BOM 2024.06.00, Hilt 2.51.1      |
| [App configuration](../../android/app/build.gradle.kts)    | Debug ID `ke.co.nutriscore.android.debug`, release ID `ke.co.nutriscore.android`. No product flavors. |

## 2. Prepare the SDK once

Download the **Linux** command-line tools ZIP from [Android Developers](https://developer.android.com/studio#command-line-tools-only) using an approved SDK distribution and review the license. Use a JDK 17 compatible revision. Save it outside the checkout. Set `NUT_SDK_ZIP` to its absolute local filename and `NUT_SDK_SHA256` to the independently trusted digest. This setup uses new, dedicated Docker volumes. If those names are already in use, inspect them and choose fresh names throughout.

```powershell
if (-not $env:NUT_SDK_ZIP -or $env:NUT_SDK_SHA256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Supply the SDK archive and trusted SHA-256' }
docker volume create nut04-sdk
docker volume create nut04-gradle
docker run --rm --user root -v nut04-sdk:/sdk -v nut04-gradle:/home/gradle/.gradle gradle:8.7-jdk17 sh -ec 'chown gradle:gradle /sdk /home/gradle/.gradle'
docker run --rm --user gradle -v "${env:NUT_SDK_ZIP}:/tmp/tools.zip:ro" -e NUT_SDK_SHA256 -v nut04-sdk:/sdk gradle:8.7-jdk17 sh -ec 'echo "$NUT_SDK_SHA256  /tmp/tools.zip" | sha256sum -c - && cd /tmp && jar xf tools.zip && mkdir -p /sdk/cmdline-tools && test ! -e /sdk/cmdline-tools/latest && mv cmdline-tools /sdk/cmdline-tools/latest && chmod +x /sdk/cmdline-tools/latest/bin/*'
if ($LASTEXITCODE) { throw 'SDK setup failed' }
docker run --rm -it --user gradle -v nut04-sdk:/sdk gradle:8.7-jdk17 /sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=/sdk --licenses
docker run --rm -it --user gradle -v nut04-sdk:/sdk gradle:8.7-jdk17 /sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=/sdk 'platforms;android-34' 'build-tools;34.0.0' 'platform-tools'
```

Review each license prompt as the authorized SDK user. Check [sdkmanager documentation](https://developer.android.com/tools/sdkmanager) if installation fails. The host needs no SDK or `android/local.properties`. On Linux, ensure the container user can write build outputs in the checkout.

## 3. Generate the catalogue and build

Run from the repository root. Define the following PowerShell argument array again in each new shell. Use the same working directory throughout. Leave both link variables unset for a public-only build.

```powershell
$androidArgs = @('--rm','--user','gradle','-v',"${PWD}/android:/project",'-v','nut04-sdk:/sdk','-v','nut04-gradle:/home/gradle/.gradle','-w','/project','-e','ANDROID_HOME=/sdk','-e','NUT_ANDROID_ORIGIN','-e','NUT_ANDROID_ED25519_X')
docker run @androidArgs gradle:8.7-jdk17 gradle --no-daemon projects
docker compose --profile dev run --build --rm --no-deps toolchain npm run build:android-catalogue
if ($LASTEXITCODE) { throw 'Catalogue generation failed' }
docker run @androidArgs gradle:8.7-jdk17 sh -ec 'test -s app/build/generated/nutriscore/catalogue.json && gradle --no-daemon :app:assembleDebug && jar tf app/build/outputs/apk/debug/app-debug.apk | grep -Fx assets/catalogue.json'
```

The [generator](../../scripts/build-android-catalogue.mjs) writes per-store intermediates to `android/app/build/intermediates/nutriscore/` and the flat asset to `android/app/build/generated/nutriscore/catalogue.json`. Gradle includes this directory as assets. **Run any Gradle clean before generating the catalogue.** A successful compilation can still produce an app without the file. Require `assets/catalogue.json` in the APK.

## 4. Follow the runtime

| Path relative to `android/`                                    | Implemented responsibility                                                                                                                                                                                                  |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/src/main/kotlin/ke/co/nutriscore/android/MainActivity.kt` | Compose UI, English or Kiswahili labels, Naivas default, retailer filter, local search by name, GTIN or product ID, up to 50 results, ZXing scan handoff, basket and privacy controls                                       |
| `app/src/main/AndroidManifest.xml`                             | Launcher and `ACTION_SEND` with `text/plain`. Shared text supplies up to 100 query characters. Backups and cleartext traffic are disabled. Inspect the merged manifest for library permissions.                             |
| `app/.../BasketVault.kt`                                       | Android Keystore AES-GCM, `basket-v2` private preferences, encrypted cart and timestamped local orders. Reads remove expired entries. Disconnect clears stored preferences and the key.                                     |
| `app/.../DeviceLink.kt`                                        | Direct HTTPS exchange, ephemeral Ed25519 proof and pinned token verification. The lease is memory-only and cleared on retailer change or expiry.                                                                            |
| `core/model` and `core/designsystem`                           | Kotlin product, nutrient, grade and alert types, Compose theme and grade badge                                                                                                                                              |
| `core/database` and `core/datastore`                           | Room `nutriscore_local.db` v1, cart DAO and entity, preferences and Hilt providers. The active basket uses the vault.                                                                                                       |
| `core/network`                                                 | Retrofit interface for `api/v1/products/search`, `api/v1/products/{id}` and its `/price` route at `https://api.nutriscore.co.ke/`. The shopper screen reads the asset. Verify server support separately before integration. |
| `feature/cart`, `feature/search`, `feature/settings`           | Gradle module definitions and consumer rules. No screen implementation in these modules.                                                                                                                                    |

For an approved synthetic pairing test set `NUT_ANDROID_ORIGIN` to an HTTPS origin without a path or trailing slash and `NUT_ANDROID_ED25519_X` to the 43-character base64url public Ed25519 coordinate. Rebuild. These become `BuildConfig.EXCHANGE` and `BuildConfig.DPT_PIN`. Never pass a private key.

[DeviceLink](../../android/app/src/main/kotlin/ke/co/nutriscore/android/DeviceLink.kt) posts `link_code`, `c1_consent_ref`, `surface=android` and `retailer_id` with a DPoP header to `/bff/edge/profile-token`. It checks the issuer `https://exchange.nutriscore.co.ke`, audience `android:<store>`, device thumbprint, signature, lease, expiry and revoked IDs. Only verified solids with a valid matching lease display above-plan warnings. Public search requires no pairing.

## 5. Test and debug

```powershell
docker run @androidArgs gradle:8.7-jdk17 gradle --no-daemon :core:model:test :core:database:testDebugUnitTest :core:network:testDebugUnitTest
docker run @androidArgs gradle:8.7-jdk17 gradle --no-daemon test :app:lintDebug
```

Inspect module `build/reports/tests/` and `app/build/reports/`. The tracked tests cover product models, entity mapping and network serialization. A task marked `NO-SOURCE` supplies no coverage. There are no tracked device tests proving the shopper flow.

For an authorized test device, expose it to the container through an approved lab connection. The example uses Android wireless debugging on a private network. Set `NUT_ADB_PAIR` and `NUT_ADB_DEVICE` to the pairing and connection addresses shown by the device, each including its own port. Use a single container so its ADB keys and session persist for the exercise.

```powershell
docker run @androidArgs -it -e NUT_ADB_PAIR -e NUT_ADB_DEVICE gradle:8.7-jdk17 bash
```

Inside the container run the following. Enter the pairing code interactively. For a USB lab device already visible in the container, skip pairing and connection.

```bash
export PATH="/sdk/platform-tools:$PATH"
adb pair "$NUT_ADB_PAIR"
adb connect "$NUT_ADB_DEVICE"
adb devices -l
adb -s "$NUT_ADB_DEVICE" install -r app/build/outputs/apk/debug/app-debug.apk
adb -s "$NUT_ADB_DEVICE" shell am start -n ke.co.nutriscore.android.debug/ke.co.nutriscore.android.MainActivity
adb -s "$NUT_ADB_DEVICE" logcat -s AndroidRuntime
```

Stop logcat with Ctrl+C. Disconnect with `adb disconnect`, exit the container and revoke wireless debugging on the device. Use the device serial for `-s` on USB. Never collect link codes, tokens or identifying records.

| Symptom                       | Diagnosis                                                                                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SDK missing or wrong Java     | Check `ANDROID_HOME=/sdk`, volume names, installed API 34 and `gradle --version`. Use `--stacktrace --no-configuration-cache` on the failing Gradle task.                              |
| Catalogue unavailable         | Confirm the generated file and APK entry, regenerate after clean and rebuild. An ungraded product or unavailable price is a separate data state.                                       |
| Link unavailable              | Check compiled public inputs, TLS trust, time, code, receipt, store, issuer and device Ed25519 support. Do not relax verification.                                                     |
| Scanner or key recovery fails | Check the merged manifest, camera denial flow, manual search and Android Keystore behavior. Reproduce on a disposable profile. Record the device tier before [release QA](RELEASE.md). |
