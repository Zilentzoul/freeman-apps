# LetxCode Apps

One Windows app to install, open, update and remove every app built by **LetxCode**: TimeMaster (school timetables) and VoxPulse (school elections) today, and each new one as it is finished. It was called Freeman Apps before 1.1.0 and LextCode Apps in 1.1.0.

**Download:** [LetxCodeApps-setup-x64.exe](https://github.com/Zilentzoul/freeman-apps/releases/latest/download/LetxCodeApps-setup-x64.exe) · Windows 10 or 11, 64-bit · [ffasante.netlify.app/download](https://ffasante.netlify.app/download/) · [letxcode.netlify.app](https://letxcode.netlify.app)

| You want to | In LetxCode Apps |
|---|---|
| Install an app | **Install TimeMaster** (or VoxPulse). It gets a Start menu entry under *LetxCode Apps*, and a desktop icon if the box at the bottom is ticked. |
| Open an app | From the Start menu, the desktop icon, or **Open** here. Each app has its own window and its own saved sign-ins. |
| Get updates | Nothing to do: every app loads its newest version each time it opens. LetxCode Apps itself shows a bar when a newer version is ready; **Install the update** downloads it, checks its SHA-256 fingerprint and installs it. |
| Remove an app | **Uninstall** next to it: its shortcuts and saved data go. |
| Remove everything | **Uninstall all apps**, or uninstall LetxCode Apps from Windows Settings, which also removes every app's shortcuts and data. |

## Moving from an older name

The first time 1.2.0 starts on a computer that had Freeman Apps or LextCode Apps, it makes every app's Start menu entry and desktop icon again under *LetxCode Apps* and quietly removes the old program and its shortcuts. Installed apps and sign-ins stay: the identifier (`app.freeman.apps`) never changed, so the saved data is the same folder.

## How it is built

- `ui/`: the window (plain HTML, CSS and JavaScript) and `apps.json`, the built-in list of apps.
- `src-tauri/src/lib.rs`: the list of apps, install and uninstall (Start menu and desktop `.lnk` shortcuts that run `LetxCode Apps.exe --app <id>`), the app windows (each with its own data folder), the move from the old names, and the update check.
- `src-tauri/windows/hooks.nsh`: when LetxCode Apps is uninstalled, it first runs `--cleanup` so nothing is left behind.

## Releasing

1. Write the `CHANGELOG.md` entry.
2. Set the same version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`; `cargo test` in `src-tauri`.
3. Open a pull request: the **Launch test** builds it on Windows and opens, reopens and closes an app (`scripts/launch-test.ps1`).
4. Merge to `main`. The **Build and release** workflow tests it, builds the installer on Windows, and publishes release `vx.y.z` with `LetxCodeApps-setup-x64.exe` (plus copies under the old names `LextCodeApps-setup-x64.exe` and `FreemanApps-setup-x64.exe`, so old links keep working), `latest.json` and `SHA256SUMS.txt`. Copies already installed offer the update the next time they start.
