# Vesktop for macOS 10.13 High Sierra (unofficial)

Discord with [Vencord](https://vencord.dev) for Intel Macs that can't run the
official Discord app (it needs macOS 13). This is the open-source
[Vesktop](https://github.com/Vencord/Vesktop) app, rebuilt on an older engine
that still runs on macOS 10.13.

**Download:** [Vesktop-Legacy-macOS.dmg](https://github.com/lolmuele/vesktop-legacy-macos/releases/latest/download/Vesktop-Legacy-macOS.dmg)
(or the [Releases page](https://github.com/lolmuele/vesktop-legacy-macos/releases))

## Install

1. Open the DMG and drag **Vesktop** to Applications.
2. The app isn't signed, so the first time: in Applications, **right-click
   Vesktop → Open → Open**. If macOS says it's "damaged", run this once in
   Terminal:

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Vesktop.app"
   ```

3. Log in with your Discord email and password, or scan the QR code with the
   Discord phone app. Two-factor authentication works as usual.
4. Vencord's plugins are under **Settings → Vencord → Plugins**. If a plugin
   misbehaves, turn it off: a few may use browser features this older engine
   lacks.
5. **Push-to-talk** while Vesktop isn't the front window: set the key in
   Vesktop's settings. macOS then asks for **Accessibility** permission
   (System Preferences → Security & Privacy → Privacy → Accessibility).
   Discord's own push-to-talk works while the Vesktop window is focused.
6. **Microphone, camera, screen sharing:** macOS asks for permission the first
   time. Screen sharing shares video only (sharing sound is a Linux-only
   Vesktop feature).
7. **Updates:** Discord and Vencord update on their own. Vesktop itself
   doesn't: when a newer build is here, Vesktop's settings say it's
   outdated and the button opens this page. Download the DMG again and
   replace the app; your login and settings stay.

## Please know

* This is an **unofficial** build of the open-source Vesktop app, not made by
  Discord or the Vencord team. Please don't ask them for help with it; open an
  issue here instead.
* Client mods (like Vencord) and third-party clients (like Vesktop) are
  against Discord's Terms of Service. Nobody is known to have been banned for
  using Vencord, but it's at your own risk. Plugins that automate your account
  or change what's sent to Discord are riskier than cosmetic ones; Vencord's
  defaults plus what you need is the safe choice.
* It runs an old browser engine (Chromium 116, from 2023) that no longer gets
  security updates. Discord shows links, images and embeds from anyone, so
  **don't click links from strangers** in it, and open anything unusual in
  your normal browser instead.
* Discord can stop supporting this engine at any time. If that happens there's
  no fix here: Electron 26 is the newest version that runs on macOS 10.13.
* On **macOS 13 or newer**, use the official Vesktop from
  [vesktop.dev](https://vesktop.dev) (or the official Discord app).

## How it's built

GitHub Actions builds every new Vesktop release with Electron 26 (Chromium
116, Node 18), checks that every binary loads on macOS 10.13, launches it,
and publishes it here. Each week another run checks that the latest build
still opens Discord with today's Vencord. What's changed from upstream and why:
[NOTES.md](NOTES.md). License: GPL-3.0-or-later, like Vesktop; each release
includes its source.

Not affiliated with or endorsed by Discord Inc. or the Vencord/Vesktop
projects.
