// The LetxCode Apps page (the launcher for phones, Mac, Linux and any browser) in Chrome, against a stand-in for the
// LetxCode database, served from dist/ with its real security headers.   node tests/web-launcher.mjs
import { chromium } from 'playwright';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { CSP } from '../scripts/build-web.mjs';
import { readQr } from './read-qr.mjs';
const DIST = new URL('../dist/', import.meta.url).pathname;
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
let down = false, slow = 0;
const srv = http.createServer(async (q, r) => { if (down) return q.socket.destroy(); if (slow) await new Promise((x) => setTimeout(x, slow)); let p = new URL(q.url, 'http://x').pathname; if (p.endsWith('/')) p += 'index.html';
  try { const d = await readFile(join(DIST, p)); r.writeHead(200, { 'Content-Type': T[extname(p)] || 'application/octet-stream', 'Content-Security-Policy': CSP }); r.end(d); } catch { r.writeHead(404); r.end(); } });
await new Promise((res) => srv.listen(8153, res));
const BASE = 'http://localhost:8153/', SB = 'https://vzxizzehiqqtnurjqzoj.supabase.co', XSS = '<img src=x onerror="window.__pwned=1">';
const UA = { android: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36', ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15', windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36', linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36' };
let pass = 0, fail = 0; const ok = (c, m, x = '') => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m, x); } };
const list = () => [
  { id: 'timemaster', name: 'TimeMaster', tagline: 'School timetables, built in minutes and on every phone.', description: '', colour: '#3b4fd8', icon_url: 'https://ffasante.netlify.app/assets/img/timemaster-icon.png', open_url: 'https://fka-tmaster.netlify.app', version: '2.11.3', notes: [{ version: '2.11.3', items: ['Labels are easier to read.', XSS] }], stars_avg: 4.6, stars_n: 12, breakdown: { 5: 9, 4: 2, 3: 1, 2: 0, 1: 0 } },
  { id: 'sankofa-schools', name: 'Sankofa Schools', tagline: XSS, description: 'One place for a school\u2019s records.', colour: '#1f2a44', icon_url: null, open_url: 'https://sankofa-schools.netlify.app/', version: '0.8.0', notes: [], stars_avg: null, stars_n: 0, breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 } },
  { id: 'plain', name: 'Plain app', tagline: 'No version yet', colour: 'red;}', icon_url: 'http://insecure.example/i.png', open_url: 'https://plain.example.org', version: null, notes: [], stars_avg: null, stars_n: 0, breakdown: {} },
  { id: 'bad', name: 'Bad link', tagline: '', open_url: 'javascript:alert(1)', notes: [] }];
const br = await chromium.launch({ channel: 'chrome' });
async function open(dev = 'android', { w = 390, hash = '', db = {}, touch = false } = {}) {
  const ctx = await br.newContext({ viewport: { width: w, height: 800 }, userAgent: UA[dev], hasTouch: touch }); if (touch) await ctx.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 })); const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  Object.assign(db, { calls: [], apps: db.apps || list(), reviews: db.reviews || [{ stars: 5, review: 'Great ' + XSS, name: XSS, at: new Date().toISOString() }] });
  await ctx.route(`${SB}/**`, async (r) => {
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }; if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h });
    if (db.down) return r.abort(); const fn = new URL(r.request().url()).pathname.split('/').pop(), b = JSON.parse(r.request().postData() || '{}'); db.calls.push([fn, b, r.request().headers().apikey]);
    const j = (s, d) => r.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(d) });
    if (fn === 'lx_catalog') return j(200, { apps: db.apps, removed: [] });
    if (fn === 'lx_reviews') { if (db.slow) await new Promise((x) => setTimeout(x, 700)); return j(200, b.p_page ? [{ stars: 3, review: 'Older', name: 'Kofi', at: new Date().toISOString() }] : db.reviews); }
    if (fn === 'lx_rate') return db.rateSays ? j(400, { message: db.rateSays }) : j(200, { stars_avg: 4.5, stars_n: 13, review_status: b.p_review ? 'pending' : 'none' });
    return j(404, {});
  });
  await ctx.route('https://ffasante.netlify.app/**', async (r) => r.fulfill({ contentType: 'image/png', body: await readFile(new URL('../ui/icons/timemaster.png', import.meta.url)) }));
  await page.goto(BASE + hash); await page.waitForSelector('.app, .empty'); return { ctx, page, db, errs };
}
const card = (id) => `.app[data-id="${id}"]`;
console.log('Web launcher');
{
  const { ctx, page, db, errs } = await open();
  ok(await page.locator('.app').count() === 3, 'every app on the list is shown, and one with an unsafe address is left out');
  ok((await page.$$eval('.app h2', (h) => h.map((x) => x.textContent))).join() === 'TimeMaster,Sankofa Schools,Plain app', 'in the Engine Room\u2019s order');
  const t = await page.textContent(card('timemaster'));
  ok(/Version 2\.11\.3/.test(t) && /4\.6/.test(t) && /12 ratings/.test(t), 'with its version and stars', t);
  ok(await page.$eval(card('timemaster') + ' .ico img', (i) => i.naturalWidth > 0), 'and its own icon');
  ok(await page.getAttribute(card('timemaster') + ' a.open', 'href') === 'https://fka-tmaster.netlify.app/' && /noopener/.test(await page.getAttribute(card('timemaster') + ' a.open', 'rel')), 'Open goes to the app');
  ok(!(await page.evaluate(() => window.__pwned)) && !/\bnull\b|undefined|NaN/.test(await page.evaluate(() => document.body.innerText)), 'text with HTML in it is only text, and nothing reads null or NaN');
  ok(db.calls.every((c) => /^sb_publishable_/.test(c[2])), 'only the public key is sent');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/wl-phone.png', fullPage: true });
  await page.click(card('timemaster') + ' .add'); await page.waitForSelector('#steps[open]');
  const s = await page.textContent('#steps');
  ok(/Add TimeMaster to your phone/.test(s) && /Chrome/.test(s) && /Add to Home screen/.test(s) && !/Safari/.test(s), 'on Android the steps are Chrome\u2019s', s);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/wl-steps.png' });
  await page.selectOption('#device', 'ios'); ok(/Safari/.test(await page.textContent('#steps ol')) && /Open as Web App/.test(await page.textContent('#steps ol')), 'and another device\u2019s steps are one choice away');
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() => document.activeElement?.closest('.app')?.dataset.id === 'timemaster'), 'closing returns to the same card');
  ok(!errs.length, 'no errors', errs.join(' | '));
  await ctx.close();
}
for (const [dev, want, not] of [['ios', /Safari.*Add to Home Screen/s, /Download for Windows/], ['mac', /Add to Dock/, /Home Screen/], ['windows', /LetxCode Apps for Windows/, /Dock/], ['linux', /Install page as app/, /Dock/]]) {
  const { ctx, page } = await open(dev, { w: 1200 });
  await page.click(card('timemaster') + ' .add'); await page.waitForSelector('#steps[open]'); const s = await page.evaluate(() => document.querySelector('#steps ol').innerText + document.querySelector('#steps .tip').innerText);
  ok(want.test(s) && !not.test(s), `${dev}: its own steps`, s); await page.keyboard.press('Escape');
  ok((await page.isVisible('#download')) === (dev === 'windows'), `${dev}: the Windows download is ${dev === 'windows' ? 'offered' : 'not pushed'} at the top`);
  await ctx.close();
}
{ const { ctx, page } = await open('mac', { w: 1000, touch: true }); await page.click(card('timemaster') + ' .add'); ok(await page.inputValue('#device') === 'ios', 'an iPad, which says it is a Mac, gets the iPad steps'); await ctx.close(); }
{ // details, reviews, rating
  const { ctx, page, db, errs } = await open();
  await page.click(card('timemaster') + ' .more'); await page.waitForSelector('#app[open] .review');
  const d = await page.evaluate(() => document.querySelector('#app').innerText);
  ok(/#\/app\/timemaster$/.test(page.url()) && /What\u2019s new/.test(d) && /Labels are easier/.test(d) && d.includes('Great ' + XSS), 'details show what is new and what people say, as plain text');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/wl-details.png' });
  ok(await page.evaluate(() => { const l = document.querySelector('.pick legend').getBoundingClientRect(), a = document.querySelector('label[for=star1]').getBoundingClientRect(), b = document.querySelector('label[for=star5]').getBoundingClientRect(); return l.bottom <= a.top + 1 && a.left < b.left && Math.abs(a.top - b.top) < 1; }), 'the stars stand in one row under their label, 1 to 5');
  await page.click('#rateSend'); ok(/Choose from 1 to 5 stars/.test(await page.textContent('#rateSay')) && !db.calls.some((c) => c[0] === 'lx_rate'), 'no stars chosen is said before anything is sent');
  await page.click('label[for=star4]'); await page.fill('#rateText', 'Very useful'); await page.fill('#rateName', 'Ama'); await page.click('#rateSend');
  await page.waitForFunction(() => /Thank you/.test(document.querySelector('#rateSay').textContent));
  const sent = db.calls.find((c) => c[0] === 'lx_rate')[1];
  ok(sent.p_app === 'timemaster' && sent.p_stars === 4 && sent.p_review === 'Very useful' && sent.p_name === 'Ama' && /^[0-9a-f-]{36}$/.test(sent.p_device), 'a rating is sent with its review');
  ok(/LetxCode reads each review before it shows/.test(await page.textContent('#rateSay')) && /4\.5/.test(await page.textContent('#app .score')), 'it says the review waits, and the stars change at once');
  await page.goBack(); await page.waitForFunction(() => !document.querySelector('#app').open); ok(/4\.5/.test(await page.textContent(card('timemaster'))), 'Back closes it, and the card has the new stars');
  await page.click(card('timemaster') + ' .more'); await page.waitForSelector('#app[open]');
  ok(await page.isChecked('#star4') && await page.inputValue('#rateText') === 'Very useful' && /Change your rating/.test(await page.textContent('#app')), 'your own rating is there to change');
  db.rateSays = 'TOO_MANY: You have changed this rating 3 times today. Try again tomorrow.'; await page.click('#rateSend'); await page.waitForFunction(() => /3 times today/.test(document.querySelector('#rateSay').textContent));
  db.rateSays = 'relation "x" does not exist'; await page.click('#rateSend'); await page.waitForFunction(() => /not sent/.test(document.querySelector('#rateSay').textContent)); ok(!/relation/.test(await page.textContent('#rateSay')), 'a refusal is shown in plain words, never the database\u2019s own');
  const two = db.calls.filter((c) => c[0] === 'lx_rate').map((c) => c[1].p_device); ok(new Set(two).size === 1, 'the same device is the same person');
  ok(!errs.length, 'no errors', errs.join(' | ')); await ctx.close();
}
{ // more reviews, slow answers, straight to an address
  const db = { reviews: Array.from({ length: 10 }, (_, i) => ({ stars: 4, review: 'R' + i, name: 'N', at: new Date().toISOString() })) };
  const { ctx, page } = await open('android', { db, hash: '#/app/timemaster/rate' });
  await page.waitForSelector('#app[open] .review'); ok(await page.evaluate(() => { const r = document.querySelector('#rate').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; }), 'the Windows launcher\u2019s Rate link opens the app at its rating');
  await page.click('#moreReviews'); await page.waitForFunction(() => document.querySelectorAll('.review').length === 11); ok(!(await page.isVisible('#moreReviews')), 'older reviews come when asked, and the button goes when there are no more');
  db.slow = true; await page.evaluate(() => { location.hash = '#/app/sankofa-schools'; }); await page.waitForTimeout(100); await page.evaluate(() => { location.hash = '#/app/plain'; }); await page.waitForTimeout(1700);
  ok(await page.locator('.review').count() === 10 && /Plain app/.test(await page.textContent('#app h2')), 'a slow answer for one app is never shown under another');
  await page.goto(BASE + '#/app/not-there'); await page.waitForTimeout(400); ok(!(await page.evaluate(() => document.querySelector('#app').open)) && /no longer offered/.test(await page.textContent('#note')) && !(await page.isVisible('#again')), 'a printed code for an app since removed says it is no longer offered'); await page.click(card('timemaster') + ' .more'); await page.waitForSelector('#app[open]'); ok(!/no longer/.test(await page.textContent('#note')), 'until something else is opened'); await ctx.close();
}
{ // QR codes: from a computer to a phone, and from one phone to another
  const HOME = 'https://letxcode-apps.netlify.app/';
  const { ctx, page, errs } = await open('windows', { w: 1200 }); await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:8153' });
  await page.waitForSelector('#ownQr svg'); await page.waitForSelector('#launch', { state: 'detached' }); ok(await readQr(br, await page.locator('#ownQr').screenshot()) === HOME, 'on a computer, a code at the top opens this page on a phone');
  await page.click(card('timemaster') + ' .add'); await page.waitForSelector('#steps[open]'); ok(!(await page.isVisible('#steps .qr')), 'the steps for this computer have no code');
  await page.selectOption('#device', 'ios'); await page.waitForSelector('#steps .qr svg');
  ok(await readQr(br, await page.locator('#steps .qr').screenshot()) === HOME + '#/app/timemaster' && /Scan/.test(await page.textContent('#steps ol')), 'choosing a phone there gives a code to scan with it');
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/qr-steps.png' });
  await page.keyboard.press('Escape'); await page.click(card('sankofa-schools') + ' .more'); await page.waitForSelector('#app[open]'); await page.click('#app >> text=Show QR code'); await page.waitForSelector('#qr[open] .qr svg');
  ok(await readQr(br, await page.locator('#qr .qr').screenshot()) === HOME + '#/app/sankofa-schools' && /Sankofa Schools/.test(await page.textContent('#qr')), 'each app has a code of its own');
  await page.waitForTimeout(300); if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/qr-app.png' });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#qrSave')]); const png = await readFile(await dl.path());
  if (process.env.SHOTS) await (await import('node:fs/promises')).writeFile(process.env.SHOTS + '/qr-saved.png', png);
  ok(dl.suggestedFilename() === 'Sankofa Schools QR code.png' && await readQr(br, png) === HOME + '#/app/sankofa-schools' && png.readUInt32BE(16) >= 1200, 'it can be saved as a large picture to print or share, and the picture scans', dl.suggestedFilename());
  await page.click('#qrCopy'); await page.waitForFunction(() => /Copied/.test(document.querySelector('#qrCopy').textContent)); ok(await page.evaluate(() => navigator.clipboard.readText()) === HOME + '#/app/sankofa-schools', 'and the link copied');
  await page.goBack(); await page.waitForTimeout(300); ok(!(await page.$('dialog[open]')), 'Back closes the code with its app'); ok(!errs.length, 'no errors', errs.join(' | ')); await ctx.close();
  const p = await open('android'); ok(!(await p.page.isVisible('#ownQr')), 'a phone is not told to scan itself');
  await p.page.click('#shareSelf'); await p.page.waitForSelector('#qr[open] .qr svg'); ok(await readQr(br, await p.page.locator('#qr .qr').screenshot()) === HOME, 'but can show a code for someone beside you'); await p.page.goBack(); await p.page.waitForTimeout(250); ok(p.page.url().startsWith(BASE) && !(await p.page.$('dialog[open]')), 'and Back closes it, without leaving the page');
  await p.page.click('#shareSelf'); await p.page.waitForSelector('#qr[open]'); await p.page.click('#qr [data-close]'); await p.page.waitForTimeout(250); ok(!/#/.test(p.page.url()), 'as does the cross'); await p.ctx.close();
}
{ // installable, offline, and never in the Engine Room's way
  const { ctx, page, db } = await open('android');
  const m = await page.evaluate(async () => { const l = document.querySelector('link[rel=manifest]'); const j = await (await fetch(l.href)).json(); const s = []; for (const i of j.icons) { const b = await createImageBitmap(await (await fetch(new URL(i.src, l.href))).blob()); s.push(b.width === parseInt(i.sizes, 10)); } const e = await (await fetch('/engine/manifest.webmanifest')).json(); const id = (x, at) => new URL(x.id, new URL(x.start_url, new URL(at, location.href)).origin + '/').href; return { apart: id(j, l.href) !== id(e, '/engine/manifest.webmanifest'), n: j.name, d: j.display, s, big: j.icons.some((i) => i.sizes === '512x512'), mask: j.icons.some((i) => i.purpose === 'maskable') }; });
  ok(m.apart, 'a browser never takes this page and the Engine Room for the same app'); ok(m.n === 'LetxCode Apps' && m.d === 'standalone' && m.s.every(Boolean) && m.big && m.mask, 'the page itself can be added to a phone or computer', JSON.stringify(m));
  await page.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => { window.__prompted = 1; return Promise.resolve(); }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); });
  await page.click('#addSelf'); await page.waitForTimeout(150); ok(await page.evaluate(() => window.__prompted === 1), 'with one tap where the browser can do it');
  await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForTimeout(500); await page.reload(); await page.waitForSelector('.app');
  await page.goto(BASE + 'engine/'); await page.waitForSelector('form.signin'); const cached = await page.evaluate(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out; });
  ok(cached.length > 3 && !cached.some((p) => p.startsWith('/engine')), 'its offline copy never holds the Engine Room', cached.join());
  await page.goto(BASE); await page.waitForSelector('.app');
  down = true; db.down = true; await page.reload(); await page.waitForSelector('.app');
  await page.evaluate(() => { location.hash = '#/app/timemaster'; }); await page.waitForSelector('#app[open]'); await page.click('#app >> text=Show QR code'); await page.waitForSelector('#qr[open] .qr svg'); ok(true, 'codes work with no connection'); await page.goBack(); await page.waitForTimeout(200);
  ok(await page.locator('.app').count() === 3 && /last visit/.test(await page.textContent('#note')), 'with no connection it opens with the list from the last visit, and says so');
  down = false; db.down = false; await page.click('#again'); await page.waitForFunction(() => !/last visit/.test(document.querySelector('#note').textContent)); ok(true, 'and catches up when asked');
  await ctx.close();
}
{ // an older phone, with none of the newer helpers
  const { ctx, page } = await open('ios'); await ctx.addInitScript(() => { delete AbortSignal.timeout; delete Crypto.prototype.randomUUID; });
  await page.reload(); await page.waitForSelector('.app'); await page.click(card('timemaster') + ' .more'); await page.waitForSelector('#app[open]'); await page.click('label[for=star5]'); await page.click('#rateSend');
  await page.waitForFunction(() => /Thank you/.test(document.querySelector('#rateSay').textContent)); ok(true, 'an older phone sees the apps and can rate them'); await ctx.close(); }
{ // a slow connection: the kept copy steps in, and with none kept the page waits instead of giving up
  const { ctx, page } = await open('android'); await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForTimeout(400); slow = 9500;
  const t = Date.now(); await page.reload({ timeout: 60000 }); await page.waitForSelector('.app', { timeout: 60000 }); ok(await page.locator('.app').count() === 3 && Date.now() - t < 25000, 'with every file taking over 9 seconds, the kept copy opens', String(Date.now() - t));
  const x = await page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); const r = await fetch('app.js'); return r.ok && (await r.text()).length > 1000; }); ok(x, 'and with nothing kept, the file still arrives'); slow = 0; await ctx.close(); }
{ // typing is never lost; Back never leaves the wrong sheet; shared computers
  const { ctx, page } = await open('android'); await page.click(card('timemaster') + ' .more'); await page.waitForSelector('#app[open]');
  ok(/anyone can see/i.test(await page.textContent('#rate')), 'the form says who can see a review, before it is sent');
  await page.click('label[for=star3]'); await page.fill('#rateText', 'Half a thought'); await page.fill('#rateName', 'Esi'); await page.mouse.click(5, 5); await page.waitForTimeout(200);
  if (!(await page.evaluate(() => document.querySelector('#app').open))) await page.click(card('timemaster') + ' .more');
  await page.waitForSelector('#app[open]'); ok(await page.inputValue('#rateText') === 'Half a thought' && await page.isChecked('#star3'), 'a tap outside never loses what was typed');
  await page.click('#rateSend'); await page.waitForFunction(() => /Thank you/.test(document.querySelector('#rateSay').textContent));
  await page.click('text=Someone else is rating'); ok(await page.inputValue('#rateText') === '' && await page.inputValue('#rateName') === '' && !(await page.isChecked('#star3')), 'on a shared computer the next person starts afresh');
  await page.keyboard.press('Escape'); await page.click(card('plain') + ' .more'); await page.waitForSelector('#app[open]'); await page.fill('#rateText', 'Private words'); await page.fill('#rateName', 'Yaw');
  await page.click('label[for=star2]'); await page.click('#rateSend'); await page.waitForFunction(() => /Thank you/.test(document.querySelector('#rateSay').textContent)); await page.fill('#rateText', 'More private words');
  await page.keyboard.press('Escape'); await page.click(card('timemaster') + ' .more'); await page.waitForSelector('#app[open]'); await page.click('text=Someone else is rating');
  await page.keyboard.press('Escape'); await page.click(card('plain') + ' .more'); await page.waitForSelector('#app[open]'); ok(await page.inputValue('#rateText') === '' && await page.inputValue('#rateName') === '', 'under every app, not only this one');
  await page.click('#app .add'); await page.waitForSelector('#steps[open]'); await page.goBack(); await page.waitForTimeout(300);
  ok(!(await page.$('dialog[open]')), 'Back closes the steps with the app they belong to'); await ctx.close(); }
{ const db = { apps: [] }; const { ctx, page } = await open('android', { db }); ok(/No apps/.test(await page.textContent('.empty')), 'an empty list says so'); await ctx.close(); }
for (const w of [320, 360, 390, 768, 1024, 1440, 1920]) {
  const { ctx, page } = await open(w < 700 ? 'android' : 'windows', { w });
  if (process.env.SHOTS && w === 1440) await page.screenshot({ path: process.env.SHOTS + '/wl-desk.png' });
  for (const v of ['list', 'steps', 'details', 'qr']) {
    if (v === 'qr') { await page.click('#app >> text=Show QR code'); await page.waitForSelector('#qr[open] .qr svg'); }
    if (v === 'steps') { await page.click(card('timemaster') + ' .add'); await page.waitForSelector('#steps[open]'); } if (v === 'details') { await page.keyboard.press('Escape'); await page.click(card('sankofa-schools') + ' .more'); await page.waitForSelector('#app[open] .review'); }
    const r = await page.evaluate((v) => { const root = v === 'list' ? document.body : [...document.querySelectorAll('dialog[open]')].pop(); const W = document.documentElement.clientWidth, out = [], small = [];
      for (const e of root.querySelectorAll('*')) { const b = e.getBoundingClientRect(); if (!b.width || e.closest('.sr')) continue; if (b.right > W + 1 || b.left < -1) out.push(e.tagName + '.' + e.className); if (e.matches('a,button,select,label[for^=star],input[type=text],textarea') && b.height < 30) small.push(e.textContent.slice(0, 20) + b.height); }
      return { s: document.documentElement.scrollWidth > W + 1, out: out.slice(0, 3), small: small.slice(0, 3) }; }, v);
    ok(!r.s && !r.out.length && !r.small.length, `${w}px ${v}: nothing past the edge, nothing too small to tap`, JSON.stringify(r));
  }
  await ctx.close();
}
{ const h = await (await fetch(BASE)).text(); ok(/<noscript>[\s\S]*fka-tmaster/.test(h) && !/engine/i.test(h), 'without JavaScript the apps are still linked, and the page never points at the Engine Room'); }
await br.close(); srv.close(); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
