# Publishing the Zerovolt driver app to the Play Store

The driver web app is now a **PWA (installable web app)**, which lets us wrap it as an
Android app using a **Trusted Web Activity (TWA)**. The Play Store app is a thin native
shell that opens your live site full-screen (no browser bars); it always shows the latest
deploy, and the camera QR scanner keeps working because it runs on real Chrome.

## What's already done (in this build)
- `client/public/manifest.webmanifest` — app name, icons, theme colour, standalone display.
- App icons (`client/public/icons/`) — 192/512 + maskable + Apple touch icon.
- `client/public/sw.js` — service worker (installable + offline shell; never touches the API/CMS).
- `index.html` — manifest + theme-color + Apple meta; `main.jsx` registers the service worker.
- Server serves **`/.well-known/assetlinks.json`** from two env vars (see below) to verify the app.

## What you need
1. A **Google Play Console** developer account — one-time US$25: https://play.google.com/console
2. Your deployed HTTPS URL (e.g. `https://zerovolt.onrender.com`).
3. A **privacy policy URL** — Play requires one, and yours must mention the phone number
   (OTP login) and camera (QR scanning) usage. A simple hosted page is fine.

## Recommended path — PWABuilder (no local Android tools)
1. Deploy this build so the PWA is live (unzip → `npm install` in each folder → `git push`).
2. Go to **https://www.pwabuilder.com**, enter your URL, and let it analyse the PWA
   (manifest + service worker should both pass now).
3. Click **Package for stores → Android → Generate**. Choose:
   - **Package ID:** `com.zerovolt.driver` (any reverse-domain id; this is permanent).
   - **App name:** Zerovolt
   - Leave "Signing key" as **"Create new"** the first time (PWABuilder generates a keystore).
4. Download the zip. It contains:
   - `app-release-bundle.aab` — upload this to Play.
   - `signing.keystore` + `signing-key-info.txt` — **BACK THESE UP SAFELY.** You need the
     same key to publish every future update; lose it and you can't update the app.
   - `assetlinks.json` — has your **SHA-256 fingerprint**.
5. **Wire up Digital Asset Links** so the app opens without a browser bar. In Render →
   your web service → Environment, set:
   - `ANDROID_PACKAGE_NAME` = `com.zerovolt.driver`
   - `ANDROID_CERT_FINGERPRINT` = the SHA-256 from `assetlinks.json`. After you enable
     **Play App Signing** (step 6), add Google's fingerprint too, comma-separated:
     `AA:BB:...:upload, 11:22:...:playsigning`
   Save (redeploys), then confirm `https://<your-host>/.well-known/assetlinks.json` lists them.
6. In **Play Console**: Create app → upload the `.aab` to **Internal testing** first.
   Accept **Play App Signing** (recommended). In *App integrity* you'll find the **App
   signing key certificate** SHA-256 — add that to `ANDROID_CERT_FINGERPRINT` too.
7. Fill the **store listing**: app icon (512), feature graphic, at least 2 phone
   screenshots, short + full description, category, contact email, and the privacy policy
   URL. Complete the *Data safety* form (declare phone number + camera).
8. Roll out Internal testing → install on your phone → confirm it opens **full-screen with
   no URL bar** (that proves asset-links verified). Then promote to **Production** and submit
   for review.

## Alternative — Bubblewrap CLI (local, more control)
Needs JDK 17 + Android SDK. Then:
```
npm i -g @bubblewrap/cli
bubblewrap init --manifest https://<your-host>/manifest.webmanifest
bubblewrap build      # produces app-release-bundle.aab + your keystore
```
Wire up the same `ANDROID_*` env vars with the fingerprint Bubblewrap prints
(`bubblewrap fingerprint`), then upload the `.aab` to Play Console as above.

## Notes
- **Updates:** because it's a TWA, pushing your website (git push) updates the app content
  instantly — no new Play release needed. You only re-upload an `.aab` to change the native
  shell (icon, package, target SDK bumps Google requires periodically).
- **Camera:** works in the TWA; the first scan asks for camera permission like any website.
- **iOS:** the same PWA already installs to the Home Screen on iPhone (Safari → Share → Add
  to Home Screen). Apple's App Store doesn't accept TWAs — a native wrapper (Capacitor) would
  be needed for the iOS store; happy to set that up separately if you want it.
