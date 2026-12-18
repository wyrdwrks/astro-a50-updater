# Astro A50 Updater

<div align="center">
  <img src="https://i.imgur.com/3b01aj6.png" alt="Astro A50 Updater" />
</div>

**Update and recover your Astro A50 firmware on Windows — even when the
ASTRO Command Center gets stuck at 75% and the headset radio reads `0`.**

Windows · Tauri 2 (Rust + Vite/TypeScript) ·
Code and downloads: <https://github.com/wyrdwrks/astro-a50-updater>

[![CI](https://img.shields.io/github/actions/workflow/status/wyrdwrks/astro-a50-updater/ci.yml?label=CI)](https://github.com/wyrdwrks/astro-a50-updater/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/wyrdwrks/astro-a50-updater?label=release)](https://github.com/wyrdwrks/astro-a50-updater/releases/latest)
[![License: Apache 2.0 + Commons Clause](https://img.shields.io/badge/license-Apache%202.0%20%2B%20Commons%20Clause-blue)](LICENSE)

Portuguese version: [README.md](README.md)

> [!WARNING]
> This is an independent project, **not affiliated with ASTRO or Logitech**.
> Flashing firmware always carries risk: an interruption midway through
> flashing can leave a component incomplete and the device unusable. Use at
> your own risk, read the confirmation screen carefully and flash only what
> is necessary.

## Download

The Windows installers are published on the GitHub
[releases page](https://github.com/wyrdwrks/astro-a50-updater/releases).
In each release, download one of these files:

- **`Astro A50 Updater_<version>_x64-setup.exe`** (NSIS) — the recommended
  one: installs only for your user, without asking for administrator rights.
- **`Astro A50 Updater_<version>_x64_en-US.msi`** — an alternative for those
  who prefer the Windows MSI installer.

The other release files (`.sig`, `latest.json`) belong to the
[automatic updates](#automatic-updates) — no need to download them.

> The installer is not code-signed, so Windows SmartScreen may balk on the
> first run: click **More info** and then **Run anyway**. That is different
> from the automatic update signature, which the app checks by itself.

Once installed, you don't need to come back here: the app checks by itself
whether a new version exists and, with your confirmation, downloads,
installs and restarts — see [Automatic updates](#automatic-updates).

## Why it exists

There is a known defect in the ASTRO Command Center (ACC) update path: when
flashing the headset radio, the update gets stuck at **75%** — always at the
same point, no matter how many times you try — and the radio keeps reading
`0` (e.g. headset `34843.0` with the base station at `35155.43`). The
headset works while docked, but the radio does not come back.

Astro A50 Updater was made for this case: it reads the device state, shows in
plain language what is working and what needs recovery, and flashes only the
components needed to fix it — without getting stuck where ACC gets stuck.

## Features

- **Real-time device status in plain language** — the app stays in sync with
  the device every second (battery, charging, connection and headset
  presence) on the Status and Update screens and in the sidebar, without
  resetting the package or components you selected. Base station and headset
  get a "Working", "Disconnected" (headset off and out of the base station,
  with no battery shown) or "Needs recovery" badge, plain-language versions
  and a sentence saying what to do next. Polling pauses while the window is
  hidden, during firmware flashing, during the app update and while the
  flashing confirmation is open. No unnecessary jargon.
- **Current firmware from the official feed** — the latest package is
  downloaded from `update.astrogaming.com` (`mimas_a50.xml` on Gen 4,
  `europa_a50.xml` on Gen 3) and validated before any flashing.
- **Recovery (installed ACC) (Gen 4)** — if the classic ASTRO Command
  Center is installed on this computer, the app reads its recovery
  package (base station `35155.43` / headset `34843.43`) straight from
  that installation and offers it as **Recovery (installed ACC)**. This
  project **does not distribute** Astro/Logitech firmware: without ACC
  installed, that package doesn't even appear. Without ACC, recovery
  looks up the current firmware on the official server; with neither ACC
  nor internet, the screen explains the options — connect to the
  internet, install the classic ACC, or choose a manual `.afw` file on
  the Update screen.
- **Manual `.afw` file** — choose your own package; the app reads it and
  shows its targets before flashing anything.
- **Installed/up-to-date package badge** — the update screen marks the
  package that is already on the device ("Your device is up to date with
  this one"), so you don't reflash needlessly.
- **Component by component** — base station main, base station radio,
  headset main and headset radio, each with `current → target` and an
  "(up to date)" badge when it is already at the package version. By
  default, only the ones that differ come checked.
- **No headset, base station only** — with the headset off and out of the
  base station, its components don't even appear for flashing (Update and
  Recovery): only the base station can be updated or recovered, and the app
  tells you what is missing from the headset. Turning the headset on or
  docking it brings the options back. On Gen 3 this lock does not apply,
  because the presence signal was not validated on that model.
- **Direct recovery** — if the radio reads `0`, the Recovery screen opens
  straight at the problem and flashes **only the radio(s)**, which is what
  fixes the classic defect, using the firmware from the ACC installed on
  this computer (Gen 4) or the current one from the official server.
- **Real confirmations** — flashing requires typing **WRITE** on a screen
  that lists the package, components and versions. On Gen 3 there is also an
  extra confirmation modal before that. There is no flashing by stray click.
- **Model × package lock** — a package for one model is never offered or
  flashed on the other, with validation in the interface and in the backend.
- **Safe stop** — the stop button interrupts at the next safe point in the
  protocol, instead of cutting in the middle of a transfer.
- **Log file** — each flashing run generates a complete log file, in
  addition to the live log on screen, for diagnosis in case of failure.
- **One screen, no scrolling** — interface in Portuguese and English,
  designed to fit entirely in the window: status, update, recovery and log
  in the sidebar.
- **Portuguese and English** — the interface language (Brazilian Portuguese
  or English) is detected from the system on launch and can be switched at
  any time with the language selector in the sidebar. The confirmation word
  follows the language: **WRITE** in English, **GRAVAR** in Portuguese.
- **Automatic app updates** — it checks by itself whether a new version
  exists and, with your confirmation, downloads, installs and restarts. See
  [Automatic updates](#automatic-updates).

## Supported models

| Model | Support |
| --- | --- |
| **Astro A50 Gen 4 (Mimas)** | ✅ Supported and **validated on real hardware** — radio recovery and full update tested on the device. |
| **Astro A50 Gen 3 (Europa)** | ⚠️ Enabled, but **not tested on real hardware**. It uses the protocol shared with Gen 4; the screen shows a permanent warning and asks for an extra confirmation before flashing. Flash at your own risk. |
| **Astro A50 Gen 5 / A50 X** | ❌ Not recognized by this app. For those models, use **Logitech G HUB**. |

## How to use

1. **Prepare the device.** Close the ASTRO Command Center (it competes for
   USB access; its recovery package stays on the computer and can be read
   with the program closed), keep the headset docked in the base station,
   turned on and charged, and the base station switch set to **PC**. Do not
   disconnect cables during flashing.
2. **Read the status.** The app reads the device on launch. The home screen
   says, in plain language, whether everything is working or something needs
   recovery. If the radio reads `0`, you are directed to Recovery.
3. **Choose the package** (Update screen):
   - **Current (online)** — the latest firmware from Astro's official
     server, downloaded and validated on the spot;
   - **Recovery (installed ACC)** (Gen 4 only, and it only appears if the
     classic ASTRO Command Center is installed on this computer) — the
     recovery firmware read from the ACC installation;
   - **Your own `.afw` file** — a package you already have on your computer.
4. **Check the components.** Each component shows `current → target`; the
   ones already at the package version appear as "(up to date)" and
   unchecked. For the classic defect, flash only the headset radio.
5. **Confirm.** The confirmation screen lists exactly what will be flashed.
   Type **WRITE** to enable the button. On Gen 3, an extra modal appears
   before that, stressing that support was not tested on hardware.
6. **Follow along.** Progress per component and a live log on screen. If you
   need to interrupt, use **Stop safely** — never close the app or take the
   headset off the base station midway through.
7. **Check the result.** When it finishes, the app re-reads the device and
   shows the final versions. If the headset does not respond after a
   failure, do a **hard reset**: take the headset off the base station, hold
   **Game + Dolby for 30 seconds**, dock it again and read the status once
   more.

## Automatic updates

Astro A50 Updater keeps itself up to date:

- On launch, and then once an hour while it stays open, it silently checks
  whether a newer version is published in the
  [GitHub releases](https://github.com/wyrdwrks/astro-a50-updater/releases).
  With no internet or no new version, nothing appears — the check never gets
  in the way of using the app.
- If there is a new version, a dialog shows which one it is, with the
  release notes, and you choose **Update now** or **Later**. The dialog
  never appears during a firmware write: it waits until the write finishes.
  Choosing **Later** silences the dialog for that version until the next
  time you open the app (the amber dot on **About** keeps flagging the
  pending update).
- The **About** screen also has a button to check manually and a link to the
  project repository: <https://github.com/wyrdwrks/astro-a50-updater>.
- The app only downloads and installs after your confirmation, with progress
  on screen. When it finishes, it restarts already on the new version.
- Every update installer is **signed** and the app verifies that signature
  before installing: an update that does not come from the project's
  official key is refused.

This updates **the app**, not the headset firmware — the firmware is still
flashed only when you confirm on the update screen, as described in
[How to use](#how-to-use). If you prefer, you can also download the installer
manually from the releases page and install it over the top.

## Build from source

The app is for **Windows** (that is where the A50 and WebView2 are). The
prerequisites are the [Tauri 2 prerequisites for Windows](https://v2.tauri.app/start/prerequisites/):

| Prerequisite | Where to download | Notes |
| --- | --- | --- |
| Node.js LTS + npm | <https://nodejs.org/en/download> | Close and reopen the terminal after installing |
| Rust via rustup (MSVC toolchain) | <https://rustup.rs/> | Accept the default; the toolchain must be MSVC |
| Microsoft C++ Build Tools | <https://visualstudio.microsoft.com/visual-cpp-build-tools/> | In the installer, check **"Desktop development with C++"** |
| Microsoft Edge WebView2 Runtime | <https://developer.microsoft.com/en-us/microsoft-edge/webview2/> | "Evergreen Bootstrapper"; on Windows 11 it is usually already installed |

With the prerequisites installed, in the project folder:

```powershell
npm install
npm run dev     # development: opens the app with hot reload
npm run build   # generates the NSIS and MSI installers
```

The installers end up in `src-tauri\target\release\bundle\`
(`nsis\*.exe` and `msi\*.msi`). The first Rust build can take several
minutes. To generate the MSI, the optional **VBSCRIPT** Windows feature must
be enabled (Settings → Apps → Optional features → More Windows features); it
is enabled by default in most installations.

> Since the app is not code-signed, Windows SmartScreen may balk at the
> generated installer — see [Download](#download).

Since the installers are also the automatic update artifacts
(`bundle.createUpdaterArtifacts`), `npm run build` requires the updater
signing private key in the environment (`TAURI_SIGNING_PRIVATE_KEY` and, if
the key has a password, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) — that is how
the release workflow builds. Those who don't have the official key use
`npm run dev` to develop; the full release process, including where the key
is kept, is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Contributing

Contributions are welcome — read [CONTRIBUTING.md](CONTRIBUTING.md) before
opening an issue or a pull request. In particular: **never test firmware
flashing without a real device and without explicit approval from the device
owner**.

## License

This project is distributed under the **Commons Clause v1.0** combined with
the **Apache License, Version 2.0** — see the [LICENSE](LICENSE) file for the
full text. In short: you may use, study, modify and redistribute the code,
but you **may not sell** the software or offer a product or service whose
value derives from it.

## Legal notice

Astro A50 Updater is an independent project by **WyrdWrks**, with no
affiliation, endorsement or support from ASTRO Gaming or Logitech. "ASTRO",
"A50" and other marks mentioned belong to their respective owners and are
used only to identify the compatible devices. The firmware flashed comes
from Astro's official server, from the ASTRO Command Center installed on
this computer (Gen 4 recovery), or from `.afw` files provided by you. This
project **does not distribute** Astro/Logitech firmware.

The software is provided "as is", without warranties of any kind, as per the
license. Flashing firmware carries a real risk of rendering the device
unusable if something is interrupted midway through the process — the
decision and the consequences belong to whoever confirms the flashing.
