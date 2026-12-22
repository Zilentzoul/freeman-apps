// 1.5.0: the launcher window in Chrome with a stand-in for its Rust side: an installed app with a new version shows
// Update to <version> (and an up-to-date one shows Open); pressing Update clears the app's old copies (refresh_app),
// opens it, and says so on the card. Needs Playwright with Chrome.   node scripts/ui-update-test.mjs
import { chromium } from 'playwright';
import http from 'node:http'; import { readFile } from 'node:fs/promises'; import { join, extname } from 'node:path';
const UI = new URL('../ui/', import.meta.url).pathname; const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
const srv = http.createServer(async (q, r) => { const p0 = new URL(q.url, 'http://x').pathname, p = p0 === '/' ? '/index.html' : p0; try { const d = await readFile(join(UI, p)); r.writeHead(200, { 'Content-Type': T[extname(p)] || 'application/octet-stream' }); r.end(d); } catch { r.writeHead(404); r.end(); } });
await new Promise(r => srv.listen(8141, r));
const br = await chromium.launch({ channel: 'chrome' }); const p = await br.newPage({ viewport: { width: 980, height: 720 }, deviceScaleFactor: 1.5 });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.addInitScript(() => {
  localStorage.setItem('lx-seen', JSON.stringify({ timemaster: '2.10.0', voxpulse: '1.21.2' }));
  window.__calls = [];
  const cat = { schema: 1, apps: [
    { id: 'timemaster', name: 'TimeMaster', tagline: 'School timetables, built in minutes and on every phone.', colour: '#3b4fd8', icon: 'icons/timemaster.png', open: 'https://fka-tmaster.netlify.app', version_url: 'https://fka-tmaster.netlify.app/assets/version.json' },
    { id: 'voxpulse', name: 'VoxPulse', tagline: 'Online school elections, counted live and never traced.', colour: '#0f766e', icon: 'icons/voxpulse.png', open: 'https://fka-voxpulse.netlify.app', version_url: 'https://fka-voxpulse.netlify.app/assets/version.json' }] };
  window.__TAURI__ = { core: { invoke: async (cmd, args) => { window.__calls.push(cmd + ':' + JSON.stringify(args || {}));
    if (cmd === 'catalog') return { catalog: cat, source: 'online' };
    if (cmd === 'state') return { installed: { timemaster: { name: 'TimeMaster' }, voxpulse: { name: 'VoxPulse' } }, version: '1.5.1' };
    if (cmd === 'app_info') return /tmaster/.test(args.url) ? { version: '2.11.1', built: '2026-12-21', notes: [{ version: '2.11.1', items: ['Control Room: every button works again after choosing a light or dark look.'] }] } : { version: '1.21.2', built: '2026-12-21', notes: [] };
    if (cmd === 'check_update') return null; if (cmd === 'app_version') return null;
    return null; } } };
});
await p.goto('http://localhost:8141/'); await p.waitForTimeout(1500);
const btns = await p.$$eval('.card .acts .primary', b => b.map(x => x.textContent + ' | ' + x.getAttribute('aria-label') + ' | ' + x.className));
let bad = 0; const ok = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? ' — ' + x : ''}`); if (!c) bad++; };
ok('an installed app with a new version says Update to 2.11.1', /^Update to 2\.11\.1 \| Update TimeMaster to 2\.11\.1 and open it \|.*update/.test(btns[0]), btns[0]);
ok('its card shows the version it has, and says Update ready once', /Version 2\.10\.0/.test(await p.textContent('.card .strip')) && (await p.textContent('.card .chip')) === 'Update ready');
ok('an app that is up to date says Open', /^Open \| Open VoxPulse/.test(btns[1]), btns[1]);
await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/lx-update-cards.png' });
await p.click('.card[data-id="timemaster"] .acts .primary'); await p.waitForTimeout(800);
const calls = await p.evaluate(() => window.__calls.filter(c => /refresh_app|open_app/.test(c)));
ok('Update clears the old copies, then opens the app', calls.length === 2 && calls[0].startsWith('refresh_app:{"id":"timemaster"}') && calls[1].startsWith('open_app:'), calls.join(' , '));
ok('the card says it is updated and open', /TimeMaster is updated to 2\.11\.1 and open/.test(await p.textContent('.card[data-id="timemaster"] .msg')));
ok('and its button is Open again', (await p.textContent('.card[data-id="timemaster"] .acts .primary')) === 'Open');
const q = await br.newPage({ viewport: { width: 980, height: 720 } });
await q.addInitScript(() => { localStorage.setItem('lx-seen', JSON.stringify({ timemaster: '2.10.0' }));
  const cat = { schema: 1, apps: [{ id: 'timemaster', name: 'TimeMaster', tagline: 'School timetables', colour: '#3b4fd8', icon: 'icons/timemaster.png', open: 'https://fka-tmaster.netlify.app', version_url: 'https://fka-tmaster.netlify.app/assets/version.json' }] };
  window.__TAURI__ = { core: { invoke: async (cmd) => cmd === 'catalog' ? { catalog: cat, source: 'online' } : cmd === 'state' ? { installed: {}, version: '1.5.1' } : cmd === 'app_info' ? { version: '2.11.1', built: '2026-12-21', notes: [] } : null } }; });
await q.goto('http://localhost:8141/'); await q.waitForTimeout(1200);
ok('an app that is not installed never says Update ready: it shows the newest version and Install', (await q.textContent('.card .chip')) === 'Not installed' && /Version 2\.11\.1/.test(await q.textContent('.card .strip')) && (await q.textContent('.card .primary')) === 'Install', await q.textContent('.card .chip'));
ok('no errors in the window', !errs.length, errs.join(' | '));
await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/lx-update-after.png' });
await br.close(); srv.close(); process.exit(bad ? 1 : 0);
