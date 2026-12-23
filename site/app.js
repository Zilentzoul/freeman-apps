// LetxCode Apps on the web: the launcher for phones, tablets, Mac, Linux and any browser. It shows the list the Engine
// Room keeps, opens each app, gives the steps to add it to this device, and takes ratings.
// The key is the public one: all it can do is read the list and send ratings. Text from the list and from people is
// only ever set as text.
(() => {
  'use strict';
  const URL_ = 'https://vzxizzehiqqtnurjqzoj.supabase.co/rest/v1/rpc/', KEY = 'sb_publishable_SCdMt23EPCTyw6e_gjQIVQ_VWuiPhIP';
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
    return n;
  };
  const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };
  const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : ''; } catch { return ''; } };

  async function call(fn, args = {}) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20000);   // a plain timer: older phones have no AbortSignal.timeout
    let r, d;
    try {
      r = await fetch(URL_ + fn, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: stop.signal });
      d = await r.json().catch((e) => { if (e.name === 'AbortError') throw e; return null; });
    } catch { throw new Error('OFFLINE: There is no connection just now. Check it and try again.'); }
    finally { clearTimeout(t); }
    if (!r.ok) throw new Error(String(d?.message || ''));
    return d;
  }
  // "CODE: plain words" is ours to show; anything else is not
  const words = (e, other) => /^[A-Z_]+: (.+)$/s.exec(e.message)?.[1] || other;

  // ── This device ──
  const ua = navigator.userAgent;
  const device = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : /Macintosh/.test(ua) ? 'mac' : /Windows/.test(ua) ? 'windows' : 'linux';
  const THIS = { android: /Mobile/.test(ua) ? 'phone' : 'tablet', ios: /iPad|Macintosh/.test(ua) ? 'iPad' : 'iPhone', mac: 'Mac', windows: 'computer', linux: 'computer' }[device];
  const PLACE = { android: 'phone', ios: THIS === 'iPad' ? 'iPad' : 'iPhone', mac: 'Mac', windows: 'computer', linux: 'computer' };
  const kept = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const CHROME = ['Press ⋮ at the top right, then Cast, save and share, then Install page as app.', 'Press Install.'];
  const STEPS = {
    android: { via: 'Chrome', do: ['Tap ⋮ at the top right.', 'Tap Add to Home screen or Install app, then Install.'], tip: 'If the app opened inside WhatsApp or Facebook, open it in Chrome first.' },
    ios: { via: 'Safari', do: ['Tap Share, the square with an arrow. If you don\u2019t see it, tap the button beside the address first.', 'Scroll down and tap Add to Home Screen.', 'If you see Open as Web App, leave it on. Then tap Add.'], tip: 'If the app opened inside WhatsApp or Facebook, open it in Safari first.' },
    mac: { via: 'Safari', do: ['In the menu bar at the top, press File, then Add to Dock.', 'Press Add.'], tip: 'Add to Dock needs macOS Sonoma or newer. In Chrome: press ⋮, then Cast, save and share, then Install page as app.' },
    windows: { via: 'Chrome', do: CHROME, tip: 'LetxCode Apps for Windows does this for you: one Install button for each app.' },
    linux: { via: 'Chrome', do: CHROME, tip: 'Some pages also show an install picture at the right of the address bar.' },
  };
  let stepsFor = null;
  const onPhone = (d) => d === 'android' || d === 'ios';
  function paintSteps() {
    const d = $('#device').value, s = STEPS[d], a = stepsFor, scan = onPhone(d) && !onPhone(device);
    $('#stTitle').textContent = `Add ${a ? a.name : 'LetxCode Apps'} to your ${d === device ? THIS : PLACE[d]}`;
    const code = scan ? el('div', { class: 'qr' }) : null;
    if (code) drawCode(code, a);
    $('#steps ol').replaceChildren(
      scan ? el('li', {}, `Scan this with the ${PLACE[d]}\u2019s camera and tap the link${a ? `. Then tap Open` : ''}, so it opens in ${s.via}.`, code) : a ? el('li', {}, `Open ${a.name} in ${s.via}. `, d === device ? el('a', { class: 'btn', href: a.open, target: '_blank', rel: 'noopener', text: `Open ${a.name}` }) : null) : el('li', { text: `Open this page in ${s.via}.` }),
      ...s.do.map((t) => el('li', { text: t })));
    $('#steps .tip').replaceChildren(s.tip, ...(d === 'windows' ? [el('a', { class: 'btn', href: $('#download').href, text: 'Download LetxCode Apps for Windows' })] : []));
  }
  function showSteps(a) { stepsFor = a; $('#device').value = device; paintSteps(); $('#steps').showModal(); }
  $('#device').addEventListener('change', paintSteps);

  // ── QR codes: from this screen to a phone ──
  async function drawCode(box, a) {
    try { box.replaceChildren(await LXQR.svg(LXQR.link(a?.id), `QR code that opens ${a ? a.name : 'LetxCode Apps'} on a phone`, 'icon.png')); }
    catch (e) { box.replaceChildren(el('p', { class: 'qrsay', text: e.message })); }
  }
  let coded = null;
  function showCode(a) {
    coded = a; $('#qrTitle').textContent = a ? a.name : 'LetxCode Apps'; $('#qrLink').textContent = LXQR.link(a?.id); $('#qrSay').textContent = ''; $('#qrCopy').textContent = 'Copy link';
    $('#qrCode').replaceChildren(); drawCode($('#qrCode'), a); $('#qr').showModal();
  }
  $('#qrSave').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await LXQR.save(LXQR.link(coded?.id), coded ? coded.name : 'LetxCode Apps', 'icon.png'); $('#qrSay').textContent = 'The picture is saved. Print it or send it to anyone.'; } catch (x) { $('#qrSay').textContent = x.message; } finally { b.disabled = false; }
  });
  $('#qrCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(LXQR.link(coded?.id)); $('#qrCopy').textContent = 'Copied'; } catch { $('#qrSay').textContent = 'Press and hold the link above to copy it.'; }
  });

  // ── The list ──
  let apps = [], reading = 0, fresh = false;
  const known = (list) => (Array.isArray(list) ? list : []).map((a) => ({ ...a, open: safeUrl(a?.open_url), icon: safeUrl(a?.icon_url) })).filter((a) => a.open && a.name && /^[a-z0-9][a-z0-9-]*$/.test(a.id || ''));
  const stars = (n) => { const w = el('span', { class: 'stars', 'aria-hidden': 'true' }); w.append(el('span', { class: 'on', text: '★'.repeat(Math.round(n)) }), '★'.repeat(5 - Math.round(n))); return w; };
  const score = (a) => el('span', { class: 'score' }, ...(Number(a.stars_n) ? [stars(a.stars_avg), ` ${a.stars_avg} from ${a.stars_n} rating${Number(a.stars_n) === 1 ? '' : 's'}`] : ['No ratings yet']));
  // the app's own colour for its door, and whichever of white or black reads better on it
  const hue = (a) => (/^#[0-9a-f]{6}$/i.test(a.colour || '') ? a.colour : '#0b3a33');
  const onto = (c) => { const l = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)), y = .2126 * l[0] + .7152 * l[1] + .0722 * l[2]; return 1.05 / (y + .05) >= 4.5 ? '#fff' : '#000'; };
  function door(li, a) { const c = hue(a); li.style.setProperty('--c', c); li.style.setProperty('--on', onto(c)); return li; }
  function iconOf(a) {
    const box = el('span', { class: 'ico', 'aria-hidden': 'true' });
    const letter = () => { box.replaceChildren(a.name.slice(0, 1).toUpperCase()); box.style.background = hue(a); box.style.setProperty('--on', onto(hue(a))); };
    if (a.icon) { const i = el('img', { src: a.icon, alt: '', width: 72, height: 72, referrerpolicy: 'no-referrer' }); i.addEventListener('error', letter); box.append(i); } else letter();
    return box;
  }
  const openBtn = (a, look = '') => el('a', { class: `btn ${look}open`, href: a.open, target: '_blank', rel: 'noopener', 'aria-label': `Open ${a.name}`, text: 'Open' });
  const addBtn = (a) => el('button', { class: 'btn add', type: 'button', 'aria-label': `Add ${a.name} to this ${THIS}`, onclick: () => showSteps(a), text: `Add to ${THIS}` });
  function paint() {
    const box = $('#apps'); box.removeAttribute('aria-busy');
    if (!apps.length) { box.replaceChildren(el('li', { class: 'empty', text: 'No apps are offered just now. New ones appear here by themselves.' })); return; }
    box.replaceChildren(...apps.map((a) => door(el('li', { class: 'app', 'data-id': a.id },
      el('div', { class: 'who' }, iconOf(a), el('div', {}, el('h2', { text: a.name }), el('p', { text: a.tagline || '' })), openBtn(a)),
      el('p', { class: 'facts' }, a.version ? el('span', { text: `Version ${a.version}` }) : null, score(a)),
      el('div', { class: 'acts' }, addBtn(a), el('a', { class: 'btn ghost more', href: `#/app/${a.id}`, 'aria-label': `Details and reviews of ${a.name}`, text: 'Details and reviews' }))), a)));
  }
  function note(text, again = true) { $('#note').textContent = text; $('#note').classList.toggle('hide', !text); $('#again').classList.toggle('hide', !text || !again); }
  async function load() {
    const mine = ++reading;
    try {
      const d = await call('lx_catalog'); if (mine !== reading) return;
      if (!Array.isArray(d?.apps)) throw new Error('');
      apps = known(d.apps); fresh = true; store.set('lx-list', d.apps); note('');
    } catch {
      if (mine !== reading) return; fresh = false;
      if (!apps.length) apps = known(store.get('lx-list', []));
      note(apps.length ? 'There is no connection just now. This is the list from your last visit.' : 'The list could not be read. Check your connection and try again.');
      if (!apps.length) { $('#apps').replaceChildren(el('li', { class: 'empty', text: 'Nothing to show yet.' })); return; }
    }
    paint(); route();
  }
  $('#again').addEventListener('click', load);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else if (Date.now() - hiddenAt > 10 * 60000 && !document.querySelector('dialog[open]')) load(); });

  // ── One app: what is new, what people say, and your rating ──
  let shown = 0;
  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('');
  }
  const drafts = {};   // what is typed but not sent, kept while this page is open
  function me() {
    let id = store.get('lx-device', '');
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) { id = me.id || (me.id = uuid()); store.set('lx-device', id); }
    return id;
  }
  function review(r) {
    const d = new Date(r.at);
    return el('li', { class: 'review' }, el('p', { class: 'by' }, stars(r.stars), el('span', { class: 'sr', text: `${r.stars} out of 5 stars. ` }), el('b', { text: r.name || 'Someone' }), el('time', { text: isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) })), el('p', { text: r.review }));
  }
  function showApp(a, toRate) {
    const mine = ++shown, still = () => mine === shown && $('#app').open;
    $('#apTitle').textContent = a.name;
    const top = el('div', { class: 'who' }, iconOf(a), el('div', {}, el('p', { text: a.tagline || '' }), el('p', { class: 'facts' }, a.version ? el('span', { text: `Version ${a.version}` }) : null, score(a))));
    const n = (a.notes || []).find((x) => x.version === a.version) || (a.notes || [])[0];
    const bars = el('div', { class: 'bars' }); const paintBars = () => bars.replaceChildren(...(Number(a.stars_n) ? [5, 4, 3, 2, 1].map((s) => el('p', {}, el('span', { text: s }), el('meter', { min: 0, max: a.stars_n, value: Number(a.breakdown?.[s]) || 0, 'aria-label': `${s} stars` }), el('span', { text: Number(a.breakdown?.[s]) || 0 }))) : []));
    paintBars();
    const list = el('ul', { class: 'reviews' }), say = el('p', { class: 'empty', text: 'Reading the reviews…' });
    let page = 0; const older = el('button', { class: 'btn hide', id: 'moreReviews', type: 'button', text: 'Older reviews', onclick: () => read() });
    const read = async () => {
      older.disabled = true;
      try { const rows = await call('lx_reviews', { p_app: a.id, p_page: page }); if (!still()) return; page++; list.append(...rows.map(review)); say.textContent = list.children.length ? '' : 'No written reviews yet.'; older.classList.toggle('hide', rows.length < 10); }
      catch (e) { if (still()) { say.textContent = 'The reviews could not be read just now.'; older.textContent = 'Try again'; older.classList.remove('hide'); return; } }
      finally { older.disabled = false; }
      older.textContent = 'Older reviews';
    };

    const rated = store.get('lx-rated', {})[a.id], mineWas = rated, was0 = drafts[a.id] || rated;
    const rs = el('p', { id: 'rateSay', role: 'status' });
    const text = el('textarea', { id: 'rateText', maxlength: 600, rows: 3 }), name = el('input', { type: 'text', id: 'rateName', maxlength: 40, autocomplete: 'given-name' });
    text.value = was0?.review || ''; name.value = was0?.name ?? store.get('lx-name', '');
    const row = el('div', { class: 'row' }), pick = el('fieldset', { class: 'pick' }, el('legend', { text: 'Your stars' }), row);
    for (const s of [5, 4, 3, 2, 1]) row.append(el('input', { type: 'radio', name: 'stars', id: `star${s}`, value: s, class: 'sr', checked: was0?.stars === s }), el('label', { for: `star${s}`, title: `${s} star${s === 1 ? '' : 's'}` }, el('span', { 'aria-hidden': 'true', text: '★' }), el('span', { class: 'sr', text: `${s} star${s === 1 ? '' : 's'}` })));
    const send = el('button', { class: 'btn gold', id: 'rateSend', type: 'submit', text: mineWas ? 'Change your rating' : 'Send your rating' });
    const other = el('button', { class: 'btn ghost' + (mineWas || store.get('lx-name', '') ? '' : ' hide'), type: 'button', text: 'Someone else is rating', onclick: () => {
      for (const k of ['lx-device', 'lx-rated', 'lx-name']) { try { localStorage.removeItem(k); } catch { /* fine */ } } me.id = ''; for (const k of Object.keys(drafts)) delete drafts[k];
      form.reset(); for (const i of form.querySelectorAll('input[name=stars]')) i.checked = false; text.value = name.value = ''; rs.textContent = ''; other.classList.add('hide');
      send.textContent = 'Send your rating'; form.querySelector('h3').textContent = `Rate ${a.name}`; } });
    const form = el('form', { id: 'rate', novalidate: true }, el('h3', { text: mineWas ? 'Change your rating' : `Rate ${a.name}` }), pick,
      el('label', { class: 'f', for: 'rateText' }, el('span', { text: 'Review (optional)' }), text), el('label', { class: 'f', for: 'rateName' }, el('span', { text: 'Your first name (optional)' }), name),
      el('p', { class: 'small', text: 'Anyone can see your stars, first name and review.' }), el('div', { class: 'send' }, send, other), rs);
    form.addEventListener('input', () => { drafts[a.id] = { stars: Number(form.querySelector('input[name=stars]:checked')?.value || 0), review: text.value, name: name.value }; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); const s = Number(form.querySelector('input[name=stars]:checked')?.value || 0); rs.className = '';
      if (!s) { rs.className = 'bad'; rs.textContent = 'Choose from 1 to 5 stars.'; return; }
      send.disabled = true; rs.textContent = 'Sending…';
      try {
        const d = await call('lx_rate', { p_app: a.id, p_device: me(), p_stars: s, p_review: text.value.trim(), p_name: name.value.trim() });
        const all = store.get('lx-rated', {}), was = all[a.id]?.stars; all[a.id] = { stars: s, review: text.value.trim(), name: name.value.trim() }; store.set('lx-rated', all); store.set('lx-name', name.value.trim()); delete drafts[a.id]; other.classList.remove('hide');
        a.stars_avg = d.stars_avg; a.stars_n = d.stars_n; a.breakdown = { ...a.breakdown, [s]: (Number(a.breakdown?.[s]) || 0) + 1 }; if (was) a.breakdown[was] = Math.max(0, a.breakdown[was] - 1);
        paint(); if (!still()) return;
        top.querySelector('.score').replaceWith(score(a)); paintBars(); send.textContent = 'Change your rating';
        rs.textContent = 'Thank you.' + (d.review_status === 'pending' ? ' Your stars count now. LetxCode reads each review before it shows.' : ' Your stars count now.');
      } catch (x) { rs.className = 'bad'; rs.textContent = words(x, 'Your rating was not sent. Try again in a moment.'); }
      finally { send.disabled = false; }
    });

    $('#apBody').replaceChildren(...[top, el('div', { class: 'acts' }, openBtn(a, 'white '), addBtn(a), el('button', { class: 'btn ghost more', type: 'button', text: 'Show QR code', onclick: () => showCode(a) })),
      a.description && a.description !== a.tagline ? el('p', { class: 'about', text: a.description }) : null,
      n?.items?.length ? el('section', {}, el('h3', { text: `What\u2019s new in ${n.version}` }), el('ul', { class: 'news' }, ...n.items.slice(0, 8).map((t) => el('li', { text: t })))) : null,
      form, el('section', {}, el('h3', { text: 'What people say' }), bars, list, say, older)].filter(Boolean));
    if (!$('#app').open) $('#app').showModal();
    $('#app').scrollTop = 0; if (toRate) form.scrollIntoView({ block: 'start' });
    read();
  }
  // The address names the app that is open, so Back closes it and it can be shared.
  let from = null, inside = false;
  function route() {
    const m = /^#\/app\/([a-z0-9-]+)(\/rate)?$/.exec(location.hash), a = m && apps.find((x) => x.id === m[1]);
    if (fresh) note(m && !a ? 'That app is no longer offered. Here is what we have now.' : '', false);   // a printed code can outlive its app
    if (location.hash === '#/qr' && !$('#qr').open) showCode(null);
    if (a) { from = a.id; showApp(a, !!m[2]); } else { shown++; if ($('#app').open) $('#app').close(); }
  }
  addEventListener('hashchange', () => { inside = true; for (const d of ['#steps', '#qr']) if ($(d).open) $(d).close(); route(); });
  $('#app').addEventListener('close', () => {
    shown++;
    const h = location.hash;
    if (from && (h === `#/app/${from}` || h === `#/app/${from}/rate`) && inside && history.length > 1) history.back();
    else if (h.startsWith('#/app/')) history.replaceState(null, '', location.pathname);
    inside = false; if (from) $(`.app[data-id="${from}"] .more`)?.focus({ preventScroll: true });
  });
  $('#qr').addEventListener('close', () => { if (location.hash !== '#/qr') return; if (inside) history.back(); else history.replaceState(null, '', location.pathname); inside = false; });
  for (const d of document.querySelectorAll('dialog')) {
    $('[data-close]', d).addEventListener('click', () => d.close());
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });   // a tap outside the sheet
  }

  // ── The page itself, as an app ──
  let ask = null;
  if (!onPhone(device)) { $('#ownQr').classList.remove('hide'); $('#shareSelf').classList.add('hide'); drawCode($('#ownQr'), null); }
  for (const b of ['#ownQr', '#shareSelf']) $(b).addEventListener('click', () => { location.hash = '#/qr'; });
  $('#lede').textContent = `Open an app here, or add it to your ${THIS} so it has its own icon.`;
  $('#download').classList.toggle('hide', device !== 'windows');
  $('#ownText').textContent = device === 'windows' ? 'On Windows, LetxCode Apps installs each app with one button and keeps it up to date. For a phone, scan the code with its camera.' : `Keep this page on your ${THIS}: every app in one place, new ones included.${onPhone(device) ? '' : ' For a phone, scan the code with its camera.'}`;
  $('#own').classList.toggle('hide', kept); $('#addSelf').classList.toggle('hide', device === 'windows');
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ask = e; });
  addEventListener('appinstalled', () => $('#own').classList.add('hide'));
  $('#addSelf').addEventListener('click', async () => { if (!ask) return showSteps(null); const a = ask; ask = null; try { await a.prompt(); } catch { showSteps(null); } });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* works without it, only not offline */ });
  load();
})();
