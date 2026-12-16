# NutriScore Kenya · NUT-04 Checkout Tool

NUT-04 helps shoppers check food labels and build a basket across Naivas, Carrefour Kenya and Quickmart. Both clients use the same three product snapshots. The clinic dashboard and API support optional, consent-based nutrient limits. A missing grade means the available evidence is insufficient.

| Client                | Implemented                                                                                                               | Release position                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Chrome 116+           | Manifest V3 extension, in-page badges, popup, side panel and shopper dashboard                                            | Docker build and Chromium fixture tests pass. Live retailer coverage and release approval remain open.           |
| Android 8.0+ (API 26) | Native Kotlin and Compose app with offline search, barcode and share input, encrypted basket and temporary device linking | Source and catalogue generator present. Signed builds, installed-device parity and Play eligibility remain open. |

**Release is blocked.** Use synthetic data for development. [Project status](docs/PROJECT_STATUS.md) separates local results from independent verification.

## Start from a clean clone

Use Git, Docker with Linux containers, Compose v2 and Buildx. Run commands from the checkout root. Keep Node, Gradle, database tools and tests in Docker.

```powershell
git clone https://github.com/Fivezerone/NUT-04-Checkout-Tool.git
cd NUT-04-Checkout-Tool
docker compose version
docker buildx version
```

### Chrome

```powershell
docker buildx build --target extension-artifact --output type=local,dest=./dist/extension .
```

In a disposable Chrome profile, open `chrome://extensions`, enable Developer mode, select **Load unpacked** and choose `dist/extension`. Open the popup. This build uses production endpoint defaults. Use the [development build and loopback fixtures](docs/chrome-extension/DEVELOPMENT.md) for integration tests.

### Android

```powershell
docker compose --profile dev run --build --rm --no-deps toolchain npm run build:android-catalogue
```

This creates `android/app/build/generated/nutriscore/catalogue.json`. Follow the [one-time Android SDK setup](docs/android-app/DEVELOPMENT.md) to prepare the Docker volumes. Then run the debug build in PowerShell.

```powershell
docker run --rm --user gradle -v "${PWD}/android:/project" -v nut04-sdk:/sdk -v nut04-gradle:/home/gradle/.gradle -w /project -e ANDROID_HOME=/sdk gradle:8.7-jdk17 gradle --no-daemon :app:assembleDebug
```

Find the APK under `android/app/build/outputs/apk/debug/`. Regenerate the catalogue after any Gradle clean.

## Documentation

| Area             | Read first                                                        | Next step                                                                                     |
| ---------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Shared           | [Architecture and data contracts](docs/ARCHITECTURE.md)           | [Project status](docs/PROJECT_STATUS.md) · [Roadmap and acceptance criteria](docs/ROADMAP.md) |
| Chrome extension | [Development and debugging](docs/chrome-extension/DEVELOPMENT.md) | [Packaging and Web Store release](docs/chrome-extension/RELEASE.md)                           |
| Android app      | [Development and debugging](docs/android-app/DEVELOPMENT.md)      | [Signing, APK and Play release](docs/android-app/RELEASE.md)                                  |
| Operations       | [Local stack](docs/operations/environment-runbook.md)             | [Incidents and rollback](docs/operations/rollback-procedures.md)                              |
| Governance       | [Impact assessment draft](docs/compliance/dpia/DPIA-draft.md)     | [Launch registry](compliance/launch.json)                                                     |

Before pushing, run `.\bin\nut.ps1 ci` in PowerShell or `bash bin/nut ci` on POSIX. Run `docker compose --profile e2e run --build --rm e2e` separately for Chromium. Neither command runs Android tests.

[Engineering rules](AGENTS.md) · [License](NUT-04_Release_Documentation/LICENSE)
