# JSI FieldOps — Desktop, iOS & Android Builds

All versions share the same codebase and use the **JSI — Johnstons Surveying Inc** logo (`assets/jsi-logo.jpg`).

## 1. Instant Install (No Build Required — Works Offline)

The site now includes an offline Service Worker (`sw.js`), Web App Manifest (`manifest.webmanifest`), and iOS safe-area support (`viewport-fit=cover`).

- **iPhone / iPad (iOS):** Open the app URL in **Safari**, tap **Share**, then **Add to Home Screen**. It launches fullscreen with the JSI icon and works offline.
- **Desktop (Windows / macOS / Linux / ChromeOS):** Open the app URL in **Chrome** or **Edge** and click the **Install JSI FieldOps** icon in the address bar.
- **Android:** Open in **Chrome** → menu → **Add to Home screen / Install app**.

---

## 2. Native Desktop App (`.exe`, `.dmg`, `.AppImage`)

Uses Electron (`desktop/`), configured with the JSI icon, offline `app://jsi` protocol (persistent `localStorage`), Print support (`Cmd/Ctrl+P`), and native menus.

```bash
# Convert logo JPG → PNG (required by electron-builder icons)
python3 -m pip install pillow
python3 -c "from PIL import Image; Image.open('assets/jsi-logo.jpg').convert('RGBA').resize((1024, 1024)).save('assets/jsi-logo.png')"

# Bundle web files and run locally
npm run build:web
npm --prefix desktop install
npm --prefix desktop start

# Build installer for your OS (or run build:win / build:mac / build:linux)
npm --prefix desktop run build
```

Outputs are written to `desktop/dist/`.

---

## 3. Native iOS App (Xcode / TestFlight / App Store)

Uses Capacitor (`capacitor.config.json`). **Compiling a signed `.ipa` requires macOS with Xcode.**

```bash
npm run build:web
npm install --no-save @capacitor/core @capacitor/cli @capacitor/ios @capacitor/assets

# Prepare 1024x1024 app icon from JSI logo
mkdir -p resources
python3 -c "from PIL import Image; Image.open('assets/jsi-logo.jpg').convert('RGBA').resize((1024, 1024)).save('resources/icon.png')"

npx cap add ios
npx capacitor-assets generate --ios
npx cap sync ios
npx cap open ios
```

In Xcode, select your Apple Developer Team under **Signing & Capabilities** and run on a device or **Product → Archive** to upload to TestFlight / App Store.

---

## 4. One-Click Cloud Builds (GitHub Actions)

Open your repository on GitHub → **Actions** → **Build Desktop & iOS Apps** → **Run workflow** (`all`, `desktop`, or `ios`).

Artifacts produced:
- **Windows:** `.exe` (NSIS installer & portable)
- **macOS:** `.dmg` & `.zip` (`arm64` + `x64`)
- **Linux:** `.AppImage`
- **iOS:** Unsigned Simulator `App.app` (for signed device `.ipa`, open the generated project in Xcode as shown above)
