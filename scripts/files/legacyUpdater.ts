/*
 * vesktop-legacy-macos: replaces Vesktop's self-updater (src/main/updater.ts).
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The official updater downloads Vesktop's official builds, which need a
 * newer macOS. This only checks whether this repo has a newer build than the
 * one running, and if so, Vesktop's "outdated" card opens the download page.
 * Nothing is downloaded or installed. Vencord still updates itself.
 *
 * LEGACY_RELEASE and LEGACY_REPO are written into ./legacyRelease.ts by
 * scripts/patch-vesktop.sh.
 */

import { shell } from "electron";
import { IpcEvents } from "shared/IpcEvents";

import { USER_AGENT } from "./constants";
import { LEGACY_RELEASE, LEGACY_REPO } from "./legacyRelease";
import { handle } from "./utils/ipcWrappers";

const RELEASES_URL = `https://github.com/${LEGACY_REPO}/releases/latest`;

// "v1.7.2-legacy.3" -> [1, 7, 2, 3]
function parseTag(tag: string): number[] | null {
    const m = /^v(\d+)\.(\d+)\.(\d+)-legacy\.(\d+)$/.exec(tag);
    return m ? m.slice(1).map(Number) : null;
}

function isNewer(latest: number[], current: number[]) {
    for (let i = 0; i < latest.length; i++) {
        if (latest[i] !== current[i]) return latest[i] > current[i];
    }
    return false;
}

async function checkOutdated() {
    const current = parseTag(LEGACY_RELEASE);
    if (!current) return false;

    try {
        const res = await fetch(`https://api.github.com/repos/${LEGACY_REPO}/releases/latest`, {
            headers: { Accept: "application/vnd.github+json", "User-Agent": USER_AGENT }
        });
        if (!res.ok) return false;

        const latest = parseTag(String((await res.json()).tag_name));
        return latest != null && isNewer(latest, current);
    } catch (err) {
        console.warn("[legacy updater] Couldn't check for a newer build:", err);
        return false;
    }
}

const isOutdated = checkOutdated();

handle(IpcEvents.UPDATER_IS_OUTDATED, () => isOutdated);
handle(IpcEvents.UPDATER_OPEN, () => shell.openExternal(RELEASES_URL));
