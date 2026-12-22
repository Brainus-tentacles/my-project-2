# JSI FieldOps — Android, iOS & Desktop Builds + Auto Sync

All platforms share the same codebase and use the **JSI — Johnstons Surveying Inc** logo (`assets/jsi-logo.jpg`).

## 1. Live Instant Install (Web / PWA — Works Offline)

The app ships with an offline Service Worker (`sw.js`, v7), Web App Manifest (`manifest.webmanifest`), safe-area insets (`viewport-fit=cover`), and automatic background **Auto Sync** when connected to Microsoft OneDrive or a local OneDrive folder.

- **iPhone / iPad (iOS):** Open the app URL in **Safari** → **Share** → **Add to Home Screen**.
- **Android:** Open in **Chrome** → menu → **Install app / Add to Home screen**.
- **Desktop (Windows / macOS / Linux):** Open in **Chrome** or **Edge** → click **Install JSI FieldOps** in the address bar.

---

## 2. Independent Platform Applications (All Sync Together via `jsi-fieldops-sync-v1`)

Each platform builds **independently** with its own config, `appId`, output directory, and GitHub Actions workflow, while sharing the unified v2 sync envelope (projects, notes, sketches, Messenger channels/messages, and device fleet):

| Platform | Config Folder | App ID | Output Dir | Independent Workflow |
|---|---|---|---|---|
| **Desktop** | `desktop/` | `com.johnstonssurveying.fieldops.desktop` | `dist/desktop/` | `.github/workflows/build-desktop.yml` |
| **Android** | `android-app/` | `com.johnstonssurveying.fieldops.android` | `dist/android/` | `.github/workflows/build-android.yml` |
| **iOS** | `ios-app/` | `com.johnstonssurveying.fieldops.ios` | `dist/ios/` | `.github/workflows/build-ios.yml` |
| **Web PWA** | root | `com.johnstonssurveying.fieldops.web` | `www/` | instant live site |

Build artifacts produced on GitHub Actions:
- **Android:** `JSI-FieldOps-Android-APK` → installable `app-debug.apk`
- **Windows:** `JSI-FieldOps-Desktop-Windows` → `.exe` (NSIS installer & portable)
- **macOS:** `JSI-FieldOps-Desktop-macOS` → `.dmg` & `.zip` (`arm64` + `x64`)
- **Linux:** `JSI-FieldOps-Desktop-Linux` → `.AppImage`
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

Uses Electron (`desktop/`) with offline `app://jsi` protocol, persistent `localStorage`, Print (`Cmd/Ctrl+P`), **Sync Now (`Cmd/Ctrl+Shift+S`)**, and built-in 100% offline **Terminus** survey assistant.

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

## 6. Auto Sync & Cloud Storage Setup (Firebase / Supabase / OneDrive)

### Firebase (Real-Time Firestore Sync, Auth & FCM Web Push Messaging)

Firebase is used strictly for **syncing and messaging** (keeping you on the free Spark plan — no Blaze billing needed). File storage is handled by **Supabase Storage** or **Microsoft OneDrive**.

Open **Import / Export → 🔥 Firebase** (or click the **☁ Sync** pill in the top bar):

1. In [Firebase Console](https://console.firebase.google.com/), create a project and add a **Web App**.
2. Enable **Cloud Firestore** and **Authentication** (Email/Password, Google, and/or Anonymous).
3. Copy your `firebaseConfig` snippet and paste it into the **Quick Setup** box in the app (or update `src/dashboard/firebaseConfig.js` to pre-configure all builds).
4. Click **Save & Connect Firebase** (and sign in if your Firestore rules require authentication).
5. **Web Push Notifications (FCM):** The project's VAPID public key is pre-configured as `DEFAULT_FIREBASE_VAPID_KEY` in `src/dashboard/firebaseConfig.js`. Once connected, click **Enable Push Notifications** in the **🔔 Push Notifications (FCM)** panel to register your device token under `workspaces/{workspaceId}/fcmTokens/{deviceId}` and receive alerts via `sw.js`.

Projects, field notes, sketches, points, linework, Messenger channels/messages, learned codes, and fleet devices sync in real time across Desktop, Android, iOS, and Web via `workspaces/{workspaceId}`.

To deploy Firestore security rules and optional Firebase Hosting (project default in `.firebaserc` is `jchat-chat`):

```bash
npm run build:web
npx firebase-tools login
npx firebase-tools deploy --only firestore:rules
# Optional Hosting deploy:
npx firebase-tools deploy --only hosting
```

### Supabase Storage (CAD Files, Backups & Attachments — Free Tier)

Open **Import / Export → ⚡ Supabase**:

1. Create a free project at [supabase.com](https://supabase.com/) (1 GB storage, 5 GB egress/mo, no credit card required).
2. In **Storage → New bucket**, create a bucket named `fieldops` (or any name you enter in the app).
3. In the app's **SQL Policies** box, copy the generated SQL and run it in **SQL Editor → New query** so browser uploads/lists/downloads/deletes are allowed.
4. Enter your **Project URL** (`https://xxxx.supabase.co`), **Anon / Publishable Key**, and **Bucket Name**, then click **Save & Test Bucket**.

### Microsoft OneDrive / Local Folder

Open **Import / Export → ☁ OneDrive**:

- **Cloud OneDrive (All Devices — Android, iOS, Desktop, Web):** Enter your Microsoft Entra (Azure) SPA Client ID, copy the Redirect URI shown, and sign in. Auto Sync pushes project backups automatically after edits and pulls newer backups every `30s / 1m / 3m / 5m`, on app focus, and when reconnecting from offline.
- **Local OneDrive Folder (Desktop Chrome / Edge):** Click **Pick OneDrive Folder** — zero Azure setup required. Auto Sync writes/reads backups directly in your synced `Backups/` subfolder.
