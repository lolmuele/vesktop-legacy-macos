#!/usr/bin/env bash
# Make Vesktop's native add-ons load on old macOS, or leave them out.
#
# Usage: scripts/native-modules.sh VESKTOP_DIR ELECTRON_VERSION MACOS_MIN REPORT_FILE
#
# Run after `pnpm install` and before `pnpm build`: Vesktop's build script
# copies node_modules/<pkg>/prebuilds/darwin-x64/*.node into static/dist, and
# builds without the feature if the file is missing.
#
# For each add-on with a macOS x64 prebuild:
#   * minimum macOS <= MACOS_MIN: keep it
#   * too new and the package ships its source: rebuild it for MACOS_MIN
#     (MACOSX_DEPLOYMENT_TARGET / -mmacosx-version-min from the environment)
#   * still too new, or no source: delete it, so Vesktop builds without it
#
# Writes one Markdown bullet per feature to REPORT_FILE (used in the release
# notes). macOS only (uses otool via check-minos.sh).
set -euo pipefail

VESKTOP_DIR=${1:?vesktop dir}
ELECTRON_VERSION=${2:?electron version}
MACOS_MIN=${3:?min macOS}
REPORT=${4:?report file}

HERE=$(cd "$(dirname "$0")" && pwd)
CHECK_MINOS="$HERE/check-minos.sh"
cd "$VESKTOP_DIR"
: >"$REPORT"

minos_ok() { bash "$CHECK_MINOS" "$MACOS_MIN" "$1" >/dev/null 2>&1; }
minos_of() { bash "$CHECK_MINOS" 999 "$1" 2>/dev/null | sed -n 's/^Highest: \([^ ]*\) .*/\1/p'; }

# handle FEATURE PACKAGE_DIR PREBUILD_NAME GYP_OUTPUT_NAME
handle() {
  local feature=$1 pkg=$2 prebuild_name=$3 gyp_name=$4
  local prebuild="$pkg/prebuilds/darwin-x64/$prebuild_name"
  echo "==> $feature ($pkg)"

  if [[ ! -f "$prebuild" ]]; then
    echo "  no macOS x64 prebuild; upstream Vesktop has no $feature on macOS either"
    echo "* $feature: not available (upstream has no macOS build of \`${pkg#node_modules/}\`)" >>"$REPORT"
    return
  fi

  if minos_ok "$prebuild"; then
    echo "  prebuild is fine: minos $(minos_of "$prebuild")"
    echo "* $feature: included (prebuilt, minos $(minos_of "$prebuild"))" >>"$REPORT"
    return
  fi
  echo "  prebuild needs macOS $(minos_of "$prebuild"); rebuilding for $MACOS_MIN"

  if [[ -f "$pkg/binding.gyp" ]] && (
    cd "$pkg" &&
      npx --yes node-gyp@latest rebuild --target="$ELECTRON_VERSION" --arch=x64 \
        --dist-url=https://electronjs.org/headers
  ); then
    local built="$pkg/build/Release/$gyp_name"
    if [[ -f "$built" ]] && minos_ok "$built"; then
      cp "$built" "$prebuild"
      echo "  rebuilt: minos $(minos_of "$prebuild")"
      echo "* $feature: included (rebuilt from source, minos $(minos_of "$prebuild"))" >>"$REPORT"
      return
    fi
    echo "  rebuilt file missing or still too new"
  else
    echo "  no source or rebuild failed"
  fi

  rm -f "$prebuild"
  echo "::warning::$feature left out: its native add-on can't target macOS $MACOS_MIN"
  echo "* $feature: **left out**, its native add-on can't be built for macOS $MACOS_MIN" >>"$REPORT"
}

# uiohook-napi: global keybinds, e.g. push-to-talk while Vesktop isn't focused.
handle "Global keybinds (push-to-talk outside the window)" node_modules/uiohook-napi uiohook-napi.node uiohook_napi.node
# @vencord/game-detection: "Playing ..." activity. Kept here so a future macOS
# prebuild is checked (and shipped) automatically.
handle "Game activity detection" node_modules/@vencord/game-detection rpc_native.node rpc_native.node

echo "==> report"
cat "$REPORT"
