// lx-probe's logic: read a new app's name, short line, colour, icon and version source from its link, safely.
// No Deno or Node APIs here: the network comes in as deps.fetch and deps.resolve(host) => addresses, so tests can
// fake it. Rules: https only; every address public (checked after DNS, on every redirect); at most 3 redirects;
// 5 seconds and 256 KB per file. Errors are "CODE: plain words".

const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;

const fail = (code, msg) => { throw new Error(`${code}: ${msg}`); };

// Text from a page or manifest: no control characters or direction marks, spaces tidied, cut to length.
export function clean(s, max) {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, max).replace(/[\ud800-\udbff]$/, '');   // never half an emoji
}

const VERSION = /^\d{1,6}(\.\d{1,6}){0,3}$/;

// ── Addresses ──────────────────────────────────────────────────────────────

function v4(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n <= 255) ? p : null;
}

function v4Public([a, b]) {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;            // this network, private, loopback, multicast
  if (a === 169 && b === 254) return false;                                   // link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;                         // carrier-grade NAT
  if (a === 192 && b === 0) return false;                                     // 192.0.0.0/24 and 192.0.2.0/24 (special, docs)
  if (a === 198 && (b === 18 || b === 19)) return false;                      // benchmarking
  return true;
}

// Expand an IPv6 address to 8 numbers (null if it is not one).
function v6(ip) {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const tail = /(\d{1,3}(\.\d{1,3}){3})$/.exec(s);
  if (tail) {
    const p = v4(tail[1]);
    if (!p) return null;
    s = s.slice(0, -tail[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (x) => (x ? x.split(':') : []);
  const head = part(halves[0]), back = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - back.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 1) return null;
  const all = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...back];
  if (!all.every((h) => /^[0-9a-f]{1,4}$/.test(h))) return null;
  return all.map((h) => parseInt(h, 16));
}

export function isPublicIp(ip) {
  const a = v4(ip);
  if (a) return v4Public(a);
  const h = v6(ip);
  if (!h) return false;                                                       // anything unreadable is not public
  if (h.every((x) => x === 0)) return false;                                  // ::
  if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return false;        // ::1
  const tail4 = [h[6] >> 8, h[6] & 255, h[7] >> 8, h[7] & 255];
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) return v4Public(tail4);          // ::ffff:a.b.c.d
  if (h.slice(0, 6).every((x) => x === 0)) return v4Public(tail4);                              // ::a.b.c.d (old form)
  if (h.slice(0, 4).every((x) => x === 0) && h[4] === 0xffff && h[5] === 0) return v4Public(tail4); // ::ffff:0:a.b.c.d
  if (h[0] === 0x2002) return false;                                          // 6to4: carries an IPv4 address
  if (h[0] === 0x2001 && h[1] === 0) return false;                            // Teredo
  if ((h[0] & 0xffc0) === 0xfec0) return false;                               // fec0::/10 old site-local
  if ((h[0] & 0xfe00) === 0xfc00) return false;                               // fc00::/7 unique local
  if ((h[0] & 0xffc0) === 0xfe80) return false;                               // fe80::/10 link-local
  if ((h[0] & 0xff00) === 0xff00) return false;                               // multicast
  if (h[0] === 0x64 && h[1] === 0xff9b) return false;                         // NAT64 (could reach private IPv4)
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false;                       // documentation
  return true;
}

function httpsUrl(u) {
  let url;
  try { url = new URL(u); } catch { fail('BAD_URL', 'That is not a web address. Paste the app\'s link, starting with https://.'); }
  if (url.protocol !== 'https:') fail('BAD_URL', 'Only secure addresses (https://) can be looked up.');
  if (url.username || url.password) fail('BAD_URL', 'The address must not hold a user name or password.');
  if (url.port && url.port !== '443') fail('BAD_URL', 'Only the usual secure port (443) can be looked up.');
  return url;
}

async function checkHost(url, deps) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (v4(host) || host.includes(':')) {
    if (!isPublicIp(host)) fail('PRIVATE', 'That address is on a private or local network, so it cannot be looked up.');
    return;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.')) {
    fail('PRIVATE', 'That address is on a private or local network, so it cannot be looked up.');
  }
  let ips;
  try { ips = await deps.resolve(host); } catch { ips = []; }
  if (!ips || !ips.length) fail('UNREACHABLE', `${host} could not be found. Check the link.`);
  if (!ips.every(isPublicIp)) fail('PRIVATE', 'That address leads to a private or local network, so it cannot be looked up.');
}

// ── Fetching ───────────────────────────────────────────────────────────────

async function readCapped(res, cut = false) {
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES && !cut) fail('TOO_BIG', 'A file of the app is over 256 KB, which is more than an app\'s page or details should be.');
  if (!res.body) return '';
  const reader = res.body.getReader();
  const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (cut && n >= MAX_BYTES) { parts.push(value); try { await reader.cancel(); } catch { /* gone */ } break; }
    if (n > MAX_BYTES) { try { await reader.cancel(); } catch { /* gone */ } fail('TOO_BIG', 'A file of the app is over 256 KB, which is more than an app\'s page or details should be.'); }
    parts.push(value);
  }
  const all = new Uint8Array(n); let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}

// Fetch one file: every hop https and public. Returns { status, url, text } (status 0 when there was no answer).
// want 'text' refuses a file over 256 KB, 'page' reads only its first 256 KB, 'type' reads none of it, only what it is.
async function safeGet(start, deps, accept, want = 'text') {
  let url = httpsUrl(start);
  for (let hop = 0; ; hop++) {
    await checkHost(url, deps);
    let res;
    try {
      res = await deps.fetch(url.href, {
        redirect: 'manual',
        headers: { 'User-Agent': 'LetxCode-Engine-Room', Accept: accept },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { status: 0, url: url.href, text: '' };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      if (hop >= MAX_REDIRECTS) fail('BAD_URL', 'The address sends the lookup on more than 3 redirects.');
      try { await res.body?.cancel(); } catch { /* fine */ }
      url = httpsUrl(new URL(res.headers.get('location'), url).href);
      continue;
    }
    if (want === 'type') {
      try { await res.body?.cancel(); } catch { /* fine */ }
      return { status: res.status, url: url.href, text: '', type: String(res.headers.get('content-type') || '').toLowerCase() };
    }
    const text = await readCapped(res, want === 'page');
    return { status: res.status, url: url.href, text };
  }
}

function json(text) {
  try { const j = JSON.parse(text); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; }
}

// ── Reading ────────────────────────────────────────────────────────────────

function attr(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null;
}
function decode(s) {
  return String(s).replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" })[e]);
}
function readPage(html) {
  const head = html.slice(0, 200000);
  const out = { icons: [] };
  const t = /<title(?:\s[^<>]{0,200})?>([^<]{1,1000})/i.exec(head);
  if (t) out.title = decode(t[1]);
  for (const tag of head.match(/<(meta|link)\b[^<>]{0,3000}>/gi) || []) {
    const name = (attr(tag, 'name') || '').toLowerCase(), rel = (attr(tag, 'rel') || '').toLowerCase();
    if (name === 'description' && out.description == null) out.description = decode(attr(tag, 'content') || '');
    const prop = (attr(tag, 'property') || '').toLowerCase();
    if ((prop === 'og:site_name' || name === 'application-name') && !out.site) out.site = decode(attr(tag, 'content') || '');
    if (prop === 'og:description' && !out.ogDescription) out.ogDescription = decode(attr(tag, 'content') || '');
    if (/^<link/i.test(tag) && /(^|\s)(icon|apple-touch-icon|apple-touch-icon-precomposed)(\s|$)/.test(rel) && out.icons.length < 50) {
      out.icons.push({ src: decode(attr(tag, 'href') || ''), sizes: attr(tag, 'sizes') || '', type: attr(tag, 'type') || '', touch: /apple-touch/.test(rel) });
    }
    if (name === 'theme-color' && out.colour == null) out.colour = attr(tag, 'content');
    if (rel.split(/\s+/).includes('manifest') && out.manifest == null) out.manifest = attr(tag, 'href');
  }
  return out;
}

function colour(c) {
  const s = String(c ?? '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + [...s.slice(1)].map((x) => x + x).join('');
  return null;
}

// Every icon the app offers, best first: a large one from its install details (192 pixels or more), a drawing (SVG),
// the phone icon, then the largest favicon, and last the /favicon.ico every browser asks for.
function iconsOf(manIcons, manBase, linked, base) {
  const all = [];
  const add = (src, at, sizes, type, kind, purpose = '') => {
    if (typeof src !== 'string' || !src) return;
    let u; try { u = new URL(src, at); } catch { return; }
    if (u.protocol !== 'https:') return;
    const svg = /svg/i.test(String(type || '')) || /\.svg$/i.test(u.pathname);
    let size = 0;
    for (const s of String(sizes || '').toLowerCase().split(/\s+/)) {
      const m = /^(\d{1,5})x(\d{1,5})$/.exec(s);
      if (m && m[1] !== m[2]) return;            // a wide picture is not an icon
      if (m) size = Math.max(size, Number(m[1]));
    }
    const uses = String(purpose || 'any').toLowerCase().split(/\s+/);
    if (!uses.includes('any') && !uses.includes('maskable')) return;   // a one-colour shape for status bars
    const rank = !uses.includes('any') ? 2 : !svg && kind === 'manifest' && size >= 192 ? 5 : svg ? 4 : kind === 'touch' ? 3 : kind === 'last' ? 0 : 1;
    all.push({ url: u.href, rank, size });
  };
  for (const ic of Array.isArray(manIcons) ? manIcons.slice(0, 50) : []) if (ic && typeof ic === 'object') add(ic.src, manBase, ic.sizes, ic.type, 'manifest', ic.purpose);
  for (const ic of linked) add(ic.src, base, ic.sizes, ic.type, ic.touch ? 'touch' : 'link');
  // on a site shared by many projects, only the project's own
  add(base.hostname.endsWith('.github.io') ? 'favicon.ico' : '/favicon.ico', base, '', '', 'last');
  all.sort((x, y) => y.rank - x.rank || y.size - x.size);
  return [...new Set(all.map((x) => x.url))].slice(0, 6);
}
// The first of them that is there and really is a picture (some sites answer a missing file with a page).
async function realIcon(urls, deps) {
  const got = await Promise.all(urls.map(async (u) => {
    try { const r = await safeGet(u, deps, 'image/*', 'type'); return r.status === 200 && (r.type.startsWith('image/') || (/^(application\/octet-stream)?$/.test(r.type) && /\.ico$/i.test(new URL(r.url).pathname))); } catch { return false; }
  }));
  return urls.find((_, i) => got[i]) ?? null;
}

// "TimeMaster — School timetables" is a name and a short line.
function split(title) {
  const t = clean(title, 300), m = /\s[-–—|·•]\s/.exec(t);
  if (!m) return [t, ''];
  const a = t.slice(0, m.index), b = t.slice(m.index + 3);
  return /^(home|home ?page|welcome|index|log ?in|sign ?in|dashboard)$/i.test(a) ? [b, ''] : [a, b];
}
// One line for a card: the first sentence if it fits, else as many whole words as do.
function oneLine(text, max) {
  const t = clean(text, 600);
  if (t.length <= max) return t;
  const first = /^.+?[.!?](?=\s)/.exec(t)?.[0];
  if (first && first.length <= max) return first;
  return t.slice(0, max - 1).replace(/\s+\S*$/, '').replace(/[\ud800-\udbff]$/, '').replace(/[\s,;:.-]+$/, '') + '…';
}
const KINDS = [
  ['school', /\b(schools?|class(es|room)?|teachers?|students?|pupils?|lessons?|timetables?|exams?|education|learn(ing|ers?)?)\b/i],
  ['business', /\b(business(es)?|shops?|sales|invoices?|customers?|payroll|accounts|loans?|finance|clients?)\b/i],
  ['tools', /\b(utilit(y|ies)|tools?|calculator|converter|notes|productivity)\b/i],
];
function kindOf(...words) { const t = clean(words.flat().join(' '), 2000); return KINDS.find(([, re]) => re.test(t))?.[0] ?? null; }

function notesFrom(list) {
  const out = [];
  for (const rel of Array.isArray(list) ? list.slice(0, 50) : []) {
    if (out.length >= 3) break;
    if (!rel || typeof rel !== 'object' || !VERSION.test(String(rel.version))) continue;
    const items = [];
    for (const it of Array.isArray(rel.items) ? rel.items.slice(0, 50) : []) {
      if (items.length >= 6) break;
      if (typeof it === 'string' && clean(it, 300)) items.push(clean(it, 300));
    }
    out.push({ version: String(rel.version), date: clean(rel.date ?? rel.built ?? '', 40), items });
  }
  return out;
}

function githubNotes(version, body) {
  const items = [];
  for (const line of String(body ?? '').split('\n')) {
    if (items.length >= 6) break;
    const l = clean(line.replace(/\*\*|`/g, ''), 100000);
    if (l.startsWith('- ') && clean(l.slice(2), 300)) items.push(clean(l.slice(2), 300));
  }
  return [{ version, date: '', items }];
}

async function fromGithub(repo, deps) {
  const r = await safeGet(`https://api.github.com/repos/${repo}/releases/latest`, deps, 'application/json');
  const j = r.status === 200 ? json(r.text) : null;
  const v = j ? String(j.tag_name ?? '').replace(/^v/i, '') : '';
  const ok = VERSION.test(v);
  return {
    name: clean(repo.split('/')[1], 40), tagline: '', colour: null, icon_url: null, open_url: null,
    version_source: 'github', version_url: null, github_repo: repo,
    version: ok ? v : null, notes: ok ? githubNotes(v, j.body) : [], found: ok ? ['version'] : [],
  };
}

export async function probe(input, deps) {
  const start = httpsUrl(String(input ?? '').trim());
  if (start.hostname === 'github.com') {
    const m = /^\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(\.git)?\/?$/.exec(start.pathname);
    if (!m) fail('BAD_URL', 'For a GitHub project, paste its link like https://github.com/owner/name.');
    return fromGithub(`${m[1]}/${m[2]}`, deps);
  }

  const found = [];
  const page = await safeGet(start.href, deps, 'text/html', 'page');
  if (page.status !== 200) fail('UNREACHABLE', page.status ? `The app's page answered ${page.status}. Check the link.` : 'The app\'s page did not answer. Check the link.');
  found.push('page');
  const base = new URL(page.url);
  const info = readPage(page.text);

  let man = null;
  if (info.manifest) {
    let mu = null; try { mu = new URL(info.manifest, base).href; } catch { /* no manifest */ }
    if (mu) {
      const r = await safeGet(mu, deps, 'application/manifest+json, application/json');
      man = r.status === 200 ? json(r.text) : null;
      if (man) found.push('manifest');
    }
  }

  const [titleName, titleRest] = split(info.title || '');
  const [manName, manRest] = split(man?.name || man?.short_name || '');
  const name = clean(manName || info.site || titleName || base.hostname, 40);
  const description = clean(man?.description || info.description || info.ogDescription || manRest || titleRest, 600);
  const tagline = oneLine(description, 90);
  const category = kindOf(Array.isArray(man?.categories) ? man.categories.slice(0, 20).map(String) : [], name, description, titleRest);
  const col = colour(man?.theme_color) || colour(info.colour);
  if (col) found.push('colour');
  const icon = await realIcon(iconsOf(man?.icons, info.manifest && man ? new URL(info.manifest, base) : base, info.icons, base), deps);
  if (icon) found.push('icon');

  let version = null, version_url = null, notes = [];
  for (const rel of ['assets/version.json', '/version.json']) {
    const vu = new URL(rel, base).href;
    const r = await safeGet(vu, deps, 'application/json');
    const j = r.status === 200 ? json(r.text) : null;
    if (j && VERSION.test(String(j.version))) {
      version = String(j.version); version_url = vu; notes = notesFrom(j.notes); found.push('version');
      break;
    }
  }

  return {
    name, tagline, description, category, colour: col, icon_url: icon, open_url: base.href,
    version_source: version ? 'file' : 'none', version_url, github_repo: null,
    version, notes, found,
  };
}
