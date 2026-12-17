# Android notifications

The Android app in this project is the Capacitor project in `android/`. Its package name is
`com.roomledger.app`. The Kotlin files in this folder are examples for a plain WebView wrapper;
do not copy them into the Capacitor app.

## Permission prompt and notifications

Capacitor Local Notifications and Push Notifications are registered as project dependencies.
`capacitor.config.ts` points the APK at the deployed Room Ledger site. Deploy web changes to that
site before testing the APK; otherwise it will keep loading the older deployed JavaScript. The
app requests Android notification permission after the user taps **Allow** or **Turn on** in the app.

If Android notifications were previously denied, enable them manually:
**Android Settings → Apps → Room Ledger → Notifications**.

## Firebase setup for pushes while the app is closed

1. In Firebase Console, add an Android app with package name `com.roomledger.app`.
2. Download its `google-services.json` and place it at
   `android/app/google-services.json`.
3. Configure `FIREBASE_SERVICE_ACCOUNT` on the server hosting `/api/push`, then redeploy.
   Keep the service-account JSON on the server only; never put it in the APK or commit it.
4. Build and install a new APK. Open Room Ledger, sign in, and allow notifications. The app
   registers its FCM token in Firestore; send a test notification from another roommate.

The web-push VAPID key is not used by the native Android APK.

## Build

From the project root, after deploying the web app:

```powershell
npm install
npm run build
npx cap sync android
```

Open the `android/` folder in Android Studio and build/install the app. Alternatively, with
Android Studio's bundled Java runtime available:

```powershell
cd android
.\gradlew.bat app:assembleDebug
```

## APK updates (banner → Update → install)

Web changes reach the app by deploying the site. A **new APK** is delivered by an update banner:

1. One-time: run `supabase/app-updates-storage.sql` in the Supabase project that holds your receipts, and put
   `SUPABASE_SERVICE_ROLE_KEY=<legacy service_role JWT, starts with eyJ>` in your local `.env` (never a `VITE_` variable,
   never committed). `SUPABASE_URL` defaults to `VITE_RECEIPTS_SUPABASE_URL`. A key that isn't a JWT gives "Invalid Compact JWS".
2. `npm run release` – bumps `src/lib/appVersion.ts` and `android/app/build.gradle`, runs `npm run build` and `npx cap sync android`.
3. Build the APK in Android Studio (or `android\gradlew.bat app:assembleDebug`). Always sign with the same key as the installed app.
4. `npm run publish:update -- "android/app/build/outputs/apk/debug/app-debug.apk" "What's new"` (add `--required` to hide **Later**).
   It uploads the APK (resumable, 6 MB chunks) and only then publishes `version.json`.
5. Installed apps compare `version.json`'s `build` with their own build on open/resume and show the banner. Settings → **Check for updates** does it manually.

Tapping **Update** hands the APK link to Android, which downloads it and asks to confirm the install (first time it may ask to allow
installs from the browser). Deploy the site with this change and install one fresh APK first; older APKs can't read their own build.
