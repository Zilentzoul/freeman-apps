// The LetxCode Apps window. Everything that touches the computer happens in Rust (src-tauri/src/lib.rs).
const { invoke } = window.__TAURI__.core;
const $ = s => document.querySelector(s);
const SITE = 'https://letxcode.netlify.app';
let apps = [], installed = {}, busy = false;

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === 'class' ? n.className = v : k === 'colour' ? n.style.setProperty('--c', v) : k.startsWith('on') ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v);
  for (const k of kids) if (k != null) n.append(k);
  return n;
};

function confirmBox(title, text, yes) {
  return new Promise(res => {
    $('#c-title').textContent = title; $('#c-text').textContent = text; $('#c-yes').textContent = yes;
    const d = $('#confirm'); d.returnValue = ''; d.showModal();
    d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true });
  });
}

async function act(row, fn, done) {
  if (busy) return; busy = true;
  row.querySelectorAll('button').forEach(b => b.disabled = true);
  const msg = row.querySelector('.msg'); msg.className = 'msg'; msg.textContent = 'Working…';
  try { await fn(); msg.className = 'msg good'; msg.textContent = done; await reloadState(); }
  catch (err) { msg.className = 'msg bad'; msg.textContent = String(err); }
  finally { busy = false; row.querySelectorAll('button').forEach(b => b.disabled = false); }
}

// The icon: the copy inside LetxCode Apps first, then the website, then its Cloudflare copy, then the app's first letter.
const BUNDLED = ['timemaster', 'voxpulse'];
function appIcon(a) {
  const tries = [];
  if (BUNDLED.includes(a.id)) tries.push(`icons/${a.id}.png`);
  if (a.icon) tries.push(a.icon, a.icon.replace('https://ffasante.netlify.app/', 'https://ffasante.pages.dev/'));
  const img = el('img', { alt: '', width: '56', height: '56' });
  const letter = el('span', { class: 'letter hide', colour: a.colour || '#14213d' }, (a.name || '?').slice(0, 1));
  let i = 0;
  const next = () => { if (i < tries.length) img.src = tries[i++]; else { img.classList.add('hide'); letter.classList.remove('hide'); } };
  img.addEventListener('error', next);
  next();
  return el('div', { class: 'icon' }, img, letter);
}

function render() {
  const list = $('#apps'); list.replaceChildren();
  if (!apps.length) { list.append(el('li', { class: 'loading' }, 'No apps to show yet. Check your connection and press Check for new apps.')); return; }
  for (const a of apps) {
    const isIn = !!installed[a.id];
    const ver = el('span', { class: 'ver' });
    const row = el('li', { class: 'app', colour: a.colour || '#14213d' },
      appIcon(a),
      el('div', {}, el('h2', {}, a.name), el('p', {}, a.tagline || ''),
        el('div', { class: 'meta' }, el('span', { class: 'pill' + (isIn ? ' on' : '') }, isIn ? 'Installed' : 'Not installed'), ver)),
      el('div', { class: 'acts' },
        isIn
          ? el('button', { class: 'btn app-c', type: 'button', onclick: () => act(row, () => invoke('open_app', { id: a.id, name: a.name, url: a.open }), `${a.name} is open in its own window.`) }, `Open ${a.name}`)
          : el('button', { class: 'btn app-c', type: 'button', onclick: () => act(row, () => invoke('install', { item: a, desktop: $('#desktop').checked }), `${a.name} is installed. Open it from here or from the Start menu.`) }, `Install ${a.name}`),
        !isIn ? el('button', { class: 'btn ghost', type: 'button', onclick: () => act(row, () => invoke('open_app', { id: a.id, name: a.name, url: a.open }), `${a.name} is open. Install it to keep it in the Start menu.`) }, 'Try it without installing') : null,
        ...(a.links || []).map(l => el('button', { class: 'btn ghost', type: 'button', onclick: () => act(row, () => invoke('open_app', { id: `${a.id}-${l.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: `${a.name}: ${l.label}`, url: l.url }), `${l.label} is open in its own window.`) }, l.label)),
        isIn ? el('button', { class: 'btn danger', type: 'button', onclick: async () => {
          if (await confirmBox(`Uninstall ${a.name}?`, `This removes ${a.name}'s Start menu entry and desktop icon, and signs you out of it on this computer. Your school's data stays safe online.`, `Uninstall ${a.name}`))
            act(row, () => invoke('uninstall', { id: a.id }), `${a.name} is uninstalled.`);
        }, 'aria-label': `Uninstall ${a.name}` }, 'Uninstall') : null),
      el('p', { class: 'msg', role: 'status' }));
    list.append(row);
    if (a.version_url) invoke('app_version', { url: a.version_url }).then(v => { if (v) ver.textContent = `Version ${v}, always the latest`; });
  }
}

async function reloadState() { const s = await invoke('state'); installed = s.installed || {}; $('#ver').textContent = `LetxCode Apps ${s.version}`; render(); }

async function loadCatalog() {
  $('#refresh').disabled = true;
  try {
    const r = await invoke('catalog');
    apps = r.catalog.apps || [];
    const src = $('#source');
    if (r.source === 'online') src.classList.add('hide');
    else { src.textContent = r.source === 'saved' ? 'Offline: showing the list of apps saved last time.' : 'Offline: showing the list of apps this version came with.'; src.classList.remove('hide'); }
  } catch (err) { apps = []; }
  finally { $('#refresh').disabled = false; }
  await reloadState();
}

/* An update to LetxCode Apps itself: one small button beside "Check for new apps" (1.3.1). The notes wait behind
   "What's new"; while it downloads the button says so, and only a problem gets a line of its own. The apps inside
   (TimeMaster, VoxPulse…) need no update here: each opens its live website, so it is always the newest version. */
async function checkUpdate() {
  try {
    const rel = await invoke('check_update'); if (!rel) return;
    const go = $('#update-go'), say = $('#update-say');
    go.textContent = `Update to ${rel.version}`;
    go.title = `Download LetxCode Apps ${rel.version} and restart it. Your apps stay installed.`;
    $('#update').classList.remove('hide');
    $('#update-new').classList.toggle('hide', !rel.notes);
    let updating = false; // one download at a time, from either button
    const install = async () => {
      if (updating) return; updating = true;
      $('#news').open && $('#news').close();
      go.disabled = true; $('#n-go').disabled = true; $('#update-new').disabled = true;
      go.textContent = 'Downloading…'; say.classList.add('hide');
      try { await invoke('apply_update', { release: rel }); }
      catch (err) { go.textContent = 'Try the update again'; say.className = 'note bad'; say.textContent = `The update did not download: ${err}`; }
      finally { updating = false; go.disabled = false; $('#n-go').disabled = false; $('#update-new').disabled = false; }
    };
    go.onclick = install;
    $('#update-new').onclick = () => { if (updating) return; $('#n-title').textContent = `What's new in ${rel.version}`; $('#n-text').textContent = rel.notes || ''; $('#n-go').textContent = `Update to ${rel.version}`; $('#news').showModal(); };
    $('#n-go').onclick = install; $('#n-close').onclick = () => $('#news').close();
  } catch { /* no connection: try again next start */ }
}

$('#refresh').addEventListener('click', loadCatalog);
$('#site').addEventListener('click', () => invoke('open_in_browser', { url: SITE }));
$('#talk').addEventListener('click', () => invoke('open_in_browser', { url: SITE + '/#start' }));
$('#remove-all').addEventListener('click', async () => {
  if (!Object.keys(installed).length) return;
  if (await confirmBox('Uninstall all apps?', 'This removes every app installed by LetxCode Apps from this computer: Start menu entries, desktop icons and sign-ins. LetxCode Apps itself stays.', 'Uninstall all apps')) {
    try { const n = await invoke('uninstall_all'); await reloadState(); $('#source').textContent = `${n} app${n === 1 ? '' : 's'} uninstalled.`; $('#source').classList.remove('hide'); }
    catch (err) { $('#source').textContent = String(err); $('#source').classList.remove('hide'); }
  }
});
try { const d = localStorage.getItem('fa-desktop'); if (d !== null) $('#desktop').checked = d === '1'; } catch {}
$('#desktop').addEventListener('change', e => { try { localStorage.setItem('fa-desktop', e.target.checked ? '1' : '0'); } catch {} });
loadCatalog(); checkUpdate();
