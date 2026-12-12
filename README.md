# Freeman Apps

One Windows app to install, open, update and remove every app by **Felix Freeman Asante**: TimeMaster (school timetables) and VoxPulse (school elections) today, and each new one as it is finished.

**Download:** [FreemanApps-setup-x64.exe](https://github.com/Zilentzoul/freeman-apps/releases/latest/download/FreemanApps-setup-x64.exe) · Windows 10 or 11, 64-bit · [ffasante.netlify.app/download](https://ffasante.netlify.app/download/)

## What it does

| You want to | In Freeman Apps |
|---|---|
| Install an app | **Install TimeMaster** (or VoxPulse). It gets a Start menu entry under *Freeman Apps*, and a desktop icon if the box at the bottom is ticked. |
| Use it | **Open TimeMaster**, or the Start menu entry. Each app opens in its own window and keeps its own sign-in, apart from the other apps. |
| Get updates | Nothing to do: every app loads its newest version each time it opens. Freeman Apps itself shows a bar when a newer version is ready; **Install the update** downloads it, checks its SHA-256 fingerprint and installs it. |
| Remove one app | **Uninstall** on its card. Its shortcuts and its sign-in on this computer go; the school's data stays safe online. |
| Remove everything | **Uninstall all apps**, or uninstall Freeman Apps from Windows Settings, which also removes every app's shortcuts and data. |

New apps appear by themselves: the list comes from [`apps.json`](https://ffasante.netlify.app/apps.json) on Felix's website (with the Cloudflare copy and the last saved list as fall-backs), so adding an app to the website adds it here without a new release.

## How it is built

- [Tauri 2](https://tauri.app): a small Rust program using the WebView2 already in Windows, so the installer stays a few megabytes.
- `src-tauri/src/lib.rs`: the list of apps, install and uninstall (Start menu and desktop `.lnk` shortcuts that run `Freeman Apps.exe --app <id>`), the app windows (each with its own data folder), and the update check.
- `ui/`: the window you see. Plain HTML, CSS and JavaScript, no outside requests.
- `src-tauri/windows/hooks.nsh`: when Freeman Apps is uninstalled, it first runs `--cleanup` so nothing is left behind.

## Releasing a new version

1. Change the code. Run `cargo test --manifest-path src-tauri/Cargo.toml` and `node scripts/check-ui.mjs`.
2. Set the same version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`, and add a `## [x.y.z]` entry to `CHANGELOG.md` (it becomes the update note people see).
3. Merge to `main`. The **Build and release** workflow tests it, builds the installer on Windows, and publishes release `vx.y.z` with `FreemanApps-setup-x64.exe`, `latest.json` and `SHA256SUMS.txt`. Copies already installed offer the update the next time they start.

## Adding an app

Add it to `apps` in `content/site.json` in the [portfolio repository](https://github.com/Zilentzoul/felix-portfolio) and let the website rebuild. Copy the new `apps.json` into `ui/apps.json` here at the next release, so a computer with no connection still knows it.

## Note on Windows SmartScreen

The installer is not code-signed (a certificate costs money every year), so Windows may say *Windows protected your PC* the first time. Choose **More info**, then **Run anyway**. The publisher shows as *Unknown publisher* for that reason; to be sure the file is genuine, compare its SHA-256 (in PowerShell: `Get-FileHash .\FreemanApps-setup-x64.exe`) with the one on its release page.
