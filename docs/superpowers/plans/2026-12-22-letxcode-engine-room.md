# LetxCode Engine Room Implementation Plan (part 2 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner's Engine Room at `/engine/`: sign in, see every app with its last check and rating, add an app by pasting its link, edit, order, hide, remove, check now, moderate reviews, System check and Activity.

**Architecture:** A static page (`engine/`), no build framework, calling the LetxCode database through the vendored supabase-js with the publishable key and the owner's own sign-in. "Look it up" calls the `lx-probe` Edge Function with the owner's token. `scripts/build-web.mjs` assembles `dist/` (the web launcher from `ui/` at the root, the Engine Room at `/engine/`) with security headers for Netlify and Cloudflare Pages.

**Tech Stack:** HTML, CSS, plain JavaScript modules; supabase-js 2.119.2 (vendored, as VoxPulse); Playwright for browser tests against a fake Supabase.

**Spec:** `docs/superpowers/specs/2026-12-21-letxcode-engine-room-design.md` (sections 5.3, 5.5, 5.6, 5.7).

## Global Constraints

- Only the publishable key `sb_publishable_SCdMt23EPCTyw6e_gjQIVQ_VWuiPhIP` ships; URL `https://vzxizzehiqqtnurjqzoj.supabase.co`.
- CSP: `script-src 'self'`; `connect-src 'self'` + the LetxCode Supabase URL + `https://api.github.com`; `frame-ancestors 'none'`; no inline script or style attributes that need `unsafe-inline`.
- Every string from an app or a person is set with `textContent` or attributes, never `innerHTML`.
- Words a person uses: no "manifest", "endpoint", "JSON", "RPC" on screen. Every destructive button names its object and the confirmation names the app or the review's first words.
- calm-tool-ui: one primary action per screen, three text weights, the 1.4.0 identity (Fraunces headings, Plus Jakarta Sans body, the app's colour as a thin edge, SVG line icons, amber accent).
- Netlify frame: `#nl-badge-frame, #nl-hud-frame { pointer-events: none }`.
- Phone-first: works at 320 px; tap targets ≥ 24 px; nothing past the edge.

## Review Focus

1. A review or app name holding `<img src=x onerror>` is shown as text in every list and confirmation.
2. A session that expires mid-use: the next action says "Sign in again" and shows the sign-in, never a raw error.
3. A signed-in user who is not the owner sees "This sign-in is not LetxCode's owner" and is signed out.
4. "Look it up" refusals (private address, too large, not found) show the server's plain words; the form can still be filled by hand.
5. Remove and Hide state what happens on people's devices (installed copies stay, labelled "No longer offered by LetxCode").

---

### Task 1: Database 1.0.2 — Activity and System check
- [x] Tests in `supabase/tests/test.sql` ("Engine Room: activity and System check"): owner-only, newest first, 30 a page, counts tables/RLS/grants, jobs, last checks, owners.
- [x] `lx_activity_list(p_page int) → jsonb`, `lx_system() → jsonb` in `supabase/schema.sql`; `lx_version()` 1.0.2.
- [ ] Migration `supabase/migrations/20261222160000_letxcode_1_0_2.sql`; applied live; read back.

### Task 2: Engine Room page
- Files: `engine/index.html`, `engine/engine.css`, `engine/engine.js`, `engine/config.js`, `engine/vendor/supabase-2.119.2.js`, fonts from `ui/fonts`.
- Screens: Sign in; Apps; Add or edit an app (Look it up); Reviews (Waiting, Published, Hidden); System check; Activity.
- Test: `tests/engine-room.mjs` (Playwright, fake Supabase by request routing): sign-in refused for a non-owner; apps listed with last check and stars; add an app through Look it up end to end; a refused lookup shows its words; hide and remove confirmations name the app and the installed-copies rule; review moderation with first words; XSS strings stay text; widths 320–1280 with nothing past the edge and targets ≥ 24 px.

### Task 3: Web build and headers
- `scripts/build-web.mjs` → `dist/` (ui at root, engine at `/engine/`), `dist/_headers` (Cloudflare and Netlify) with the CSP and HSTS; `netlify.toml` build settings.
- `lx-probe` allows the two site origins by default.
- Test: `tests/build-web.mjs` checks the files and the headers.

### Task 4: Live
- Felix creates the two sites (or allows Claude to through Netlify's connector); Engine Room reachable; owner signs in; an end-to-end add with a real app.
