/*
 * vesktop-legacy-macos: JavaScript built-ins that Electron 26 lacks.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Electron 26 ships Chromium 116 and Node 18. Vesktop, Vencord and Discord
 * are written for current Chrome, and esbuild can lower new *syntax* but not
 * add missing *functions* (Object.groupBy, Promise.withResolvers, the new Set
 * methods, iterator helpers, Promise.try, RegExp.escape, Array.fromAsync, ...).
 *
 * core-js/es is every stable ECMAScript feature. Each module first checks
 * whether the engine already has a working version and only fills in what's
 * missing, so on Chromium 116 it adds just the newer functions.
 *
 * patch-vesktop.sh copies this file to src/legacy/polyfills.ts and loads it:
 *   - bundled first into the main process, the keybind helper process and
 *     the preload (Vencord's main and preload code run in those), and
 *   - built on its own into dist/js/polyfills.js, which the preload runs in
 *     the Discord page right before Vencord's renderer code.
 *
 * If the smoke test or the weekly health check finds a missing function that
 * isn't ECMAScript (a web API), add its core-js module here, e.g.
 * import "core-js/actual/...";
 */
import "core-js/es";
