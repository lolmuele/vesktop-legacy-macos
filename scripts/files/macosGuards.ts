/*
 * vesktop-legacy-macos: Electron calls that crash the app on macOS 10.13.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * systemPreferences.getAccentColor(): accent colors arrived in macOS 10.14.
 * On 10.13 Electron 26 passes a nil NSColor to a function that aborts on nil,
 * which kills the whole app; JavaScript can't catch it. Vencord's main code
 * calls it on every start (VencordGetThemeSystemValues).
 *
 * An empty string is what Vencord uses where there is no accent color (Linux):
 * its renderer then leaves out the --os-accent-color CSS variable.
 *
 * patch-vesktop.sh copies this file to src/legacy/macosGuards.ts and imports
 * it in src/main/index.ts, so it runs before Vencord's main code is loaded.
 */
import { systemPreferences } from "electron";

if (process.platform === "darwin") {
    const [major, minor] = process.getSystemVersion().split(".").map(Number);

    if (major === 10 && minor < 14) {
        Object.defineProperty(systemPreferences, "getAccentColor", { value: () => "" });
    }
}
