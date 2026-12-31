// The Engine Room in Chrome, against a fake LetxCode database (every request to Supabase is answered here), served
// from dist/ with its real security headers. Checks the owner's work end to end and the review focus of the plan.
//   node scripts/build-web.mjs && node tests/engine-room.mjs
import { chromium } from 'playwright';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { CSP } from '../scripts/build-web.mjs';
import { readQr } from './read-qr.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.json': 'application/json', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const srv = http.createServer(async (q, r) => {
  let p = new URL(q.url, 'http://x').pathname; if (p.endsWith('/')) p += 'index.html';
  try { const d = await readFile(join(DIST, p)); r.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream', 'Content-Security-Policy': CSP }); r.end(d); }
  catch { r.writeHead(404); r.end(); }
});
await new Promise((res) => srv.listen(8151, res));
const BASE = 'http://localhost:8151/engine/';
const SB = 'https://vzxizzehiqqtnurjqzoj.supabase.co';
const XSS = '<img src=x onerror="window.__pwned=1">';

let pass = 0, fail = 0;
const ok = (c, m, x = '') => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m, x); } };

// ── the fake database ──────────────────────────────────────────────────────────────────────────────
function fakeDb() {
  const now = new Date().toISOString();
  const db = {
    owner: 'owner@example.com', password: 'right-password', username: '',
    apps: [
      { id: 'timemaster', name: 'TimeMaster', tagline: 'School timetables', colour: '#3b4fd8', icon_url: 'https://ffasante.netlify.app/assets/img/timemaster-icon.png', open_url: 'https://fka-tmaster.netlify.app', listed: true, removed_at: null, position: 10, version_source: 'file', version_url: 'https://fka-tmaster.netlify.app/assets/version.json', version: '2.11.2', checks: [{ at: now, ok: true, message: 'Up to date at 2.11.2' }], stars_avg: 4.3, stars_n: 3, pending: 1 },
      { id: 'voxpulse', name: 'VoxPulse', tagline: XSS, colour: '#0f766e', icon_url: 'https://ffasante.netlify.app/assets/img/voxpulse-icon.png', open_url: 'https://fka-voxpulse.netlify.app', listed: true, removed_at: null, position: 20, version_source: 'file', version_url: 'https://fka-voxpulse.netlify.app/assets/version.json', version: '1.21.4', checks: [{ at: now, ok: false, message: 'Couldn\u2019t reach the version file (404)' }], stars_avg: null, stars_n: 0, pending: 0 },
    ],
    reviews: [{ id: 7, app_id: 'timemaster', app: 'TimeMaster', stars: 5, review: XSS + ' Great for our timetable every term', name: XSS, status: 'pending', at: now },
      { id: 8, app_id: 'voxpulse', app: 'VoxPulse', stars: 3, review: 'Counting was slow at first', name: 'Ama', status: 'pending', at: now }],
    calls: [],
  };
  return db;
}
async function wire(page, db, { owner = true, copy = undefined, saved = undefined, visit = undefined } = {}) {
  const iso = (d) => d === undefined ? new Date().toISOString() : d;
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request(); const u = new URL(req.url()); const body = req.postData() ? JSON.parse(req.postData()) : {};
    const json = (s, d) => route.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(d) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (u.pathname === '/auth/v1/token') {
      if (body.password !== db.password || body.email !== db.owner) return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
      const exp = Math.floor(Date.now() / 1000) + 3600;
      return json(200, { access_token: 'tok', token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r',
        user: { id: '11111111-1111-4111-8111-111111111111', email: body.email, aud: 'authenticated', role: 'authenticated' } });
    }
    const user = { id: '11111111-1111-4111-8111-111111111111', email: db.owner, aud: 'authenticated', role: 'authenticated' };
    if (u.pathname === '/auth/v1/user' && req.method() === 'GET') return (db.linkUsed && /link-tok/.test(req.headers().authorization)) || db.linkDead || !/^Bearer (tok|link-tok)$/.test(req.headers().authorization || '') ? json(403, { code: 403, error_code: 'session_not_found', msg: 'Session not found' }) : json(200, user);
    if (u.pathname === '/auth/v1/user') {
      if (db.userDown) return route.abort();
      if (body.password === db.password) return json(422, { code: 422, error_code: 'same_password', msg: 'New password should be different from the old password.' });
      db.password = body.password; db.calls.push('password set'); return json(200, user);
    }
    if (u.pathname === '/auth/v1/recover') {
      db.calls.push(`recover:${body.email}:${u.searchParams.get('redirect_to')}`);
      if (db.recover === 'soon') return json(429, { code: 429, error_code: 'over_email_send_rate_limit', msg: 'For security purposes, you can only request this after 41 seconds.' });
      if (db.recover === 'many') return json(429, { code: 429, error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' });
      return json(200, {});
    }
    if (u.pathname === '/auth/v1/logout') { db.calls.push('logout:' + u.searchParams.get('scope')); if (u.searchParams.get('scope') === 'others' && /Bearer tok$/.test(req.headers().authorization)) db.linkUsed = true; }
    if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    if (u.pathname === '/functions/v1/lx-probe') {
      db.calls.push('probe:' + body.url);
      if (/inside/.test(body.url)) return json(400, { error: 'PRIVATE: That address leads to a private or local network, so it cannot be looked up.' });
      if (/offline|gone/.test(body.url)) return json(400, { error: 'UNREACHABLE: That address did not answer.' });
      if (/fka-tmaster/.test(body.url)) return json(200, { name: 'TimeMaster', tagline: '', colour: null, icon_url: null, open_url: 'https://fka-tmaster.netlify.app/login', version_source: 'none', version: null, notes: [], found: ['page'] });
      if (/lovetoread/.test(body.url)) return json(200, { name: 'LoveToRead: free classic books for young', tagline: 'Free classic books', colour: null, icon_url: null, open_url: 'https://lovetoread.netlify.app/', version_source: 'none', version: null, notes: [], found: ['page'] });
      if (/half/.test(body.url)) return json(200, { name: 'Half', tagline: '', colour: null, icon_url: null, open_url: body.url, version_source: 'none', version: null, notes: [], found: ['page'] });
      if (/twin/.test(body.url)) return json(200, { name: 'Twin', tagline: '', colour: null, icon_url: null, open_url: body.url, version_source: 'none', version: null, notes: [], found: ['page'] });
      if (/somebody-else/.test(body.url)) return json(200, { name: 'Other people', tagline: '', colour: null, icon_url: null, open_url: body.url, version_source: 'none', version: null, notes: [], found: ['page'] });
      if (/github\.io/.test(body.url)) return json(200, { name: 'Pages one', tagline: '', colour: null, icon_url: null, open_url: body.url, version_source: 'none', version: null, notes: [], found: ['page'] });
      if (/fka-voxpulse/.test(body.url)) return json(200, { name: 'VoxPulse', tagline: 'Elections', colour: '#0f766e', icon_url: null, open_url: 'https://fka-voxpulse.netlify.app/', version_source: 'none', version_url: null, github_repo: null, version: null, notes: [], found: ['page'] });
      if (/noversion/.test(body.url)) return json(200, { name: 'NoVersion', tagline: 'A plain site', colour: '#aa3355', icon_url: null, open_url: body.url, version_source: 'none', version_url: null, github_repo: null, version: null, notes: [], found: ['page'] });
      return json(200, { name: 'NewApp', tagline: 'Track fees for every pupil', description: 'Track fees for every pupil. Prints receipts too.', category: 'business', colour: '#0f766e', icon_url: 'https://ffasante.netlify.app/assets/img/timemaster-icon.png', open_url: 'https://newapp.example.org/', version_source: 'file', version_url: 'https://newapp.example.org/assets/version.json', github_repo: null, version: '1.3.0', notes: [], found: ['page', 'manifest', 'colour', 'version'] });
    }
    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(u.pathname);
    if (!m) return json(404, {});
    const fn = m[1]; db.calls.push(fn + ':' + JSON.stringify(body)); const now = new Date().toISOString();
    if (fn === 'lx_catalog') return json(200, { apps: db.apps.filter((a) => a.listed && !a.removed_at).map((a) => ({ id: a.id, name: a.name, tagline: a.tagline, colour: a.colour, icon_url: a.icon_url, version: a.version, last_ok_at: now })), removed: [], checked_at: now });
    if (fn === 'lx_is_owner') return json(200, owner);
    if (fn === 'lx_sign_in_email') return json(200, db.paused ? { error: 'TOO_MANY' } : { email: db.username && body.p_username.trim().toLowerCase() === db.username.toLowerCase() && body.p_password === db.password ? db.owner : null });
    if (!owner) return json(400, { code: 'P0001', message: 'NOT_OWNER: Only LetxCode\u2019s owner can do that. Sign in again.' });
    switch (fn) {
      case 'lx_admin_apps': if (db.slowApps) await new Promise((r) => setTimeout(r, 900)); return json(200, db.apps.slice().sort((a, b) => a.position - b.position));
      case 'lx_save_app': {
        if (db.slowSave) await new Promise((r) => setTimeout(r, 900));
        const p = body.p; let a = db.apps.find((x) => x.id === p.id);
        if (a && p.mode === 'add') return json(400, { code: 'P0001', message: `TAKEN: The link name "${p.id}" is taken. Choose another.` });
        if (!a) { a = { ...p, position: 100, checks: [], stars_n: 0, pending: 0, removed_at: null }; db.apps.push(a); } else Object.assign(a, p);
        return json(200, a);
      }
      case 'lx_copy_now': if (db.copyFails) return json(500, { message: 'down' }); return json(200, { id: 5, at: now, apps: 2, ratings: 3 });
      case 'lx_copy_data': db.savedCopy = true; return json(200, { what: 'LetxCode copy', version: '1.1.0', made_at: now, apps: db.apps, versions: [], ratings: [{ review: XSS + " It's great'::jsonb); drop table lx_apps; --" }], activity: [] });
      case 'lx_me': return json(200, { email: db.owner, username: db.username });
      case 'lx_set_username': if (/\s/.test(body.p_username.trim())) return json(400, { code: 'P0001', message: 'BAD_USERNAME: Use 3 to 32 letters, numbers, dots, dashes or underscores, without spaces.' }); db.username = body.p_username.trim(); return json(200, { username: db.username });
      case 'lx_password_changed': return json(200, null);
      case 'lx_check_now': return json(200, null);
      case 'lx_order_apps': body.p_ids.forEach((id, i) => { db.apps.find((a) => a.id === id).position = (i + 1) * 10; }); return json(200, null);
      case 'lx_set_listed': { const a = db.apps.find((x) => x.id === body.p_app); a.listed = body.p_listed; if (body.p_listed) a.removed_at = null; return json(200, null); }
      case 'lx_remove_app': { const a = db.apps.find((x) => x.id === body.p_app); a.removed_at = new Date().toISOString(); a.listed = false; return json(200, null); }
      case 'lx_reviews_admin': {
        if (db.reviewsDown) return json(500, { message: 'down' });
        if (body.p_status === 'stars') return json(200, db.starsOnly || []);
        const q = (body.p_query || '').toLowerCase();
        if (db.slow && q === db.slow) await new Promise((r) => setTimeout(r, 1000));
        return json(200, db.reviews.filter((r) => r.status === body.p_status && (!body.p_app || r.app_id === body.p_app)
          && (!body.p_stars || r.stars === body.p_stars) && (!q || (r.review + ' ' + r.name).toLowerCase().includes(q))));
      }
      case 'lx_moderate': for (const r of db.reviews) if (body.p_ids.includes(r.id)) r.status = body.p_action === 'publish' ? 'published' : 'hidden'; return json(200, body.p_ids.length);
      case 'lx_room_get': case 'lx_room_set': {
        if (db.noRoom) return json(404, { code: 'PGRST202', message: 'Could not find the function public.lx_room_get without parameters in the schema cache' });
        if (body.p) { db.calls.push('room:' + JSON.stringify(body.p)); if (body.p.warn >= body.p.stop) return json(400, { code: 'P0001', message: 'BAD_ROOM: Use whole numbers: limits of at least 100 MB, and a warning below the point where it counts as full.' }); db.plan = body.p.plan; }
        const P = db.plan || 'auto', big = P === 'pro', full = (used, limit) => { const pct = Math.round(1000 * used / limit) / 10; return { used, limit, pct, state: pct >= 90 ? 'full' : pct >= 70 ? 'warn' : 'ok' }; }, M = 2 ** 20;
        return json(200, { plan: big ? 'pro' : 'free', plan_name: big ? 'Pro' : 'Free', picked: P, seen: 'free', warn: 70, stop: 90, plans: [{ code: 'free', name: 'Free', space_mb: 500, files_mb: 1024 }, { code: 'pro', name: 'Pro', space_mb: 8192, files_mb: 102400 }, { code: 'team', name: 'Team', space_mb: 8192, files_mb: 102400 }],
          space: { ...full(30 * M, (big ? 8192 : 500) * M), limit_mb: big ? 8192 : 500 }, files: { ...full(0, (big ? 102400 : 1024) * M), limit_mb: big ? 102400 : 1024, files: 0 }, big: [],
          google: [{ account: 'Team account', at: now, old: false, drive: { ...full(12e9, 15 * 1024 * M), ours: 4 * M }, sheets: [{ name: XSS, ...full(9.7e6, 1e7) }] }],
          apps: [{ app: 'TimeMaster', at: now, ok: true, plan: 'Free', space: full(37 * M, 500 * M), files: full(0, 1024 * M) }, { app: 'Sankofa', at: now, ok: false }] }); }
      case 'lx_system': return json(200, { version: '1.3.0', tables: 12, last_visit_at: iso(visit), last_copy_at: iso(copy), last_saved_at: db.savedCopy ? new Date().toISOString() : iso(saved), tables_without_rls: 0, api_grants: 0, checks_set_up: true, failing: 1, owners: 1,
        jobs: [{ name: 'lx-check', active: true, last_run: now, last_status: 'succeeded' }, { name: 'lx-collect', active: true, last_run: now, last_status: 'succeeded' }],
        last_check_at: now, last_ok_at: now, checked_at: now });
      case 'lx_activity_list': {
        const all = [{ at: now, who: 'owner@example.com', action: 'save_app', app_id: 'newapp', detail: { name: XSS } },
          { at: now, who: 'owner@example.com', action: 'moderate', app_id: 'timemaster', detail: { action: 'publish', count: 1 } },
          { at: now, who: 'owner@example.com', action: 'check_now', app_id: 'voxpulse', detail: {} },
          { at: now, who: 'owner@example.com', action: 'set_password', app_id: null, detail: {} }, { at: now, who: 'owner@example.com', action: 'set_username', app_id: null, detail: { removed: false } }];
        const kinds = { apps: ['save_app', 'order_apps', 'set_listed', 'remove_app'], reviews: ['moderate'], checks: ['check_now'], signin: ['set_username', 'set_password'] };
        const q = (body.p_query || '').toLowerCase();
        return json(200, all.filter((r) => (!body.p_kind || body.p_kind === 'all' || kinds[body.p_kind].includes(r.action))
          && (!q || JSON.stringify(r).toLowerCase().includes(q))));
      }
    }
    return json(404, {});
  });
  // the apps' real icons (the same files the live catalog points at), served from this repo
  await page.route('https://ffasante.netlify.app/assets/img/*', async (r) => {
    const name = /(timemaster|voxpulse)-icon\.png$/.exec(r.request().url());
    if (!name) return r.fulfill({ status: 404 });
    r.fulfill({ status: 200, contentType: 'image/png', body: await readFile(new URL(`../ui/icons/${name[1]}.png`, import.meta.url)) });
  });
  // GitHub, as it answers without signing in. Anything not listed here is refused, so nothing reaches the real one.
  const gj = (r, d, status = 200, headers = {}) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-ratelimit-reset, x-ratelimit-remaining', ...headers }, body: JSON.stringify(d) });
  await page.route('https://api.github.com/**', async (r) => {
    const path = new URL(r.request().url()).pathname; db.calls.push('github:' + path);
    if (db.githubBusy) return gj(r, { message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1500) });
    if (db.githubDown) return r.abort(); if (db.githubSick) return gj(r, { message: 'oops' }, 502); if (db.slowRelease && /releases/.test(path)) await new Promise((x) => setTimeout(x, 700));
    if (db.slowGithub && /check-runs/.test(path)) await new Promise((x) => setTimeout(x, 900));
    const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
    const repo = (o, name, n, x = {}) => ({ name, full_name: `${o}/${name}`, owner: { login: o }, description: null, homepage: null, has_pages: false, fork: false, archived: false, pushed_at: day(n), html_url: `https://github.com/${o}/${name}`, ...x });
    if (path === '/users/Zilentzoul/repos') return gj(r, [repo('Zilentzoul', 'freeman-apps', 0), repo('Zilentzoul', 'newapp', 1, { description: XSS + ' fees' }), repo('Zilentzoul', 'homepage-app', 2, { homepage: 'https://homepage.example.org' }),
      repo('Zilentzoul', 'lovetoread', 3), repo('Zilentzoul', 'noversion', 4), repo('Zilentzoul', 'offline-app', 5), repo('Zilentzoul', 'a-copy', 6, { fork: true }), repo('Zilentzoul', 'vox-site', 7), repo('Zilentzoul', 'released', 8), repo('Zilentzoul', 'half', 9), repo('Zilentzoul', 'twin', 10), repo('Zilentzoul', 'pages-one', 11, { has_pages: true }), repo('Zilentzoul', 'moves-on', 12, { homepage: 'https://fka-tmaster.netlify.app' }), ...(db.moreRepos || [])]);
    if (path === '/users/LetxCodeHQ/repos') return gj(r, [repo('LetxCodeHQ', '.github', 1), repo('LetxCodeHQ', 'letxcode-website', 9)]);
    const cf = (site, hash = 'ae46cd36') => ({ app: { slug: 'cloudflare-workers-and-pages' }, name: 'Cloudflare Pages', details_url: `https://dash.cloudflare.com/?to=/abc/pages/view/${site}/${hash}`, output: { summary: `Preview URL: https://${hash}.${site}.pages.dev` } });
    const nl = (site) => ({ app: { slug: 'netlify' }, name: `Header rules - ${site}`, details_url: `https://app.netlify.com/projects/${site}/deploys/1`, output: { summary: '' } });
    const runs = { newapp: [{ app: { slug: 'github-actions' }, name: 'https://evil.pages.dev', details_url: 'https://evil.pages.dev', output: { summary: 'https://evil.pages.dev' } }, cf('newapp'), nl('newapp')], noversion: [cf('noversion')], 'vox-site': [nl('fka-voxpulse')], released: [cf('released-noversion')], half: [nl('gone-half'), cf('half')], twin: [nl('twin'), cf('somebody-else')], 'pages-one': [] };
    let m;
    if ((m = /^\/repos\/[^/]+\/([^/]+)\/commits\/HEAD\/check-runs$/.exec(path))) return gj(r, { check_runs: runs[m[1]] || [] });
    if (/\/pulls$/.test(path)) return gj(r, []);
    if ((m = /^\/repos\/[^/]+\/([^/]+)\/readme$/.exec(path))) return m[1] === 'lovetoread' ? r.fulfill({ status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: 'Made by https://ffasante.netlify.app\nOpen https://lovetoread.netlify.app' }) : gj(r, { message: 'Not Found' }, 404);
    if ((m = /^\/repos\/[^/]+\/([^/]+)\/releases\/latest$/.exec(path))) return m[1] === 'released' ? gj(r, { tag_name: 'v2.0.1' }) : gj(r, { message: 'Not Found' }, 404);
    return gj(r, { message: 'Not Found' }, 404);
  });
}

const br = await chromium.launch({ channel: 'chrome' });
async function open(width = 1180, opts) {
  const ctx = await br.newContext({ viewport: { width, height: 860 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const db = fakeDb(); await wire(page, db, opts);
  await page.goto(BASE);
  return { ctx, page, db, errs };
}
async function signIn(page, pw = 'right-password') {
  await page.fill('#login', 'owner@example.com'); await page.fill('#password', pw);
  await page.click('form.signin button[type=submit]');
}

console.log('Engine Room');
{ // sign-in
  const { ctx, page } = await open();
  await signIn(page, 'wrong');
  await page.waitForFunction(() => /\S/.test(document.querySelector('form.signin .err')?.textContent || ''));
  ok(/do not match/.test(await page.textContent('form.signin .err')), 'a wrong password says the email and password do not match');
  await ctx.close();
}
{
  const { ctx, page } = await open(1180, { owner: false });
  await signIn(page);
  await page.waitForFunction(() => /not LetxCode/.test(document.querySelector('form.signin .err')?.textContent || ''));
  ok(await page.isHidden('#nav'), 'a sign-in that is not the owner is told so, signed out, and sees no sections');
  await ctx.close();
}
{ // the owner's work
  const { ctx, page, db, errs } = await open();
  await signIn(page);
  await page.waitForSelector('.apps .app');
  ok((await page.locator('.apps .app').count()) === 2, 'the apps are listed');
  await page.waitForFunction(() => [...document.querySelectorAll('.apps .ico img')].every((i) => i.complete));
  ok(await page.evaluate(() => { const i = [...document.querySelectorAll('.apps .ico img')]; return i.length === 2 && i.every((x) => x.naturalWidth > 0); }), 'each app card shows the app\u2019s own icon');
  const tm = await page.textContent('.apps .app:nth-child(1)');
  ok(/Version 2\.11\.2 · checked just now/.test(tm) && /4\.3 from 3 ratings/.test(tm) && /1 review waiting/.test(tm), 'each shows its version, last check, stars and waiting reviews', tm);
  const vp = await page.textContent('.apps .app:nth-child(2)');
  ok(/Couldn.t reach the version file \(404\)/.test(vp) && /No ratings yet/.test(vp), 'a failed check is shown in plain words');
  ok(vp.includes(XSS) && !(await page.evaluate(() => window.__pwned)), 'an app\u2019s text with HTML in it is shown as text and nothing runs');
  ok(await page.textContent('#pendingCount') === '1', 'the Reviews section shows how many are waiting');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-apps.png', fullPage: true });

  // order
  await page.click('button[aria-label="Move VoxPulse up"]');
  await page.waitForFunction(() => document.querySelector('.apps .app h3')?.textContent.startsWith('VoxPulse'));
  ok(db.calls.some((c) => c === 'lx_order_apps:{"p_ids":["voxpulse","timemaster"]}'), 'moving an app up saves the new order');

  // hide: the confirmation names the app and what happens on devices
  await page.click('text=Hide TimeMaster');
  const cf = await page.textContent('#confirm');
  ok(/Hide TimeMaster\?/.test(cf) && /No longer offered by LetxCode/.test(cf) && /nothing is removed from anyone/.test(cf), 'Hide names the app and says installed copies stay');
  await page.click('#cfYes');
  await page.waitForSelector('text=Show TimeMaster');
  ok(db.calls.some((c) => c.startsWith('lx_set_listed:{"p_app":"timemaster","p_listed":false')), 'and hides it');

  // remove
  await page.click('text=Remove VoxPulse');
  ok(/Remove VoxPulse\?/.test(await page.textContent('#confirm')), 'Remove names the app');
  await page.click('#cfNo');
  ok(!db.calls.some((c) => c.startsWith('lx_remove_app')), 'and Cancel removes nothing');

  // add an app: choose a GitHub project, look at the card, press one button
  await page.click('text=Add an app');
  await page.waitForSelector('.projects li');
  const list = await page.textContent('.projects');
  ok(/newapp/.test(list) && /letxcode-website/.test(list) && !/a-copy|freeman-apps|\.github/.test(list), 'Add an app lists your GitHub projects, without copies of other people\u2019s or the launcher itself', list);
  ok(/today|1 days? ago|yesterday|h ago/.test(list) && list.includes(XSS) && !(await page.evaluate(() => window.__pwned)), 'newest first, with their descriptions as plain text');
  ok(!/\b(repo|repository|repositories|commit|deploy|API|token|slug|JSON|URL)\b/i.test(await page.textContent('main')), 'the first step uses no developer words');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-add-choose.png', fullPage: true });
  await page.fill('#projSearch', 'love');
  ok((await page.locator('.projects li').count()) === 1, 'and a search narrows them');
  await page.fill('#projSearch', '');
  await page.click('button[aria-label="Choose newapp"]');
  await page.waitForSelector('.preview');
  ok(db.calls.includes('probe:https://newapp.netlify.app') && !db.calls.some((c) => /evil/.test(c)), 'its address is found from where it is hosted, never from anything else on the project', db.calls.filter((c) => /probe/.test(c)).join());
  ok(/NewApp/.test(await page.textContent('.preview')) && /Track fees/.test(await page.textContent('.preview')) && /1\.3\.0/.test(await page.textContent('.preview')), 'the card is shown as the launcher will show it');
  ok((await page.locator('main form input:visible, main form select:visible, main form textarea:visible').count()) === 3, 'with three things to check, and the rest under More details');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-add.png', fullPage: true });
  await page.waitForFunction(() => document.querySelector('.preview .ico img')?.naturalWidth > 0);
  ok(!(await page.$('#noIcon')) && await page.evaluate(() => document.querySelector('[data-k=description]').value) === 'Track fees for every pupil. Prints receipts too.' && await page.inputValue('[data-k=category]') === 'business', 'its own icon, description and kind are filled in too');
  await page.fill('#appName', 'NewApp Fees');
  ok(/NewApp Fees/.test(await page.textContent('.preview')) && /Add NewApp Fees/.test(await page.textContent('form button[type=submit]')), 'the card and the button follow what you type');
  await page.fill('#appName', 'NewApp');
  await page.click('form button[type=submit]');
  await page.waitForSelector('.apps .app');
  const saved = db.calls.find((c) => c.startsWith('lx_save_app:'));
  ok(saved && /"id":"newapp"/.test(saved) && /"listed":true/.test(saved) && /"version_source":"file"/.test(saved) && /"github_repo":"Zilentzoul\/newapp"/.test(saved) && /"mirror_url":"https:\/\/newapp.pages.dev"/.test(saved), 'one button adds it, shown in the launcher, with its second address', saved);
  ok(db.calls.some((c) => c === 'lx_check_now:{"p_app":"newapp"}'), 'and asks for its version straight away');

  await page.click('text=Add an app');
  await page.waitForSelector('.projects li');
  ok(/Added/.test(await page.textContent('.projects li:has-text("newapp")')) && !(await page.$('button[aria-label="Choose newapp"]')), 'a project already in the launcher says Added');
  await page.click('button[aria-label="Choose vox-site"]');
  await page.waitForFunction(() => /already in/.test(document.querySelector('main').textContent));
  ok(/VoxPulse is already in LetxCode Apps/.test(await page.textContent('main')) && !(await page.$('main form')), 'a project whose app is already there is not added twice');
  await page.click('text=Choose another project');
  await page.click('button[aria-label="Choose homepage-app"]');
  await page.waitForSelector('.preview');
  ok(db.calls.includes('probe:https://homepage.example.org'), 'the address you set on the project itself comes first');
  await page.click('text=Choose another project');
  await page.click('button[aria-label="Choose lovetoread"]');
  await page.waitForSelector('.preview');
  ok(db.calls.includes('probe:https://lovetoread.netlify.app') && !db.calls.includes('probe:https://ffasante.netlify.app'), 'an address in its description page is used only when it carries the project\u2019s own name');
  ok(await page.inputValue('#appName') === 'LoveToRead', 'a long title is shortened to the name before its colon', await page.inputValue('#appName'));

  // no address anywhere: one question
  await page.click('text=Choose another project');
  await page.click('button[aria-label="Choose offline-app"]');
  await page.waitForSelector('#appLink');
  ok(/Where does offline-app open\?/.test(await page.textContent('main')), 'when no address is found, one plain question is asked');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-add-ask.png', fullPage: true });
  await page.fill('#appLink', 'offline.example.org');
  await page.click('text=Continue');
  await page.waitForFunction(() => /did not answer/.test(document.querySelector('main .err')?.textContent || ''));
  ok(db.calls.includes('probe:https://offline.example.org') && await page.inputValue('#appLink') === 'offline.example.org', 'an address without https:// is understood, and a wrong one keeps what you typed');
  await page.fill('#appLink', 'https://noversion.example.org');
  await page.click('text=Continue');
  await page.waitForSelector('.preview');
  ok(/offline-app/.test(await page.evaluate(() => document.querySelector('[data-k=github_repo]').value)), 'and the project is still remembered');
  ok(/opens fine from the launcher/.test(await page.textContent('main')) && !/assets\/version\.json/.test(await page.evaluate(() => document.querySelector('main').innerText)), 'an app with no version file is told so calmly, and the request for its Claude stays folded away');
  ok(/No icon was found/.test(await page.textContent('#noIcon')), 'an app with no icon anywhere says so');
  await page.click('text=How to show its updates');
  ok(/assets\/version\.json/.test(await page.textContent('.ask')), 'one tap shows the request to copy');

  await page.click('text=Choose another project');
  await page.click('button[aria-label="Choose released"]');
  await page.waitForSelector('.preview');
  ok(/2\.0\.1/.test(await page.textContent('.preview')) && await page.evaluate(() => document.querySelector('[data-k=version_source]').value) === 'github', 'with no version file, its GitHub releases are followed instead');

  // the other way in: a link
  await page.click('text=Choose another project');
  await page.click('text=Use a link instead');
  await page.fill('#appLink', 'https://inside.example.org');
  await page.click('text=Continue');
  await page.waitForFunction(() => /private or local network/.test(document.querySelector('main .err')?.textContent || ''));
  ok(await page.isVisible('text=Fill it in myself'), 'a refused link shows the plain reason and a way to go on');
  await page.click('text=Fill it in myself');
  await page.waitForSelector('#appName');
  await page.fill('#appName', 'By hand'); await page.click('summary:has-text("More details")'); await page.fill('[data-k=open_url]', '');
  await page.evaluate(() => { document.querySelector('main details.more').open = false; });
  await page.click('form button[type=submit]');
  ok(/address/.test(await page.textContent('main form .err')) && await page.evaluate(() => document.querySelector('main details.more').open), 'a mistake under More details opens it and says what is wrong');
  await page.click('text=Back to the apps');

  // second addresses, and apps that share a host
  await page.click('text=Add an app');
  const second = () => page.evaluate(() => document.querySelector('[data-k=mirror_url]').value);
  await page.click('button[aria-label="Choose half"]'); await page.waitForSelector('.preview');
  ok(/half\.pages\.dev/.test(await page.evaluate(() => document.querySelector('[data-k=open_url]').value)) && await second() === '', 'an address that did not open is never kept as the second one', await second());
  await page.click('text=Choose another project');
  await page.click('button[aria-label="Choose twin"]'); await page.waitForSelector('.preview');
  ok(await second() === '', 'nor is one that opens a different app', await second());
  db.apps.push({ id: 'vox-pages', name: 'Vox pages', tagline: '', colour: '#123456', icon_url: null, open_url: 'https://zilentzoul.github.io/vox/', listed: true, removed_at: null, position: 60, version_source: 'none', checks: [], stars_n: 0, pending: 0 });
  await page.reload(); await page.waitForSelector('.apps .app');
  await page.click('text=Add an app'); await page.click('button[aria-label="Choose pages-one"]');
  await page.waitForSelector('main form');
  ok(/Add Pages one/.test(await page.textContent('main form')), 'two apps on the same host with different addresses can both be added');
  await page.fill('#appName', 'Slow one');
  await page.click('summary:has-text("More details")'); await page.fill('[data-k=github_repo]', 'not a project');
  await page.click('main form button[type=submit]');
  ok(/owner\/name/.test(await page.textContent('main form .err')), 'a mistyped GitHub project is said, not dropped silently');
  await page.fill('[data-k=github_repo]', 'Zilentzoul/pages-one');
  db.slowSave = true;
  await page.click('main form button[type=submit]');
  await page.click('text=Back to the apps'); await page.click('button[aria-label="Edit TimeMaster"]');
  await page.fill('#appName', 'Still typing'); await page.waitForTimeout(1300);
  ok(await page.$('#appName') && await page.inputValue('#appName') === 'Still typing', 'a slow save that finishes later never closes another app you are typing in');
  db.slowSave = false;
  await page.click('text=Back to the apps'); await page.waitForSelector('.apps .app');

  await page.click('text=Add an app'); await page.click('button[aria-label="Choose moves-on"]');
  await page.waitForFunction(() => /already in/.test(document.querySelector('main').textContent));
  ok(/TimeMaster is already in/.test(await page.textContent('main')), 'an app whose address moves on to its sign-in page is still recognised');
  await page.click('text=Back to the apps'); await page.waitForSelector('.apps .app');
  // an app removed before is brought back, not added again
  Object.assign(db.apps.find((a) => a.id === 'voxpulse'), { removed_at: new Date().toISOString(), listed: false, github_repo: 'Zilentzoul/vox-site' });
  await page.reload(); await page.waitForSelector('.apps .app');
  await page.click('text=Add an app'); await page.click('button[aria-label="Choose vox-site"]');
  await page.click('text=Bring VoxPulse back');
  await page.waitForFunction(() => document.querySelector('#confirm').open); await page.click('#cfYes');
  await page.waitForFunction(() => /VoxPulse is shown/.test(document.querySelector('#toast').textContent) && document.querySelectorAll('.apps .app').length > 1);
  ok(db.apps.filter((a) => a.name === 'VoxPulse').length === 1 && !db.apps.find((a) => a.id === 'voxpulse').removed_at, 'a project whose app was removed before is brought back instead of added again');

  // GitHub busy or away
  db.githubBusy = true;
  await page.reload(); await page.waitForSelector('.apps .app');
  await page.click('text=Add an app');
  await page.waitForFunction(() => /GitHub/.test(document.querySelector('main .err')?.textContent || ''));
  ok(/25 min/.test(await page.textContent('main .err')) && await page.isVisible('text=Use a link instead'), 'when GitHub has answered too often it says when to try again, and a link still works', await page.textContent('main .err'));
  db.githubBusy = false;
  await page.click('main button:has-text("Try again")'); await page.waitForSelector('.projects li');
  db.githubBusy = true;
  await page.click('button[aria-label="Choose homepage-app"]');
  await page.waitForSelector('.preview');
  ok(true, 'an address already known is used even while GitHub refuses more questions');
  db.githubBusy = false; await page.reload(); await page.waitForSelector('.apps .app');
  db.githubDown = true;
  await page.click('text=Add an app');
  await page.waitForSelector('main button:has-text("Try again")');
  await page.waitForFunction(() => /could not be reached/.test(document.querySelector('main .err')?.textContent || ''));
  db.githubDown = false; db.slowGithub = true;
  await page.click('main button:has-text("Try again")');
  await page.waitForSelector('.projects li');
  await page.click('button[aria-label="Choose noversion"]');
  ok(/Looking/.test(await page.textContent('main')), 'while it looks, it says so');
  await page.click('#nav button[data-view=activity]');
  await page.waitForTimeout(1300);
  ok(await page.textContent('main h1') === 'Activity', 'a slow GitHub answer never paints over the section you moved to');
  db.slowGithub = false;
  db.calls.length = 0;

  // reviews
  await page.click('#nav button[data-view=reviews]');
  await page.waitForSelector('.rev');
  ok((await page.textContent('.rev')).includes(XSS) && !(await page.evaluate(() => window.__pwned)), 'a review and name with HTML show as text');
  await page.click('.rev >> text=Publish');
  const rc = await page.textContent('#confirm');
  ok(/Publish the review "/.test(rc) && /On TimeMaster/.test(rc), 'Publish names the review\u2019s first words and the app', rc);
  await page.click('#cfYes');
  await page.waitForFunction(() => document.querySelectorAll('.rev').length === 1);
  ok(db.calls.some((c) => c === 'lx_moderate:{"p_ids":[7],"p_action":"publish"}'), 'and publishes it');

  // 2.4.2: Escape keeps what was typed in the small window; a second one leaves
  if (await page.$('#nav button[data-view=storage]')) { await page.click('#nav button[data-view=storage]'); await page.getByRole('button', { name: 'Change the plan' }).click(); await page.waitForSelector('#plan[open] #plW'); await page.fill('#plW', '66'); await page.keyboard.press('Escape'); await page.waitForTimeout(150); ok(await page.$('#plan[open]') && await page.inputValue('#plW') === '66' && /typed something/.test(await page.textContent('#plErr')), 'Escape keeps what was typed, and says so'); await page.click('#plNo'); await page.waitForTimeout(150); ok(!await page.$('#plan[open]'), 'Cancel still leaves'); }
  // system check and activity
  await page.click('#nav button[data-view=system]');
  await page.waitForSelector('.checks li');
  const sys = await page.textContent('.checks');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-system.png', fullPage: true });
  ok(/All 12 tables are locked/.test(sys) && /Every hour; last ran just now/.test(sys) && /1 app did not answer its last check/.test(sys) && /Visited just now/.test(sys), 'System check shows security, version checks, failing apps and keep-awake', sys);
  await page.click('#nav button[data-view=activity]');
  await page.waitForSelector('.acts-list li');
  ok((await page.textContent('.acts-list')).includes('Saved ' + XSS) && !(await page.evaluate(() => window.__pwned)), 'Activity lists changes, as text');

  // sign out
  await page.click('#signout');
  await page.waitForSelector('form.signin');
  ok(/You are signed out/.test(await page.textContent('form.signin .err')), 'Sign out returns to the sign-in');
  ok(errs.length === 0, 'no errors in the page, and nothing blocked by the security policy', errs.join(' | '));
  await ctx.close();
}
{ // an ended session: the next action asks to sign in again
  const { ctx, page, db } = await open();
  await signIn(page);
  await page.waitForSelector('.apps .app');
  await page.unroute(`${SB}/**`);
  await page.route(`${SB}/rest/v1/rpc/**`, (r) => r.fulfill({ status: 401, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ code: 'PGRST301', message: 'JWT expired' }) }));
  await page.route(`${SB}/auth/v1/**`, (r) => r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } }));
  await page.click('#nav button[data-view=system]');
  await page.waitForSelector('form.signin');
  ok(/Sign in again/.test(await page.textContent('form.signin .err')), 'an ended sign-in shows the sign-in with "Sign in again", not a raw error');
  await ctx.close();
}
{ // review findings: an add never overwrites; Bring back asks first; Check now's refresh leaves the edit form alone
  const { ctx, page, db } = await open();
  await page.clock.install();
  await page.reload();
  await signIn(page);
  await page.waitForSelector('.apps .app');
  // another tab added "newapp" since this list was loaded
  db.apps.push({ id: 'newapp', name: 'Theirs', tagline: '', colour: '#123456', icon_url: null, open_url: 'https://theirs.example.org', listed: true, removed_at: null, position: 30, version_source: 'none', checks: [], stars_n: 0, pending: 0 });
  await page.click('text=Add an app');
  await page.click('text=Use a link instead');
  await page.fill('#appLink', 'https://newapp.example.org');
  await page.click('text=Continue');
  await page.waitForSelector('.preview');
  await page.click('form button[type=submit]');
  await page.waitForSelector('.apps .app:has-text("NewApp")');
  ok(db.apps.find((a) => a.id === 'newapp').name === 'Theirs' && db.apps.find((a) => a.id === 'newapp-2')?.name === 'NewApp', 'a name taken since the list loaded gets the next free one, and the other app is untouched');
  if (await page.isVisible('text=Back to the apps')) await page.click('text=Back to the apps');
  await page.waitForSelector('.apps .app');

  await page.click('text=Check now');
  await page.click('button[aria-label="Edit TimeMaster"]');
  await page.fill('#appName', 'TimeMaster Pro');
  await page.clock.runFor(70000);
  ok(await page.isVisible('#appName') && await page.inputValue('#appName') === 'TimeMaster Pro', 'the list refreshing after Check now does not wipe an app being edited');
  if (await page.isVisible('text=Back to the apps')) await page.click('text=Back to the apps');
  await page.waitForSelector('.apps .app');

  await page.click('text=Remove VoxPulse');
  await page.click('#cfYes');
  await page.waitForSelector('text=Bring VoxPulse back');
  await page.click('text=Bring VoxPulse back');
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => document.querySelector('#confirm').open) && /VoxPulse/.test(await page.textContent('#confirm')), 'Bring back asks first, naming the app');
  if (await page.evaluate(() => document.querySelector('#confirm').open)) await page.click('#cfNo');
  await page.waitForTimeout(300);
  ok(!db.calls.some((c) => c.startsWith('lx_set_listed:{"p_app":"voxpulse","p_listed":true')), 'and Cancel brings nothing back');

  // 30 minutes away with a confirmation open: signed out, and the confirmation is gone
  await page.waitForSelector('text=Hide TimeMaster');
  await page.click('text=Hide TimeMaster');
  await page.clock.runFor(31 * 60000);
  await page.waitForSelector('form.signin');
  ok(!(await page.evaluate(() => document.querySelector('#confirm').open)), 'signing out closes any open confirmation');

  // away for 31 minutes with the page closed: opening it again asks to sign in
  await signIn(page);
  await page.waitForSelector('.apps .app');
  await page.evaluate(() => localStorage.setItem('lx-engine-last', String(Date.now() - 31 * 60000)));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('form.signin') || document.querySelector('.apps .app'));
  ok(!!(await page.$('form.signin')) && /30 minutes away/.test(await page.textContent('form.signin .err')), 'reopening the Engine Room after 30 minutes away asks to sign in again');
  await ctx.close();
}
{
  const robots = await readFile(join(DIST, 'robots.txt'), 'utf8');
  ok(!/engine/.test(robots), 'robots.txt does not point at the Engine Room (its pages say noindex themselves)');
}
{ // review findings: a slow answer never paints over another section or the sign-in; filters never hide in the background
  const { ctx, page, db } = await open();
  await signIn(page);
  await page.waitForSelector('.apps .app');
  await page.click('text=1 review waiting');
  await page.waitForSelector('.rev');
  ok(await page.inputValue('#revApp') === 'timemaster', 'an app\u2019s "review waiting" opens the reviews of that app');
  await page.selectOption('#revApp', 'voxpulse');
  await page.click('#nav button[data-view=apps]'); await page.waitForSelector('.apps .app');
  await page.click('text=1 review waiting'); await page.waitForSelector('.rev');
  ok(await page.inputValue('#revApp') === 'timemaster' && /TimeMaster/.test(await page.textContent('.rev')), 'even after the list was filtered to another app');

  await page.fill('#revSearch', 'great');
  await page.click('.seg >> text=Published'); // within the pause that waits for typing to stop
  await page.waitForTimeout(500);
  ok(await page.inputValue('#revSearch') === 'great', 'a search typed just before changing tab stays in the box, never hidden');

  db.reviewsDown = true;
  await page.click('.seg >> text=Waiting');
  await page.waitForSelector('text=Try again');
  db.reviewsDown = false;
  await page.fill('#revSearch', ''); await page.waitForTimeout(500);
  ok((await page.locator('.rev').count()) > 0, 'a failed answer offers Try again, and the section recovers');

  db.slowApps = true;
  await page.click('#nav button[data-view=apps]');
  await page.click('#nav button[data-view=activity]');
  await page.waitForTimeout(1300);
  ok(await page.textContent('main h1') === 'Activity', 'a slow Apps answer never paints over the section you moved to');
  await page.click('#nav button[data-view=apps]');
  await page.click('#signout');
  await page.waitForTimeout(1300);
  ok(!!(await page.$('form.signin')), 'nor over the sign-in after signing out');
  db.slowApps = false;
  await signIn(page);
  await page.waitForSelector('.apps .app');
  await page.click('#nav button[data-view=reviews]'); await page.waitForSelector('.rev');
  ok(await page.inputValue('#revApp') === '' && await page.inputValue('#revSearch') === '', 'signing out clears every search and filter');
  await ctx.close();
}
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
for (const [opts, want, good, label] of [
  [{ copy: null, saved: null }, /No copy has been made yet/, false, 'Weekly copy: none yet says so'],
  [{ copy: daysAgo(3), saved: daysAgo(4) }, /Made by itself every Sunday; last 3 days ago\. You saved one to a computer 4 days ago/, true, 'Weekly copy: made and saved lately is green'],
  [{ copy: daysAgo(3), saved: null }, /Save one to this computer/, false, 'Weekly copy: never saved to a computer asks for it'],
  [{ copy: daysAgo(20), saved: daysAgo(4) }, /last 20 days ago.*overdue/, false, 'Weekly copy: older than 8 days is called overdue'],
]) {
  const { ctx, page } = await open(1180, opts);
  await signIn(page);
  await page.waitForSelector('.apps .app');
  await page.click('#nav button[data-view=system]');
  await page.waitForSelector('.checks li');
  const row = await page.evaluate(() => { const li = [...document.querySelectorAll('.checks li')].find((x) => /Weekly copy/.test(x.textContent)); return { text: li.textContent, ok: !!li.querySelector('.dot.ok') }; });
  ok(want.test(row.text) && row.ok === good && !/secret|LX_|GitHub/.test(row.text), label, JSON.stringify(row));
  await ctx.close();
}
for (const [visit, want, good, label] of [
  [daysAgo(2), /Visited 2 days ago|Visited 48 h ago/, true, 'Kept awake: a visit two days ago is green, as it comes every other day'],
  [daysAgo(5), /Visited 5 days ago.*overdue/, false, 'Kept awake: five days without one is called overdue'],
  [null, /first visit/, false, 'Kept awake: none yet says so'],
]) {
  const { ctx, page, db } = await open(1180, { visit });
  db.githubBusy = true;
  await signIn(page); await page.waitForSelector('.apps .app');
  await page.click('#nav button[data-view=system]'); await page.waitForSelector('.checks li');
  const row = await page.evaluate(() => { const li = [...document.querySelectorAll('.checks li')].find((x) => /Kept awake/.test(x.textContent)); return { text: li.textContent, ok: !!li.querySelector('.dot.ok') }; });
  ok(want.test(row.text) && row.ok === good && !db.calls.some((c) => /^github:/.test(c)), label + ', and GitHub is never asked', JSON.stringify(row));
  await ctx.close();
}
{ // one button saves everything to the computer
  const { ctx, page, db } = await open(1180, { saved: null });
  await signIn(page);
  await page.waitForSelector('.apps .app');
  await page.click('#nav button[data-view=system]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Save a copy to this computer')]);
  const raw = await readFile(await dl.path(), 'utf8'), body = JSON.parse(raw);
  ok(!raw.includes("'") && /It's great/.test(body.ratings[0].review), 'the file has no bare apostrophe, so a review can never break out of the command that puts it back');
  ok(/^LetxCode copy \d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()) && body.what === 'LetxCode copy' && body.apps.length === 2 && db.calls.includes('lx_copy_data:{"p_id":5}'), 'one button saves a copy of everything to the computer', dl.suggestedFilename());
  await page.waitForFunction(() => /You saved one to a computer just now/.test(document.querySelector('.checks')?.textContent || ''));
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-system.png', fullPage: true });
  db.copyFails = true;
  await page.click('text=Save a copy to this computer');
  await page.waitForSelector('.toast.bad.show');
  ok(await page.isEnabled('text=Save a copy to this computer'), 'a copy that fails says so and the button works again');
  await ctx.close();
}
for (const w of [320, 390, 1440]) { // the banner never hides what is under it on a phone
  const { ctx, page } = await open(w);
  await page.route('**/engine/version.json*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: '9.0.0', notes: [{ version: '9.0.0', items: ['New'] }] }) }));
  await page.reload(); await signIn(page); await page.waitForSelector('.apps .app');
  await page.waitForSelector('#update.show'); await page.waitForTimeout(500);
  const hidden = await page.evaluate(() => { const u = document.querySelector('#update').getBoundingClientRect();
    return [...document.querySelectorAll('.top button:not(.hide), .nav button')].filter((b) => { const r = b.getBoundingClientRect(); return r.left < u.right && r.right > u.left && r.top < u.bottom && r.bottom > u.top; }).length; });
  ok(hidden === 0 && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}px: the banner covers no button`, String(hidden));
  ok(/new version/i.test(await page.textContent('#say')), 'and a screen reader is told');
  await page.click('#update >> text=Later');
  ok(await page.evaluate(() => document.activeElement?.id === 'main'), 'and the keyboard stays on the page after Later');
  await ctx.close();
}
{ // the update banner
  const live = JSON.parse(await readFile(join(DIST, 'engine/version.json'), 'utf8'));
  const src = await readFile(join(DIST, 'engine/engine.js'), 'utf8');
  ok(new RegExp(`const APP_VERSION = '${live.version.replaceAll('.', '\\.')}'`).test(src) && live.notes[0].version === live.version, 'the version file and the page agree on the version');
  const { ctx, page, db, errs } = await open();
  let next = { ...live }; let down = false;
  await page.route('**/engine/version.json*', (r) => down ? r.abort() : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(next) }));
  await page.clock.install(); await page.reload();
  await signIn(page); await page.waitForSelector('.apps .app');
  await page.clock.runFor(6 * 60000); await page.waitForTimeout(200);
  ok(!(await page.$('#update')), 'no banner while this is the newest version');
  next = { version: '9.0.0', date: '2027-01-01', notes: [{ version: '9.0.0', items: ['Something new ' + XSS] }, { version: live.version, items: ['Old news'] }] };
  await page.clock.runFor(5 * 60000 + 1000);
  await page.waitForSelector('#update.show');
  ok(/A new version of the Engine Room is ready/.test(await page.textContent('#update')), 'a new version drops a banner from the top within five minutes, without reloading');
  await page.click('#update >> text=What\u2019s new');
  const notes = await page.textContent('#update');
  ok(notes.includes('Something new ' + XSS) && !/Old news/.test(notes) && !(await page.evaluate(() => window.__pwned)), 'What\u2019s new lists only what this page does not have, as plain text');
  await page.clock.runFor(1000);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-update.png' });
  await page.click('#update >> text=Later');
  await page.clock.runFor(5 * 60000); await page.waitForTimeout(150);
  ok(!(await page.$('#update.show')), 'Later puts it away');
  await page.clock.runFor(11 * 60000);
  await page.waitForSelector('#update.show');
  ok(true, 'and it asks again after 15 minutes');

  // never loses typing
  await page.click('button[aria-label="Edit TimeMaster"]');
  await page.fill('#appName', 'Half typed');
  await page.click('#update >> text=Refresh');
  await page.waitForFunction(() => document.querySelector('#confirm').open);
  ok(/not saved/.test(await page.textContent('#confirm')), 'Refresh asks first when a form has unsaved typing');
  await page.click('#cfNo');
  ok(await page.inputValue('#appName') === 'Half typed', 'and Keep editing keeps it');
  await page.click('text=Back to the apps'); await page.waitForSelector('.apps .app');

  down = true;
  await page.click('#update >> text=Refresh');
  await page.waitForSelector('.toast.bad.show');
  ok(await page.isVisible('.apps .app'), 'with no connection, Refresh says so and nothing is lost');
  down = false;
  await page.click('#nav button[data-view=reviews]'); await page.waitForSelector('.rev');
  next = { ...live };   // the page that comes back is the new one
  await Promise.all([page.waitForEvent('load'), page.click('#refresh')]);
  await page.waitForSelector('.rev');
  await page.waitForFunction(() => /up to date/i.test(document.querySelector('#toast').textContent));
  ok(!(await page.$('form.signin')) && await page.getAttribute('#nav button[data-view=reviews]', 'aria-current') === 'page', 'the Refresh button in the top bar keeps you signed in, on the same section, and says it is up to date');
  await page.evaluate(() => localStorage.setItem('lx-engine-seen', '1.0.0')); await page.reload();
  await page.waitForSelector('#update.show');
  ok(new RegExp(`Updated to version ${live.version}`).test(await page.textContent('#update')), 'the first opening after an update says what changed');
  await page.click('#update >> text=Close');
  await page.reload(); await page.waitForSelector('.apps .app'); await page.clock.runFor(4000);
  ok(!(await page.$('#update')), 'once');
  ok(!errs.length, 'and none of it raises an error', errs.join(' | '));
  await ctx.close();
}
{ // its own icon, in every size a browser, a phone and a desktop ask for
  const { ctx, page } = await open();
  const r = await page.evaluate(async () => {
    const size = async (u) => { const x = await fetch(u); if (!x.ok) return 0; try { return (await createImageBitmap(await x.blob())).width; } catch { return -1; } };
    const links = [...document.querySelectorAll('link[rel=icon],link[rel=apple-touch-icon]')].map((l) => ({ href: l.getAttribute('href'), says: parseInt(l.sizes.value, 10) || 0 }));
    for (const l of links) l.real = /svg$/.test(l.href) ? (await fetch(l.href)).ok : await size(l.href);
    const ml = document.querySelector('link[rel=manifest]'); const m = ml ? await (await fetch(ml.href)).json() : null;
    const man = []; for (const i of m?.icons || []) man.push({ says: parseInt(i.sizes, 10), real: await size(new URL(i.src, ml.href)), purpose: i.purpose });
    return { links, name: m?.name, man, touch: await size('/apple-touch-icon.png'), shared: document.querySelector('.top .brand img').getAttribute('src') };
  });
  ok(r.links.length >= 4 && r.links.every((l) => l.real === true || l.real === l.says) && r.links.some((l) => l.says === 180), 'the Engine Room has its own icon for the tab and for a phone, each the size it says', JSON.stringify(r.links));
  ok(r.name === 'LetxCode Engine Room' && r.man.every((i) => i.real === i.says) && [192, 512].every((n) => r.man.some((i) => i.says === n)) && r.man.some((i) => i.purpose === 'maskable'), 'it can be put on a home screen or desktop, with the right picture', JSON.stringify(r.man));
  const ico = await fetch('http://localhost:8151/favicon.ico');   // Playwright itself turns away this one address
  ok(ico.status === 200 && r.touch === 180, 'the LetxCode Apps page has one everywhere browsers look too', JSON.stringify(r));
  ok(!/\.\.\/icon\.png/.test(r.shared), 'and the header shows the Engine Room\u2019s own');
  await ctx.close();
}
{ // updates set to follow a private GitHub project (or one with no releases), as happened to Sankofa Schools
  const { ctx, page, db } = await open();
  Object.assign(db.apps[1], { version_source: 'github', version_url: null, github_repo: 'Zilentzoul/private-one', open_url: 'https://newapp.example.org/', checks: [{ at: new Date().toISOString(), ok: false, message: "Couldn't reach GitHub (404)" }] });
  await signIn(page); await page.waitForSelector('.apps .app');
  const t = await page.textContent('.apps .app:nth-child(2)');
  ok(/no public releases/i.test(t) && /Edit/.test(t) && !/404/.test(t), 'the card says what is wrong and what to press, not a number', t);
  await page.click('button[aria-label="Edit VoxPulse"]'); await page.waitForSelector('#appName');
  await page.click('main form button[type=submit]'); await page.waitForSelector('.apps .app');
  const saved = JSON.parse(db.calls.filter((c) => c.startsWith('lx_save_app:')).pop().slice(12)).p;
  ok(saved.version_source === 'file' && saved.version_url === 'https://newapp.example.org/assets/version.json', 'saving finds the version file on its own site and follows that instead', JSON.stringify(saved));
  ok(/its own site/.test(await page.textContent('#toast')), 'and says so', await page.textContent('#toast'));
  // no version file either: said before anything is saved
  Object.assign(db.apps[1], { version_source: 'github', version_url: null, open_url: 'https://noversion.example.org/' });
  await page.reload(); await page.waitForSelector('.apps .app'); const n = db.calls.filter((c) => c.startsWith('lx_save_app:')).length;
  await page.click('button[aria-label="Edit VoxPulse"]'); await page.waitForSelector('#appName'); await page.click('main form button[type=submit]');
  await page.waitForFunction(() => /no public releases/i.test(document.querySelector('main form .err').textContent));
  ok(db.calls.filter((c) => c.startsWith('lx_save_app:')).length === n && await page.evaluate(() => document.querySelector('main details.more').open), 'with neither, it says so and saves nothing that would show red');
  // the site or GitHub in trouble is not the same as "not there": the choice is kept
  db.githubSick = true; await page.click('main form button[type=submit]'); await page.waitForSelector('.apps .app');
  const last = () => JSON.parse(db.calls.filter((c) => c.startsWith('lx_save_app:')).pop().slice(12)).p;
  ok(last().version_source === 'github' && db.calls.filter((c) => c.startsWith('lx_save_app:')).length === n + 1, 'GitHub having trouble never changes what you chose'); db.githubSick = false;
  db.apps[1].open_url = 'https://gone.example.org/'; await page.reload(); await page.waitForSelector('.apps .app'); await page.click('button[aria-label="Edit VoxPulse"]'); await page.fill('#appName', 'Vox renamed'); await page.click('main form button[type=submit]');
  await page.waitForSelector('.apps .app'); ok(last().name === 'Vox renamed', 'nor does its site being away stop a new name from saving');
  db.apps[1].open_url = 'https://noversion.example.org/'; db.slowRelease = true; await page.reload(); await page.waitForSelector('.apps .app'); await page.click('button[aria-label="Edit Vox renamed"]'); await page.waitForSelector('#appName'); await page.click('main form button[type=submit]'); await page.click('text=Back to the apps');
  await page.waitForFunction(() => /was not saved/.test(document.querySelector('#toast').textContent)); ok(true, 'leaving while it checks still says when nothing was saved'); db.slowRelease = false;
  await page.click('button[aria-label="Edit Vox renamed"]'); await page.waitForSelector('#appName');
  // GitHub away: the choice is kept
  db.githubDown = true; await page.click('main form button[type=submit]'); await page.waitForSelector('.apps .app');
  ok(JSON.parse(db.calls.filter((c) => c.startsWith('lx_save_app:')).pop().slice(12)).p.version_source === 'github', 'and when GitHub cannot be asked, your choice is saved as it is');
  await ctx.close();
}
{ // a QR code for each app, to print or share
  const { ctx, page, errs } = await open();
  await signIn(page); await page.waitForSelector('.apps .app');
  await page.click('button[aria-label="QR code for TimeMaster"]'); await page.waitForSelector('#qr[open] .qr svg');
  ok(await readQr(br, await page.locator('#qr .qr').screenshot()) === 'https://letxcode-apps.netlify.app/#/app/timemaster', 'each app shown in the launcher has a QR code that opens it on a phone');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-qr.png' });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#qrSave')]);
  ok(dl.suggestedFilename() === 'TimeMaster QR code.png' && await readQr(br, await readFile(await dl.path())) === 'https://letxcode-apps.netlify.app/#/app/timemaster', 'saved as a picture that scans');
  await page.click('#qr >> text=Close'); await page.click('text=Hide VoxPulse'); await page.click('#cfYes'); await page.waitForSelector('text=Show VoxPulse');
  ok(!(await page.$('button[aria-label="QR code for VoxPulse"]')), 'an app people cannot see has none'); ok(!errs.length, 'no errors', errs.join(' | '));
  await ctx.close();
}
{ // star-only ratings, a line for each connection
  const { ctx, page, db } = await open();
  const now = new Date().toISOString();
  db.starsOnly = [{ id: 40, ids: Array.from({ length: 12 }, (_, i) => 40 - i), n: 12, app_id: 'voxpulse', app: 'VoxPulse', stars: 1, review: '', name: '', status: 'published', at: now }, { id: 9, ids: [9], n: 1, app_id: 'timemaster', app: 'TimeMaster', stars: 5, review: '', name: '', status: 'published', at: now }];
  await signIn(page); await page.waitForSelector('.apps .app');
  await page.click('#nav button[data-view=reviews]'); await page.waitForSelector('.rev');
  await page.click('.seg >> text=Stars only'); await page.waitForFunction(() => /12 ratings from one connection/.test(document.querySelector('main').textContent));
  ok((await page.locator('.rev').count()) === 2, 'Reviews has Stars only, and many from one connection are one line');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-stars.png' });
  await page.click('.rev >> text=Stop counting all 12'); await page.waitForFunction(() => document.querySelector('#confirm').open);
  ok(/12 ratings/.test(await page.textContent('#confirm')) && /VoxPulse/.test(await page.textContent('#confirm')), 'it asks first, naming the app and how many');
  await page.click('#cfYes'); await page.waitForFunction(() => /no longer count/.test(document.querySelector('#toast').textContent));
  ok(db.calls.some((c) => /^lx_moderate:/.test(c) && /"p_action":"hide"/.test(c) && JSON.parse(c.slice(12)).p_ids.length === 12), 'and takes them all out of the score');
  await ctx.close();
}
{ // search and filters: Apps, Reviews, Activity
  const { ctx, page, db } = await open();
  await signIn(page);
  await page.waitForSelector('.apps .app');
  await page.fill('#appSearch', 'vox');
  await page.waitForFunction(() => document.querySelectorAll('.apps .app').length === 1);
  ok(/VoxPulse/.test(await page.textContent('.apps')) && /1 of 2/.test(await page.textContent('#appCount')), 'Apps: the search keeps only the apps that match, and says how many');
  ok(await page.evaluate(() => document.activeElement?.id === 'appSearch'), 'and typing never loses the search box');
  ok(await page.isDisabled('button[aria-label="Move VoxPulse up"]') && /Clear the search/.test(await page.textContent('main')), 'while searching, the order arrows rest and say why');
  await page.fill('#appSearch', 'nothing like this');
  await page.waitForFunction(() => /No apps match/.test(document.querySelector('main').textContent));
  await page.click('text=Clear the search');
  await page.waitForFunction(() => document.querySelectorAll('.apps .app').length === 2);
  ok(await page.inputValue('#appSearch') === '', 'a search with no match says so, and Clear the search brings every app back');
  await page.click('#appFilter button[data-f="failing"]');
  await page.waitForFunction(() => document.querySelectorAll('.apps .app').length === 1);
  ok(/VoxPulse/.test(await page.textContent('.apps')), 'the Not answering filter shows only apps whose last check failed');
  await page.click('#appFilter button[data-f="hidden"]');
  await page.waitForFunction(() => document.querySelectorAll('.apps .app').length === 0);
  ok(/No apps are hidden/.test(await page.textContent('main')), 'the Hidden filter says so when no app is hidden');
  await page.click('#appFilter button[data-f="all"]');

  await page.click('#nav button[data-view=reviews]');
  await page.waitForSelector('.rev');
  ok((await page.locator('.rev').count()) === 2, 'Reviews lists every waiting review');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-reviews.png' });
  await page.selectOption('#revApp', 'voxpulse');
  await page.waitForFunction(() => document.querySelectorAll('.rev').length === 1);
  ok(/Ama/.test(await page.textContent('.rev')) && db.calls.some((c) => c.includes('"p_app":"voxpulse"')), 'the app filter asks the database for one app\u2019s reviews');
  await page.selectOption('#revApp', '');
  await page.selectOption('#revStars', '5');
  await page.waitForFunction(() => document.querySelectorAll('.rev').length === 1 && /Great for our timetable/.test(document.querySelector('.rev').textContent));
  ok(db.calls.some((c) => c.includes('"p_stars":5')), 'the stars filter keeps one number of stars');
  await page.selectOption('#revStars', '');
  await page.fill('#revSearch', 'slow');
  await page.waitForFunction(() => document.querySelectorAll('.rev').length === 1 && /Counting was slow/.test(document.querySelector('.rev').textContent));
  ok(await page.evaluate(() => document.activeElement?.id === 'revSearch'), 'searching reviews by words keeps the box in use');
  // a slow answer to an earlier search arrives after a newer one
  db.slow = 'great';
  await page.fill('#revSearch', 'great'); await page.waitForTimeout(400);
  await page.fill('#revSearch', 'slow'); await page.waitForTimeout(1500);
  ok(/Counting was slow/.test(await page.textContent('.rev')) && (await page.locator('.rev').count()) === 1, 'a slow answer to an earlier search never replaces the newer one');
  await page.fill('#revSearch', 'never said');
  await page.waitForFunction(() => /No reviews match/.test(document.querySelector('main').textContent));
  ok((await page.locator('.rev').count()) === 0, 'a search with no match says so');

  await page.click('#nav button[data-view=activity]');
  await page.waitForSelector('.acts-list li');
  ok((await page.locator('.acts-list li').count()) === 5, 'Activity lists every change');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-activity.png' });
  await page.selectOption('#actKind', 'reviews');
  await page.waitForFunction(() => document.querySelectorAll('.acts-list li').length === 1);
  ok(/Published 1 review/.test(await page.textContent('.acts-list')), 'the kind filter keeps review changes only');
  await page.selectOption('#actKind', 'all');
  await page.fill('#actSearch', 'voxpulse');
  await page.waitForFunction(() => document.querySelectorAll('.acts-list li').length === 1);
  ok(/Checked VoxPulse\u2019s version/.test(await page.textContent('.acts-list')), 'searching Activity finds the changes that mention the words');
  await ctx.close();
}
for (const w of [320, 390, 768, 1024, 1440, 1920]) { // the sign-in at every width
  const { ctx, page } = await open(w);
  await page.waitForSelector('form.signin');
  await page.waitForFunction(() => document.querySelectorAll('.live li').length > 0);
  await page.waitForTimeout(150);
  if (process.env.SHOTS && [390, 1440, 1920].includes(w)) await page.screenshot({ path: `${process.env.SHOTS}/er-signin-${w}.png`, fullPage: true });
  const r = await page.evaluate(() => {
    const W = document.documentElement.clientWidth; const out = []; const small = [];
    for (const e of document.querySelectorAll('main *')) { if (e.closest('.sk svg')) continue;   // a sketch is four copies behind a window one copy wide
      const b = e.getBoundingClientRect(); if (!b.width) continue;
      if (b.right > W + 1) out.push(e.tagName + '.' + e.className);
      if (e.matches('button, input') && (b.height < 24 || b.width < 24)) small.push(e.tagName);
    }
    const f = document.querySelector('form.signin').getBoundingClientRect(), s = document.querySelector('.side').getBoundingClientRect();
    return { scroll: document.documentElement.scrollWidth > W + 1, out: out.slice(0, 3), small, side: W >= 1000 ? s.right <= f.left + 1 && s.height >= innerHeight - 2 : f.bottom <= s.top + 1, header: getComputedStyle(document.querySelector('.top')).display };
  });
  ok(!r.scroll && !r.out.length && !r.small.length, `${w}px sign-in: nothing past the edge, nothing too small to tap`, JSON.stringify(r));
  ok(r.side && r.header === 'none', `${w}px sign-in: ${w >= 1000 ? 'the apps in the launcher fill the left of the screen, the form the right' : 'the form comes first, the apps below'}`, JSON.stringify(r));
  const txt = await page.textContent('main');
  ok(/Version 2\.11\.2/.test(txt) && txt.includes(XSS) && !(await page.evaluate(() => window.__pwned)), `${w}px sign-in: the launcher's apps are listed, as text`);
  await page.waitForFunction(() => [...document.querySelectorAll('.live img')].every((i) => i.complete));
  ok(await page.evaluate(() => { const i = [...document.querySelectorAll('.live img')]; return i.length === 2 && i.every((x) => x.naturalWidth > 0); }), `${w}px sign-in: each app shows its own icon`);
  await ctx.close();
}
{ // Show and Hide the password
  const { ctx, page } = await open();
  await page.fill('#password', 'secret-words');
  await page.click('.reveal');
  ok(await page.getAttribute('#password', 'type') === 'text' && await page.getAttribute('.reveal', 'aria-pressed') === 'true', 'Show reveals the password');
  await page.click('.reveal');
  ok(await page.getAttribute('#password', 'type') === 'password', 'and Hide hides it again');
  ok(await page.getAttribute('#password', 'spellcheck') === 'false' && await page.getAttribute('#password', 'autocapitalize') === 'off', 'the password is never sent to a spell checker');
  await page.click('.reveal');
  await page.fill('#login', 'owner@example.com');
  await page.click('form.signin button[type=submit]');
  ok(await page.getAttribute('#password', 'type') === 'password' || !(await page.$('#password')), 'a shown password is hidden again before it is sent, so the browser never keeps it as plain text');
  ok(await page.evaluate(() => [...document.querySelectorAll('main h1, main h2')].map((h) => h.tagName).join(',').startsWith('H1')), 'the page\u2019s first heading is its h1');
  await ctx.close();
}
{ // a username, chosen on Account, signs in from then on
  const { ctx, page, db, errs } = await open();
  await signIn(page); await page.waitForSelector('.apps .app');
  ok(await page.textContent('#who') === 'owner@example.com', 'with no username the top bar shows the email');
  await page.click('#nav button[data-view=account]'); await page.waitForSelector('#username');
  await page.fill('#username', 'felix letx'); await page.click('button:has-text("Save the username")');
  await page.waitForFunction(() => /without spaces/.test(document.querySelector('#userForm .err').textContent));
  ok(true, 'a username that cannot be used says what is allowed');
  await page.fill('#username', 'Felix'); await page.click('button:has-text("Save the username")');
  await page.waitForFunction(() => document.querySelector('#who').textContent === 'Felix');
  ok(db.username === 'Felix' && /Felix/.test(await page.textContent('#toast')), 'a good one is saved, and shown in the top bar at once');
  await page.click('#signout'); await page.waitForSelector('form.signin');
  ok(/Username or email/.test(await page.textContent('form.signin')) && await page.getAttribute('#login', 'type') === 'text' && await page.getAttribute('#login', 'autocomplete') === 'username', 'the sign-in asks for a username or email');
  const say = async (login, pw) => { await page.fill('#login', login); await page.fill('#password', pw); await page.click('form.signin button[type=submit]'); await page.waitForFunction(() => { const b = document.querySelector('form.signin button[type=submit]'); return !b || (!b.disabled && document.querySelector('form.signin .err').textContent); }); return page.textContent('form.signin .err'); };
  const a = await say('felix', 'wrong'), b = await say('nobody', 'wrong'), c = await say('owner@example.com', 'wrong');
  ok(/do not match/.test(a) && a === b && b === c, 'a wrong password, an unknown username and a wrong email all get the same words', [a, b, c].join(' / '));
  db.paused = true; ok(/15 minutes/.test(await say('felix', 'right-password')) && /email/.test(await page.textContent('form.signin .err')), 'too many wrong tries says how long to wait, and that the email still works'); db.paused = false;
  await page.fill('#login', ' FELIX '); await page.fill('#password', 'right-password'); await page.click('form.signin button[type=submit]');
  await page.waitForSelector('.apps .app'); ok(await page.textContent('#who') !== '', 'the username signs in, whatever the capitals');
  await page.click('#nav button[data-view=activity]'); await page.waitForSelector('.acts-list li'); await page.selectOption('#actKind', 'signin');
  await page.waitForFunction(() => document.querySelectorAll('.acts-list li').length === 2);
  ok(/Changed the password/.test(await page.textContent('.acts-list')) && /Changed the username/.test(await page.textContent('.acts-list')), 'Activity shows both, under Sign-in');
  ok(!errs.length, 'nothing in the console', errs.join(' | ')); await ctx.close();
}
{ // changing the password on Account
  const { ctx, page, db } = await open();
  await signIn(page); await page.waitForSelector('.apps .app'); await page.click('#nav button[data-view=account]'); await page.waitForSelector('#pwNow');
  const go = async (a, b, c) => { await page.fill('#pwNow', a); await page.fill('#pwNew', b); await page.fill('#pwAgain', c); await page.click('button:has-text("Change the password")'); await page.waitForFunction(() => !document.querySelector('#passForm button[type=submit]').disabled && (document.querySelector('#passForm .err').textContent || !document.querySelector('#pwNow').value)); return page.textContent('#passForm .err'); };
  ok(/10 characters/.test(await go('right-password', 'short', 'short')), 'a short new password is refused'); ok(/not the same/.test(await go('right-password', 'a-new-password-1', 'a-new-password-2')), 'so are two that differ');
  ok(/current password is not right/.test(await go('wrong', 'a-new-password-1', 'a-new-password-1')) && db.password === 'right-password', 'the current password is checked first, and nothing changes when it is wrong');
  ok(/have now/.test(await go('right-password', 'right-password', 'right-password')), 'the same password again is refused in plain words');
  ok(await go('right-password', 'a-new-password-1', 'a-new-password-1') === '' && db.password === 'a-new-password-1', 'a good one is saved');
  ok(db.calls.includes('logout:others') && db.calls.some((c) => c.startsWith('lx_password_changed')), 'every other sign-in is ended, and Activity is told');
  ok(!db.calls.some((c) => /lx_(?!sign_in)/.test(c) && /a-new-password|right-password/.test(c)), 'no password is ever sent to the database\u2019s own functions');
  ok(await page.inputValue('#pwNew') === '' && await page.isVisible('#nav'), 'the boxes are emptied and you stay signed in'); await ctx.close();
}
const LINK = '#access_token=link-tok&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery';
{ // a forgotten password: asking for the link
  const { ctx, page, db } = await open();
  await page.fill('#login', 'owner@example.com'); await page.click('button:has-text("Forgot your password?")'); await page.waitForSelector('#resetEmail');
  ok(await page.inputValue('#resetEmail') === 'owner@example.com', 'Forgot your password? carries over an email already typed');
  await page.fill('#resetEmail', 'felix'); await page.click('button:has-text("Send the link")');
  ok(/email address, not the username/.test(await page.textContent('form.signin .err')) && !db.calls.some((c) => c.startsWith('recover')), 'a username there is explained, and nothing is sent');
  await page.fill('#resetEmail', ' Owner@Example.com '); await page.click('button:has-text("Send the link")'); await page.waitForFunction(() => /on its way/.test(document.querySelector('form.signin').textContent));
  ok(db.calls.includes(`recover:owner@example.com:${BASE}`), 'the link is asked for, to come back to this Engine Room', db.calls.join());
  ok(/If that is the owner/.test(await page.textContent('form.signin')), 'the answer does not say whether the email is right');
  db.recover = 'soon'; await page.click('form.signin button[type=submit]'); await page.waitForFunction(() => /41 seconds/.test(document.querySelector('form.signin .err').textContent)); ok(true, 'asking again too soon says how long to wait');
  db.recover = 'many'; await page.click('form.signin button[type=submit]'); await page.waitForFunction(() => /an hour/.test(document.querySelector('form.signin .err').textContent)); ok(true, 'and so does asking too often');
  await page.click('button:has-text("Back to sign in")'); ok(await page.isVisible('#login') && await page.isVisible('#password'), 'Back to sign in goes back'); await ctx.close();
}
{ // a forgotten password: arriving from the email, on a browser never used before
  const { ctx, page, db, errs } = await open();
  await page.goto('about:blank'); await page.goto(BASE + LINK); await page.waitForSelector('#rPass');
  ok(!/access_token/.test(page.url()), 'the link\u2019s secret part is taken out of the address bar'); ok(await page.isHidden('#nav') && !db.calls.some((c) => c.startsWith('lx_admin_apps')), 'the link opens only the new password form, not the Engine Room');
  await page.reload(); await page.waitForSelector('#rPass'); ok(true, 'reloading the page keeps the form');
  await page.fill('#rPass', 'brand-new-words'); await page.fill('#rAgain', 'other-new-words'); await page.click('button:has-text("Save the new password")'); ok(/not the same/.test(await page.textContent('form.signin .err')), 'two that differ are refused');
  db.userDown = true; await page.fill('#rAgain', 'brand-new-words'); await page.click('button:has-text("Save the new password")'); await page.waitForFunction(() => /could not be reached/.test(document.querySelector('form.signin .err').textContent)); ok(await page.inputValue('#rPass') === 'brand-new-words', 'a dropped connection says so and keeps what was typed'); db.userDown = false;
  await page.click('button:has-text("Save the new password")'); await page.waitForSelector('.apps .app');
  ok(db.password === 'brand-new-words' && db.calls.includes('logout:others'), 'the new password is saved, every other sign-in ends, and the Engine Room opens');
  await page.reload(); await page.waitForSelector('.apps .app'); ok(true, 'and it is an ordinary sign-in from then on');
  await page.goto('about:blank'); await page.goto(BASE + LINK); await page.waitForFunction(() => document.querySelector('#login, #rPass, .apps .app')); ok(!(await page.$('#rPass')), 'the same link again, from the browser\u2019s history, opens no form'); ok(!errs.length, 'nothing in the console', errs.join(' | ')); await ctx.close();
}
{ // review: a made-up link must never open the new password form on a browser that is still signed in
  for (const [age, what, fake] of [[31, 'after the 30 minutes', '#access_token=x&type=recovery'], [5, 'within them', '#access_token=x&type=recovery'], [31, 'with every part of a real one', '#access_token=x&expires_in=3600&refresh_token=x&token_type=bearer&type=recovery']]) {
    const { ctx, page, db } = await open(); await signIn(page); await page.waitForSelector('.apps .app');
    await page.evaluate((m) => localStorage.setItem('lx-engine-last', String(Date.now() - m * 60000)), age);
    await page.goto('about:blank'); await page.goto(BASE + fake);
    await page.waitForFunction(() => document.querySelector('#login, #rPass, .apps .app')); await page.waitForTimeout(200);
    ok(!(await page.$('#rPass')) && (age > 30 ? await page.isVisible('#login') : true), `a made-up link ${what} opens no new password form`);
    await page.reload(); await page.waitForFunction(() => document.querySelector('#login, #rPass, .apps .app')); ok(!(await page.$('#rPass')) && db.password === 'right-password', 'nor does reloading after it'); await ctx.close();
  }
  { const { ctx, page } = await open(); await page.goto('about:blank'); await page.goto(BASE + '#access_token=x&type=recovery'); await page.waitForSelector('#login'); ok(/expired or was already used/.test(await page.textContent('form.signin .err')), 'and says the link does not work, when nobody is signed in'); await ctx.close(); }
}
{ // review: the form belongs to the link: half an hour, both tabs, and gone once you are in
  const { ctx, page, db } = await open(); await page.goto('about:blank'); await page.goto(BASE + LINK); await page.waitForSelector('#rPass'); await page.click('#rPass');
  const two = await ctx.newPage(); await wire(two, db); await two.goto(BASE); await two.waitForFunction(() => document.querySelector('#login, #rPass, .apps .app'));
  ok(!!(await two.$('#rPass')), 'a second tab shows the same form, not the Engine Room'); await two.close();
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k === 'lx-engine-newpass') localStorage.setItem(k, String(Date.now() - 31 * 60000)); }); await page.reload(); await page.waitForFunction(() => document.querySelector('#login, #rPass, .apps .app'));
  ok(await page.isVisible('#login'), 'half an hour after the link, the form is gone and a sign-in is asked for');
  await signIn(page); await page.waitForSelector('.apps .app'); await page.reload(); await page.waitForFunction(() => document.querySelector('#login, #rPass, .apps .app')); ok(!!(await page.$('.apps .app')), 'and an ordinary sign-in never brings the form back'); await ctx.close();
}
{ // review: password managers keep one entry, under the name you sign in with
  const { ctx, page, db } = await open(); db.username = 'Felix'; await page.goto('about:blank'); await page.goto(BASE + LINK); await page.waitForSelector('#rPass'); const a = await page.inputValue('form.signin input[autocomplete=username]');
  await page.fill('#rPass', 'brand-new-words'); await page.fill('#rAgain', 'brand-new-words'); await page.click('form.signin button[type=submit]'); await page.waitForSelector('.apps .app'); await page.click('#nav button[data-view=account]'); await page.waitForSelector('#passForm');
  ok(a === 'Felix' && await page.inputValue('#passForm input[autocomplete=username]') === 'Felix', 'both password forms carry the username'); await ctx.close();
}
{ // links that do not work, and leaving halfway
  let o = await open(); await o.page.goto('about:blank'); await o.page.goto(BASE + '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired&sb='); await o.page.waitForSelector('form.signin');
  ok(/expired or was already used/.test(await o.page.textContent('form.signin .err')) && await o.page.isVisible('button:has-text("Forgot your password?")') && !/error=/.test(o.page.url()), 'an old link says so, with the way to a new one'); await o.ctx.close();
  o = await open(1180, { owner: false }); await o.page.goto('about:blank'); await o.page.goto(BASE + LINK); await o.page.waitForFunction(() => /not LetxCode/.test(document.querySelector('form.signin .err')?.textContent || '')); ok(!(await o.page.$('#rPass')), 'a link for somebody who is not the owner is signed out'); await o.ctx.close();
  o = await open(); await o.page.goto('about:blank'); await o.page.goto(BASE + LINK); await o.page.waitForSelector('#rPass'); await o.page.click('button:has-text("Cancel and sign out")'); await o.page.waitForSelector('#login'); await o.page.reload(); await o.page.waitForSelector('#login'); ok(o.db.password === 'right-password', 'Cancel signs out and changes nothing'); await o.ctx.close();
}
for (const w of [320, 390, 768, 1280, 1920]) { // the three sign-in forms fit every width
  const { ctx, page } = await open(w); const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && [...document.querySelectorAll('form.signin button, form.signin input:not([hidden])')].every((e) => e.getBoundingClientRect().height >= 24));
  const shot = async (n) => { if (process.env.SHOTS && (w === 390 || w === 1280)) await page.screenshot({ path: `${process.env.SHOTS}/${n}-${w}.png` }); };
  const one = await fits(); await shot('signin'); await page.click('button:has-text("Forgot your password?")'); const two = await fits(); await shot('forgot');
  await page.goto('about:blank'); await page.goto(BASE + LINK); await page.waitForSelector('#rPass'); const three = await fits(); await shot('newpass'); ok(one && two && three, `${w}px: sign in, forgot and new password all fit`); await ctx.close();
}
for (const w of [320, 390, 768, 1280, 1920]) { // every width: nothing past the edge, nothing too small to tap
  const { ctx, page } = await open(w);
  await signIn(page);
  await page.waitForSelector('.apps .app');
  for (const v of ['apps', 'reviews', 'system', 'activity', 'account', 'choose', 'ask', 'check']) {
    if (v === 'choose') { await page.click('#nav button[data-view=apps]'); await page.click('text=Add an app'); await page.waitForSelector('.projects li'); }
    else if (v === 'ask') { await page.click('button[aria-label="Choose offline-app"]'); await page.waitForSelector('#appLink'); }
    else if (v === 'check') { await page.click('text=Choose another project'); await page.click('button[aria-label="Choose noversion"]'); await page.waitForSelector('.preview'); await page.evaluate(() => document.querySelectorAll('main details').forEach((d) => { d.open = true; })); }
    else await page.click(`#nav button[data-view=${v}]`);
    await page.waitForSelector('main h1');
    await page.waitForTimeout(150);
    if (process.env.SHOTS && (w === 390 || w === 1920) && v === 'apps') await page.screenshot({ path: `${process.env.SHOTS}/er-apps-${w}.png`, fullPage: true });
    if (process.env.SHOTS && (w === 390 || w === 1280) && v === 'account') await page.screenshot({ path: `${process.env.SHOTS}/account-${w}.png`, fullPage: true });
    if (process.env.SHOTS && w === 390 && v === 'apps') await page.screenshot({ path: process.env.SHOTS + '/er-phone.png', fullPage: true });
    const r = await page.evaluate(() => {
      const W = document.documentElement.clientWidth; const out = []; const small = [];
      for (const e of document.querySelectorAll('main *, .top *, .nav *')) {
        const b = e.getBoundingClientRect(); if (!b.width) continue;
        if (b.right > W + 1 && getComputedStyle(e).position !== 'fixed' && !e.closest('.nav')) out.push(e.tagName + '.' + e.className);
        const t = (e.matches('.check input') ? e.closest('label') : e).getBoundingClientRect();
        if (e.matches('button, a, input, select, summary') && (t.height < 24 || t.width < 24)) small.push(e.tagName + ':' + (e.textContent || e.name).trim().slice(0, 20));
      }
      return { scroll: document.documentElement.scrollWidth > W + 1, out: out.slice(0, 3), small: small.slice(0, 3) };
    });
    const txt = await page.evaluate(() => document.querySelector('main').innerText);
    ok(!/\bnull\b|\bundefined\b|NaN|\[object/.test(txt), `${w}px ${v}: no stray null, undefined or NaN on screen`);
    if (v === 'apps') ok(await page.evaluate(() => { const n = document.querySelector('#nav'); return n.scrollWidth <= n.clientWidth + 1; }), `${w}px: every section\u2019s button is on screen at once`);
    ok(!r.scroll && !r.out.length && !r.small.length, `${w}px ${v}: nothing past the edge, no tap target under 24 px`, JSON.stringify(r));
  }
  await ctx.close();
}
// 2.1.0: the key by the sign-in
for (const w of [320, 390, 1280]) {
  const ctx = await br.newContext({ viewport: { width: w, height: 800 }, serviceWorkers: 'block' }), page = await ctx.newPage(), errs = []; page.on('pageerror', (e) => errs.push(e.message)); await wire(page, fakeDb()); await page.goto(BASE);
  await page.waitForSelector('.sk.sks svg');
  const g = await page.evaluate(() => { const s = document.querySelector('.sk'), r = s.getBoundingClientRect(), v = s.querySelector('svg').getBoundingClientRect(), k = document.querySelector('.lede'), q = document.createRange(); q.selectNodeContents(k); return { strip: Math.round(v.width / r.width), clear: q.getBoundingClientRect().top >= r.bottom - 1, over: document.documentElement.scrollWidth - innerWidth, hid: s.getAttribute('aria-hidden') }; });
  ok(g.strip === 4 && g.clear && g.over <= 0 && g.hid === 'true' && !errs.length, `${w}px: the key stands clear of the heading`, JSON.stringify({ g, errs }));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lx-${w}.png` });
  if (w === 390) { await page.waitForTimeout(5000); ok(!(await page.$('.sks-on')), 'and rests'); }
  await ctx.close();
}
// 2.2.0: Storage
for (const w of [320, 390, 768, 1280]) {
  const ctx = await br.newContext({ viewport: { width: w, height: 800 }, serviceWorkers: 'block' }), page = await ctx.newPage(), errs = [], db = fakeDb(); page.on('pageerror', (e) => errs.push(e.message)); await wire(page, db); await page.goto(BASE);
  await page.fill('#login', db.owner); await page.fill('#password', db.password); await page.keyboard.press('Enter'); await page.waitForSelector('#nav:not(.hide)');
  await page.click('#nav [data-view=storage]'); await page.waitForSelector('.rooms li'); const t = await page.innerText('#main');
  ok(/30 MB of 500 MB/.test(t) && /Google Drive, Team account/.test(t) && /Nearly full\. Empty the bin/.test(t) && /Full\. Google will soon refuse/.test(t) && /TimeMaster/.test(t) && /37 MB of 500 MB/.test(t) && /not answered yet/.test(t), `${w}px: Storage shows LetxCode's own bars and every other app's`, t);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}px: nothing past the edge`); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lx-room-${w}.png`, fullPage: true });
  if (w === 390) {
    await page.click('text=Change the plan'); ok(!(await page.isVisible('#plS')), 'own numbers wait until they are wanted'); await page.check('[value=own]'); ok(await page.isVisible('#plS'), 'and then show'); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lx-room-plan.png` });
    await page.fill('#plW', '95'); await page.click('#plYes'); await page.waitForSelector('#plErr:not(.hide)'); ok(/warning below/.test(await page.innerText('#plErr')), 'a setting that can\u2019t be right is explained'); await page.fill('#plW', '70'); await page.check('[value=pro]'); await page.click('#plYes'); await page.waitForFunction(() => /30 MB of 8 GB/.test(document.querySelector('#main').innerText)); ok(db.calls.some((c) => c === 'room:{"plan":"pro","warn":70,"stop":90}'), 'Pro moves the limits, and only the plan and the two percentages are sent');
    db.noRoom = true; await page.click('text=Read again'); await page.waitForSelector('.err'); ok(/database update 1\.3\.0/.test(await page.innerText('#main')), 'before the database update, the page says so');
  }
  ok(!errs.length && !(await page.evaluate(() => window.__pwned)), `${w}px: no errors, and a Sheet\u2019s name is only ever text`, errs.join()); await ctx.close();
}
await br.close(); srv.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
