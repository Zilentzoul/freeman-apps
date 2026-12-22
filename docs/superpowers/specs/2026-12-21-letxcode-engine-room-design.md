# LetxCode Engine Room, phone launcher and ratings — design

Status: draft for Felix's approval · 21 December 2026 · launcher 1.4.0 → 2.0.0

## 1. Why

Felix builds web apps for schools and clients under LetxCode: TimeMaster and VoxPulse today, with more on the way, some built from other Claude accounts. Today the launcher's app list is a JSON file in the portfolio site's repo (`ffasante.netlify.app/apps.json`). Adding an app means editing that file, so the launcher can't keep up with new products, and only Windows has a launcher.

What he wants:

- **One place, the LetxCode Engine Room, to bring a newly deployed app on board** by pasting its link. It must be simple, not technical, and leave no doubt about what happens.
- **Updates that arrive by themselves.** When an app ships a new version, the launcher shows it with what changed, with no step from Felix.
- **A launcher on every phone and computer**, not only Windows.
- **Star ratings with an optional written review**, so people can judge each app.

What success looks like:

- Felix adds a new app in under a minute, from his phone or laptop.
- A school sees the app, its version and what's new, and its rating, on any device.
- Nothing in it looks generated or careless.

## 2. Goals, non-goals, anti-goals

**Goals**

- An Engine Room for the owner (Felix alone) to add, edit, order, hide and remove apps, and to moderate reviews.
- Adding an app means **paste a link, check what was found, save**. The Engine Room reads the app's own manifest and version file to fill the form.
- A version check every hour on every listed app. The launcher shows "New version x → y" and the notes without anyone acting.
- One launcher interface that runs:
  - in the Windows app (today's Tauri app);
  - as an installable web app on iPhone, Android, Mac, Linux and ChromeOS;
  - as an Android APK built from the same code.
- Star ratings (1–5) with an optional review of up to 600 characters and an optional display name:
  - one rating per device per app, which can be changed later;
  - reviews are published only after Felix approves them;
  - stars count at once.
- All the security points of the pre-launch check, proven.

**Non-goals (not in this phase)**

- Replies to reviews from LetxCode. They can be added later.
- An App Store or Google Play listing. That needs paid accounts; Felix has no Apple account.
- Accounts for app users. Rating stays anonymous by device.
- Moving TimeMaster or VoxPulse themselves. They stay where they are and are only listed.

**Anti-goals (a failure even if it works)**

- A screen that reads like a developer console: JSON, field names, "manifest", "endpoint" in the interface.
- Any secret key in the browser, the launcher, a chat or a repository.
- A rating section that can be flooded, or that publishes abuse before Felix sees it.
- The look of a generated template: gradient washes, emoji, identical cards with the same shadow, a lone accented word in headings.

## 3. Constraints

- **Free tiers only:**
  - Supabase free plan: 2 active projects per account. The ffgenschool account has one, TimeMaster.
  - Netlify and Cloudflare Pages on free plans.
  - GitHub Actions on a public repo.
- **No Apple Developer account.** iPhones get the web app added to the Home Screen.
- **Android APK signing key:** made once by Felix on his own PC, kept as a GitHub secret. Claude never sees or handles it.
- **Netlify's free plan injects a frame.** Every page on a Netlify site gets an invisible "Powered by Netlify" frame. The site CSS must make it ignore taps (`pointer-events: none`), as TimeMaster 2.11.0 does.
- **Felix's standing rules:** passwords and keys are typed only by him; every release goes through a branch, a pull request with a release check, a separate security review, merge, tag and live checks; local folder records are updated after each release.

## 4. Approaches considered

**A. Picked.** A small Supabase database, "LetxCode", plus an Engine Room website.

- The app list, versions, ratings and reviews live in the database.
- The launcher everywhere and the LetxCode site read one public, read-only view.
- Versions are checked inside the database every hour (`pg_cron` + `pg_net`), so no server keys are needed.
- Trade-off: one more free project to keep awake and back up.

**B. Rejected.** The list as a JSON file in a repo, edited by the Engine Room. The browser would need a GitHub key, and ratings still need a database.

**C. Rejected.** Netlify Functions with Netlify Blobs. It ties everything to Netlify (no Cloudflare copy) and means building rate limits and sign-in by hand.

## 5. The design

### 5.1 Where things live

| Part | Where |
|---|---|
| Database | New Supabase project "LetxCode" on the ffgenschool account (eu-west-1). Needs Felix's yes before it is created. |
| Launcher interface (shared) | `ui/` in `Zilentzoul/freeman-apps`, as today |
| Web launcher (phones, Mac, Linux) | `ui/` published as an installable web app on Netlify and Cloudflare Pages: `letxcode-apps.netlify.app` and `letxcode-apps.pages.dev`. Felix creates the two sites in his dashboards; Claude walks him through it. |
| Engine Room | `engine/` in the same repo, published at `/engine/` on both sites |
| Windows app | Tauri, `src-tauri/`, released by GitHub Actions as today |
| Android APK | Tauri 2 Android build of the same `ui/`, made by GitHub Actions and attached to each release |
| Old list (`apps.json`) | Kept as the offline fallback. The launcher reads the database first, then the saved copy, then the built-in list. |

### 5.2 Database (all tables have row security on and no public grants)

- `lx_apps`:
  - id (slug), name, tagline (≤ 90 characters), description (≤ 600), category, colour, icon_url, open_url, mirror_url;
  - version_source: `file`, `github` or `none`; version_url or github_repo;
  - listed (bool), position, created_at.
- `lx_versions`:
  - app_id, version, built, notes (jsonb, up to 3 releases × 6 items, plain text), seen_at;
  - the newest row is the current version.
- `lx_checks`: app_id, at, ok, message (plain words, such as "Couldn't reach the version file (404)"). The last 50 are kept per app.
- `lx_ratings`:
  - app_id, device (random UUID from the launcher, stored hashed), stars 1–5;
  - review (≤ 600), name (≤ 40), status `pending | published | hidden`;
  - ip_hash, created_at, updated_at;
  - unique (app_id, device).
- `lx_owners`: email, the allow-list for the Engine Room.
- `lx_activity`: who, what, app, detail, at.

Public functions, callable with the publishable key:

- `lx_catalog()`: listed apps with the current version and notes, average stars, rating count, the 5→1 breakdown, and the time of the last successful check.
- `lx_reviews(app, page)`: published reviews only, newest first. Name, stars, text and date; never the device or IP.
- `lx_rate(app, device, stars, review, name)` (security definer):
  - validates every field and strips control and direction marks;
  - allows 20 ratings an hour per IP hash and 3 changes a day per device;
  - saves the stars at once;
  - a review with text goes to `pending`;
  - editing a published review sends it back to `pending`.

Owner functions:

- They check `auth.jwt()` email against `lx_owners`, with the email confirmed.
- They cover saving, ordering, hiding and deleting apps; moderating reviews (publish, hide, delete); and a "check now" for one app.
- Sign-ups are turned off in Supabase Auth. Felix creates his own user in the dashboard and types his own password.

Version checks run inside the database:

- `pg_cron` runs every hour. It sends `pg_net.http_get` to each listed app's version source:
  - version file: the URL;
  - GitHub: `api.github.com/repos/{repo}/releases/latest`.
- A second job, a minute later, reads the answers and checks them:
  - HTTPS only; under 64 KB; JSON with a dotted numeric version;
  - notes are plain text, cut to size.
- It then adds a version row when the version is newer, and logs each check.

Keep-awake and weekly backup work as for TimeMaster (supabase-keep-alive skill).

### 5.3 Adding an app (the Engine Room, as Felix sees it)

```
Add an app
  The app's link   [ https://newapp.netlify.app        ]  [Look it up]

  Found: NewApp · "Track fees for every pupil" · its colour · its icon
  Updates: found its version file, at 1.3.0 ✓
           (or: "No version file found. Updates won't show until the
            app has one. Here's what to ask the Claude that built it:" [Copy])

  Name [NewApp]  Short line [Track fees…]  Category [School ▾]
  Second address (optional) [https://newapp.pages.dev]
  [x] Show it in the launcher now
                                              [Cancel] [Add NewApp]
```

How "Look it up" works:

- It calls a small Edge Function, `lx-probe`. It runs only for the signed-in owner and is deployed through the Supabase connector.
- It fetches the page, its web manifest and `assets/version.json`, or a GitHub repo if one is given. Rules:
  - HTTPS only;
  - no private or local addresses, checked after DNS;
  - at most 3 redirects, all HTTPS;
  - 5 seconds and 256 KB per file.
- It returns only plain fields.

**Apps from other Claude accounts need no code from Felix.** If an app lacks a version file, the Engine Room shows a one-paragraph instruction to give that Claude:

> Publish `assets/version.json` with `version`, `built` and `notes`, like TimeMaster's.

The Engine Room's other screens:

- **Apps:**
  - each app shows its card, last check ("Checked 12 min ago · 2.11.0"), rating and pending reviews;
  - drag or up/down arrows to set the order;
  - Hide or Remove, with a confirmation that names the app.
- **Reviews:** Pending / Published / Hidden, each with the stars, text, name and date. Publish, Hide and Delete name the review's first words.
- **System check:** database reachable, version checks running, last backup, the keep-awake heartbeat, and security on every table.
- **Activity:** who changed what.

### 5.4 The launcher (all platforms, one interface)

It keeps 1.4.0's dark card grid, which Felix chose. On top of that:

- **The rating on each card:** stars with the average to one decimal and the count, such as "4.6 · 23 ratings". With no ratings yet, it says "No ratings yet".
- **An app page** (from the card or "…"):
  - the icon, name and short line, then Open or Install;
  - what's new (from the version notes) and the rating breakdown (5→1 bars);
  - published reviews, 10 at a time;
  - **Rate this app**: tap the stars, add a review if you want, then Send. After sending:
    - "Thanks. Your stars count now; your review appears once LetxCode has read it."
    - a "Change your rating" link.
- **The web app (phones and other computers):**
  - The Windows-only actions (Install with Start menu, Uninstall) become **Open**, plus **Add to Home Screen** with short steps for the device it detects:
    - iPhone: Safari → Share → Add to Home Screen;
    - Android: Chrome menu → Install app.
  - There's no "Installed" chip on phones, because a web page can't see other installed web apps.
- **Updates of the launcher itself:**
  - Windows: as today (latest.json).
  - Web: its own offline copy, with "A new version is ready".
  - Android: compares with latest.json and offers the new APK, which Android installs over the old one.
- **Offline:** the last list is kept on the device, with a line saying when it was checked.

### 5.5 Look and feel

- It carries 1.4.0's identity:
  - dark surface; the app's own colour as a thin strip;
  - Fraunces for names and headings, Plus Jakarta Sans for the rest;
  - SVG line icons only.
- **Stars:**
  - one SVG star shape in 5 sizes, filled in the brand amber, partial fill for the average;
  - tapping a star sets the rating; arrow keys work too;
  - labels for screen readers ("4 of 5 stars").
- **Breakdown:** thin bars with counts, with no percentages in the labels.
- **The Engine Room** uses the same parts, lighter (calm-tool-ui):
  - one primary action per screen;
  - words a person would use;
  - confirmations that name the app.
- It goes through the ui-copy-audit and phone-first-ui-checks before release, and a design pass (frontend-design) so it doesn't look generated.

### 5.6 Security

- Only the publishable key ships in the launcher and the web app. Server code is reached only through public functions with strict checks.
- Row security on every table, with a test both ways per table. `lx_reviews` never returns the device, IP or pending text.
- Content Security Policy:
  - `script-src 'self'`; `connect-src` only the LetxCode Supabase URL;
  - `frame-ancestors 'none'` on the web and Engine Room sites;
  - the Tauri CSP is widened only to that URL.
- All text from apps (manifest, notes) and from users (reviews, names) is escaped. Nothing from an app is ever put in as HTML.
- `lx-probe` blocks private addresses, limits size and time, and runs for the owner only.
- Rate limits on ratings, and moderation before any review text is public.
- The pre-launch 12-point check is run, a separate security reviewer reads the full diff, and keys are checked against git history.

### 5.7 Testing

- Database tests on local Postgres 16 with the Supabase shim, as VoxPulse does:
  - row security on every table, both ways;
  - every owner function refused to the public and to a non-owner;
  - rate limits; the review workflow; version parsing with bad input (non-numeric version, huge notes, control characters).
- `lx-probe` tests: private IP, redirect to HTTP, a huge file, a missing manifest.
- Browser tests (Playwright) of the launcher and Engine Room at 320–1280 px:
  - adding an app end to end against local pretend apps;
  - rating and reviewing; moderation;
  - nothing past the edge; the Netlify frame takes no taps.
- Windows: cargo tests, plus the launch test in Actions. Android: a build in Actions; the APK is installed and opened on an emulator to check that it starts.
- Every fix ships with a test that fails on the release before it.

### 5.8 Order of work and releases

1. Database, owner sign-in, `lx-probe`, tests. (Felix: yes to the project; he creates his own user.)
2. Engine Room: add, edit and order apps; check now; System check. TimeMaster and VoxPulse brought over from `apps.json`.
3. Launcher 2.0.0: reads the database, ratings and reviews, the app page, the web build with Add to Home Screen. (Felix creates the two sites.)
4. Android APK in Actions. (Felix makes the signing key once, guided.)
5. Pre-launch check, separate security review, release; local folder records in the 🔥LetxCode Apps folder.

## 6. What Felix decided

- **Ratings:** "be the architect". Anyone with the launcher can rate; one rating per device; reviews published after his approval.
- **iPhone:** no Apple Developer account, so iPhones use the Home Screen web app.
- **Approach A:** stated as Claude's pick, which Felix delegated ("be the architect").

## 7. Settled after the builder check (Claude's calls, as the architect)

- **Android: what Open does.** The APK is a light wrapper of the same launcher interface. **Open** shows each app in a Chrome Custom Tab, so sign-ins are kept by Chrome and the app can still be installed from Chrome's menu. It does not open in its own window inside the APK: that would need sign-in storage per app that Android's Tauri does not have, for little gain.
  - Because a Custom Tab is still Chrome, the APK says "Add to Home Screen from Chrome's menu" only inside the opened app.
  - **The APK's own update:** it shows "A new version of LetxCode Apps is ready" and opens the release page in the browser to download it. It asks for no permission to install apps, so a hijacked catalog could never make it install anything.
- **The LetxCode website and `apps.json`.** `ffasante.netlify.app/apps.json` is frozen as it is, with TimeMaster and VoxPulse. Launchers 1.x keep reading it until they update themselves to 2.0.0 (they already offer their own updates), so they never break. Moving the LetxCode website's own app list onto the database is a later phase, in its own repo.
- **Windows icons for added apps.** The Engine Room stores the app's largest square PNG icon from its manifest (192 px or more). The Windows launcher turns that PNG into the `.ico` the Start menu needs, in Rust, when installing. A built-in `.ico` stays for TimeMaster and VoxPulse; an app with no usable icon gets its first letter on its colour.
- **Hidden or removed apps on people's devices.** Nothing is removed from anyone's computer silently.
  - Where the app is installed, its card stays with "No longer offered by LetxCode" and an Uninstall button. Its shortcut keeps opening the site while the site exists.
  - Where it is not installed, it simply disappears.
  - Hide and Remove in the Engine Room say exactly this in their confirmation.

## 8. Left to the builder

- Names of tables and functions; the exact rate limits within the bounds above.
- The category list. It starts as School, Business, Tools.
- The order of the screens inside the Engine Room's menu.
- Whether the Android build uses Tauri's own Android target or a lighter wrapper of the web app. Pick whichever builds reliably in Actions; both use the same `ui/`.
