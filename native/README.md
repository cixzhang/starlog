# Starlog native companion (prototype)

Lives in `native/` inside the public `cixzhang/starlog` repo (the PWA is
in `pwa/`; Vercel builds from there, so this directory does not affect
PWA deploys). **Public repo — no secrets in here, ever:** no Supabase
URL/keys/tokens or tenant config, no Apple/EAS credentials, no `.env`
files, and no keys in the shipped app either (setup stores them on the
device only). `.gitignore` covers `.env*`,
`*.p8`, `*.p12`, provisioning profiles, and `credentials/`.

A first Astryx React Native app for Cindy's iPhone Duo: today's journaling
prompt, an entry composer, and recent entries. **No keys in the shipped
app:** first launch asks for the Supabase URL + anon key and stores them
only on the device (iOS Keychain). No demo mode — setup is required.

Layout adapts to the Duo via `useWindowDimensions`: below 700pt wide
(folded) it's one column; at 700pt+ (unfolded) it's two panes — entries
list left, prompt + composer + selected entry right.

## Stack

- `@astryxdesign/react-native@0.7.31-canary.g1ef0c42` (pinned exact canary;
  `latest` is a placeholder). Peers: `react >=19`,
  `react-native >=0.88.0 <0.89.0`, New Architecture required.
- **Expo SDK 58 route (verified 2026-12-19).** Earlier worry that Expo 58
  meant RN 0.89 was wrong for this canary: Expo 58.0.26 recommends
  RN 0.88.1, inside Astryx's peer range, and installs cleanly against the
  pinned RN 0.88.0. `@astryxdesign/react-native-expo@0.7.31-canary.g1ef0c42`
  is wired in `app.json` plugins; `npx expo prebuild` applies the
  `astryx.shell` block (identity, icon) and links Astryx capabilities in
  the Podfile. `ios/`/`android/` are generated, never committed.
  Verified on Linux: `npm install`, `tsc --noEmit`,
  `expo export --platform ios` (975 modules, 2.5 MB Hermes bundle), and
  `expo prebuild --platform ios --no-install` all pass.
- App icon: `assets/icon.png` (1024² crescent + star), referenced from
  both `app.json` and `astryx.shell.icon`.
- `babel.config.js` includes `@astryxdesign/react-native/babel` (the import
  rewrite; without it Metro bundles the whole component catalog).
- Components used, all from the package root: `AstryxAppRoot`, `Heading`,
  `Text`, `Card`, `VStack`, `HStack`, `Divider`, `TextArea`, `Button`.
  Plain RN `ScrollView`/`View`/`Pressable` only for page layout.

## Backend config (keys live on the device only)

This repo is public and the shipped app contains no keys at all:

- First launch shows a setup screen: Supabase URL + anon key, validated
  with a test query, then stored in the iOS Keychain via
  `expo-secure-store`. Loaded from there on every launch.
- "Reset setup" at the bottom forgets the stored keys and returns to
  the setup screen (replace = reset, then enter new values).
- No env vars, no EAS secrets, no hardcoded URL/key/project-ref in
  source or bundle. The anon key is publishable/RLS-gated; the
  **service_role key must never be entered in this app**.
- Composer saves insert into `entries` (created_by `human`); whether
  anon-role writes succeed depends on the project's RLS policies —
  failures keep the text on screen and say so.
- CI/export need no keys: the setup screen renders with no network at
  bundle time.

## Run locally

Needs Node 22.13+. For iOS: a Mac with Xcode.

```sh
cd native
npm install
npx expo start            # Metro; press i for iOS simulator (Mac)
npx expo run:ios          # prebuild + native build + simulator (Mac)
```

## Getting it on the iPhone Duo

Two routes, in order of iteration speed:

1. **Development build on your own phone (fastest loop).**
   `eas build --profile development --platform ios` (cloud, no Mac) or
   `npx expo run:ios --device` with the phone plugged into a Mac.
   Instant reloads while shaping the fold layout.
2. **TestFlight via EAS (preferred, no Mac needed).** `eas.json` has
   development/preview/production profiles; production auto-increments
   the build number. EAS manages signing credentials after a one-time
   Apple login. Requires a paid Apple Developer Program membership
   ($99/yr) — no way around this for TestFlight.
3. **TestFlight via GitHub Actions (fallback).** `.github/workflows/native-ios.yml` (repo root, paths-filtered to `native/**`):
   every push/PR runs an unsigned simulator build (expo prebuild + pod
   install + xcodebuild) to prove native compile; a manual run with
   `testflight: true` archives with automatic signing via an App Store
   Connect API key and uploads. Needs four repo secrets (below).

### One-time steps left for Cindy

1. Enroll in the Apple Developer Program ($99/yr) at
   developer.apple.com.
2. Create a free Expo account (expo.dev), then once:
   `npx eas-cli login` and `npx eas-cli init` (links the project;
   writes the EAS project ID into `app.json`).
3. In App Store Connect, create the app record with bundle ID
   `com.cixzhang.starlognative`. Note its numeric Apple ID.
4. Fill the three `REPLACE_WITH_*` values in `eas.json` submit config
   (Apple ID email, App Store Connect app ID, Team ID) — these are
   identifiers, not secrets.
5. Build + submit: `npm run eas:build:ios` then
   `npm run eas:submit:ios`. First build prompts for Apple login;
   EAS then manages certificates/profiles itself.
6. In App Store Connect → TestFlight, add yourself as an **internal**
   tester (no App Review needed), then install via the TestFlight app
   on the Duo. Builds expire after 90 days.

GitHub Actions fallback secrets (only if using route 3; paste in the
`cixzhang/starlog` repo Settings → Secrets and variables → Actions,
never in chat and never in a file in this public repo):
`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY` (full `.p8` contents,
App Manager role key from App Store Connect → Users and Access →
Integrations), `APPLE_TEAM_ID`.

No iOS build or TestFlight upload has been done yet — CI's unsigned
build is the first native-compile proof, and the upload waits on the
Apple membership + secrets above.

## Verification status

Verified 2026-12-19 on the Linux VM after Cindy's explicit approval to
install/build the canary here:

- `npm install` — **pass** (514 packages).
- `npm run typecheck` — **pass**, after one app-level fix: the RN
  tsconfig preset requires `jest` types, so `tsconfig.json` now sets
  `"types": []` (no tests in this prototype yet).
- iOS Metro bundle (`react-native bundle --platform ios --dev false`) —
  **pass**, 1.5 MB bundle written.
- `npx astryx-react-native shell` — **pass**, generated `ios/` (11 files)
  and `android/` (27 files); template app icon at the time; real icon added later.
- `npx astryx-react-native doctor --platform ios` — **ready** (exit 0).
  Only warning: no committed `Podfile.lock` yet — that comes from the
  first `pod install` on a Mac, then `astryx-react-native shell --save-lock`.
- `npm run check` (shell --check) — **pass**, generated shells match
  `package.json`.

Not done, by design: no iOS native build, simulator/device run, or
TestFlight upload — those need a Mac/Xcode and Cindy's Apple account.
A passing bundle is not device qualification.

## Astryx RN gaps hit

- Peer range pins RN to 0.88.x; Expo 58 fits (recommends 0.88.1), but a
  future Expo SDK on RN 0.89+ would break until Astryx widens the peer.
- Lab status: API unstable, can change in any release; the package itself
  says a passing build is not device/accessibility qualification.
- `Card` padding is a fixed spacing step (no theme card-padding token yet)
  and width/height props are web-only — sizing comes from the parent.
- The shell's default is phone-portrait; fold/unfold adaptation is the
  app's job (done here with window dimensions, no Duo-specific API).
