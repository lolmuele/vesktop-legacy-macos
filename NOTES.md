# Build notes

What `scripts/patch-vesktop.sh` and the build change in upstream
[Vesktop](https://github.com/Vencord/Vesktop), and why. When a new Vesktop
release breaks the build, add the fix to the script and a line here.

## Why Electron 26

Vesktop is an Electron window that loads Discord's web app
(`https://discord.com/app`) plus [Vencord](https://github.com/Vendicated/Vencord).
Upstream uses Electron 45, which needs a much newer macOS. Electron 27 dropped
macOS 10.13/10.14, so **26.x is the newest line that runs on High Sierra**:
Chromium 116, Node 18.16. The workflow uses the latest 26.x. Electron 26 has
been end-of-life since early 2024 (no security fixes).

Discord's web app asks for Chrome 108 or newer, so Chromium 116 is enough for
now. Vencord is not bundled: on first start the app downloads Vencord's
current `vencordDesktop*` files from Vencord's GitHub releases and keeps them
updated, exactly like upstream.

## Patches (from Vesktop v1.7.2)

| # | File | Change | Why |
|---|---|---|---|
| 1 | `package.json` | `electron` pinned to the exact 26.x; `@types/node` → `^18.19.0`; add `core-js` | Electron 45 needs a newer macOS; Node 18 types make `tsc` catch Node APIs newer than Electron 26's Node |
| 2 | `scripts/build/build.mts` | esbuild `target` `esnext` → `node18, chrome116` (main, preloads, keybind helper), `chrome116` (Vesktop's renderer) | esbuild then rewrites syntax that Chromium 116 / Node 18 can't parse |
| 3 | new `src/legacy/polyfills.ts` (`core-js/es` plus `URL.canParse` / `URL.parse`, from `scripts/polyfills.ts`), imported first in `src/main/index.ts`, `src/main/keybinds/hookProcess.ts`, `src/preload/index.ts`; also bundled alone to `dist/js/polyfills.js` | adds built-ins Chromium 116 / Node 18 lack (`Object.groupBy`, `Promise.withResolvers`, `Set` methods, iterator helpers, `Promise.try`, `RegExp.escape`, `Array.fromAsync`, ...) and `URL.canParse` / `URL.parse` (see below). core-js only fills what's missing. Vencord is built with `target: esnext` and its main and preload code run in Vesktop's main process and preload, so those get the polyfills too. |
| 3a | new `src/legacy/polyfills-webauthn.ts` (from `scripts/polyfills-webauthn.ts`), imported by the polyfills | adds `PublicKeyCredential.parseRequestOptionsFromJSON` / `parseCreationOptionsFromJSON` (WebAuthn L3, Chrome 129): decode the base64url fields (challenge, user id, credential ids, prf / largeBlob inputs) to ArrayBuffers | Discord's passkey / security-key sign-in calls them; on macOS its login page does so right away and threw `... is not a function`. Everything else that code uses exists in Chromium 116. |
| 3b | `src/preload/index.ts`, `src/main/ipc.ts`, `src/shared/IpcEvents.ts` | the preload asks main for `polyfills.js` (new IPC `VCD_LEGACY_GET_POLYFILLS`) and runs it in the page in the same script as Vencord's renderer code, just before it, wrapped in a function | Vencord's renderer runs in the page's own JavaScript world, not the preload's. Without this, e.g. Vencord's `vcNarrator` settings crash on `Object.groupBy`. The function keeps the bundle's `"use strict"` from applying to Vencord. |
| 3c | new `src/legacy/macosGuards.ts` (from `scripts/files/macosGuards.ts`), imported in `src/main/index.ts` | on macOS older than 10.14, `systemPreferences.getAccentColor()` returns `""` | the native call aborts the app there (see below) |
| 4 | `package.json` → `build.electronFuses` | delete `grantFileProtocolExtraPrivileges` | that fuse was added in Electron 29 |
| 5 | `package.json` → `build.mac`, `build.dmg` | targets DMG + zip, **x64 only**; `minimumSystemVersion: 10.13`; `identity: null`, `hardenedRuntime: false`, `notarize: false`; no `requirements` (Vencord's own certificate); no `CFBundleIconName`; DMG `UDZO` on **HFS+** | every 10.13 Mac is Intel; honest minimum version; no Apple Developer certificate; 10.13 can't open APFS DMGs |
| 5b | `scripts/build/afterPack.mjs` | don't copy `build/Assets.car` | it's the macOS 26 icon catalog; `build/icon.icns` is used instead |
| 5c | `package.json` → `build.files` | exclude `static/dist/*-arm64.node` | Vesktop copies native add-ons for both archs; arm64 can't load on 10.13 (and would fail the minos scan) |
| 6 | `package.json` → `build.appId`, `build.publish` | `io.github.lolmuele.vesktop-legacy-macos`; publish metadata → this repo | unofficial build, never confused with official update metadata. `productName` stays `Vesktop` so settings live in the usual folder. |
| 7 | `src/main/main.ts` + new `src/main/legacyUpdater.ts`, `src/main/legacyRelease.ts` | `./updater` → `./legacyUpdater` | the official updater would install builds that need a newer macOS. The replacement compares this build's tag (written by the patch script) with this repo's latest release; when newer, Vesktop's settings show its "outdated" card, and its button opens this repo's Releases page. Nothing is downloaded or installed. Vencord still updates itself. |
| 8 | `src/main/cli.ts` | `ParseArgsOptionDescriptor` → a local alias of the same type | Node 18's types don't export that name; `util.parseArgs` itself is in Node 18 |
| 8a | `src/main/utils/makeLinksOpenExternally.ts` (Vesktop v1.7.3+) | `WindowOpenHandlerResponse` → a local alias of the same type | type-only: Electron 26 has that type only inline in `setWindowOpenHandler`, without a name |
| 9 | `src/main/ipc.ts` | "copy image": `clipboard.write([new ClipboardItem(...)])` → `clipboard.write({ html, image: nativeImage.createFromBuffer(...) })` | Electron's `ClipboardItem` is newer than 26; same HTML + PNG on the clipboard |
| 10 | `src/main/screenShare.ts` | cast the display-media `callback` to accept `null` | type-only: Electron 26 denies the share when given `null` (`CAPTURE_FAILURE`, checked in its `electron_browser_context.cc`), its `.d.ts` just doesn't say so |
| 11 | `pnpm-workspace.yaml` | `allowBuilds: core-js: false` | pnpm refuses unapproved install scripts; core-js's only prints an ad |

### `URL.canParse` froze the whole app

Electron 26 ships **Node 18.16.1**, and `URL.canParse` arrived in Node 18.17
(Chrome 120). Vesktop's `isDiscordUrl()` calls it, and that runs inside the
**synchronous** permission-check handler (`setPermissionCheckHandler`).
Discord's page checks permissions as soon as its code starts, the handler
threw, and the main process and the page both locked up for good: no error
message, no response even to the debugger. `tsc` didn't catch it because
`URL`'s type comes from the DOM library, which has `canParse`. A sweep of
Vesktop's main, preload and shared code found no other web API newer than
Node 18.16. The smoke test now checks `URL.canParse` in the page, and when a
page stops responding it says so (and tries to pause it to show where it's
stuck) instead of hanging.

### `getAccentColor()` crashed the app on 10.13

v1.7.2-legacy.1 closed right after opening on a real 10.13.6 Mac (`SIGTRAP`
in `CrBrowserMain`). With Electron's published symbols for 26.6.10, the crash
report reads: `ipcRenderer.invoke` → `SystemPreferences::GetAccentColor()` →
`skia::NSSystemColorToSkColor()`. macOS has accent colors since 10.14; on
10.13 Electron 26 leaves the color nil, and that function aborts on nil.
Vencord's main code calls it on every start for the `--os-accent-color` CSS
variable. CI can't catch this kind of crash: its macOS is newer, so the call
works there, and the `minos` scan only checks that binaries load.

To read such a report: the function names macOS prints for Electron are wrong
(the binary is stripped). Subtract the framework's load address (under "Binary
Images") from each frame's address and look the result up in
`electron-v<version>-darwin-x64-symbols.zip` from Electron's release.

### Vesktop v1.7.3's permission list

Since v1.7.3 Vesktop only grants Discord a fixed list of permission names.
Checked against Electron 26.6.10: it uses the same names, except
`speaker-selection`, which Chromium 116 doesn't have (choosing a speaker goes
through `media` there). If a later version changes the list, compare it with
`content_converter.cc` in Electron 26: a name it doesn't know fails silently.

The patch script is idempotent and every edit fails loudly if upstream
changed the text it edits.

## Native add-ons (`scripts/native-modules.sh`)

Electron 26 is N-API compatible, so the question is only each add-on's minimum
macOS. The script runs after `pnpm install`, before `pnpm build` (which copies
the prebuilds into `static/dist`):

* **`uiohook-napi`** (global keybinds: push-to-talk while Vesktop isn't
  focused). If its macOS x64 prebuild needs a newer macOS than 10.13, it's
  rebuilt from the source in the npm package with `node-gyp` against
  Electron 26's headers and `-mmacosx-version-min=10.13`. If that fails too,
  the add-on is left out and Vesktop builds without global keybinds (the
  release notes say so).
* **`@vencord/game-detection`** ("Playing ..." activity): **upstream ships no
  macOS build**, so official Vesktop on macOS doesn't have it either. The
  script handles it like `uiohook-napi`, so if a macOS prebuild appears
  upstream it's checked (and kept or left out) automatically. Vesktop's Rich
  Presence server (`arRPC`) still starts; only process detection is missing.
* `venmic` and `libvesktop` are Linux-only; Vesktop skips them on macOS.

## Checks (every build)

* `pnpm testTypes` with Electron 26's and Node 18's types: catches APIs newer
  than Electron 26 / Node 18 in Vesktop's own code.
* The bundled Electron framework's version, `LSMinimumSystemVersion` = 10.13,
  `scripts/check-minos.sh 10.13` over every Mach-O file in the app, and the
  DMG is UDZO with an HFS+ volume.
* `scripts/smoke-test.mjs`: launches the app with an empty profile (so it
  downloads **today's** Vencord), opens Discord's login page without logging
  in, and fails if Vencord or the polyfills aren't loaded, the engine isn't
  Chrome 116, Discord says the browser is unsupported, the login form doesn't
  appear, or any script error looks like an old engine (`is not a function`,
  `SyntaxError`, a native module that won't load, ...). Saves a screenshot.
  It talks the DevTools protocol directly: current Playwright doesn't support
  Chromium 116.

The runner is macOS 15, so the launch test doesn't prove the app runs on 10.13.
The `minos` scan and `LSMinimumSystemVersion` are the real compatibility
check; the friend's Mac is the final one (login, voice, push-to-talk, screen
share can't be tested in CI).

## Weekly health check (`health.yml`)

Runs the smoke test against the latest published DMG every Monday. When
Vencord starts using a newer built-in, the failure lists it: add its core-js
module to `scripts/polyfills.ts` (push → rebuild → new release). If it's new
*syntax* or an Electron API, a polyfill can't help; the fallback is to pin a
known-good Vencord build (see the plan in `lolmuele/personal`,
`vesktop-legacy-macos/PLAN.md`, Step 4).

It also tries to read Discord's system requirements page and fails if the
Chrome minimum is above 116. That site usually blocks scripted requests, in
which case it only warns.

## Results log

* **v1.7.2-legacy.1** (2026-12-09): Vesktop v1.7.2, Electron 26.6.10.
  All 16 Mach-O files minos ≤ 10.13 (highest 10.13), `LSMinimumSystemVersion`
  10.13, DMG UDZO on HFS+. `uiohook-napi`'s macOS prebuild needed a newer
  macOS, so it was rebuilt from source for 10.13 (global keybinds included).
  Game detection: no macOS build upstream. Smoke test on macOS 15 Intel:
  Discord's login page (form + QR code), no unsupported-browser notice, Vencord
  loaded (183 plugins; the 2 that start before login started), all polyfills
  present, Chrome 116 user agent. Not testable in CI: logging in, plugins that
  start after login (Vencord starts most on `CONNECTION_OPEN`), voice,
  push-to-talk, screen share.
