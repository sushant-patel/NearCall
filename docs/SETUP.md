# Setup and build (Windows / PowerShell, also works on macOS/Linux)

## Prerequisites

| Tool | Version used |
|---|---|
| JDK | Temurin 17 |
| Node.js / npm | 24.x / 11.x |
| Android SDK | platform `android-37.0`, build-tools `37.0.0`, NDK `28.2.13676358`, platform-tools |
| Android Studio | not required |

Set `ANDROID_HOME` to the SDK folder (for example `C:\Android\sdk`) and put `platform-tools` on `PATH`.
Gradle is **not** installed globally; the project's wrapper (`android\gradlew.bat`) downloads Gradle 9.4.1 itself.

## Install and check

```powershell
npm install
npm run typecheck      # tsc --noEmit
npm run lint
npx jest               # unit tests (state machine + protocol validation)
```

## Run a debug build on a phone (with Metro)

```powershell
npx react-native start                     # terminal 1: Metro bundler
cd android
.\gradlew.bat installDebug "-PreactNativeArchitectures=arm64-v8a"
adb reverse tcp:8081 tcp:8081              # lets the phone reach Metro over USB / wireless ADB
```

## Release APK (no Metro, no laptop needed)

```powershell
cd android
.\gradlew.bat assembleRelease "-PreactNativeArchitectures=armeabi-v7a,arm64-v8a"
# → android\app\build\outputs\apk\release\app-release.apk
adb install -r app\build\outputs\apk\release\app-release.apk
```

Quote the `-P` argument in PowerShell, because the comma would otherwise be parsed as an array separator.

### Release signing
Release builds are signed with the key described in `android/keystore.properties`. That file and the keystore are **git-ignored**. Create your own:

```powershell
keytool -genkeypair -v -storetype PKCS12 -keystore android\app\nearcall-release.keystore `
  -alias nearcall -keyalg RSA -keysize 2048 -validity 10000
```

```properties
# android/keystore.properties
storeFile=nearcall-release.keystore
storePassword=...
keyAlias=nearcall
keyPassword=...
```

Without `keystore.properties`, the release build falls back to the debug key, which is fine for local testing.
A phone that has the debug build must uninstall it before installing a release-signed APK, because the signatures differ.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `TurboModuleRegistry.getEnforcing(...): 'NearCall' could not be found` after changing a spec | Delete `android/app/.cxx` (stale CMake cache), then rebuild |
| "No apps connected" in Metro (wireless ADB) | `adb reverse tcp:8081 tcp:8081` again; the tunnel drops when ADB reconnects |
| The Client times out connecting on Android 17 | Allow *devices on your local network* (Settings → Apps → NearCall → Permissions) |
| The Host doesn't appear in the Join list | Use "Enter the address" with the IP and port shown on the Host |
