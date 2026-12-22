# LetxCode database (Supabase)

The app list, versions, ratings and reviews, and the Engine Room's owner actions all live in one Supabase project.

| | |
|---|---|
| Project | **LetxCode**, ref `vzxizzehiqqtnurjqzoj`, organisation FKA (ffgenschool account), West EU (Ireland), free plan |
| Address | https://vzxizzehiqqtnurjqzoj.supabase.co |
| Public key | `sb_publishable_SCdMt23EPCTyw6e_gjQIVQ_VWuiPhIP`: the only key a launcher or web page ever carries |
| Version | `lx_version()` = 1.0.1 (1.0.1: fixes from the final review) |
| Files | `supabase/schema.sql` (the source), `supabase/migrations/` (what was applied live), `supabase/functions/lx-probe/` |

## What is in it

- **Tables** (row security on, no policies, and no rights for the public or signed-in users):
  - `lx_apps`, `lx_versions`, `lx_checks` and `lx_pending`: the apps, their versions, and the version checks;
  - `lx_ratings` and `lx_rate_log`: ratings, with devices and addresses stored only as keyed fingerprints (`lx_secret` holds the key and nobody outside can read it);
  - `lx_owners` and `lx_activity`: who may use the Engine Room, and what was changed.
- **For everyone**, with the public key:
  - `lx_catalog()`: listed apps, with version, notes, stars, the 5→1 breakdown and the last good check, plus apps removed in the last year;
  - `lx_reviews(app, page)`: published reviews only;
  - `lx_rate(app, device, stars, review, name)`: the stars count at once, and a review waits for LetxCode;
  - `lx_version()` and `lx_is_owner()`.
- **For the owner only** (signed in, email on `lx_owners` and confirmed): `lx_admin_apps`, `lx_save_app`, `lx_order_apps`, `lx_set_listed`, `lx_remove_app`, `lx_reviews_admin`, `lx_moderate` and `lx_check_now`. Every change is written to Activity.
- **Version checks** run inside the database:
  - `lx-check` runs at 7 minutes past every hour and asks each listed app's version file (or its GitHub release) for its version;
  - `lx-collect` runs every minute and reads the answers;
  - `lx-tidy` runs daily and clears old schedule history.
- **`lx-probe`** is an Edge Function, the Engine Room's "Look it up". It works only for the owner. It is https only, never reaches a private address, follows at most 3 redirects, and reads 5 seconds and 256 KB per file.

## How it is checked

- `npm run test:db`: about 120 checks on a local Postgres with a Supabase stand-in. The schema is applied twice.
- `npm run test:probe`: the lookup's safety rules, with a fake network.
- **Live, 22 December 2026:**
  - 8 tables, 0 without row security, 0 rights for the public;
  - the public can call only `lx_catalog`, `lx_rate`, `lx_reviews`, `lx_version` and `lx_is_owner`;
  - with the public key: tables answer 401; owner and internal functions answer 401 (permission denied); `lx-probe` answers `NOT_OWNER`; 9 stars answers `BAD_STARS`;
  - the first version check found TimeMaster 2.11.1 and VoxPulse 1.21.3.
- **Supabase's security advisor:**
  - the "RLS with no policy" notes (8) are intended;
  - the "public or signed-in can call a security definer function" warnings are intended: those functions are the API, and each one checks its own input or the owner.

## Felix's steps

Steps 1 to 3 were done on 22 December 2026: sign-ups are off, the owner is **ffgenschool@gmail.com**, and a live check showed that this sign-in is the owner while a token that only names the email is not.


1. **Turn off sign-ups:** Supabase → LetxCode → Authentication → Sign In / Providers → turn off **Allow new users to sign up** → Save. Nobody can then make an account but you. A stranger's account could do nothing anyway, since only emails on the owners list are owners.
2. **Add yourself:** Authentication → Users → **Add user** → **Create new user**. Type your email and a password of your own, tick **Auto Confirm User**, then press **Create user**.
3. **Tell Claude the email.** Claude adds it to `lx_owners` and checks that your sign-in is an owner.
4. **Optional, the weekly encrypted copy:** in GitHub → freeman-apps → Settings → Secrets and variables → Actions, add:
   - `LX_DB_URL`: Supabase → Connect → Session pooler string, with your database password;
   - `LX_BACKUP_KEY`: a long passphrase that you keep in a password manager.

## Keeping it awake and backed up

- `.github/workflows/supabase-keep-awake.yml` reads the app list every other day, so the free project is not paused.
- `.github/workflows/supabase-backup.yml` makes a weekly copy, encrypted because this repository is public, and keeps it for 90 days. It does nothing until the two secrets above are set.

## The Engine Room (part 2, 22 December 2026)

`engine/` is published at `/engine/` on the LetxCode Apps sites (`node scripts/build-web.mjs` builds `dist/`, with the security headers in `dist/_headers`). Sign in with the owner's email and password.

- **Apps:** every app with its version, its last check, its stars and its waiting reviews. From here you can change the order, Hide, Remove (each confirmation names the app and says installed copies stay), Edit, and Check now.
- **Add an app:** paste its link and press **Look it up** (`lx-probe`); check the details, then add it. If the app has no version file, the Engine Room shows the request to give the Claude that built it.
- **Reviews:** Waiting, Published and Hidden. Publish, Hide and Delete each name the review's first words.
- **System check:** the database, security on every table, the version checks and when they last ran, apps that did not answer, keep-awake and the weekly copy (from GitHub), and the owners.
- **Activity:** every change, newest first.

Database 1.0.2 added `lx_activity_list` and `lx_system`, both owner-only. Test: `node scripts/build-web.mjs && node tests/engine-room.mjs` (123 checks against a fake database, at 320–1920 px).

Database 1.0.3 added search and filters: `lx_reviews_admin` takes an app, a number of stars and words; `lx_activity_list` takes words and a kind (apps, reviews, checks). Words are taken as plain text (`lx_like`). The System check's **Weekly copy** looks for the encrypted copy itself, not the job, because the job also succeeds when its two secrets are missing.
