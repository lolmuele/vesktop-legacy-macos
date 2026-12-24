#!/usr/bin/env bash
# Patch an upstream Vesktop checkout so it builds with Electron 26 and runs on
# macOS 10.13 High Sierra. Every change is described in NOTES.md.
#
# Usage: scripts/patch-vesktop.sh VESKTOP_DIR ELECTRON_VERSION RELEASE_TAG [MACOS_MIN]
#   e.g. scripts/patch-vesktop.sh vesktop 26.6.10 v1.7.2-legacy.1 10.13
#
# RELEASE_TAG is the tag this build is published under; the app compares it
# with this repo's latest release to tell the user about newer builds.
#
# Optional env:
#   LEGACY_REPO   owner/name of this repo (default: $GITHUB_REPOSITORY or
#                 lolmuele/vesktop-legacy-macos)
#
# Safe to run twice. Each source edit fails loudly if upstream changed the
# file it edits, instead of silently doing nothing.
set -euo pipefail

VESKTOP_DIR=${1:?vesktop dir}
ELECTRON_VERSION=${2:?electron version}
RELEASE_TAG=${3:?release tag, e.g. v1.7.2-legacy.1}
MACOS_MIN=${4:-10.13}
LEGACY_REPO=${LEGACY_REPO:-${GITHUB_REPOSITORY:-lolmuele/vesktop-legacy-macos}}

[[ "$ELECTRON_VERSION" =~ ^26\.[0-9]+\.[0-9]+$ ]] || { echo "ERROR: expected an Electron 26.x version, got '$ELECTRON_VERSION'" >&2; exit 1; }
[[ "$RELEASE_TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+-legacy\.[0-9]+$ ]] || { echo "ERROR: release tag must look like v1.7.2-legacy.1, got '$RELEASE_TAG'" >&2; exit 1; }
[[ "$LEGACY_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "ERROR: bad LEGACY_REPO '$LEGACY_REPO'" >&2; exit 1; }

HERE=$(cd "$(dirname "$0")" && pwd)
REPLACE_ONCE="$HERE/lib/replace_once.py"
FILES="$HERE/files"

cd "$VESKTOP_DIR"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# replace FILE OLD NEW: replace one exact snippet (see lib/replace_once.py)
replace() {
  local file=$1 old=$2 new=$3
  [[ -f "$file" ]] || { echo "ERROR: $file not found; upstream moved it" >&2; exit 1; }
  printf '%s' "$old" >"$TMP/old"
  printf '%s' "$new" >"$TMP/new"
  python3 -I "$REPLACE_ONCE" "$file" "$TMP/old" "$TMP/new"
}

# prepend_import FILE LINE: put LINE first in FILE, after the license header
# comment (so it runs before any other import).
prepend_import() {
  local file=$1 line=$2
  [[ -f "$file" ]] || { echo "ERROR: $file not found; upstream moved it" >&2; exit 1; }
  if grep -qxF "$line" "$file"; then
    echo "  already applied: $file"
    return
  fi
  python3 -I - "$file" "$line" <<'EOF'
import sys
path, line = sys.argv[1], sys.argv[2]
text = open(path, encoding="utf-8").read()
# Keep the /* ... */ license header on top.
if text.startswith("/*"):
    end = text.index("*/") + 2
    text = text[:end] + "\n\n" + line + text[end:]
else:
    text = line + "\n" + text
open(path, "w", encoding="utf-8").write(text)
print(f"  patched: {path}")
EOF
}

echo "==> Patching $(pwd) for Electron $ELECTRON_VERSION, macOS $MACOS_MIN, release $RELEASE_TAG"

# --- 1, 4, 5, 6. package.json -------------------------------------------------
echo "==> package.json"
ELECTRON_VERSION="$ELECTRON_VERSION" MACOS_MIN="$MACOS_MIN" LEGACY_REPO="$LEGACY_REPO" node - <<'EOF'
const fs = require("fs");
const file = "package.json";
const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
const need = (cond, msg) => { if (!cond) { console.error("ERROR: package.json: " + msg); process.exit(1); } };
const { ELECTRON_VERSION, MACOS_MIN, LEGACY_REPO } = process.env;
const [owner, repo] = LEGACY_REPO.split("/");

// 1. Electron 26 (last line that runs on 10.13), Node 18 types, core-js.
need(pkg.devDependencies?.electron, "devDependencies.electron missing");
pkg.devDependencies.electron = ELECTRON_VERSION;
need(pkg.devDependencies["@types/node"], "devDependencies.@types/node missing");
pkg.devDependencies["@types/node"] = "^18.19.0";
pkg.devDependencies["core-js"] = "^3.47.0";

const b = pkg.build;
need(b && b.mac && b.dmg, "build / build.mac / build.dmg missing");

// 4. Fuses that Electron 26 doesn't have (grantFileProtocolExtraPrivileges: Electron 29+).
if (b.electronFuses) delete b.electronFuses.grantFileProtocolExtraPrivileges;

// 5. mac: Intel only, honest minimum macOS, unsigned.
b.mac.target = [
    { target: "dmg", arch: ["x64"] },
    { target: "zip", arch: ["x64"] }
];
b.mac.minimumSystemVersion = MACOS_MIN;
b.mac.identity = null;
b.mac.hardenedRuntime = false;
b.mac.notarize = false;
delete b.mac.requirements; // Vencord's own signing certificate
need(b.mac.extendInfo?.NSMicrophoneUsageDescription, "mac.extendInfo.NSMicrophoneUsageDescription missing");
need(b.mac.extendInfo?.NSCameraUsageDescription, "mac.extendInfo.NSCameraUsageDescription missing");
delete b.mac.extendInfo.CFBundleIconName; // macOS 26 icon from Assets.car; build/icon.icns is used instead
b.dmg.format = "UDZO";
b.dmg.filesystem = "HFS+";

// Native add-ons are copied for x64 and arm64; this app is x64 only, and
// arm64 binaries can't load on 10.13 anyway (they'd also fail the minos scan).
need(Array.isArray(b.files), "build.files missing");
if (!b.files.includes("!static/dist/*-arm64.node")) b.files.push("!static/dist/*-arm64.node");

// 6. Identity: unofficial build; productName stays "Vesktop" so the data folder is the usual one.
need(b.productName === "Vesktop", "build.productName is no longer Vesktop");
b.appId = "io.github.lolmuele.vesktop-legacy-macos";
b.publish = { provider: "github", owner, repo };

fs.writeFileSync(file, JSON.stringify(pkg, null, 4) + "\n");
console.log("  electron =", ELECTRON_VERSION, "| mac.minimumSystemVersion =", MACOS_MIN, "| appId =", b.appId);
EOF

# pnpm refuses unapproved install scripts; core-js's is only an ad, so deny it.
if ! grep -q '^    core-js: false$' pnpm-workspace.yaml; then
  replace pnpm-workspace.yaml 'allowBuilds:
' 'allowBuilds:
    core-js: false
'
fi

# --- 2, 3. esbuild targets and the polyfill bundle ---------------------------
echo "==> scripts/build/build.mts"
replace scripts/build/build.mts '    target: ["esnext"],' '    // vesktop-legacy-macos: Electron 26 runs Node 18 and Chromium 116
    target: ["node18", "chrome116"],'
replace scripts/build/build.mts '        format: "iife",
        inject: ["./scripts/build/injectReact.mjs"],' '        format: "iife",
        target: ["chrome116"], // vesktop-legacy-macos
        inject: ["./scripts/build/injectReact.mjs"],'
replace scripts/build/build.mts '    createContext({
        ...CommonOpts,
        globalName: "Vesktop",' '    // vesktop-legacy-macos: ES polyfills, run in the Discord page before Vencord (see src/preload/index.ts)
    createContext({
        ...CommonOpts,
        entryPoints: ["src/legacy/polyfills.ts"],
        outfile: "dist/js/polyfills.js",
        format: "iife",
        platform: "browser",
        target: ["chrome116"],
        sourcemap: false
    }),
    createContext({
        ...CommonOpts,
        globalName: "Vesktop",'

echo "==> polyfills"
mkdir -p src/legacy
cp "$HERE/polyfills.ts" src/legacy/polyfills.ts
cp "$HERE/polyfills-webauthn.ts" src/legacy/polyfills-webauthn.ts
cp "$FILES/macosGuards.ts" src/legacy/macosGuards.ts
# Each import goes on top, so the polyfills (added last) still run first.
prepend_import src/main/index.ts 'import "../legacy/macosGuards"; // vesktop-legacy-macos'
prepend_import src/main/index.ts 'import "../legacy/polyfills"; // vesktop-legacy-macos'
prepend_import src/main/keybinds/hookProcess.ts 'import "../../legacy/polyfills"; // vesktop-legacy-macos'
prepend_import src/preload/index.ts 'import "../legacy/polyfills"; // vesktop-legacy-macos'

replace src/shared/IpcEvents.ts '    UPDATER_OPEN = "VCD_UPDATER_OPEN",' '    UPDATER_OPEN = "VCD_UPDATER_OPEN",
    LEGACY_GET_POLYFILLS = "VCD_LEGACY_GET_POLYFILLS",'
replace src/main/ipc.ts 'handleSync(IpcEvents.GET_VESKTOP_RENDERER_SCRIPT, () => readFileSync(VESKTOP_RENDERER_JS_PATH, "utf-8"));' 'handleSync(IpcEvents.GET_VESKTOP_RENDERER_SCRIPT, () => readFileSync(VESKTOP_RENDERER_JS_PATH, "utf-8"));
// vesktop-legacy-macos: polyfills for the page, see src/preload/index.ts
handleSync(IpcEvents.LEGACY_GET_POLYFILLS, () => readFileSync(join(__dirname, "polyfills.js"), "utf-8"));'
# Vencord's renderer code runs in the page's own world, so the polyfills have
# to run there too, in the same script, right before it.
replace src/preload/index.ts '    const hasVencord = await webFrame.executeJavaScript(`${vencordScript}\n;window.Vencord != null`);' '    const polyfills = ipcRenderer.sendSync(IpcEvents.LEGACY_GET_POLYFILLS); // vesktop-legacy-macos
    // Wrapped in a function so the "use strict" of the polyfill bundle stays out of the Vencord code
    const hasVencord = await webFrame.executeJavaScript(
        `;(function () {\n${polyfills}\n})();\n${vencordScript}\n;window.Vencord != null`
    );'

# --- 5. no Assets.car (macOS 26 icon catalog) --------------------------------
echo "==> scripts/build/afterPack.mjs"
replace scripts/build/afterPack.mjs '    await addAssetsCar(context);' '    // vesktop-legacy-macos: no Assets.car, it is for the macOS 26 icon; build/icon.icns is used
    void addAssetsCar;'

# --- Electron 45 -> 26 / Node 18 API fixes (found by `pnpm testTypes`) ------
echo "==> Electron 26 / Node 18 fixes"
# Node 18's types don't export ParseArgsOptionDescriptor (same shape, just
# unnamed); parseArgs itself is in Node 18.
replace src/main/cli.ts 'import { parseArgs, ParseArgsOptionDescriptor } from "util";' 'import { parseArgs, ParseArgsConfig } from "util";
// vesktop-legacy-macos: Node 18 types have no ParseArgsOptionDescriptor
type ParseArgsOptionDescriptor = NonNullable<ParseArgsConfig["options"]>[string];'
# Electron 26 has this type only inline, without a name (Vesktop uses it since v1.7.3).
if grep -q WindowOpenHandlerResponse src/main/utils/makeLinksOpenExternally.ts; then
  replace src/main/utils/makeLinksOpenExternally.ts 'import { BrowserWindow, shell, WindowOpenHandlerResponse } from "electron";' 'import { BrowserWindow, shell, WebContents } from "electron";
// vesktop-legacy-macos: Electron 26 types have no WindowOpenHandlerResponse
type WindowOpenHandlerResponse = ReturnType<Parameters<WebContents["setWindowOpenHandler"]>[0]>;'
fi
# Electron's ClipboardItem is newer than 26; write the same HTML + PNG the old way.
replace src/main/ipc.ts 'import { app, BrowserWindow, clipboard, ClipboardItem, dialog, IpcMainInvokeEvent, session, shell } from "electron";' 'import { app, BrowserWindow, clipboard, dialog, IpcMainInvokeEvent, nativeImage, session, shell } from "electron";'
replace src/main/ipc.ts '    clipboard.write([
        new ClipboardItem({
            "text/html": `<img src="${src}" />`,
            "image/png": new Blob([buf], { type: "image/png" })
        })
    ]);' '    // vesktop-legacy-macos: Electron 26 has no ClipboardItem
    clipboard.write({
        html: `<img src="${src}" />`,
        image: nativeImage.createFromBuffer(Buffer.from(buf))
    });'
# Electron 26 accepts callback(null) to deny a screen share (CAPTURE_FAILURE);
# only its type definition says otherwise.
replace src/main/screenShare.ts '    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {' '    session.defaultSession.setDisplayMediaRequestHandler(async (request, legacyCallback) => {
        // vesktop-legacy-macos: Electron 26 takes null (deny) at run time, but its types do not
        const callback = legacyCallback as (streams: Streams | null) => void;'

# --- 7. updater -> "a newer build is on this repo's Releases page" -----------
echo "==> updater"
replace src/main/main.ts 'import "./updater";' 'import "./legacyUpdater"; // vesktop-legacy-macos: was ./updater'
cp "$FILES/legacyUpdater.ts" src/main/legacyUpdater.ts
cat > src/main/legacyRelease.ts <<EOF
// Written by vesktop-legacy-macos/scripts/patch-vesktop.sh
export const LEGACY_RELEASE = "$RELEASE_TAG";
export const LEGACY_REPO = "$LEGACY_REPO";
EOF

echo "==> done"
