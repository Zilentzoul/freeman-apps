// 1.6.0: the launcher window shows the Engine Room's list: an app added there appears with its own icon, version and
// notes, in the Engine Room's order; an installed app that leaves the list keeps a card, so it can still be opened and
// uninstalled. Needs Playwright with Chrome.   node scripts/ui-list-test.mjs
import { chromium } from 'playwright';
import { readQr } from '../tests/read-qr.mjs';
import http from 'node:http'; import { readFile } from 'node:fs/promises'; import { join, extname } from 'node:path';
const UI = new URL('../ui/', import.meta.url).pathname; const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer(async (q, r) => { const p0 = new URL(q.url, 'http://x').pathname, p = p0 === '/' ? '/index.html' : p0; try { const d = await readFile(join(UI, p)); r.writeHead(200, { 'Content-Type': T[extname(p)] || 'application/octet-stream' }); r.end(d); } catch { r.writeHead(404); r.end(); } });
await new Promise(r => srv.listen(8142, r));
const br = await chromium.launch({ channel: 'chrome' });
let bad = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x && !c ? ' — ' + x : ''}`); if (!c) bad++; };
const open = async (opts, w = 980) => {
  const p = await br.newPage({ viewport: { width: w, height: 720 } }); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.errs = errs;
  await p.route('https://sankofa-schools.netlify.app/**', async r => r.fulfill({ contentType: 'image/png', body: await readFile(join(UI, 'icon.png')) }));
  await p.addInitScript(o => {
    for (const [k, v] of Object.entries(o.store || {})) localStorage.setItem(k, JSON.stringify(v));
    window.__o = o; window.__calls = [];
    window.__TAURI__ = { core: { invoke: async (cmd, a) => { window.__calls.push(cmd + ':' + JSON.stringify(a || {}));
      if (cmd === 'catalog') return { catalog: { apps: window.__o.apps }, source: window.__o.source || 'online' };
      if (cmd === 'state') return { installed: window.__o.installed || {}, version: '1.6.0' };
      if (cmd === 'app_info') return window.__o.live || null; return null; } } };
  }, opts);
  await p.goto('http://localhost:8142/'); await p.waitForSelector('.card, .empty'); await p.waitForTimeout(500); return p;
};
const tm = { id: 'timemaster', name: 'TimeMaster', tagline: 'School timetables', colour: '#3b4fd8', icon: 'icons/timemaster.png', open: 'https://fka-tmaster.netlify.app', version_url: '' };
const vp = { id: 'voxpulse', name: 'VoxPulse', tagline: 'Elections', colour: '#0f766e', icon: 'icons/voxpulse.png', open: 'https://fka-voxpulse.netlify.app', version_url: '' };
const sk = { id: 'sankofa-schools', name: 'Sankofa Schools', tagline: 'One place for a school\u2019s records', colour: '#1f2a44', icon: 'https://sankofa-schools.netlify.app/brand/sankofa-icon-512.png', open: 'https://sankofa-schools.netlify.app/', version_url: '', stars: 4.6, stars_n: 12, info: { version: '0.8.0', built: '', notes: [{ version: '0.8.0', items: ['Results'] }] } };
const names = p => p.$$eval('.card h3', h => h.map(x => x.textContent));
{
  const p = await open({ apps: [vp, sk, tm] });
  ok('an app added in the Engine Room is shown', (await names(p)).includes('Sankofa Schools'));
  ok('in the order set there', (await names(p)).join() === 'VoxPulse,Sankofa Schools,TimeMaster', (await names(p)).join());
  ok('with its version from the list, even when its own site does not answer', /Version 0\.8\.0/.test(await p.textContent('.card[data-id=sankofa-schools]')));
  ok('and its own icon, not a letter', await p.$eval('.card[data-id=sankofa-schools] .icon', i => i.querySelector('img').naturalWidth > 0 && i.querySelector('.letter').classList.contains('hide')));
  ok('no stray null, undefined or NaN', !/null|undefined|NaN|Invalid/.test(await p.evaluate(() => document.body.innerText)));
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/lx-list.png' });
  ok('with its stars, and nothing said of an app nobody has rated', /4\.6 from 12 ratings/.test(await p.textContent('.card[data-id=sankofa-schools]')) && !/rating/.test(await p.textContent('.card[data-id=timemaster]')));
  await p.click('.card[data-id=sankofa-schools] .more'); await p.click('#menu >> text=Rate Sankofa Schools');
  ok('Rate opens its page in the browser, at the rating', (await p.evaluate(() => window.__calls.find(c => c.startsWith('open_in_browser')))).includes('https://letxcode-apps.netlify.app/#/app/sankofa-schools/rate'));
  await p.click('.card[data-id=sankofa-schools] .more'); await p.click('#menu >> text=Get Sankofa Schools on a phone'); await p.waitForSelector('#qr[open] .qr svg');
  ok('Get it on a phone shows a code that opens it there', await readQr(br, await p.locator('#qr .qr').screenshot()) === 'https://letxcode-apps.netlify.app/#/app/sankofa-schools');
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/lx-qr.png' }); await p.click('#q-close');
  await p.click('#phone'); await p.waitForSelector('#qr[open] .qr svg'); ok('and one at the bottom opens them all', await readQr(br, await p.locator('#qr .qr').screenshot()) === 'https://letxcode-apps.netlify.app/'); await p.click('#q-close');
  await p.click('.card[data-id=sankofa-schools] .primary'); await p.waitForTimeout(300);
  ok('Install hands over its picture, for the Start menu icon', (await p.evaluate(() => window.__calls.find(c => c.startsWith('install:')))).includes('sankofa-icon-512.png'));
  ok('the bar at the bottom stays on one line', await p.evaluate(() => { const t = [...document.querySelectorAll('.foot > *')].map(e => e.getBoundingClientRect()).filter(r => r.height); return Math.max(...t.map(r => r.top)) < Math.min(...t.map(r => r.bottom)); }));
  await p.selectOption('#sort', 'name'); ok('Name (A-Z) still sorts by name', (await names(p)).join() === 'Sankofa Schools,TimeMaster,VoxPulse');
  await p.evaluate(s => { window.__o.apps = [...window.__o.apps, s]; }, { ...sk, id: 'newest', name: 'Newest' });
  await p.click('#refresh'); await p.waitForTimeout(400);
  ok('Refresh brings in an app added a moment ago', (await names(p)).includes('Newest'));
  ok('no errors in the window', !p.errs.length, p.errs.join(' | '));
}
{
  const p = await open({ apps: [sk], live: { version: '0.9.0', built: '2026-12-22', notes: [] }, installed: { 'sankofa-schools': { name: 'Sankofa Schools', open: sk.open } }, store: { 'lx-seen': { 'sankofa-schools': '0.8.0' } } });
  ok('its own site is not asked when the list gives no version file', !(await p.evaluate(() => window.__calls.some(c => c.startsWith('app_info')))));
  await p.close();
  const q = await open({ apps: [{ ...sk, version_url: 'https://sankofa-schools.netlify.app/version.json' }], live: { version: '0.9.0', built: '2026-12-22', notes: [] }, installed: { 'sankofa-schools': { name: 'Sankofa Schools', open: sk.open } }, store: { 'lx-seen': { 'sankofa-schools': '0.8.0' } } });
  ok('a version its own site has just published is offered straight away', /Update to 0\.9\.0/.test(await q.textContent('.card .primary')), await q.textContent('.card .primary'));
}
{
  const p = await open({ apps: [{ ...sk, version_url: 'https://sankofa-schools.netlify.app/version.json' }], live: { version: '0.9.0', built: '2026-12-22', notes: [] } });
  await p.evaluate(o => { window.__o.installed = { 'sankofa-schools': { name: 'Sankofa Schools', open: o } }; }, sk.open);
  await p.click('.card .primary'); await p.waitForTimeout(400);
  ok('an app installed a moment ago says Open, not Update', (await p.textContent('.card .primary')) === 'Open', await p.textContent('.card .primary'));
}
for (const source of ['online', 'saved']) {
  const p = await open({ apps: [tm], source, installed: { timemaster: { name: 'TimeMaster', open: tm.open }, gone: { name: 'Gone App', open: 'https://gone.example.org' } }, store: { 'lx-known': { gone: { icon: 'icons/voxpulse.png', tagline: 'It was here', colour: '#0f766e' } } } });
  const c = await p.$('.card[data-id=gone]');
  ok(`${source}: an installed app that is not on the list keeps its card, with Open and Uninstall`, !!c && !!(await c.$('button[aria-label="Uninstall Gone App"]')) && !!(await c.$('button[aria-label="Open Gone App"]')));
  if (c) { ok(source === 'online' ? 'and says it is no longer offered' : 'and offline it makes no such claim', /No longer offered by LetxCode/.test(await c.textContent()) === (source === 'online'));
    await c.$eval('.more', b => b.click()); ok('and is not offered for rating or for a phone', !/Rate Gone|on a phone/.test(await p.textContent('#menu')));
    ok('with the icon it had', await c.$eval('.icon img', i => i.naturalWidth > 0)); }
  ok('and the count is of the apps on offer', /^1 app$/.test(await p.textContent('#count')), await p.textContent('#count'));
}
{ const p = await open({ apps: [] }); ok('an empty list says there is nothing to show yet, without blaming the connection', /No apps/.test(await p.textContent('.empty')) && !/connection/.test(await p.textContent('.empty')), await p.textContent('.empty')); }
for (const w of [420, 700, 1920]) { const p = await open({ apps: [vp, sk, tm], installed: { gone: { name: 'Gone App', open: 'https://gone.example.org' } } }, w); ok(`${w}px: nothing past the edge`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
// 2.0.0: in the list, at the smallest window, an update waiting must not squeeze the app's name into two pieces
for (const w of [420, 520, 560, 760, 980]) { const p = await open({ apps: [{ ...tm, version_url: tm.open + '/assets/version.json' }, vp], live: { version: '3.0.1', built: '2026-12-23', notes: [] }, installed: { timemaster: { name: 'TimeMaster', open: tm.open } }, store: { 'lx-view': 'list', 'lx-seen': { timemaster: '2.11.3' } } }, w);
  const r = await p.evaluate(() => { const h = document.querySelector('.card h3'), g = document.createRange(); g.selectNodeContents(h); return { lines: new Set([...g.getClientRects()].map(x => Math.round(x.top))).size, acts: document.querySelector('.card .acts').textContent, over: document.documentElement.scrollWidth > innerWidth }; });
  ok(`${w}px list: the name stays on one line beside an update`, r.lines === 1 && /Update/.test(r.acts) && !r.over, JSON.stringify(r)); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/list-${w}.png` }); }
// 2.0.0: the list carries the last version it heard of. A window opened for the first time must not take that for the
// version the person last saw, and offer an update to an app they have never opened here.
{ const old = { version: '3.0.0', built: '2026-12-22', notes: [] }, it = { ...tm, version_url: tm.open + '/assets/version.json', info: old }, installed = { timemaster: { name: 'TimeMaster', open: tm.open } }, live = { version: '3.0.1', built: '2026-12-23', notes: [] };
  const p = await open({ apps: [it], live, installed }); ok('first time: Open, not an update from a version never seen here', /^Open$/.test(await p.textContent('.card .primary')), await p.textContent('.card .primary'));
  const q = await open({ apps: [it], live, installed, store: { 'lx-seen': { timemaster: '3.0.0' } } }); ok('and someone who did see 3.0.0 is offered 3.0.1', /Update to 3\.0\.1/.test(await q.textContent('.card .primary'))); }
await br.close(); srv.close(); process.exit(bad ? 1 : 0);
