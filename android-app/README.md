# JSI FieldOps — Independent Android App

Standalone Capacitor Android application (`com.johnstonssurveying.fieldops.android`) that syncs automatically with **Desktop** and **iOS** via the shared `jsi-fieldops-sync-v1` protocol.

## Build Standalone APK

```bash
npm run build:android
npm install --no-save @capacitor/core @capacitor/cli @capacitor/android @capacitor/assets
cp android-app/capacitor.config.json ./capacitor.config.json
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
```

Output: `android/app/build/outputs/apk/debug/app-debug.apk`
Or trigger the independent GitHub Actions workflow: `.github/workflows/build-android.yml`.
