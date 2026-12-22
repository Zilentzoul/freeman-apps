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
  assert.equal(r.name, 'NewApp — fees', 'falls back to the page title');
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
