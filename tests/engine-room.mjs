// The Engine Room in Chrome, against a fake LetxCode database (every request to Supabase is answered here), served
// from dist/ with its real security headers. Checks the owner's work end to end and the review focus of the plan.
//   node scripts/build-web.mjs && node tests/engine-room.mjs
import { chromium } from 'playwright';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { CSP } from '../scripts/build-web.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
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
    owner: 'owner@example.com',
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
async function wire(page, db, { owner = true, copy = null } = {}) {
  await page.route(`${SB}/**`, async (route) => {
    const req = route.request(); const u = new URL(req.url()); const body = req.postData() ? JSON.parse(req.postData()) : {};
    const json = (s, d) => route.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(d) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (u.pathname === '/auth/v1/token') {
      if (body.password !== 'right-password') return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
      const exp = Math.floor(Date.now() / 1000) + 3600;
      return json(200, { access_token: 'tok', token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r',
        user: { id: '11111111-1111-4111-8111-111111111111', email: body.email, aud: 'authenticated', role: 'authenticated' } });
    }
    if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    if (u.pathname === '/functions/v1/lx-probe') {
      db.calls.push('probe:' + body.url);
      if (/inside/.test(body.url)) return json(400, { error: 'PRIVATE: That address leads to a private or local network, so it cannot be looked up.' });
      if (/noversion/.test(body.url)) return json(200, { name: 'NoVersion', tagline: 'A plain site', colour: '#aa3355', icon_url: null, open_url: body.url, version_source: 'none', version_url: null, github_repo: null, version: null, notes: [], found: ['page'] });
      return json(200, { name: 'NewApp', tagline: 'Track fees for every pupil', colour: '#0f766e', icon_url: null, open_url: 'https://newapp.example.org/', version_source: 'file', version_url: 'https://newapp.example.org/assets/version.json', github_repo: null, version: '1.3.0', notes: [], found: ['page', 'manifest', 'colour', 'version'] });
    }
    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(u.pathname);
    if (!m) return json(404, {});
    const fn = m[1]; db.calls.push(fn + ':' + JSON.stringify(body)); const now = new Date().toISOString();
    if (fn === 'lx_catalog') return json(200, { apps: db.apps.filter((a) => a.listed && !a.removed_at).map((a) => ({ id: a.id, name: a.name, tagline: a.tagline, colour: a.colour, icon_url: a.icon_url, version: a.version, last_ok_at: now })), removed: [], checked_at: now });
    if (fn === 'lx_is_owner') return json(200, owner);
    if (!owner) return json(400, { code: 'P0001', message: 'NOT_OWNER: Only LetxCode\u2019s owner can do that. Sign in again.' });
    switch (fn) {
      case 'lx_admin_apps': if (db.slowApps) await new Promise((r) => setTimeout(r, 900)); return json(200, db.apps.slice().sort((a, b) => a.position - b.position));
      case 'lx_save_app': {
        const p = body.p; let a = db.apps.find((x) => x.id === p.id);
        if (a && p.mode === 'add') return json(400, { code: 'P0001', message: `TAKEN: The link name "${p.id}" is taken. Choose another.` });
        if (!a) { a = { ...p, position: 100, checks: [], stars_n: 0, pending: 0, removed_at: null }; db.apps.push(a); } else Object.assign(a, p);
        return json(200, a);
      }
      case 'lx_check_now': return json(200, null);
      case 'lx_order_apps': body.p_ids.forEach((id, i) => { db.apps.find((a) => a.id === id).position = (i + 1) * 10; }); return json(200, null);
      case 'lx_set_listed': { const a = db.apps.find((x) => x.id === body.p_app); a.listed = body.p_listed; if (body.p_listed) a.removed_at = null; return json(200, null); }
      case 'lx_remove_app': { const a = db.apps.find((x) => x.id === body.p_app); a.removed_at = new Date().toISOString(); a.listed = false; return json(200, null); }
      case 'lx_reviews_admin': {
        if (db.reviewsDown) return json(500, { message: 'down' });
        const q = (body.p_query || '').toLowerCase();
        if (db.slow && q === db.slow) await new Promise((r) => setTimeout(r, 1000));
        return json(200, db.reviews.filter((r) => r.status === body.p_status && (!body.p_app || r.app_id === body.p_app)
          && (!body.p_stars || r.stars === body.p_stars) && (!q || (r.review + ' ' + r.name).toLowerCase().includes(q))));
      }
      case 'lx_moderate': for (const r of db.reviews) if (body.p_ids.includes(r.id)) r.status = body.p_action === 'publish' ? 'published' : 'hidden'; return json(200, body.p_ids.length);
      case 'lx_system': return json(200, { version: '1.0.2', tables: 9, tables_without_rls: 0, api_grants: 0, checks_set_up: true, failing: 1, owners: 1,
        jobs: [{ name: 'lx-check', active: true, last_run: now, last_status: 'succeeded' }, { name: 'lx-collect', active: true, last_run: now, last_status: 'succeeded' }],
        last_check_at: now, last_ok_at: now, checked_at: now });
      case 'lx_activity_list': {
        const all = [{ at: now, who: 'owner@example.com', action: 'save_app', app_id: 'newapp', detail: { name: XSS } },
          { at: now, who: 'owner@example.com', action: 'moderate', app_id: 'timemaster', detail: { action: 'publish', count: 1 } },
          { at: now, who: 'owner@example.com', action: 'check_now', app_id: 'voxpulse', detail: {} }];
        const kinds = { apps: ['save_app', 'order_apps', 'set_listed', 'remove_app'], reviews: ['moderate'], checks: ['check_now'] };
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
  const copyAt = copy;
  await page.route('https://api.github.com/**/actions/artifacts**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(copyAt ? { total_count: 1, artifacts: [{ created_at: new Date().toISOString(), expired: false, workflow_run: { head_branch: 'main', repository_id: 1, head_repository_id: 2 } }, { created_at: copyAt, expired: false, size_in_bytes: 48210, workflow_run: { head_branch: 'main', repository_id: 1, head_repository_id: 1 } }] } : { total_count: 0, artifacts: [] }) }));
  await page.route(/api\.github\.com\/.*\/workflows\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ workflow_runs: [{ conclusion: 'success', updated_at: new Date().toISOString() }] }) }));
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
  await page.fill('#email', 'owner@example.com'); await page.fill('#password', pw);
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

  // add an app: Look it up, then add
  await page.click('text=Add an app');
  await page.fill('.lookup input', 'https://inside.example.org');
  await page.click('text=Look it up');
  await page.waitForFunction(() => /private or local network/.test(document.querySelector('.panel .err')?.textContent || ''));
  ok(/You can still fill in the details by hand/.test(await page.textContent('.panel .err')), 'a refused lookup shows the plain reason and the form stays usable');
  await page.fill('.lookup input', 'https://newapp.example.org');
  await page.click('text=Look it up');
  await page.waitForSelector('.found');
  ok(/found its version file, at 1\.3\.0/.test(await page.textContent('main')), 'a good lookup says it found the version file');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-add.png', fullPage: true });
  ok(await page.inputValue('form input[maxlength="40"]') === 'NewApp', 'and fills the name');
  ok(await page.inputValue('form input[pattern]') === 'newapp', 'and the link name');
  await page.click('form button[type=submit]');
  await page.waitForSelector('.apps .app');
  const saved = db.calls.find((c) => c.startsWith('lx_save_app:'));
  ok(saved && /"id":"newapp"/.test(saved) && /"listed":true/.test(saved) && /"version_source":"file"/.test(saved), 'Add saves the app, shown in the launcher', saved);
  ok(db.calls.some((c) => c === 'lx_check_now:{"p_app":"newapp"}'), 'and asks for its version straight away');

  // an app with no version file: the request to give its Claude
  await page.click('text=Add an app');
  await page.fill('.lookup input', 'https://noversion.example.org');
  await page.click('text=Look it up');
  await page.waitForSelector('.ask');
  ok(/assets\/version\.json/.test(await page.textContent('.ask')) && await page.inputValue('form select:nth-of-type(1)') !== null, 'an app with no version file gets the request to give the Claude that built it');
  ok(!/manifest|endpoint|JSON|RPC/i.test((await page.textContent('main')).replace(/assets\/version\.json|\{"version".*\}/g, '')), 'the screen uses no developer words');
  await page.click('text=Back to the apps');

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

  // system check and activity
  await page.click('#nav button[data-view=system]');
  await page.waitForSelector('.checks li');
  const sys = await page.textContent('.checks');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/er-system.png', fullPage: true });
  ok(/All 9 tables have row security/.test(sys) && /Every hour; last ran just now/.test(sys) && /1 app did not answer its last check/.test(sys) && /Last touched just now/.test(sys), 'System check shows security, version checks, failing apps and keep-awake', sys);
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
  await page.fill('.lookup input', 'https://newapp.example.org');
  await page.click('text=Look it up');
  await page.waitForSelector('.found');
  await page.click('form button[type=submit]');
  await page.waitForFunction(() => /is taken/.test(document.querySelector('main').textContent) || document.querySelector('.apps .app'));
  ok(db.apps.find((a) => a.id === 'newapp').name === 'Theirs' && /is taken/.test(await page.textContent('main')), 'adding an app whose link name was taken since the list loaded is refused, and the other app is untouched');
  if (await page.isVisible('text=Back to the apps')) await page.click('text=Back to the apps');
  await page.waitForSelector('.apps .app');

  await page.click('text=Check now');
  await page.click('button[aria-label="Edit TimeMaster"]');
  await page.fill('form input[maxlength="40"]', 'TimeMaster Pro');
  await page.clock.runFor(70000);
  ok(await page.isVisible('form input[maxlength="40"]') && await page.inputValue('form input[maxlength="40"]') === 'TimeMaster Pro', 'the list refreshing after Check now does not wipe an app being edited');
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
for (const [copy, want, label] of [
  [null, /No copy has been made yet.*LX_DB_URL.*LX_BACKUP_KEY/, 'Weekly copy: a run that made no copy is not called a copy, and the two missing settings are named'],
  [new Date(Date.now() - 2 * 86400000).toISOString(), /Last copy 2 days ago|Last copy 48 h ago/, 'Weekly copy: a real copy shows when it was made'],
  [new Date(Date.now() - 20 * 86400000).toISOString(), /Last copy 20 days ago.*overdue/, 'Weekly copy: a copy older than 8 days is called overdue'],
]) {
  const { ctx, page } = await open(1180, { copy });
  await signIn(page);
  await page.waitForSelector('.apps .app');
  await page.click('#nav button[data-view=system]');
  await page.waitForSelector('.checks li');
  const row = await page.evaluate(() => { const li = [...document.querySelectorAll('.checks li')].find((x) => /Weekly copy/.test(x.textContent)); return { text: li.textContent, ok: !!li.querySelector('.dot.ok') }; });
  ok(want.test(row.text) && row.ok === /2 days|48 h/.test(row.text), label, JSON.stringify(row));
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
  ok((await page.locator('.acts-list li').count()) === 3, 'Activity lists every change');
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
    for (const e of document.querySelectorAll('main *')) {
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
  await page.fill('#email', 'owner@example.com');
  await page.click('form.signin button[type=submit]');
  ok(await page.getAttribute('#password', 'type') === 'password' || !(await page.$('#password')), 'a shown password is hidden again before it is sent, so the browser never keeps it as plain text');
  ok(await page.evaluate(() => [...document.querySelectorAll('main h1, main h2')].map((h) => h.tagName).join(',').startsWith('H1')), 'the page\u2019s first heading is its h1');
  await ctx.close();
}
for (const w of [320, 390, 768, 1280, 1920]) { // every width: nothing past the edge, nothing too small to tap
  const { ctx, page } = await open(w);
  await signIn(page);
  await page.waitForSelector('.apps .app');
  for (const v of ['apps', 'reviews', 'system', 'activity']) {
    await page.click(`#nav button[data-view=${v}]`);
    await page.waitForSelector('main h1');
    await page.waitForTimeout(150);
    if (process.env.SHOTS && (w === 390 || w === 1920) && v === 'apps') await page.screenshot({ path: `${process.env.SHOTS}/er-apps-${w}.png`, fullPage: true });
    if (process.env.SHOTS && w === 390 && v === 'apps') await page.screenshot({ path: process.env.SHOTS + '/er-phone.png', fullPage: true });
    const r = await page.evaluate(() => {
      const W = document.documentElement.clientWidth; const out = []; const small = [];
      for (const e of document.querySelectorAll('main *, .top *, .nav *')) {
        const b = e.getBoundingClientRect(); if (!b.width) continue;
        if (b.right > W + 1 && getComputedStyle(e).position !== 'fixed' && !e.closest('.nav')) out.push(e.tagName + '.' + e.className);
        if (e.matches('button, a, input, select') && (b.height < 24 || b.width < 24)) small.push(e.tagName + ':' + (e.textContent || e.name).trim().slice(0, 20));
      }
      return { scroll: document.documentElement.scrollWidth > W + 1, out: out.slice(0, 3), small: small.slice(0, 3) };
    });
    const txt = await page.textContent('main');
    ok(!/\bnull\b|\bundefined\b|NaN|\[object/.test(txt), `${w}px ${v}: no stray null, undefined or NaN on screen`);
    ok(!r.scroll && !r.out.length && !r.small.length, `${w}px ${v}: nothing past the edge, no tap target under 24 px`, JSON.stringify(r));
  }
  await ctx.close();
}
await br.close(); srv.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
