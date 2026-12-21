# LetxCode database and services: implementation plan (part 1 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the LetxCode Supabase project. It holds the app list, versions, version checks, ratings, reviews and an owner-only admin. A probe function reads a new app's details from its link.

**Architecture:**
- Everything lives in Postgres functions behind row security. Every table has no public grants; the public reaches data only through `security definer` functions that check every argument.
- Version checks run inside the database with `pg_cron` + `pg_net`, so no server keys exist.
- One Deno Edge Function, `lx-probe`, safely reads an app's page, manifest and version file for the owner only. Its logic is a plain module, tested in Node.

**Tech stack:**
- Postgres 17 (Supabase) with pg_cron and pg_net; tested on local Postgres 16 with a Supabase stand-in.
- Supabase Edge Functions (Deno).
- Node 22 test runner.

**Spec:** `docs/superpowers/specs/2026-12-21-letxcode-engine-room-design.md` (sections 5.1, 5.2, 5.3 "Look it up", 5.6, 5.7)

Later plans:
- part 2: the Engine Room;
- part 3: launcher 2.0, for Windows and the web;
- part 4: the Android APK.

## Global constraints

- Live project: **LetxCode**, ref `vzxizzehiqqtnurjqzoj`, org FKA (ffgenschool), eu-west-1. Only the publishable key ever leaves the server.
- **Tables:** every table has row security on, no policies, and no grants to `anon` or `authenticated`.
- **Owners:** the owner is `auth.jwt()->>'email'` in `lx_owners`, with `email_confirmed_at` set on the user.
- **Limits:**
  - text cut to: tagline ≤ 90, description ≤ 600, review ≤ 600, name ≤ 40, check message ≤ 200;
  - notes: at most 3 releases × 6 items, each item ≤ 300 characters;
  - versions: dotted numbers only (`^\d+(\.\d+){0,3}$`).
- **Text cleaning:** strip control characters and the marks U+061C, U+200B–U+200F, U+2028–U+202E, U+2066–U+2069 and U+FEFF from every text that a user or an app supplies.
- **Ratings:** at most 20 an hour per IP hash, and 3 changes a day per device per app.
- **Reviews:** any text, new or edited, goes to `pending`; only `published` text is public.
- **URLs:** stored URLs are `https://` only.
- **Errors:** the public sees plain-word errors as `CODE: message`, with no SQL text.
- **Files:**
  - Migrations: `supabase/migrations/YYYYMMDDHHMMSS_letxcode_<n>.sql`, re-runnable (`create or replace`, `if not exists`).
  - SQL saved in Supabase's SQL editor carries a unique name and a description.

## Review focus

1. A review containing `<script>` or a 10 MB body comes back from `lx_reviews` escaped, or is refused. The function only returns data; the UI escapes, and length is capped server-side. Test in Task 3.
2. A version file that answers 200 with HTML, an empty body, `"version": "latest"` or 5,000 notes is logged as a failed check, and the current version is left alone. Test in Task 5.
3. A device that rates the same app again changes its row and does not add a second one. Hidden or deleted apps can't be rated. Test in Task 3.
4. `lx-probe` given `https://127.0.0.1`, `https://10.0.0.5`, a name that resolves to a private IP, a redirect to `http://`, or a 300 KB manifest is refused in plain words. Test in Task 6.
5. A non-owner signed-in user (a confirmed email not in `lx_owners`) is refused by every owner function. Test in Task 4.

---

### Task 1: Project scaffold, schema and the row-security proof

**Files:**
- Create: `supabase/schema.sql`
- Create: `supabase/tests/supabase_shim.sql` (copied from VoxPulse `supabase/tests/supabase_shim.sql`)
- Create: `supabase/tests/run.sh`
- Create: `supabase/tests/test.sql`
- Modify: `package.json`: add the script `"test:db": "bash supabase/tests/run.sh"`

**Interfaces:**
- **Produces these tables:**
  - `lx_apps(id text pk check id ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$', name, tagline, description, category check in ('school','business','tools'), colour check ~ '^#[0-9a-f]{6}$', icon_url, open_url, mirror_url, version_source check in ('file','github','none'), version_url, github_repo, listed bool default false, removed_at timestamptz, position int, created_at)`
  - `lx_versions(app_id fk cascade, version, built, notes jsonb, seen_at, pk(app_id, version))`
  - `lx_checks(id bigserial, app_id, at, ok bool, message)`
  - `lx_ratings(app_id, device_hash, stars smallint 1–5, review, name, status check in ('pending','published','hidden'), ip_hash, created_at, updated_at, unique(app_id, device_hash))`
  - `lx_rate_log(ip_hash, at)`
  - `lx_owners(email pk)`
  - `lx_activity(id, at, who, action, app_id, detail jsonb)`
  - `lx_pending(request_id bigint pk, app_id, kind, at)`, used by Task 5
- **Produces:** `lx_version()` returns text `'1.0.0'`.
- **Produces helpers:** `lx_clean(text, int) returns text` (cleaned and cut), `lx_is_version(text) returns bool`, `lx_https(text) returns bool`.

- [ ] **Step 1: Write `run.sh`.** Drop and create `lx_test`; apply the shim, then `schema.sql` twice; then `test.sql`. The flags are the same as in VoxPulse's `run.sh`.
- [ ] **Step 2: Write the failing tests in `test.sql`.**
  - For every `lx_` table: `has_table_privilege('anon', t, 'select')` is false, and the same for `authenticated`.
  - `relrowsecurity` is true.
  - `lx_clean(E'a\u202eb\u0007c', 10) = 'abc'`.
  - `lx_is_version('2.11.0')` is true; `lx_is_version('latest')` is false.
  - `lx_https('http://x.y')` is false.
- [ ] **Step 3: Run `npm run test:db`.** Expected: FAIL, the relation does not exist.
- [ ] **Step 4: Write `schema.sql`.** Tables, checks, `enable row level security`, `revoke all ... from anon, authenticated`, and the three helpers.
- [ ] **Step 5: Run `npm run test:db`.** Expected: "schema applied twice ✓" and all asserts pass.
- [ ] **Step 6: Commit:** `git add supabase package.json && git commit -m "LetxCode db: schema, row security, helpers"`

### Task 2: The public catalog

**Files:**
- Modify: `supabase/schema.sql`
- Test: `supabase/tests/test.sql`

**Interfaces:**
- **Produces:** `lx_catalog() returns jsonb`, granted to `anon` and `authenticated`. It returns:
  - `{apps:[...], checked_at}` for listed apps, ordered by `position, name`;
  - each app: `{id, name, tagline, description, category, colour, icon_url, open_url, mirror_url, version, built, notes, stars_avg (numeric 1 decimal), stars_n, breakdown:{5:n,...,1:n}, last_ok_at}`;
  - plus `removed:[ids]` for apps removed or hidden in the last 365 days, so launchers can label installed copies "No longer offered".

- [ ] **Step 1: Write the failing tests.**
  - Insert 2 listed apps and 1 unlisted app, 2 versions and 3 ratings.
  - As the `anon` role, `lx_catalog()->'apps'` has 2 entries.
  - The newest version is the one shown.
  - `stars_avg` = 4.3 for ratings 4, 4, 5.
  - The unlisted app's id appears in `removed`, and not in `apps`.
- [ ] **Step 2: Run the tests.** Expected: FAIL, the function does not exist.
- [ ] **Step 3: Implement `lx_catalog()`.** `security definer`, `set search_path = public`, one query with lateral subqueries.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: Rating and reviews

**Files:**
- Modify: `supabase/schema.sql`
- Test: `supabase/tests/test.sql`

**Interfaces:**
- **Produces:** `lx_rate(p_app text, p_device uuid, p_stars int, p_review text default '', p_name text default '') returns jsonb`, granted to `anon`.
  - Returns `{stars_avg, stars_n, review_status}`.
  - The device is stored as `encode(digest(p_device::text || 'lx', 'sha256'), 'hex')`.
  - The IP comes from `current_setting('request.headers', true)::json->>'x-forwarded-for'` (first entry), hashed the same way.
  - Errors: `BAD_STARS`, `NO_APP`, `TOO_MANY`, `TOO_LONG`.
- **Produces:** `lx_reviews(p_app text, p_page int default 0) returns jsonb`, granted to `anon`.
  - Returns 10 published reviews: `[{stars, review, name (or 'Someone'), at}]`.
  - Never returns the device or IP.

- [ ] **Step 1: Write the failing tests.**
  - Stars 0 or 6 → `BAD_STARS`.
  - Rating an unlisted or removed app → `NO_APP`.
  - A review of 601 characters → `TOO_LONG`.
  - A second rating from the same device updates the row: the count stays 1.
  - A review is `pending`, and `lx_reviews` returns nothing until it is set to `published`.
  - Editing a published review moves it back to `pending`.
  - The 21st rating within an hour from one IP → `TOO_MANY`.
  - The 4th change in a day from one device → `TOO_MANY`.
  - The text `<script>x</script>` is stored as typed, only cleaned of control marks; escaping is the UI's job (Review focus 1).
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement both functions, and prune `lx_rate_log` older than 1 day inside `lx_rate`.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: Owner functions

**Files:**
- Modify: `supabase/schema.sql`
- Test: `supabase/tests/test.sql`

**Interfaces:**
- **Produces:** `lx_is_owner() returns bool`. True when the JWT email is in `lx_owners` and the matching `auth.users` row has `email_confirmed_at`.
- **Produces these functions, granted to `authenticated`.** Each raises `NOT_OWNER` first, and each writes `lx_activity`:
  - `lx_admin_apps() returns jsonb`: every app, with its last 5 checks and the number of pending reviews.
  - `lx_save_app(p jsonb) returns jsonb`: insert or update. It validates the id pattern, `lx_https` on every URL, colour, category and version source, and that `version_url` is present when the source is `file`.
  - `lx_order_apps(p_ids text[]) returns void`.
  - `lx_set_listed(p_app text, p_listed bool) returns void`.
  - `lx_remove_app(p_app text) returns void`: sets `removed_at` and `listed = false`. Rows are kept, so launchers can see the app was removed.
  - `lx_reviews_admin(p_status text, p_page int) returns jsonb`.
  - `lx_moderate(p_ids bigint[], p_action text check in ('publish','hide','delete')) returns int`. At most 200 ids.
  - `lx_check_now(p_app text) returns void` (calls Task 5's `lx_check_one`).

- [ ] **Step 1: Write the failing tests.** Set `request.jwt.claims` to (a) no claims, (b) a confirmed email not in `lx_owners`, (c) an owner email with no `email_confirmed_at`, (d) a confirmed owner.
  - Every function above raises `NOT_OWNER` for (a), (b) and (c).
  - For (d): `lx_save_app` with `open_url` `http://x` → `BAD_URL`.
  - A good app saves, and `lx_activity` gains one row.
  - Moderating with 201 ids → `BAD_INPUT`.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement the functions.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 5: Version checks inside the database

**Files:**
- Modify: `supabase/schema.sql`
- Test: `supabase/tests/test.sql`

**Interfaces:**
- **Produces:** `lx_ingest(p_app text, p_status int, p_body text, p_kind text) returns bool`. This is pure parsing, and the only part tested locally.
  - Kind `file`: reads `version`, `built` and `notes[{version,items[]}]`.
  - Kind `github`: reads `tag_name` (a leading `v` is dropped), `published_at`, and the `body` lines that start with `- ` as one note.
  - It inserts into `lx_versions` when the version is new, always logs to `lx_checks`, and keeps the last 50 checks per app.
- **Produces:** `lx_check_one(p_app text) returns bigint`. Calls `net.http_get` with a 5,000 ms timeout and records the request id in `lx_pending(request_id, app_id, kind, at)`.
- **Produces:** `lx_check_all()`, plus `lx_collect()`, which reads `net._http_response` for the pending ids and calls `lx_ingest`.
- **Produces these cron jobs** (created only `if exists (select 1 from pg_extension where extname = 'pg_cron')`):
  - `lx-check` at `7 * * * *`;
  - `lx-collect` at `9 * * * *`.

- [ ] **Step 1: Write the failing tests for `lx_ingest`.**
  - The real TimeMaster `version.json` shape → true, and the version is stored.
  - The same version again → no new row, but the check is logged ok.
  - Status 404 → false, with the message "Couldn't reach the version file (404)".
  - An HTML body → false, "The version file isn't readable".
  - `{"version":"latest"}` → false.
  - 5,000 notes → stored notes are capped at 3 × 6.
  - The GitHub shape with `tag_name` `v1.4.0` → version `1.4.0`.
  - The 51st check prunes the oldest.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement `lx_ingest`, then the three network functions.** Guard the network functions so the schema still applies where `pg_net` is absent: create them only when the extension exists.
- [ ] **Step 4: Run `npm run test:db`.** Expected: PASS, with the schema still applying twice.
- [ ] **Step 5: Commit.**

### Task 6: `lx-probe`, reading a new app's details safely

**Files:**
- Create: `supabase/functions/lx-probe/probe-core.mjs` (logic, no Deno APIs)
- Create: `supabase/functions/lx-probe/index.ts` (Deno wrapper: checks the owner's JWT through `auth/v1/user` and the `lx_owners` lookup via `lx_is_owner` RPC with the caller's token, then calls the core)
- Test: `tests/probe.test.mjs`

**Interfaces:**
- **Produces:** `probe(url: string, deps: {fetch, resolve(host) => Promise<string[]>}) => Promise<{ name, tagline, colour, icon_url, open_url, version_source, version_url, github_repo, version, notes, found: string[] }>`. It throws `Error('BAD_URL: …')`, `Error('PRIVATE: …')` or `Error('TOO_BIG: …')`.
- **Rules:**
  - HTTPS only; at most 3 redirects, each re-checked as HTTPS and as public after DNS;
  - every resolved address must be public (no 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 100.64/10, ::1, fc00::/7, fe80::/10);
  - 5 s and 256 KB per fetch;
  - reads the `<link rel=manifest>`, `<meta name=theme-color>`, `<title>` and `<meta name=description>`, then `assets/version.json`, then `/version.json`.

- [ ] **Step 1: Write the failing tests** with a fake `fetch` and `resolve`.
  - `http://` → BAD_URL.
  - An address that resolves to `10.0.0.5` → PRIVATE.
  - A redirect to `http://` → BAD_URL.
  - A 300 KB manifest → TOO_BIG.
  - A good app with a manifest and `assets/version.json` → `version_source 'file'`, with the name, colour and largest square icon ≥ 192.
  - A good app with no version file → `version_source 'none'`, and `found` lacks `'version'`.
- [ ] **Step 2: Run `node --test tests/probe.test.mjs`.** Expected: FAIL.
- [ ] **Step 3: Implement `probe-core.mjs`, then `index.ts`.** CORS allows only the Engine Room origins listed in an env var. Answer 401 `NOT_OWNER` before any fetch.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 7: Put it live and prove it

**Files:**
- Create: `supabase/migrations/20261222090000_letxcode_1_0_0.sql` (a copy of `schema.sql`, plus `create extension if not exists pg_cron` and `pg_net`, plus the starting data: TimeMaster and VoxPulse from `ui/apps.json`, listed)
- Create: `docs/SUPABASE.md` (what exists, how it is checked, and Felix's steps)

- [ ] **Step 1: Apply the migration.** Use the Supabase connector's `apply_migration` with the name `letxcode_1_0_0`.
- [ ] **Step 2: Deploy `lx-probe`.** Use `deploy_edge_function`, with JWT verification on.
- [ ] **Step 3: Check it read-only with `execute_sql`.**
  - `lx_version()` = 1.0.0.
  - Every `lx_` table has `relrowsecurity`, and none is granted to `anon`.
  - The cron jobs `lx-check` and `lx-collect` exist.
  - `get_advisors` (security) shows no errors.
- [ ] **Step 4: Check from the browser pane, with the publishable key only.**
  - `rpc/lx_catalog` returns TimeMaster and VoxPulse.
  - `rpc/lx_save_app` → NOT_OWNER.
  - Reading `lx_ratings` directly → 401 or 403.
  - `auth/v1/settings` shows `disable_signup: true`. If it doesn't, Felix turns sign-ups off in Authentication → Sign In / Providers.
- [ ] **Step 5: Run `lx_check_now` for both apps.** After a minute, `lx_catalog` shows TimeMaster 2.11.0 and VoxPulse 1.21.1.
- [ ] **Step 6: Felix's steps, written in `docs/SUPABASE.md` and sent to him.**
  - Add himself in Authentication → Users → Add user (his email and his own password, auto-confirm).
  - Claude then inserts his email into `lx_owners` and confirms `lx_is_owner` is true for his sign-in.
- [ ] **Step 7: Keep-awake and weekly backup,** the same as TimeMaster (supabase-keep-alive skill), as GitHub workflows in this repo.
- [ ] **Step 8: Commit, then open the pull request with a release-check comment.**
