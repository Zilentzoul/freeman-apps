// The LetxCode Apps window. Everything that touches the computer happens in Rust (src-tauri/src/lib.rs).
// 1.4.0: a grid of cards (or a list), search and sort, each app's live version and what changed since you last looked.
const { invoke } = window.__TAURI__.core;
const $ = s => document.querySelector(s);
const SITE = 'https://letxcode.netlify.app', APPS = 'https://letxcode-apps.netlify.app';
let apps = [], installed = {}, busy = false, checkedAt = 0, online = false;
const info = {};   // id -> { version, built, notes } from the app's own version.json

const keep = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
let view = keep.get('lx-view', 'grid'), sort = keep.get('lx-sort', 'order'), query = '';
const seen = (s => s && typeof s === 'object' && !Array.isArray(s) ? s : {})(keep.get('lx-seen', {}));   // id -> the version of the app the person last saw here
const cardOf = id => document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);

// an app's own colour for its door, and whichever of white or black reads better on it
const shade = v => { const c = /^#[0-9a-f]{6}$/i.test(v || '') ? v : '#0b3a33', l = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(x => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4));
  return [c, 1.05 / (.2126 * l[0] + .7152 * l[1] + .0722 * l[2] + .05) >= 4.5 ? '#fff' : '#000']; };
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'colour') { const [c, on] = shade(v); n.style.setProperty('--c', c); n.style.setProperty('--on', on); }
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  for (const c of kids) if (c != null) n.append(c);
  return n;
};
const svg = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); return s; };
const I = { out: 'M14 5h5v5M19 5l-8 8M18 14v5H5V6h5', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6', more: 'M5 12h.01M12 12h.01M19 12h.01' };

const parts = v => String(v || '0').split('.').map(x => parseInt(x, 10) || 0);
const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
const day = s => { const d = /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? new Date(s + 'T12:00:00Z') : null; return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };
const isNew = a => { const i = info[a.id]; return !!(i && seen[a.id] && newer(i.version, seen[a.id])); };
const markSeen = a => { const i = info[a.id]; if (i && seen[a.id] !== i.version) { seen[a.id] = i.version; keep.set('lx-seen', seen); paintInfo(a); } };

function confirmBox(title, text, yes) {
  return new Promise(res => {
    $('#c-title').textContent = title; $('#c-text').textContent = text; $('#c-yes').textContent = yes;
    const d = $('#confirm'); d.returnValue = ''; d.showModal();
    d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true });
  });
}

async function act(card, fn, done) {
  if (busy) return; busy = true;
  card.querySelectorAll('button').forEach(b => b.disabled = true);
  const msg = card.querySelector('.msg'); msg.className = 'msg'; msg.textContent = 'Working…';
  // 1.5.0: the list is drawn again after the change, so the result is said on the new card (it used to vanish with
  // the old one, and Open, Install and Update looked as if nothing had happened)
  const say = (cls, text) => { const m = (cardOf(card.dataset.id) || card).querySelector('.msg'); if (m) { m.className = cls; m.textContent = text; } };
  let did = false;
  try { await fn(); did = true; say('msg good', done); await reloadState(); say('msg good', done); }
  catch (err) { if (!did) say('msg bad', String(err)); }   // the list failing to redraw is not the action failing
  finally { busy = false; card.querySelectorAll('button').forEach(b => b.disabled = false); }
}
const openApp = (a, card, extra, keepNew) => { if (!keepNew) markSeen(a); act(card, () => invoke('open_app', { id: a.id, name: a.name, url: a.open }), extra || `${a.name} is open in its own window.`); };
// 1.5.0: Update. An installed app with a new version gets an Update button: its window closes, its old copies of
// pages and files are cleared (the person stays signed in) and it opens again at the new version.
const updateApp = (a, card) => { const v = info[a.id] && info[a.id].version;
  act(card, async () => { await invoke('refresh_app', { id: a.id }); await invoke('open_app', { id: a.id, name: a.name, url: a.open }); markSeen(a); },
    `${a.name} is updated${v ? ' to ' + v : ''} and open in its own window.`); };
// a new install is the newest version, so it never starts out saying Update ready
const install = (a, card) => act(card, async () => { await invoke('install', { item: a, desktop: $('#desktop').checked }); markSeen(a); }, `${a.name} is installed. Open it from here or from the Start menu.`);
async function uninstall(a, card) {
  if (await confirmBox(`Uninstall ${a.name}?`, `This removes ${a.name}'s Start menu entry and desktop icon, and signs you out of it on this computer. Your school's data stays safe online.`, `Uninstall ${a.name}`))
    act(card, () => invoke('uninstall', { id: a.id }), `${a.name} is uninstalled.`);
}

// The icon: the copy inside LetxCode Apps first, then the website, then its Cloudflare copy, then the app's first letter.
const BUNDLED = ['timemaster', 'voxpulse'];
function appIcon(a) {
  const tries = [];
  if (BUNDLED.includes(a.id)) tries.push(`icons/${a.id}.png`);
  if (a.icon) tries.push(a.icon, a.icon.replace('https://ffasante.netlify.app/', 'https://ffasante.pages.dev/'));
  const img = el('img', { alt: '', width: '40', height: '40' });
  const letter = el('span', { class: 'letter hide', colour: a.colour }, (a.name || '?').slice(0, 1));
  let i = 0;
  const next = () => { if (i < tries.length) img.src = tries[i++]; else { img.classList.add('hide'); letter.classList.remove('hide'); } };
  img.addEventListener('error', next); next();
  return el('div', { class: 'icon' }, img, letter);
}

/* What's new in an app: the notes newer than the version the person last saw here (or the latest), from its version.json. */
function showNotes(a) {
  const i = info[a.id]; if (!i) return;
  const from = seen[a.id], list = i.notes.filter(n => !from || newer(n.version, from));
  const box = $('#n-text'); box.replaceChildren();
  for (const n of (list.length ? list : i.notes.slice(0, 1))) box.append(el('h3', {}, `Version ${n.version}`), el('ul', {}, ...n.items.map(t => el('li', {}, t))));
  if (!i.notes.length) box.append(el('p', {}, 'No notes were published with this version.'));
  $('#n-kick').textContent = 'What\u2019s new';
  $('#n-title').textContent = from && newer(i.version, from) ? `${a.name} ${from} → ${i.version}` : `${a.name} ${i.version}`;
  // 1.5.0: an installed app that is behind is updated from here; reading the notes no longer counts as having it
  const up = !!installed[a.id] && isNew(a), go = $('#n-go'); go.textContent = up ? `Update ${a.name} to ${i.version}` : `Open ${a.name}`; go.classList.remove('hide');
  go.onclick = () => { $('#news').close(); const card = cardOf(a.id); if (card) (up ? updateApp : openApp)(a, card); };
  $('#news').showModal(); if (!installed[a.id]) markSeen(a);
}

/* 1.8.0: a QR code that opens an app, or all of them, on a phone. */
async function showCode(a) {
  $('#q-title').textContent = a ? `${a.name} on a phone` : 'LetxCode Apps on a phone'; $('#q-link').textContent = LXQR.link(a && a.id); $('#q-code').replaceChildren(); $('#qr').showModal();
  try { $('#q-code').replaceChildren(await LXQR.svg(LXQR.link(a && a.id), `QR code that opens ${a ? a.name : 'LetxCode Apps'} on a phone`, 'icon.png')); } catch (e) { $('#q-code').textContent = e.message; }
}

/* The "…" menu of a card: the actions that do not need a button of their own. */
function openMenu(a, btn, card) {
  const m = $('#menu'), isIn = !!installed[a.id], items = [];
  if (isIn && isNew(a)) items.push([`Open ${a.name} without updating`, () => openApp(a, card, null, true)]);   // 1.5.0
  if (!isIn) items.push(['Try it without installing', () => openApp(a, card, `${a.name} is open. Install it to keep it in the Start menu.`)]);
  for (const l of a.links || []) items.push([l.label, () => act(card, () => invoke('open_app', { id: `${a.id}-${l.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: `${a.name}: ${l.label}`, url: l.url }), `${l.label} is open in its own window.`)]);
  items.push([`Open ${a.name}'s website in your browser`, () => invoke('open_in_browser', { url: a.open })]);
  if (info[a.id]) items.push([`What's new in ${a.name}`, () => showNotes(a)]);
  if (!a.gone && apps.some(x => x.id === a.id)) items.push([`Get ${a.name} on a phone`, () => showCode(a)], [`Rate ${a.name}`, () => invoke('open_in_browser', { url: `${APPS}/#/app/${encodeURIComponent(a.id)}/rate` })]);   // 1.7.0
  if (isIn) items.push([`Uninstall ${a.name}`, () => uninstall(a, card), 'danger']);
  m.replaceChildren(...items.map(([t, fn, cls]) => el('button', { type: 'button', role: 'menuitem', class: cls, onclick: () => { closeMenu(); fn(); } }, t)));
  m.classList.remove('hide');
  const r = btn.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
  m.style.top = (r.bottom + 6 + h > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
  btn.setAttribute('aria-expanded', 'true'); m.dataset.for = a.id; m._btn = btn;
  m.querySelector('button').focus();
}
function closeMenu(back) {
  const m = $('#menu'); if (m.classList.contains('hide')) return;
  m.classList.add('hide'); if (m._btn) { m._btn.setAttribute('aria-expanded', 'false'); if (back) m._btn.focus(); }
}
document.addEventListener('mousedown', e => { if (!e.target.closest('#menu, .more')) closeMenu(); });
document.addEventListener('keydown', e => {
  const m = $('#menu'); if (m.classList.contains('hide')) return;
  if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const b = [...m.querySelectorAll('button')], i = b.indexOf(document.activeElement); b[(i + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length].focus(); }
});
addEventListener('resize', () => closeMenu());

function card(a) {
  const isIn = !!installed[a.id];
  const c = el('li', { class: 'card', colour: a.colour, 'data-id': a.id });
  const primary = isIn
    ? el('button', { class: 'btn white primary', type: 'button', 'aria-label': `Open ${a.name}`, onclick: () => isNew(a) ? updateApp(a, c) : openApp(a, c) }, 'Open')
    : el('button', { class: 'btn white primary', type: 'button', 'aria-label': `Install ${a.name}`, onclick: () => install(a, c) }, 'Install');
  const more = el('button', { class: 'icon-btn more', type: 'button', 'aria-label': `More for ${a.name}`, title: 'More', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: e => { const m = $('#menu'); if (!m.classList.contains('hide') && m.dataset.for === a.id) closeMenu(); else openMenu(a, e.currentTarget, c); } }, svg(I.more));
  c.append(
    el('div', { class: 'strip' }, el('span', { class: 'v' }, ''),
      el('button', { class: 'ext', type: 'button', 'aria-label': `${a.name} website, in your browser`, onclick: () => invoke('open_in_browser', { url: a.open }) }, 'Website', svg(I.out))),
    el('div', { class: 'head' }, appIcon(a), el('div', {},
      el('div', { class: 'nm' }, el('h3', {}, a.name), el('span', { class: 'by' }, 'by LetxCode')),
      el('p', { class: 'tagline' }, a.tagline || ''))),
    el('span', { class: 'chip' + (isIn ? ' on' : '') }, isIn ? 'Installed' : 'Not installed'),
    ...(a.gone ? [el('p', { class: 'offlist' }, 'No longer offered by LetxCode. It still opens here while its website is up.')] : []),
    ...(a.stars && a.stars_n ? [el('p', { class: 'rated' }, el('span', { class: 'star', 'aria-hidden': 'true' }, '★'), ` ${a.stars} from ${a.stars_n} rating${a.stars_n === 1 ? '' : 's'}`)] : []),
    el('p', { class: 'desc' }, ''),
    el('p', { class: 'msg', role: 'status' }),
    el('div', { class: 'acts' }, primary,
      isIn ? el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Uninstall ${a.name}`, title: `Uninstall ${a.name}`, onclick: () => uninstall(a, c) }, svg(I.trash)) : null,
      more));
  paintInfo(a, c);
  return c;
}

/* The parts of a card that come from the app's live version.json: version strip, the new-version chip, the date. */
function paintInfo(a, c = cardOf(a.id)) {
  if (!c) return;
  const i = info[a.id], v = c.querySelector('.v'), chip = c.querySelector('.chip'), desc = c.querySelector('.desc'), isIn = !!installed[a.id];
  const nw = isIn && isNew(a);   // 1.5.1: only an installed app can be behind
  v.replaceChildren();
  if (i) { v.append(el('b', {}, `Version ${nw ? seen[a.id] : i.version}`)); }
  else v.textContent = 'Live web app';
  // 1.5.0: installed and behind: the main button says Update (and does it); Open stays in the … menu
  const pb = c.querySelector('.acts .primary');
  if (pb && isIn) { pb.textContent = nw ? `Update to ${i.version}` : 'Open'; pb.classList.toggle('update', nw);
    pb.setAttribute('aria-label', nw ? `Update ${a.name} to ${i.version} and open it` : `Open ${a.name}`); }
  chip.className = 'chip' + (nw ? ' new' : isIn ? ' on' : '');
  chip.textContent = nw ? 'Update ready' : isIn ? 'Installed' : 'Not installed';
  desc.replaceChildren();
  if (i) {
    if (i.built) desc.append(`Last updated: ${day(i.built)}. `);
    if (i.notes.length) desc.append(el('button', { class: 'mono-link', type: 'button', onclick: () => showNotes(a) }, nw ? 'What\u2019s new' : 'Release notes'));
  } else if (!a.gone) desc.append('Always the newest version: it opens the live website.');
}

// 1.6.0: an installed app that is no longer on the list keeps a card, so it can still be opened and uninstalled. Only a
// list read just now can say it is no longer offered; the saved one may simply be old.
const known = (s => s && typeof s === 'object' && !Array.isArray(s) ? s : {})(keep.get('lx-known', {}));   // id -> how its card looked
const offList = () => Object.entries(installed).filter(([id, r]) => !apps.some(a => a.id === id) && r && r.open)
  .map(([id, r]) => ({ colour: '', icon: '', tagline: '', ...known[id], id, name: r.name || id, open: r.open, links: [], gone: online }));

function render() {
  closeMenu();
  const main = $('#main'), q = query.trim().toLowerCase();
  document.body.classList.toggle('list', view === 'list');
  $('#view-grid').setAttribute('aria-pressed', String(view === 'grid')); $('#view-list').setAttribute('aria-pressed', String(view === 'list'));
  $('#count').textContent = `${apps.length} app${apps.length === 1 ? '' : 's'}`;
  const all = [...apps, ...offList()];
  if (!all.length) { main.replaceChildren(el('p', { class: 'empty' }, online ? 'No apps are offered just now. New ones appear here by themselves.' : 'No apps to show yet. Check your connection and press Check for new apps.')); return; }
  let list = all.filter(a => !q || `${a.name} ${a.tagline || ''}`.toLowerCase().includes(q));
  if (sort !== 'order') list.sort((x, y) => sort === 'name-desc' ? y.name.localeCompare(x.name) : sort === 'new' ? (isNew(y) - isNew(x)) || x.name.localeCompare(y.name) : x.name.localeCompare(y.name));
  if (!list.length) { main.replaceChildren(el('p', { class: 'empty' }, `No app matches "${query.trim()}".`)); return; }
  const groups = [['Installed', list.filter(a => installed[a.id])], ['Not installed', list.filter(a => !installed[a.id])]].filter(g => g[1].length);
  main.replaceChildren(...groups.flatMap(([t, g]) => [el('h2', { class: 'sec' }, `${t} (${g.length})`), el('ul', { class: 'grid' }, ...g.map(card))]));
}

async function reloadState() { const s = await invoke('state'); installed = s.installed || {}; $('#ver').textContent = `LetxCode Apps ${s.version}`; render(); }

// What is known of an app's version: from the list first, then from the app's own version file, which is never older. The
// list's copy can be behind, so where an app has its own file only that counts as the version seen on a first visit (2.0.0).
function learn(a, i) { info[a.id] = i; if (!seen[a.id]) { seen[a.id] = i.version; keep.set('lx-seen', seen); } }
async function loadInfo() {
  await Promise.all(apps.filter(a => a.version_url).map(async a => {
    try { const i = await invoke('app_info', { url: a.version_url }); if (!i) return; learn(a, i); paintInfo(a); } catch { /* offline: the card says it opens the live site */ }
  }));
  if (sort === 'new') render();
}

async function loadCatalog() {
  const r0 = $('#refresh'); r0.disabled = true; r0.classList.add('spin');
  try {
    const r = await invoke('catalog');
    apps = r.catalog.apps || []; online = r.source === 'online';
    for (const a of apps) { if (a.info && (!info[a.id] || newer(a.info.version, info[a.id].version))) { if (a.version_url) info[a.id] = a.info; else learn(a, a.info); } known[a.id] = { icon: a.icon, colour: a.colour, tagline: a.tagline }; }
    keep.set('lx-known', known);
    const src = $('#source');
    if (r.source === 'online') src.classList.add('hide');
    else { src.textContent = r.source === 'saved' ? 'Offline: showing the list of apps saved last time.' : 'Offline: showing the list of apps this version came with.'; src.classList.remove('hide'); }
  } catch { apps = []; online = false; }
  finally { r0.disabled = false; r0.classList.remove('spin'); }
  await reloadState(); checkedAt = Date.now(); tick();
  loadInfo();
}
function tick() {
  if (!checkedAt) return;
  const m = Math.floor((Date.now() - checkedAt) / 60000);
  $('#checked').textContent = `Checked ${m < 1 ? 'just now' : m === 1 ? '1 min ago' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`}`;
}
setInterval(tick, 30000);

/* An update to LetxCode Apps itself: a slim strip above the apps (1.4.0; a small button since 1.3.1). The notes wait
   behind "What's new"; while it downloads the button says so, and only a problem gets a line of its own. The apps
   inside need no update here: each opens its live website, so it is always the newest version. */
async function checkUpdate() {
  try {
    const rel = await invoke('check_update'); if (!rel) return;
    if (keep.get('lx-hide-update', '') === rel.version) return;
    const go = $('#update-go'), say = $('#update-say');
    $('#update-text').textContent = `LetxCode Apps ${rel.version} is available. Your apps stay installed.`;
    go.textContent = 'Update and restart';
    go.setAttribute('aria-label', `Update LetxCode Apps to ${rel.version} and restart it`);
    $('#update').classList.remove('hide');
    $('#update-new').classList.toggle('hide', !rel.notes);
    let updating = false; // one download at a time, from either button
    const run = async () => {
      if (updating) return; updating = true;
      $('#news').open && $('#news').close();
      go.disabled = true; $('#n-go').disabled = true; $('#update-new').disabled = true;
      go.textContent = 'Downloading…'; say.classList.add('hide');
      try { await invoke('apply_update', { release: rel }); }
      catch (err) { go.textContent = 'Try the update again'; say.className = 'note bad'; say.textContent = `The update did not download: ${err}`; }
      finally { updating = false; go.disabled = false; $('#n-go').disabled = false; $('#update-new').disabled = false; }
    };
    go.onclick = run;
    $('#update-new').onclick = () => {
      if (updating) return;
      $('#n-kick').textContent = 'LetxCode Apps'; $('#n-title').textContent = `What's new in ${rel.version}`;
      $('#n-text').textContent = rel.notes || '';
      const n = $('#n-go'); n.textContent = 'Update and restart'; n.classList.remove('hide'); n.onclick = run;
      $('#news').showModal();
    };
    $('#update-hide').onclick = () => { keep.set('lx-hide-update', rel.version); $('#update').classList.add('hide'); };
  } catch { /* no connection: try again next start */ }
}

$('#n-close').addEventListener('click', () => $('#news').close());
$('#refresh').addEventListener('click', loadCatalog);
$('#search').addEventListener('input', e => { query = e.target.value; render(); });
$('#sort').value = sort;
$('#sort').addEventListener('change', e => { sort = e.target.value; keep.set('lx-sort', sort); render(); });
$('#view-grid').addEventListener('click', () => { view = 'grid'; keep.set('lx-view', view); render(); });
$('#view-list').addEventListener('click', () => { view = 'list'; keep.set('lx-view', view); render(); });
$('#phone').addEventListener('click', () => showCode(null));
$('#q-close').addEventListener('click', () => $('#qr').close());
$('#site').addEventListener('click', () => invoke('open_in_browser', { url: SITE }));
$('#talk').addEventListener('click', () => invoke('open_in_browser', { url: SITE + '/#start' }));
$('#remove-all').addEventListener('click', async () => {
  if (!Object.keys(installed).length) { $('#source').textContent = 'No apps are installed yet.'; $('#source').classList.remove('hide'); return; }
  if (await confirmBox('Uninstall all apps?', 'This removes every app installed by LetxCode Apps from this computer: Start menu entries, desktop icons and sign-ins. LetxCode Apps itself stays.', 'Uninstall all apps')) {
    try { const n = await invoke('uninstall_all'); await reloadState(); $('#source').textContent = `${n} app${n === 1 ? '' : 's'} uninstalled.`; $('#source').classList.remove('hide'); }
    catch (err) { $('#source').textContent = String(err); $('#source').classList.remove('hide'); }
  }
});
try { const d = localStorage.getItem('fa-desktop'); if (d !== null) $('#desktop').checked = d === '1'; } catch {}
$('#desktop').addEventListener('change', e => { try { localStorage.setItem('fa-desktop', e.target.checked ? '1' : '0'); } catch {} });
loadCatalog(); checkUpdate();
