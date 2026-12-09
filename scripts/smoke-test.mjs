#!/usr/bin/env node
// Launch the built Vesktop with an empty profile, let it download today's
// Vencord and open Discord's login page, and check that it all works.
// Never logs in: no Discord account or token is used.
//
// Usage: node scripts/smoke-test.mjs vesktop.app OUT_DIR [SECONDS]
//
// Needs Node 22+ (global fetch and WebSocket). Talks to the page over the
// Chrome DevTools protocol directly, because Electron 26 ships Chromium 116,
// which is older than current Playwright supports.
//
// Env: GITHUB_TOKEN (optional) is passed to the app, which uses it for the
// GitHub API call that finds Vencord's download (avoids rate limits on CI).
//
// Writes OUT_DIR/screenshot.png, console.txt, stdout.txt and report.md.
// Exits 1 if the app dies, Discord or Vencord doesn't load, the polyfills are
// missing, Discord says the browser is unsupported, or a script fails in a way
// that points at the old engine (a missing function, a syntax error, ...).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [appPath, outDir, secondsArg] = process.argv.slice(2);
if (!appPath || !outDir) {
  console.error("usage: smoke-test.mjs vesktop.app OUT_DIR [SECONDS]");
  process.exit(2);
}
const WATCH_SECONDS = Number(secondsArg || 30);
const PORT = 9222;
// A macOS .app, or (for testing elsewhere) any executable; SMOKE_EXTRA_ARGS
// adds arguments, e.g. "/path/to/electron" with SMOKE_EXTRA_ARGS="vesktop-dir".
let exe = appPath;
if (appPath.endsWith(".app")) {
  const plist = path.join(appPath, "Contents", "Info.plist");
  const exeName = spawnSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleExecutable", plist], { encoding: "utf8" }).stdout?.trim();
  if (!exeName) {
    console.error(`Can't read CFBundleExecutable from ${plist}`);
    process.exit(1);
  }
  exe = path.join(appPath, "Contents", "MacOS", exeName);
}
const extraArgs = (process.env.SMOKE_EXTRA_ARGS || "").split(" ").filter(Boolean);
fs.mkdirSync(outDir, { recursive: true });

// A fresh profile, as on first install, so Vesktop downloads today's Vencord.
// state.json skips the first-launch questions window.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vesktop-smoke-"));
fs.writeFileSync(path.join(dataDir, "state.json"), JSON.stringify({ firstLaunch: false }));

// What an engine that's too old looks like. Other errors (network, Discord's
// own noise, a Vencord plugin broken by a Discord change) are only warnings.
const OLD_ENGINE =
  /is not a function|is not a constructor|is not defined|is not iterable|SyntaxError|Unexpected token|Invalid regular expression|Invalid flags|ERR_DLOPEN_FAILED|Symbol not found|image not found|NODE_MODULE_VERSION|Cannot find module/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const warnings = [];
const consoleLines = [];
const exceptions = [];

// Every wait has a limit, and a watchdog writes the report even if
// something hangs (e.g. a DevTools call on a hidden window).
const TOTAL_LIMIT_MS = (WATCH_SECONDS + 330) * 1000;
const t0 = Date.now();
const log = (...a) => console.error(`[smoke ${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

// --- launch -----------------------------------------------------------------
log("launching", exe);
const child = spawn(exe, [...extraArgs, `--remote-debugging-port=${PORT}`], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, VENCORD_USER_DATA_DIR: dataDir },
});
let exited = null;
child.on("exit", (code, signal) => {
  exited = { code, signal };
  log("app exited", JSON.stringify(exited));
});
const stdout = [];
child.stdout.on("data", (d) => stdout.push(d));
child.stderr.on("data", (d) => stdout.push(d));

let lastTargets = [];
async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(5000) });
  return (lastTargets = await res.json());
}

async function findDiscordPage() {
  for (let i = 0; i < 120; i++) {
    if (exited) return null;
    try {
      const page = (await listTargets()).find((t) => t.type === "page" && /^https:\/\/(\w+\.)?discord\.com\//.test(t.url));
      if (page) return page;
    } catch {
      // not up yet
    }
    if (i % 15 === 0) log("waiting for Discord's page; targets:", lastTargets.map((t) => `${t.type} ${t.url}`).join(" | ") || "none");
    await sleep(1000);
  }
  return null;
}

const withTimeout = (promise, ms, what) =>
  Promise.race([promise, sleep(ms).then(() => Promise.reject(new Error(`${what}: no answer in ${ms / 1000}s`)))]);

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) {
      listeners.forEach((fn) => fn(msg));
    }
  });
  const ready = withTimeout(
    new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve);
      ws.addEventListener("error", reject);
    }),
    10_000,
    "DevTools connection"
  );
  return {
    ready,
    send: (method, params = {}, ms = 15_000) =>
      withTimeout(
        new Promise((resolve, reject) => {
          const msgId = ++id;
          pending.set(msgId, { resolve, reject });
          ws.send(JSON.stringify({ id: msgId, method, params }));
        }),
        ms,
        method
      ),
    on: (fn) => listeners.push(fn),
    close: () => ws.close(),
  };
}

const describeArg = (a) => (a.value !== undefined ? String(a.value) : a.description || a.type);
const firstLine = (s) => String(s).split("\n")[0].slice(0, 300);

// Runs in the page.
const PROBE = `(() => {
  const V = window.Vencord;
  const plugins = V?.Plugins?.plugins ? Object.values(V.Plugins.plugins) : [];
  const text = document.body ? document.body.innerText : "";
  return {
    url: location.href,
    userAgent: navigator.userAgent,
    chrome: navigator.userAgent.match(/Chrome\\/([\\d.]+)/)?.[1] ?? null,
    vencord: V != null,
    vesktop: typeof VesktopNative !== "undefined",
    plugins: plugins.length,
    pluginsStarted: plugins.filter(p => p.started).length,
    polyfills: {
      "Object.groupBy": typeof Object.groupBy === "function",
      "Promise.withResolvers": typeof Promise.withResolvers === "function",
      "Set.prototype.union": typeof Set.prototype.union === "function",
      "Promise.try": typeof Promise.try === "function",
      "Iterator.prototype.map": typeof globalThis.Iterator?.prototype?.map === "function",
      "URL.canParse": typeof URL.canParse === "function",
      "PublicKeyCredential.parseRequestOptionsFromJSON": typeof PublicKeyCredential?.parseRequestOptionsFromJSON === "function",
    },
    loginForm: !!document.querySelector('input[name="email"], input[type="password"]') || /qr code|log in with qr/i.test(text),
    unsupported: /browser (is )?not supported|unsupported browser|update your browser|upgrade your browser/i.test(text),
    textLength: text.length,
  };
})()`;

let screenshotOk = false;
let probe = null;
let rendererHung = false;
let activeClient = null;
let activeFrames = () => null;
let activeScripts = () => new Map();
const hangInfo = [];

async function run() {
  const page = await findDiscordPage();
  if (!page) {
    failures.push(
      exited
        ? `Vesktop exited before Discord loaded (${JSON.stringify(exited)})`
        : `Discord's page never opened (windows: ${lastTargets.map((t) => t.url).join(", ") || "none"})`
    );
    return;
  }
  log("found", page.url);
  const client = cdp(page.webSocketDebuggerUrl);
  await client.ready;
  activeClient = client;
  client.on(({ method, params }) => {
    if (method === "Runtime.exceptionThrown") {
      const d = params.exceptionDetails;
      const text = `${d.exception?.description || d.text} (${d.url || d.scriptId || "?"}:${d.lineNumber})`;
      consoleLines.push(`[exception] ${text}`);
      exceptions.push(text);
    } else if (method === "Runtime.consoleAPICalled") {
      const text = params.args.map(describeArg).join(" ");
      consoleLines.push(`[${params.type}] ${text}`);
      if (params.type === "error" && OLD_ENGINE.test(text)) failures.push(`console.error: ${firstLine(text)}`);
    } else if (method === "Log.entryAdded") {
      const e = params.entry;
      consoleLines.push(`[log:${e.level}] ${e.text} ${e.url || ""}`);
      if (e.level === "error" && OLD_ENGINE.test(e.text)) failures.push(`log: ${firstLine(e.text)}`);
    }
  });
  await client.send("Runtime.enable");
  await client.send("Log.enable");
  await client.send("Page.enable");
  // Enabled now, while the page still answers, so a stuck page can be paused
  // later to see where it's stuck.
  await client.send("Debugger.enable").catch((e) => warnings.push(`Debugger.enable: ${e.message}`));
  const scripts = new Map();
  let pausedFrames = null;
  client.on(({ method, params }) => {
    if (method === "Debugger.scriptParsed") scripts.set(params.scriptId, params.url || "(no url)");
    if (method === "Debugger.paused") pausedFrames = params.callFrames;
  });
  activeFrames = () => pausedFrames;
  activeScripts = () => scripts;

  const evaluate = async (expression = PROBE) => {
    const r = await client.send("Runtime.evaluate", { expression, returnByValue: true }, 10_000).catch((e) => {
      log("evaluate failed:", e.message);
      return null;
    });
    return r?.result?.value;
  };
  log("before reload:", JSON.stringify(await evaluate()));

  // Reload so errors thrown during startup (before we attached) are seen too.
  // The preload runs again, so Vencord and the polyfills load again.
  if (process.env.SMOKE_NO_RELOAD) {
    log("not reloading (SMOKE_NO_RELOAD)");
  } else {
    log("reloading the page");
    await client.send("Page.reload", { ignoreCache: true }).catch((e) => warnings.push(`Reload: ${e.message}`));
  }

  // Wait for the login page, then keep watching for errors.
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    await sleep(3000);
    probe = (await evaluate()) ?? probe;
    if (probe?.loginForm && probe?.vencord) break;
    // Discord asks "Discord App Detected: open in your app?" when a Discord
    // client runs on the same machine; continue to the login page.
    const clicked = await evaluate(
      `(() => { const b = [...document.querySelectorAll("button, a")].find(e => /continue in browser/i.test(e.textContent)); b?.click(); return !!b; })()`
    );
    if (clicked) log('clicked "Continue in Browser"');
  }
  log("page state:", JSON.stringify(probe));
  if (!probe) {
    rendererHung = (await evaluate("1 + 1")) !== 2;
    if (rendererHung) {
      failures.push("The page stopped responding (even `1 + 1` gets no answer): its main thread is stuck");
      await diagnoseHang();
    }
  }
  log(`watching for ${WATCH_SECONDS}s`);
  await sleep(WATCH_SECONDS * 1000);
  probe = (await evaluate()) ?? probe;

  // Vesktop keeps its window hidden until Discord has loaded, and a hidden
  // window never paints, so the screenshot may time out. That's not fatal.
  try {
    const shot = await client.send("Page.captureScreenshot", { format: "png" }, 20_000);
    fs.writeFileSync(path.join(outDir, "screenshot.png"), Buffer.from(shot.data, "base64"));
    screenshotOk = true;
  } catch (e) {
    warnings.push(`Screenshot: ${e.message}`);
  }
  client.close();
}

// Pause the stuck page and record where it is: the stack, and the source
// around the top frames. Usually points straight at the loop.
async function diagnoseHang() {
  if (!activeClient) return;
  const c = activeClient;
  try {
    await c.send("Debugger.pause", {}, 10_000);
    for (let i = 0; i < 20 && !activeFrames(); i++) await sleep(500);
    const frames = activeFrames();
    if (!frames) {
      hangInfo.push("Debugger.pause: no paused event");
      return;
    }
    for (const [i, f] of frames.slice(0, 12).entries()) {
      const { scriptId, lineNumber, columnNumber } = f.location;
      const where = `${f.functionName || "(anonymous)"} @ ${activeScripts().get(scriptId) || f.url || scriptId}:${lineNumber + 1}:${columnNumber + 1}`;
      hangInfo.push(where);
      if (i < 4) {
        const src = await c.send("Debugger.getScriptSource", { scriptId }, 10_000).catch(() => null);
        const line = src?.scriptSource?.split("\n")[lineNumber] ?? "";
        hangInfo.push(`    …${line.slice(Math.max(0, columnNumber - 250), columnNumber + 250)}…`);
      }
    }
  } catch (e) {
    hangInfo.push(`Couldn't pause the page: ${e.message}`);
  }
}

let timedOut = false;
try {
  await Promise.race([
    run(),
    sleep(TOTAL_LIMIT_MS).then(() => {
      timedOut = true;
      throw new Error(`gave up after ${TOTAL_LIMIT_MS / 1000}s`);
    }),
  ]);
} catch (err) {
  failures.push(`Smoke test error: ${firstLine(err.message || err)}`);
  log(err.stack || err);
}
log(timedOut ? "timed out" : "done; writing the report");

// A picture of the whole screen shows dialogs the page screenshot can't.
if (process.platform === "darwin") {
  const r = spawnSync("screencapture", ["-x", path.join(outDir, "desktop.png")], { timeout: 20_000 });
  if (r.status !== 0) warnings.push("Desktop screenshot failed");
}

if (probe) {
  if (!probe.vencord) failures.push("window.Vencord is missing: Vencord didn't load");
  else if (probe.plugins === 0) failures.push("Vencord loaded no plugins");
  if (!probe.vesktop) failures.push("VesktopNative is missing: the preload didn't run");
  for (const [name, ok] of Object.entries(probe.polyfills)) if (!ok) failures.push(`${name} is missing: polyfills didn't load in the page`);
  if (!/^116\./.test(probe.chrome ?? "")) failures.push(`User agent isn't Chrome 116: ${probe.userAgent}`);
  if (probe.unsupported) failures.push("Discord says this browser is unsupported or too old");
  if (!probe.loginForm) failures.push(`Discord's login form didn't appear (at ${probe.url}, ${probe.textLength} chars of text)`);
} else if (!failures.length) {
  failures.push("Couldn't read the page");
}

for (const e of exceptions) (OLD_ENGINE.test(e) ? failures : warnings).push(`Uncaught: ${firstLine(e)}`);
if (exited) failures.push(`Vesktop exited during the test (${JSON.stringify(exited)})`);

// --- main-process output ----------------------------------------------------
child.kill("SIGTERM");
await sleep(3000);
if (!exited) child.kill("SIGKILL");

const stdoutText = Buffer.concat(stdout).toString("utf8");
fs.writeFileSync(path.join(outDir, "stdout.txt"), stdoutText);
fs.writeFileSync(path.join(outDir, "console.txt"), consoleLines.join("\n") + "\n");
for (const line of stdoutText.split("\n")) {
  if (OLD_ENGINE.test(line)) failures.push(`main process: ${firstLine(line.trim())}`);
}
try {
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
} catch (e) {
  log("couldn't remove the test profile:", e.message);
}

// --- report -----------------------------------------------------------------
const uniq = (xs) => [...new Set(xs)];
const yes = (b) => (b ? "yes" : "**no**");
const report = [
  `## Smoke test: ${failures.length ? "FAILED" : "passed"}`,
  "",
  "Fresh profile, today's Vencord and discord.com, no login.",
  "",
  ...(probe
    ? [
        `* Page: ${probe.url}`,
        `* Engine: Chrome ${probe.chrome}`,
        `* Discord login form shown: ${yes(probe.loginForm)}; "unsupported browser" text: ${probe.unsupported ? "**yes**" : "no"}`,
        `* Vencord loaded: ${yes(probe.vencord)}, ${probe.pluginsStarted} of ${probe.plugins} plugins started (Vencord's defaults)`,
        `* Polyfills in the page: ${Object.entries(probe.polyfills).map(([k, v]) => `${k} ${v ? "✓" : "✗"}`).join(", ")}`,
      ]
    : ["* Page: not reached"]),
  `* Watched for ${WATCH_SECONDS}s after the login page; uncaught page errors: ${exceptions.length}`,
  `* Screenshot: ${screenshotOk ? "yes" : "no"}`,
  "",
  ...(failures.length ? ["### Failures", "", ...uniq(failures).map((f) => `* ${f}`), ""] : []),
  ...(hangInfo.length ? ["### Where the page is stuck", "", "```", ...hangInfo, "```", ""] : []),
  ...(warnings.length ? ["### Warnings (not fatal)", "", ...uniq(warnings).slice(0, 40).map((w) => `* ${w}`), ""] : []),
].join("\n");
fs.writeFileSync(path.join(outDir, "report.md"), report);
console.log(report);
process.exit(failures.length ? 1 : 0);
