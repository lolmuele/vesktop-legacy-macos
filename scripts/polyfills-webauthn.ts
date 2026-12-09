/*
 * vesktop-legacy-macos: WebAuthn JSON helpers missing from Chromium 116.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * PublicKeyCredential.parseRequestOptionsFromJSON / parseCreationOptionsFromJSON
 * (WebAuthn Level 3, Chrome 129) turn the JSON form of the options, where
 * binary fields are base64url strings, into the objects
 * navigator.credentials.get() / create() take, where they are ArrayBuffers.
 * Discord's passkey and security-key code calls them; without them, signing
 * in with a passkey throws "... is not a function".
 *
 * Only adds what's missing; does nothing outside a page (no PublicKeyCredential).
 */

type Json = Record<string, any>;

function fromBase64Url(value: unknown): ArrayBuffer {
    if (typeof value !== "string") throw new TypeError("WebAuthn JSON: expected a base64url string");
    const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
}

const decodeIfString = (v: unknown) => (typeof v === "string" ? fromBase64Url(v) : v);

function credentialDescriptors(list: unknown) {
    if (!Array.isArray(list)) return list;
    return list.map((c: Json) => ({ ...c, id: fromBase64Url(c.id) }));
}

// Binary inputs of the extensions defined so far (prf, largeBlob).
function extensions(ext: Json | undefined) {
    if (!ext || typeof ext !== "object") return ext;
    const out: Json = { ...ext };
    const evalValues = (e: Json | undefined) =>
        e && { ...e, first: decodeIfString(e.first), ...(e.second !== undefined && { second: decodeIfString(e.second) }) };
    if (ext.prf) {
        out.prf = { ...ext.prf };
        if (ext.prf.eval) out.prf.eval = evalValues(ext.prf.eval);
        if (ext.prf.evalByCredential) {
            out.prf.evalByCredential = Object.fromEntries(
                Object.entries(ext.prf.evalByCredential).map(([k, v]) => [k, evalValues(v as Json)])
            );
        }
    }
    if (ext.largeBlob?.write !== undefined) out.largeBlob = { ...ext.largeBlob, write: decodeIfString(ext.largeBlob.write) };
    return out;
}

const PKC = (globalThis as any).PublicKeyCredential;
if (typeof PKC === "function") {
    if (typeof PKC.parseRequestOptionsFromJSON !== "function") {
        PKC.parseRequestOptionsFromJSON = function parseRequestOptionsFromJSON(options: Json) {
            const out: Json = { ...options, challenge: fromBase64Url(options.challenge) };
            if (options.allowCredentials) out.allowCredentials = credentialDescriptors(options.allowCredentials);
            if (options.extensions) out.extensions = extensions(options.extensions);
            return out;
        };
    }
    if (typeof PKC.parseCreationOptionsFromJSON !== "function") {
        PKC.parseCreationOptionsFromJSON = function parseCreationOptionsFromJSON(options: Json) {
            const out: Json = {
                ...options,
                challenge: fromBase64Url(options.challenge),
                user: { ...options.user, id: fromBase64Url(options.user?.id) }
            };
            if (options.excludeCredentials) out.excludeCredentials = credentialDescriptors(options.excludeCredentials);
            if (options.extensions) out.extensions = extensions(options.extensions);
            return out;
        };
    }
}

export {};
