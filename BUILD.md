# JSI FieldOps — Android, iOS & Desktop Builds + Auto Sync

All platforms share the same codebase and use the **JSI — Johnstons Surveying Inc** logo (`assets/jsi-logo.jpg`).

## 1. Live Instant Install (Web / PWA — Works Offline)

The app ships with an offline Service Worker (`sw.js`, v7), Web App Manifest (`manifest.webmanifest`), safe-area insets (`viewport-fit=cover`), and automatic background **Auto Sync** when connected to Microsoft OneDrive or a local OneDrive folder.

- **iPhone / iPad (iOS):** Open the app URL in **Safari** → **Share** → **Add to Home Screen**.
- **Android:** Open in **Chrome** → menu → **Install app / Add to Home screen**.
- **Desktop (Windows / macOS / Linux):** Open in **Chrome** or **Edge** → click **Install JSI FieldOps** in the address bar.

---

## 2. Automatic Builds (GitHub Actions — Every Push to `main`)

Every push to `main` (or manual click under **Actions → Build Android, iOS & Desktop Apps → Run workflow**) builds ready-to-download artifacts for all platforms:

- **Android:** `JSI-FieldOps-Android-APK` → installable `app-debug.apk`
- **Windows:** `JSI-FieldOps-Windows` → `.exe` (NSIS installer & portable)
- **macOS:** `JSI-FieldOps-macOS` → `.dmg` & `.zip` (`arm64` + `x64`)
- **Linux:** `JSI-FieldOps-Linux` → `.AppImage`
- **iOS:** `JSI-FieldOps-iOS-Simulator` → unsigned Simulator `App.app` (signed device `.ipa` requires macOS + Xcode signing)

---

## 3. Native Android App (`.apk`)

```bash
npm run build:web
npm install --no-save @capacitor/core @capacitor/cli @capacitor/android @capacitor/assets
mkdir -p resources
python3 -c "from PIL import Image; Image.open('assets/jsi-logo.jpg').convert('RGBA').resize((1024, 1024)).save('resources/icon.png')"
npx cap add android
npx capacitor-assets generate --android
npx cap sync android
cd android && ./gradlew assembleDebug
```

Output APK: `android/app/build/outputs/apk/debug/app-debug.apk`

---

## 4. Native Desktop App (`.exe`, `.dmg`, `.AppImage`)

Uses Electron (`desktop/`) with offline `app://jsi` protocol, persistent `localStorage`, Print (`Cmd/Ctrl+P`), **Sync Now (`Cmd/Ctrl+Shift+S`)**, and persistent `<webview partition="persist:ditfa">` for in-app Ditfa AI.

```bash
python3 -c "from PIL import Image; Image.open('assets/jsi-logo.jpg').convert('RGBA').resize((1024, 1024)).save('assets/jsi-logo.png')"
npm run build:web
npm --prefix desktop install
npm --prefix desktop start        # Run locally
npm --prefix desktop run build    # Build installer into desktop/dist/
```

---

## 5. Native iOS App (Xcode / TestFlight / App Store)

Requires **macOS with Xcode** to produce a signed device `.ipa`:

```bash
npm run build:web
npm install --no-save @capacitor/core @capacitor/cli @capacitor/ios @capacitor/assets
mkdir -p resources
python3 -c "from PIL import Image; Image.open('assets/jsi-logo.jpg').convert('RGBA').resize((1024, 1024)).save('resources/icon.png')"
npx cap add ios
npx capacitor-assets generate --ios
npx cap sync ios
npx cap open ios
```

In Xcode, pick your Apple Developer Team under **Signing & Capabilities**, then run on a device or **Product → Archive** for TestFlight / App Store.

---

## 6. Auto Sync Setup (Microsoft OneDrive / Local Folder)

Open **IMPORT / EXPORT → ☁ OneDrive** (or click the **☁ Sync** pill in the top bar):

- **Cloud OneDrive (All Devices — Android, iOS, Desktop, Web):** Enter your Microsoft Entra (Azure) SPA Client ID, copy the Redirect URI shown, and sign in. Auto Sync pushes project backups automatically after edits and pulls newer backups every `30s / 1m / 3m / 5m`, on app focus, and when reconnecting from offline.
- **Local OneDrive Folder (Desktop Chrome / Edge):** Click **Pick OneDrive Folder** — zero Azure setup required. Auto Sync writes/reads backups directly in your synced `Backups/` subfolder.
