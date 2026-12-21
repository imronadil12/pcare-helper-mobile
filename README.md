# PCARE Helper — Android (Expo)

Android port of the PCARE Helper Chrome extension, rebuilt as an Expo /
React Native app that runs in **Expo Go**. It automates outpatient visit
registration on the Indonesian BPJS healthcare system by loading the PCARE
desktop site in a `WebView` and injecting the same tuned JavaScript engine
that drives the extension.

See `../ANDROID_PORT.md` for the full port specification. This README covers
only what differs in the Expo implementation.

## Run it

Requirements: Node 20+, the **Expo Go** app on an Android device, and the
phone on the same Wi-Fi network as this computer.

```bash
cd mobile
npm install
npx expo start
```

Scan the QR code with Expo Go (Android). Open the queue panel and save the
PCARE username and password under **Automatic login**, then use the queue:

1. Add a visit date and a quantity goal.
2. Set the inter-entry delay (minimum 200 ms, default 300 ms).
3. Press **Start**. The panel collapses so the page is visible; the bot fills
   the form, searches, picks Kunjungan Sehat → Promotif Preventif → Poli 021,
   and saves.
4. If Cloudflare Turnstile appears, the status chip shows
   `Solve the human check…` — tap the challenge on the page and the loop
   continues automatically.

Pause, skip the active date, or remove queue items at any time. Progress is
persisted on the device and survives app restarts.

The embedded page opens directly at
`https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Login`. Saved credentials are
encrypted in the device's secure storage, kept out of the queue/engine state,
and filled only on the PCARE login page.

> This app is Android-only — the automation runs inside a native WebView that
> has no browser equivalent. Don't press `w` in the Expo CLI; open it with the
> QR code in Expo Go (or `a` for an Android emulator) instead.

If Expo Go says **"Project is incompatible with this version of Expo Go"**,
update Expo Go from the Play Store first (this project uses SDK 57).

## Build an installable APK

### Option 1 — EAS cloud build (recommended)

No local Android toolchain needed. Requires a free [Expo](https://expo.dev)
account.

```bash
npx eas-cli login            # one-time account login
npx eas-cli build:configure  # one-time project setup
npx eas-cli build --platform android --profile preview
```

The `preview` profile in `eas.json` produces an installable `.apk`; the build
runs on Expo's servers and gives you a download link when it finishes.
`production` produces a Play-Store-ready `.aab` instead.

### Option 2 — local Gradle build

Requires JDK 17 and the Android SDK (Android Studio's SDK manager is the easy
way to install both).

```bash
npx expo prebuild --platform android
cd android
./gradlew assembleRelease
```

The APK lands in `android/app/build/outputs/apk/release/`. For a quick
installable test build without release-signing setup, use
`./gradlew assembleDebug` instead.

## Deliver updates without reinstalling

Version `1.0.1` is the first build configured for EAS Update. Existing users
can install its APK directly over `1.0.0`; they should not uninstall the old
app, so their saved queue and WebView session remain on the device.

After every user has the update-enabled build, JavaScript, styling, copy, and
bundled asset changes can be published without another APK:

```bash
npm run update:production -- --message "Describe the update"
```

The installed app checks the `production` channel when it opens, downloads a
compatible update in the background, and applies it on the next cold launch.
Close and reopen the app again after the download to run the new version.

Do not change the app version for an over-the-air-only release. Changes to
native dependencies, Android permissions, Expo SDK, or native configuration
still require a new APK with a higher `versionCode`. Test an update on a
release build before publishing it to the production channel; Expo Go and
normal development builds do not exercise the production update flow.

## What changed vs. the Kotlin spec

The architecture is the same as ANDROID_PORT.md section 5 (Compose UI → native
repository → WebView → injected JS engine), just with React Native instead of
Compose:

| Extension surface | Expo equivalent |
| --- | --- |
| `chrome.storage.local` | `@react-native-async-storage/async-storage` behind a single JSON snapshot |
| `chrome.runtime` messaging | `window.ReactNativeWebView.postMessage` ↔ `onMessage` bridge |
| Extension fetch (CORS bypass) | Number API fetched natively in React Native, passed to the engine |
| Extension popup UI | Queue panel with the "Sketch" design tokens |
| `chrome.cookies` session | WebView persistent cookie jar (never cleared for BPJS) |

The injected engine in `src/engine.ts` is a faithful port of `content.js`:
same selectors, timings, error classification, and progress rules. Only the
storage/messaging surface differs.

## Known limits in Expo Go

- **Foreground only.** Expo Go cannot host a true Android foreground service,
  so the loop pauses with the app in the background. The app keeps the screen
  awake while running; a production build could add a foreground service and
  partial wakelock for screen-off operation (see ANDROID_PORT.md section 8).
- **WebView reloads.** If Android reclaims the WebView mid-loop, the in-flight
  entry restarts from its current state. The engine never decrements a goal
  unless it sees a `Berhasil` success alert, so a failed/duplicate save retries
  the same card number rather than double-counting.
- **Turnstile.** Cloudflare may present the human check inside the WebView;
  solve it by hand when the status chip prompts you.
- **Compliance.** This automates a government healthcare system. Use a
  conservative delay, keep credentials secure, and confirm the app complies
  with the site's terms before use.

## Login and the human verification

The login page uses Cloudflare Turnstile, which rejects a WebView that claims
to be a desktop browser (the spoofed user-agent conflicts with the real
device fingerprint). The app therefore signs in in **Phone** mode. It fills
the saved username and password, waits for Turnstile, and submits once. If the
challenge asks for interaction, tap it when the status chip prompts you.

If a running bot is redirected to login, the app temporarily switches from
Desktop to Phone, signs in, and restores Desktop mode after PCARE establishes
the new session. A rejected login is not retried repeatedly; update the saved
credentials in the queue panel and press **Save login** to try again.
