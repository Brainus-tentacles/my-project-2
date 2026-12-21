# JSI FieldOps — Independent iOS App

Standalone Capacitor iOS application (`com.johnstonssurveying.fieldops.ios`) that syncs automatically with **Desktop** and **Android** via the shared `jsi-fieldops-sync-v1` protocol.

## Build Standalone iOS App

Requires **macOS with Xcode** for signed device `.ipa` / TestFlight builds:

```bash
npm run build:ios
npm install --no-save @capacitor/core @capacitor/cli @capacitor/ios @capacitor/assets
cp ios-app/capacitor.config.json ./capacitor.config.json
npx cap add ios
npx cap sync ios
npx cap open ios
```

Or run the independent GitHub Actions workflow: `.github/workflows/build-ios.yml` (produces unsigned Simulator `App.app`).
