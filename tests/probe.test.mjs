// lx-probe: reading a new app's details from its link, safely. Fake network: no real fetch or DNS.
// Run: node --test tests/probe.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probe, isPublicIp } from '../supabase/functions/lx-probe/probe-core.mjs';

// A tiny fake web: url -> { status, headers, body } ; host -> addresses.
function web(pages, dns = {}) {
  const seen = [];
  return {
    seen,
    deps: {
      fetch: async (url, init) => {
        seen.push(String(url));
        assert.equal(init.redirect, 'manual', 'redirects are followed by hand, so each hop is checked');
        const p = pages[String(url)];
        if (!p && /\/icons\/(64|512|wide)\.png$/.test(url)) return new Response('png', { headers: { 'content-type': 'image/png' } });
        if (!p) return new Response('Not found', { status: 404 });
        return new Response(p.body ?? '', { status: p.status ?? 200, headers: p.headers ?? {} });
      },
      resolve: async (host) => dns[host] ?? ['93.184.216.34'],
    },
  };
}

const PAGE = `<!doctype html><html><head><title>NewApp — fees</title>
  <meta name="description" content="Track fees for every pupil">
  <meta name="theme-color" content="#0F766E">
  <link rel="manifest" href="/manifest.webmanifest"></head><body>Hi</body></html>`;
const MANIFEST = JSON.stringify({
  name: 'NewApp', short_name: 'New', description: 'Track fees for every pupil\u202e', theme_color: '#0f766e',
  icons: [{ src: '/icons/64.png', sizes: '64x64' }, { src: '/icons/512.png', sizes: '512x512' }, { src: '/icons/wide.png', sizes: '1024x512' }],
});
const VERSION = JSON.stringify({ version: '1.3.0', built: '2026-12-20', notes: [{ version: '1.3.0', items: ['Faster'] }] });

test('http:// is refused', async () => {
  await assert.rejects(probe('http://newapp.example.org', web({}).deps), /^Error: BAD_URL:/);
});

test('a link that is not a web address is refused', async () => {
  await assert.rejects(probe('javascript:alert(1)', web({}).deps), /^Error: BAD_URL:/);
  await assert.rejects(probe('https://user:pass@newapp.example.org', web({}).deps), /^Error: BAD_URL:/);
});

test('an address that resolves to a private network is refused before anything is fetched', async () => {
  const w = web({ 'https://inside.example.org/': { body: PAGE } }, { 'inside.example.org': ['10.0.0.5'] });
  await assert.rejects(probe('https://inside.example.org', w.deps), /^Error: PRIVATE:/);
  assert.equal(w.seen.length, 0);
});

test('local and private addresses written as numbers are refused', async () => {
  for (const u of ['https://127.0.0.1', 'https://10.0.0.5', 'https://192.168.1.1', 'https://169.254.169.254', 'https://[::1]', 'https://[fd00::1]', 'https://[::ffff:127.0.0.1]']) {
    await assert.rejects(probe(u, web({}).deps), /^Error: PRIVATE:/, u);
  }
});

test('one private address among public ones is enough to refuse', async () => {
  const w = web({}, { 'mixed.example.org': ['93.184.216.34', '127.0.0.1'] });
  await assert.rejects(probe('https://mixed.example.org', w.deps), /^Error: PRIVATE:/);
});

test('a redirect to http:// is refused', async () => {
  const w = web({ 'https://newapp.example.org/': { status: 301, headers: { location: 'http://newapp.example.org/' } } });
  await assert.rejects(probe('https://newapp.example.org', w.deps), /^Error: BAD_URL:/);
});

test('a redirect to a private address is refused', async () => {
  const w = web({ 'https://newapp.example.org/': { status: 302, headers: { location: 'https://inside.example.org/' } } }, { 'inside.example.org': ['192.168.0.9'] });
  await assert.rejects(probe('https://newapp.example.org', w.deps), /^Error: PRIVATE:/);
});

test('more than 3 redirects is refused', async () => {
  const pages = {};
  for (let i = 0; i < 5; i++) pages[`https://newapp.example.org/${i}`] = { status: 302, headers: { location: `/${i + 1}` } };
  await assert.rejects(probe('https://newapp.example.org/0', web(pages).deps), /^Error: BAD_URL: .*redirect/i);
});

test('a manifest over 256 KB is refused', async () => {
  const w = web({
    'https://newapp.example.org/': { body: PAGE },
    'https://newapp.example.org/manifest.webmanifest': { body: 'x'.repeat(300 * 1024) },
  });
  await assert.rejects(probe('https://newapp.example.org', w.deps), /^Error: TOO_BIG:/);
});

test('a good app with a manifest and assets/version.json', async () => {
  const w = web({
    'https://newapp.example.org/': { body: PAGE },
    'https://newapp.example.org/manifest.webmanifest': { body: MANIFEST },
    'https://newapp.example.org/assets/version.json': { body: VERSION },
  });
  const r = await probe('https://newapp.example.org', w.deps);
  assert.equal(r.name, 'NewApp');
  assert.equal(r.tagline, 'Track fees for every pupil');
  assert.equal(r.colour, '#0f766e');
  assert.equal(r.icon_url, 'https://newapp.example.org/icons/512.png', 'the largest square icon of at least 192');
  assert.equal(r.open_url, 'https://newapp.example.org/');
  assert.equal(r.version_source, 'file');
  assert.equal(r.version_url, 'https://newapp.example.org/assets/version.json');
  assert.equal(r.version, '1.3.0');
  assert.deepEqual(r.notes, [{ version: '1.3.0', date: '', items: ['Faster'] }]);
  assert.deepEqual(r.found.sort(), ['colour', 'icon', 'manifest', 'page', 'version']);
});

test('a good app with no version file says so', async () => {
  const w = web({ 'https://newapp.example.org/': { body: PAGE.replace('<link rel="manifest" href="/manifest.webmanifest">', '') } });
  const r = await probe('https://newapp.example.org', w.deps);
  assert.equal(r.version_source, 'none');
  assert.equal(r.version_url, null);
  assert.ok(!r.found.includes('version'));
  assert.equal(r.name, 'NewApp', 'falls back to the page title, without what follows the dash');
  assert.equal(r.colour, '#0f766e', 'and its theme colour');
});

test('the version file at the site root is found too', async () => {
  const w = web({ 'https://newapp.example.org/': { body: PAGE }, 'https://newapp.example.org/version.json': { body: VERSION } });
  const r = await probe('https://newapp.example.org', w.deps);
  assert.equal(r.version_url, 'https://newapp.example.org/version.json');
});

test('a version file that is a page, or says "latest", is not a version file', async () => {
  const w = web({
    'https://newapp.example.org/': { body: PAGE },
    'https://newapp.example.org/assets/version.json': { body: '<html>SPA fallback</html>' },
    'https://newapp.example.org/version.json': { body: '{"version":"latest"}' },
  });
  const r = await probe('https://newapp.example.org', w.deps);
  assert.equal(r.version_source, 'none');
});

test('a page that cannot be reached is a plain error', async () => {
  await assert.rejects(probe('https://gone.example.org', web({}).deps), /^Error: UNREACHABLE:/);
});

test('a GitHub project link reads its latest release', async () => {
  const w = web({ 'https://api.github.com/repos/Zilentzoul/newapp/releases/latest': { body: JSON.stringify({ tag_name: 'v2.0.1', body: '- **Faster** start' }) } });
  const r = await probe('https://github.com/Zilentzoul/newapp', w.deps);
  assert.equal(r.version_source, 'github');
  assert.equal(r.github_repo, 'Zilentzoul/newapp');
  assert.equal(r.version, '2.0.1');
  assert.deepEqual(r.notes, [{ version: '2.0.1', date: '', items: ['Faster start'] }]);
});

test('isPublicIp knows the private ranges', () => {
  for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1', '127.0.0.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fe80::1', '::ffff:10.0.0.1',
    '::7f00:1', '::127.0.0.1', '::ffff:0:7f00:1', 'fec0::1', '2002:7f00:1::1', '2001:0:4136:e378::1']) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  for (const ip of ['93.184.216.34', '172.32.0.1', '100.128.0.1', '2606:4700::1111']) assert.equal(isPublicIp(ip), true, ip);
});

// ── every kind of icon, and the rest of the card ──
const IMG = (type = 'image/png') => ({ body: 'img', headers: { 'content-type': type } });
const page = (head) => ({ body: `<!doctype html><html><head><title>Fees</title>${head}</head><body></body></html>` });
const iconOf = async (head, files, manifest) => (await probe('https://a.example.org', web({ 'https://a.example.org/': page(head), ...files,
  ...(manifest ? { 'https://a.example.org/m.json': { body: JSON.stringify(manifest) } } : {}) }).deps)).icon_url;

test('with no install details, the phone icon is used before the small favicon', async () => {
  assert.equal(await iconOf('<link rel="icon" href="/f32.png" sizes="32x32"><link rel="apple-touch-icon" href="/touch.png">',
    { 'https://a.example.org/touch.png': IMG(), 'https://a.example.org/f32.png': IMG() }), 'https://a.example.org/touch.png');
});
test('a favicon alone is used: a drawing first, then the largest', async () => {
  const files = { 'https://a.example.org/f.svg': IMG('image/svg+xml'), 'https://a.example.org/f32.png': IMG(), 'https://a.example.org/f96.png': IMG() };
  assert.equal(await iconOf('<link rel="shortcut icon" href="f32.png" sizes="32x32"><link rel="icon" type="image/svg+xml" href="f.svg">', files), 'https://a.example.org/f.svg');
  assert.equal(await iconOf('<link rel="icon" href="f32.png" sizes="32x32"><link rel="icon" href="f96.png" sizes="96x96">', files), 'https://a.example.org/f96.png');
});
test('a page that names no icon still has its /favicon.ico found', async () => {
  assert.equal(await iconOf('', { 'https://a.example.org/favicon.ico': IMG('image/x-icon') }), 'https://a.example.org/favicon.ico');
});
test('an icon that is missing, or is really a page, is passed over for the next one', async () => {
  assert.equal(await iconOf('<link rel="manifest" href="/m.json"><link rel="icon" href="/good.png">',
    { 'https://a.example.org/i512.png': { body: '<html>', headers: { 'content-type': 'text/html' } }, 'https://a.example.org/good.png': IMG() },
    { name: 'Fees', icons: [{ src: '/i512.png', sizes: '512x512' }, { src: '/gone.png', sizes: '192x192' }] }), 'https://a.example.org/good.png');
  assert.equal(await iconOf('', { 'https://a.example.org/favicon.ico': { body: '<html>', headers: { 'content-type': 'text/html' } } }), null);
});
test('a small or whole-size icon in the install details is better than none', async () => {
  assert.equal(await iconOf('<link rel="manifest" href="/m.json">', { 'https://a.example.org/any.svg': IMG('image/svg+xml') }, { name: 'Fees', icons: [{ src: '/any.svg', sizes: 'any' }] }), 'https://a.example.org/any.svg');
  assert.equal(await iconOf('<link rel="manifest" href="/m.json">', { 'https://a.example.org/64.png': IMG() }, { name: 'Fees', icons: [{ src: '/64.png', sizes: '64x64' }] }), 'https://a.example.org/64.png');
});
test('an icon on a private address, or over http, is never asked for', async () => {
  const w = web({ 'https://a.example.org/': page('<link rel="icon" href="https://inside.example.org/i.png"><link rel="icon" href="http://b.example.org/i.png"><link rel="icon" href="data:image/png;base64,AAAA">') }, { 'inside.example.org': ['10.0.0.5'] });
  assert.equal((await probe('https://a.example.org', w.deps)).icon_url, null);
  assert.ok(!w.seen.some((u) => /inside|^http:|^data:/.test(u)), w.seen.join());
});
test('a big icon is not downloaded whole, and never fails the lookup', async () => {
  assert.equal(await iconOf('<link rel="icon" href="/big.png">', { 'https://a.example.org/big.png': { body: 'x'.repeat(400 * 1024), headers: { 'content-type': 'image/png' } } }), 'https://a.example.org/big.png');
});
test('a page naming hundreds of icons is asked for only a few', async () => {
  const w = web({ 'https://a.example.org/': page(Array.from({ length: 300 }, (_, i) => `<link rel="icon" href="/i${i}.png">`).join('')) });
  await probe('https://a.example.org', w.deps);
  assert.ok(w.seen.filter((u) => /\/i\d+\.png$/.test(u)).length <= 6, String(w.seen.length));
});
test('the name, short line, description and kind come from whatever the page offers', async () => {
  const long = 'Track every fee for every pupil, send reminders, and see who has paid this term. It also prints receipts and reports for the head teacher.';
  const r = await probe('https://a.example.org', web({ 'https://a.example.org/': { body: `<head><title>School Fees | Home</title><meta property="og:site_name" content="FeesDesk"><meta property="og:description" content="${long}"></head>` } }).deps);
  assert.equal(r.name, 'FeesDesk'); assert.equal(r.description, long);
  assert.equal(r.tagline, 'Track every fee for every pupil, send reminders, and see who has paid this term.');
  assert.equal(r.category, 'school');
  const t = await probe('https://a.example.org', web({ 'https://a.example.org/': { body: '<title>Stock — Count what is on the shelf</title>' } }).deps);
  assert.equal(t.name, 'Stock'); assert.equal(t.tagline, 'Count what is on the shelf'); assert.equal(t.category, null);
});
test('a long line with no full stop is cut between words', async () => {
  const r = await probe('https://a.example.org', web({ 'https://a.example.org/': { body: `<title>X app</title><meta name="description" content="${'timetable '.repeat(20)}">` } }).deps);
  assert.ok(r.tagline.length <= 90 && /timetable…$/.test(r.tagline), r.tagline);
});

test('a page built to be slow to read is read quickly', async () => {
  for (const bit of ['<meta ', '<link ', '<title ', '<title>', '<link rel="icon" href="']) {
    const t = Date.now();
    await probe('https://a.example.org', web({ 'https://a.example.org/': { body: bit.repeat(200000 / bit.length) } }).deps);
    assert.ok(Date.now() - t < 500, `${bit} took ${Date.now() - t} ms`);
  }
});
test('"Home | FKA Portal" is called FKA Portal, and a colon is part of a name', async () => {
  const nameOf = async (t) => (await probe('https://a.example.org', web({ 'https://a.example.org/': { body: `<title>${t}</title>` } }).deps)).name;
  assert.equal(await nameOf('Home | FKA Portal'), 'FKA Portal');
  assert.equal(await nameOf('Quiz 2: Fractions'), 'Quiz 2: Fractions');
});
test('a one-colour or masked icon does not beat the ordinary one', async () => {
  const files = { 'https://a.example.org/mono.png': IMG(), 'https://a.example.org/mask.png': IMG(), 'https://a.example.org/any.png': IMG() };
  assert.equal(await iconOf('<link rel="manifest" href="/m.json">', files, { name: 'Fees', icons: [{ src: '/mono.png', sizes: '512x512', purpose: 'monochrome' }, { src: '/mask.png', sizes: '512x512', purpose: 'maskable' }, { src: '/any.png', sizes: '192x192' }] }), 'https://a.example.org/any.png');
});
test('a project page on a shared site uses its own favicon, not the site\u2019s', async () => {
  const w = web({ 'https://me.github.io/fees/': page(''), 'https://me.github.io/favicon.ico': IMG('image/x-icon') });
  assert.equal((await probe('https://me.github.io/fees/', w.deps)).icon_url, null);
});
test('a favicon.ico sent without its type still counts', async () => {
  assert.equal(await iconOf('', { 'https://a.example.org/favicon.ico': IMG('application/octet-stream') }), 'https://a.example.org/favicon.ico');
});
test('text is never cut through the middle of an emoji', async () => {
  const r = await probe('https://a.example.org', web({ 'https://a.example.org/': { body: `<title>X</title><meta name="description" content="${'a'.repeat(599)}😀 more">` } }).deps);
  assert.ok(r.description.isWellFormed() && r.tagline.isWellFormed());
});
