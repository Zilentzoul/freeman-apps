// LetxCode Engine Room: add, edit, order, hide and remove apps; check versions; moderate reviews; System check;
// Activity. Everything goes through the LetxCode database's owner-only functions with the owner's own sign-in.
// Text from apps and people is only ever set with textContent or attributes.
(() => {
  'use strict';
  const C = window.LX_CONFIG;
  const sb = window.supabase.createClient(C.url, C.key, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'lx-engine-auth' },
  });
  const $ = (s, r = document) => r.querySelector(s);
  const main = $('#main');
  const put = (...n) => main.replaceChildren(...n.filter((x) => x != null && x !== false));
  const IDLE_MIN = 30;

  // ── Small helpers ────────────────────────────────────────────────────────────────────────────────
  function el(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'style') for (const [p, val] of Object.entries(v)) n.style.setProperty(p, val);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return n;
  }
  const ICONS = {
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', back: '<path d="M15 18l-6-6 6-6"/>',
  };
  function icon(name) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = ICONS[name]; // fixed shapes from this file only
    return s;
  }
  const colourOf = (a) => (/^#[0-9a-f]{6}$/i.test(a?.colour || '') ? a.colour : '#3b4fd8');
  let toastT;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg; t.classList.toggle('bad', bad); t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), bad ? 6000 : 3500);
  }
  const plain = (e) => {
    const m = String(e?.message || e || '');
    const code = /^([A-Z_]+): (.+)$/s.exec(m);
    if (code) return code[2];
    if (/JWT|expired|not authenticated|401/i.test(m)) return 'Your sign-in has ended. Sign in again.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'The database could not be reached. Check the connection and try again.';
    console.error(e);
    return 'That did not work. Try again in a moment.';
  };
  async function rpc(name, args = {}) {
    const { data, error } = await sb.rpc(name, args);
    if (error) {
      const msg = error.message || '';
      if (/^NOT_OWNER/.test(msg) || /JWT|expired/i.test(msg) || error.code === 'PGRST301') { await signOut('Your sign-in has ended. Sign in again.'); }
      throw new Error(msg);
    }
    return data;
  }
  async function busy(btn, work) {
    const was = btn.textContent; btn.disabled = true;
    try { return await work(); } finally { btn.disabled = false; if (btn.textContent !== was && btn.dataset.keep !== '1') btn.textContent = was; }
  }
  function ago(iso) {
    if (!iso) return 'never';
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 90) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} days ago`;
  }
  const when = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const starText = (n) => '★'.repeat(Math.round(n || 0)) + '☆'.repeat(5 - Math.round(n || 0));
  const firstWords = (t, n = 8) => { const w = String(t || '').split(/\s+/).filter(Boolean); return w.slice(0, n).join(' ') + (w.length > n ? '…' : ''); };

  function confirmBox({ title, text, more = '', yes, danger = false }) {
    const d = $('#confirm');
    $('#cfTitle').textContent = title; $('#cfText').textContent = text; $('#cfMore').textContent = more;
    $('#cfMore').classList.toggle('hide', !more);
    const y = $('#cfYes'); y.textContent = yes; y.className = 'btn ' + (danger ? 'danger' : 'white');
    d.returnValue = '';
    return new Promise((res) => { d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true }); d.showModal(); });
  }

  // ── Sign-in and the idle sign-out ────────────────────────────────────────────────────────────────
  // The time of the owner's last tap or key is kept in this browser too, so closing the page does not reset the
  // 30 minutes: opening it again after longer away asks to sign in.
  const LAST = 'lx-engine-last';
  const stored = () => { try { return Number(localStorage.getItem(LAST)) || 0; } catch { return 0; } };
  let session = null, lastUse = Date.now(), view = 'apps';
  function touch() {
    lastUse = Date.now();
    try { if (lastUse - stored() > 15000) localStorage.setItem(LAST, String(lastUse)); } catch { /* private mode: this page only */ }
  }
  async function signOut(msg) {
    const d = $('#confirm'); if (d.open) d.close();
    try { await sb.auth.signOut({ scope: 'local' }); } catch { /* signed out anyway */ }
    try { localStorage.removeItem(LAST); } catch { /* fine */ }
    session = null; showSignIn(msg);
  }
  ['pointerdown', 'keydown'].forEach((ev) => addEventListener(ev, () => { if (session) touch(); }, { passive: true }));
  setInterval(() => { if (session && Date.now() - lastUse > IDLE_MIN * 60000) signOut(`Signed out after ${IDLE_MIN} minutes away.`); }, 30000);

  // The sign-in: on a wide screen, what is in LetxCode Apps right now (the public catalog, read with the public key)
  // beside the form; on a phone, the form first and the list under it.
  function showSignIn(msg = '') {
    document.body.classList.add('out');
    $('#nav').classList.add('hide'); $('#signout').classList.add('hide'); $('#who').textContent = '';
    const err = el('p', { class: 'err', role: 'alert', text: msg });
    const email = el('input', { type: 'email', id: 'email', autocomplete: 'username', required: true, spellcheck: 'false', autocapitalize: 'off' });
    const pass = el('input', { type: 'password', id: 'password', autocomplete: 'current-password', required: true, spellcheck: 'false', autocapitalize: 'off' });
    const caps = el('small', { class: 'caps hide', id: 'caps', text: 'Caps Lock is on.' });
    const reveal = el('button', { class: 'reveal', type: 'button', text: 'Show', 'aria-label': 'Show the password', 'aria-pressed': 'false', 'aria-controls': 'password' });
    const shown = (on) => {
      pass.type = on ? 'text' : 'password';
      reveal.textContent = on ? 'Hide' : 'Show'; reveal.setAttribute('aria-pressed', String(on));
      reveal.setAttribute('aria-label', on ? 'Hide the password' : 'Show the password');
    };
    reveal.addEventListener('click', () => { shown(pass.type === 'password'); pass.focus(); });
    const capsCheck = (e) => caps.classList.toggle('hide', !e.getModifierState?.('CapsLock'));
    pass.addEventListener('keydown', capsCheck); pass.addEventListener('keyup', capsCheck);
    pass.addEventListener('blur', () => caps.classList.add('hide'));
    const go = el('button', { class: 'btn gold block', type: 'submit', text: 'Sign in' });
    const form = el('form', { class: 'signin', novalidate: true, 'aria-labelledby': 'siTitle' },
      el('h1', { id: 'siTitle', text: 'Sign in' }),
      el('p', { class: 'lede', text: 'Use the LetxCode owner account. Other accounts are signed out straight away.' }),
      el('label', { class: 'f', for: 'email' }, el('span', { text: 'Email' })), email,
      el('div', { class: 'f pw' }, el('label', { for: 'password', text: 'Password' }), el('div', { class: 'pwbox' }, pass, reveal), caps),
      go, err,
      el('p', { class: 'fine', text: `For your safety, the Engine Room signs you out after ${IDLE_MIN} minutes without a tap or key, even if this page stays open.` }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = ''; shown(false);
      if (!email.value.trim() || !pass.value) { err.textContent = 'Type your email and password.'; (email.value.trim() ? pass : email).focus(); return; }
      await busy(go, async () => {
        go.textContent = 'Signing in…';
        const { data, error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        if (error) { err.textContent = /invalid/i.test(error.message) ? 'That email and password do not match.' : plain(error); return; }
        session = data.session;
        let owner = false;
        try { owner = await rpc('lx_is_owner'); } catch { owner = false; }
        if (!owner) { await sb.auth.signOut({ scope: 'local' }); session = null; err.textContent = 'This sign-in is not LetxCode\u2019s owner, so it was signed out.'; return; }
        pass.value = ''; enter();
      });
    });

    const live = el('ul', { class: 'live', 'aria-busy': 'true' });
    const liveNote = el('p', { class: 'live-note', text: 'Reading the list…' });
    const side = el('section', { class: 'side', 'aria-labelledby': 'sideTitle' },
      el('div', { class: 'lockup' }, el('img', { src: '../icon.png', alt: '', width: 36, height: 36 }),
        el('div', {}, el('b', { text: 'LetxCode' }), el('span', { text: 'Engine Room' }))),
      el('div', { class: 'pitch' },
        el('h2', { id: 'sideTitle', text: 'Everything in LetxCode Apps, looked after from one place.' }),
        el('p', { text: 'Add and order apps, see each one\u2019s version as it is checked every hour, answer reviews, and keep an eye on the database behind it all.' })),
      el('div', { class: 'board' }, el('h3', { text: 'In the launcher now' }), live, liveNote));
    put(el('div', { class: 'gate' }, el('div', { class: 'formside' }, el('div', { class: 'lockup' }, el('img', { src: '../icon.png', alt: '', width: 32, height: 32 }), el('div', {}, el('b', { text: 'LetxCode' }), el('span', { text: 'Engine Room' }))), form), side));
    email.focus();

    sb.rpc('lx_catalog').then(({ data, error }) => {
      live.removeAttribute('aria-busy');
      const apps = !error && Array.isArray(data?.apps) ? data.apps : null;
      if (!apps) { liveNote.textContent = 'The list could not be read just now. Signing in still works.'; return; }
      if (!apps.length) { liveNote.textContent = 'No apps are shown in the launcher yet.'; return; }
      liveNote.textContent = `${apps.length} app${apps.length === 1 ? '' : 's'} offered to everyone with the launcher.`;
      live.replaceChildren(...apps.slice(0, 8).map((a) => el('li', { style: { '--c': colourOf(a) } },
        el('span', { class: 'mark', 'aria-hidden': 'true', text: String(a.name || '?').trim().charAt(0).toUpperCase() }),
        el('span', { class: 'nm' }, el('b', { text: a.name || a.id }), el('small', { text: a.tagline || '' })),
        el('span', { class: 'vr' }, el('b', { text: a.version ? `Version ${a.version}` : 'No version yet' }),
          el('small', { text: a.last_ok_at ? `Checked ${ago(a.last_ok_at)}` : 'Not checked yet' })))));
    }).catch(() => { live.removeAttribute('aria-busy'); liveNote.textContent = 'The list could not be read just now. Signing in still works.'; });
  }

  function enter() {
    document.body.classList.remove('out');
    $('#nav').classList.remove('hide'); $('#signout').classList.remove('hide');
    $('#who').textContent = session?.user?.email || '';
    try { localStorage.setItem(LAST, String(Date.now())); } catch { /* fine */ }
    lastUse = Date.now(); go(view === 'edit' ? 'apps' : view);
  }
  $('#signout').addEventListener('click', () => signOut('You are signed out.'));
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-view]'); if (b) go(b.dataset.view); });

  function go(v, arg) {
    view = v;
    const here = v === 'edit' ? 'apps' : v;
    for (const b of document.querySelectorAll('#nav button')) {
      if (b.dataset.view === here) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    ({ apps: showApps, edit: showEdit, reviews: showReviews, system: showSystem, activity: showActivity })[v](arg);
    main.focus({ preventScroll: true }); scrollTo(0, 0);
  }

  function header(title, text, ...right) {
    return el('div', { class: 'head' }, el('div', { class: 'grow' }, el('h1', { text: title }), text ? el('p', { text }) : null), ...right);
  }
  function loading() { put(el('p', { class: 'empty', text: 'Loading…' })); }
  function failed(e, retry) {
    if (!session) return;   // the sign-in has ended and its form is showing: leave it there
    put(el('p', { class: 'err', role: 'alert', text: plain(e) }), el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: retry }));
  }

  // ── Apps ─────────────────────────────────────────────────────────────────────────────────────────
  let apps = [];
  function iconOf(a) {
    const box = el('div', { class: 'ico', style: { '--c': colourOf(a) }, 'aria-hidden': 'true' });
    if (a.icon_url && /^https:\/\//.test(a.icon_url)) {
      const img = el('img', { src: a.icon_url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => { img.remove(); box.textContent = (a.name || '?').slice(0, 1).toUpperCase(); });
      box.append(img);
    } else box.textContent = (a.name || '?').slice(0, 1).toUpperCase();
    return box;
  }
  async function showApps() {
    loading();
    try { apps = await rpc('lx_admin_apps'); } catch (e) { return failed(e, showApps); }
    const pending = apps.reduce((n, a) => n + Number(a.pending || 0), 0);
    const pc = $('#pendingCount'); pc.textContent = pending; pc.classList.toggle('hide', !pending);
    const add = el('button', { class: 'btn gold', type: 'button', onclick: () => go('edit') }, icon('plus'), 'Add an app');
    const live = apps.filter((a) => !a.removed_at);
    const list = el('ul', { class: 'apps' });
    live.forEach((a, i) => list.append(appRow(a, i, live)));
    const removed = apps.filter((a) => a.removed_at);
    put(
      header('Apps', 'Every app in LetxCode Apps, in the order the launcher shows them. Versions are checked every hour.', add),
      live.length ? list : el('p', { class: 'empty', text: 'No apps yet. Add the first one with its link.' }),
      removed.length ? el('div', {}, el('h2', { class: 'sub2', text: 'Removed' }), (() => { const u = el('ul', { class: 'apps' }); removed.forEach((a) => u.append(appRow(a, -1, []))); return u; })()) : null,
    );
  }
  function appRow(a, i, list) {
    const last = (a.checks || [])[0];
    const status = a.removed_at ? el('span', { class: 'chip off', text: 'Removed' })
      : a.listed ? el('span', { class: 'chip on', text: 'Shown' }) : el('span', { class: 'chip', text: 'Hidden' });
    const facts = el('div', { class: 'facts' });
    if (a.version_source === 'none') facts.append(el('span', {}, el('i', { class: 'dot warn' }), 'Updates are not followed: no version file'));
    else if (!last) facts.append(el('span', {}, el('i', { class: 'dot' }), a.version ? `Version ${a.version} · not checked yet` : 'Not checked yet'));
    else if (last.ok) facts.append(el('span', {}, el('i', { class: 'dot ok' }), `Version ${a.version || '?'} · checked ${ago(last.at)}`));
    else facts.append(el('span', { class: 'bad' }, el('i', { class: 'dot bad' }), `${last.message} · ${ago(last.at)}`));
    const n = Number(a.stars_n || 0);
    facts.append(n ? el('span', {}, el('span', { class: 'stars', 'aria-hidden': 'true', text: starText(a.stars_avg) }), ` ${a.stars_avg} from ${n} rating${n === 1 ? '' : 's'}`)
      : el('span', { text: 'No ratings yet' }));
    if (Number(a.pending)) facts.append(el('button', { class: 'linkish', type: 'button', text: `${a.pending} review${a.pending == 1 ? '' : 's'} waiting`, onclick: () => go('reviews') }));

    const acts = el('div', { class: 'acts' });
    const name = a.name;
    if (!a.removed_at) {
      acts.append(
        el('button', { class: 'btn sm', type: 'button', text: 'Edit', 'aria-label': `Edit ${name}`, onclick: () => go('edit', a) }),
        a.version_source !== 'none' ? el('button', { class: 'btn sm', type: 'button', text: 'Check now', 'aria-label': `Check ${name}'s version now`, onclick: (e) => checkNow(a, e.currentTarget) }) : null,
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Move ${name} up`, disabled: i <= 0, onclick: () => move(list, i, -1) }, icon('up')),
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Move ${name} down`, disabled: i >= list.length - 1, onclick: () => move(list, i, 1) }, icon('down')),
        el('span', { class: 'grow' }),
        a.listed ? el('button', { class: 'btn sm ghost', type: 'button', text: `Hide ${name}`, onclick: () => hide(a) })
          : el('button', { class: 'btn sm', type: 'button', text: `Show ${name}`, onclick: () => show(a) }),
        el('button', { class: 'btn sm danger', type: 'button', text: `Remove ${name}`, onclick: () => removeApp(a) }),
      );
    } else acts.append(el('button', { class: 'btn sm', type: 'button', text: `Bring ${name} back`, onclick: () => bringBack(a) }));

    return el('li', { class: 'app' + (a.listed && !a.removed_at ? '' : ' off'), style: { '--c': colourOf(a) } },
      iconOf(a),
      el('div', { class: 'body' }, el('h3', {}, name, status), a.tagline ? el('p', { class: 'line', text: a.tagline }) : null,
        el('p', { class: 'line', text: a.open_url }), facts),
      acts);
  }
  async function checkNow(a, btn) {
    await busy(btn, async () => {
      btn.textContent = 'Checking…';
      try {
        await rpc('lx_check_now', { p_app: a.id });
        toast(`Asked ${a.name} for its version. The answer shows within a minute.`);
        setTimeout(() => { if (session && view === 'apps') showApps(); }, 65000);
      } catch (e) { toast(plain(e), true); }
    });
  }
  async function move(list, i, d) {
    const ids = list.map((x) => x.id); const j = i + d; [ids[i], ids[j]] = [ids[j], ids[i]];
    try { await rpc('lx_order_apps', { p_ids: ids }); await showApps(); toast('Order saved. Launchers show it the next time they open.'); }
    catch (e) { toast(plain(e), true); }
  }
  async function hide(a) {
    const ok = await confirmBox({ title: `Hide ${a.name}?`, yes: `Hide ${a.name}`,
      text: `${a.name} leaves the list in LetxCode Apps. Where it is already installed, its card stays with "No longer offered by LetxCode" and an Uninstall button; nothing is removed from anyone's computer.`,
      more: 'You can show it again at any time.' });
    if (!ok) return;
    try { await rpc('lx_set_listed', { p_app: a.id, p_listed: false }); toast(`${a.name} is hidden.`); showApps(); } catch (e) { toast(plain(e), true); }
  }
  async function show(a) {
    try { await rpc('lx_set_listed', { p_app: a.id, p_listed: true }); toast(`${a.name} is shown in the launcher.`); showApps(); } catch (e) { toast(plain(e), true); }
  }
  async function bringBack(a) {
    const ok = await confirmBox({ title: `Bring ${a.name} back?`, yes: `Bring ${a.name} back`,
      text: `${a.name} goes back on LetxCode Apps, and every launcher offers it again the next time it opens.`,
      more: 'Its ratings and checks are as they were.' });
    if (ok) await show(a);
  }
  async function removeApp(a) {
    const ok = await confirmBox({ title: `Remove ${a.name}?`, yes: `Remove ${a.name}`, danger: true,
      text: `${a.name} is taken off LetxCode Apps for good. Where it is installed, its card stays with "No longer offered by LetxCode" and an Uninstall button; nothing is removed from anyone's computer.`,
      more: 'Its ratings and checks are kept. You can bring it back from Removed.' });
    if (!ok) return;
    try { await rpc('lx_remove_app', { p_app: a.id }); toast(`${a.name} is removed.`); showApps(); } catch (e) { toast(plain(e), true); }
  }

  // ── Add or edit an app ──────────────────────────────────────────────────────────────────────────
  const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const ASK = 'Publish assets/version.json with version, built and notes, like TimeMaster\u2019s: {"version":"1.0.0","built":"2026-12-22","notes":[{"version":"1.0.0","items":["What changed, in plain words"]}]}. Update it with every release.';

  function showEdit(a) {
    const editing = !!a;
    const f = {};
    const field = (key, label, input, help) => { f[key] = input; return el('label', { class: 'f' }, el('span', { text: label }), input, help ? el('small', { text: help }) : null); };
    const linkIn = el('input', { type: 'url', placeholder: 'https://newapp.netlify.app', inputmode: 'url', autocomplete: 'off' });
    const lookBtn = el('button', { class: 'btn white', type: 'button', text: 'Look it up' });
    const lookErr = el('p', { class: 'err', role: 'alert' });
    const found = el('div', { class: 'hide' });

    const form = el('form', { novalidate: true },
      el('div', { class: 'cols' },
        field('name', 'Name', el('input', { type: 'text', maxlength: 40, required: true })),
        field('id', 'Link name', el('input', { type: 'text', maxlength: 40, pattern: '[a-z0-9-]{3,40}', disabled: editing || null }),
          editing ? 'It cannot change once added: launchers know the app by it.' : 'Small letters, numbers and dashes, like newapp. It cannot change later.'),
      ),
      field('tagline', 'Short line', el('input', { type: 'text', maxlength: 90 }), 'Shown under the name on every card. Up to 90 characters.'),
      field('description', 'About the app (optional)', el('textarea', { maxlength: 600 })),
      el('div', { class: 'cols' },
        field('category', 'Category', el('select', {}, el('option', { value: 'school', text: 'School' }), el('option', { value: 'business', text: 'Business' }), el('option', { value: 'tools', text: 'Tools' }))),
        el('label', { class: 'f' }, el('span', { text: 'Colour' }), el('div', { class: 'row' }, (f.colour = el('input', { type: 'color', value: '#3b4fd8' })), el('small', { text: 'A thin edge on its card, and its letter when it has no icon.' }))),
      ),
      field('open_url', 'The app\u2019s address', el('input', { type: 'url', required: true, placeholder: 'https://' })),
      field('mirror_url', 'Second address (optional)', el('input', { type: 'url', placeholder: 'https://' }), 'Used if the first one is down, as TimeMaster has on Cloudflare.'),
      field('icon_url', 'Icon address (optional)', el('input', { type: 'url', placeholder: 'https://' }), 'A square picture of at least 192 pixels. Found for you by Look it up.'),
      field('version_source', 'Updates', el('select', {},
        el('option', { value: 'file', text: 'From its version file' }), el('option', { value: 'github', text: 'From its GitHub releases' }), el('option', { value: 'none', text: 'Not followed' }))),
      field('version_url', 'Version file address', el('input', { type: 'url', placeholder: 'https://…/assets/version.json' })),
      field('github_repo', 'GitHub project', el('input', { type: 'text', placeholder: 'owner/name' })),
      editing ? null : el('label', { class: 'check' }, (f.listed = el('input', { type: 'checkbox', checked: true })), el('span', { text: 'Show it in the launcher now' })),
    );
    const saveErr = el('p', { class: 'err', role: 'alert' });
    const save = el('button', { class: 'btn gold', type: 'submit', text: editing ? 'Save changes' : 'Add the app' });
    form.append(saveErr, el('div', { class: 'row end' }, el('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: () => go('apps') }), save));

    const srcRows = () => {
      f.version_url.closest('label').classList.toggle('hide', f.version_source.value !== 'file');
      f.github_repo.closest('label').classList.toggle('hide', f.version_source.value !== 'github');
    };
    f.version_source.addEventListener('change', srcRows);
    let idTouched = editing;
    f.id.addEventListener('input', () => { idTouched = true; });
    f.name.addEventListener('input', () => { if (!idTouched) f.id.value = slug(f.name.value); save.textContent = editing ? 'Save changes' : `Add ${f.name.value.trim() || 'the app'}`; });

    const fill = (d) => {
      for (const k of ['name', 'tagline', 'description', 'open_url', 'mirror_url', 'icon_url', 'version_url', 'github_repo']) if (d[k] != null && (!editing || k !== 'id')) f[k].value = d[k] || '';
      if (d.category) f.category.value = d.category;
      if (/^#[0-9a-f]{6}$/i.test(d.colour || '')) f.colour.value = d.colour.toLowerCase();
      f.version_source.value = d.version_source || 'none';
      if (!editing && d.name && !idTouched) f.id.value = slug(d.name);
      save.textContent = editing ? 'Save changes' : `Add ${f.name.value.trim() || 'the app'}`;
      srcRows();
    };
    if (editing) { fill(a); f.id.value = a.id; } else { f.version_source.value = 'file'; srcRows(); }

    lookBtn.addEventListener('click', () => busy(lookBtn, async () => {
      lookErr.textContent = ''; found.className = 'hide';
      const u = linkIn.value.trim();
      if (!/^https:\/\//i.test(u)) { lookErr.textContent = 'Paste the app\u2019s link, starting with https://.'; return; }
      lookBtn.textContent = 'Looking…';
      try {
        const { data: s } = await sb.auth.getSession();
        if (!s.session) return signOut('Your sign-in has ended. Sign in again.');
        const r = await fetch(`${C.url}/functions/v1/lx-probe`, { method: 'POST',
          headers: { Authorization: `Bearer ${s.session.access_token}`, apikey: C.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: u }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (r.status === 401) return signOut('Your sign-in has ended. Sign in again.');
          lookErr.textContent = plain(d.error || '') + ' You can still fill in the details by hand.'; return;
        }
        fill(d); showFound(d);
      } catch (e) { lookErr.textContent = plain(e) + ' You can still fill in the details by hand.'; }
    }));
    function showFound(d) {
      const has = (k) => (d.found || []).includes(k);
      const parts = [has('page') ? 'its page' : null, has('manifest') ? 'its app details' : null, has('icon') ? 'its icon' : null, has('colour') ? 'its colour' : null].filter(Boolean);
      found.replaceChildren(
        el('div', { class: 'found' }, iconOf({ name: d.name, colour: d.colour, icon_url: d.icon_url }),
          el('div', { class: 'meta' }, el('b', { text: d.name || 'Untitled' }), el('span', { text: d.tagline || 'No short line found' }))),
        el('p', { class: 'muted', style: { 'margin-top': '8px', 'font-size': '13px' }, text: parts.length ? `Found ${parts.join(', ')}. Check the details below, then add it.` : 'Found the page. Check the details below, then add it.' }),
        d.version
          ? el('p', { class: 'vstate ok', text: d.version_source === 'github' ? `Updates: its latest GitHub release is ${d.version}.` : `Updates: found its version file, at ${d.version}.` })
          : el('div', {}, el('p', { class: 'vstate warn', text: 'No version file found. Updates will not show in the launcher until the app has one.' }),
            el('div', { class: 'ask' }, el('p', { text: 'Ask the Claude that built it:' }), el('p', { text: ASK, style: { margin: '6px 0' } }),
              el('button', { class: 'btn sm', type: 'button', text: 'Copy the request', onclick: async (e) => { try { await navigator.clipboard.writeText(ASK); e.currentTarget.textContent = 'Copied'; } catch { toast('Select the text and copy it.', true); } } }))),
      );
      found.className = '';
      if (!d.version) f.version_source.value = 'none', srcRows();
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault(); saveErr.textContent = '';
      const p = {
        id: editing ? a.id : f.id.value.trim(), name: f.name.value.trim(), tagline: f.tagline.value.trim(), description: f.description.value.trim(),
        category: f.category.value, colour: f.colour.value, open_url: f.open_url.value.trim(), mirror_url: f.mirror_url.value.trim(),
        icon_url: f.icon_url.value.trim(), version_source: f.version_source.value,
        version_url: f.version_source.value === 'file' ? f.version_url.value.trim() : '', github_repo: f.version_source.value === 'github' ? f.github_repo.value.trim() : '',
      };
      if (!editing) { p.listed = f.listed.checked; p.mode = 'add'; }
      if (!p.name) { saveErr.textContent = 'Give the app a name.'; f.name.focus(); return; }
      if (!editing && !/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(p.id)) { saveErr.textContent = 'The link name uses small letters, numbers and dashes (3 to 40), like newapp.'; f.id.focus(); return; }
      if (!/^https:\/\//.test(p.open_url)) { saveErr.textContent = 'The app\u2019s address must start with https://.'; f.open_url.focus(); return; }
      if (!editing && apps.some((x) => x.id === p.id)) { saveErr.textContent = `The link name "${p.id}" is taken. Choose another.`; f.id.focus(); return; }
      busy(save, async () => {
        save.textContent = 'Saving…';
        try {
          await rpc('lx_save_app', { p });
          if (p.version_source !== 'none') { try { await rpc('lx_check_now', { p_app: p.id }); } catch { /* the hourly check will do it */ } }
          toast(editing ? `${p.name} is saved.` : `${p.name} is added${p.listed ? ' and shown in the launcher' : ''}.`);
          go('apps');
        } catch (err) { saveErr.textContent = plain(err); }
      });
    });

    put(
      header(editing ? `Edit ${a.name}` : 'Add an app', editing ? 'Changes show in every launcher the next time it opens.' : 'Paste the app\u2019s link: the Engine Room reads its name, short line, colour, icon and version file for you.',
        el('button', { class: 'btn ghost', type: 'button', onclick: () => go('apps') }, icon('back'), 'Back to the apps')),
      editing ? null : el('section', { class: 'panel' }, el('h2', { text: 'The app\u2019s link' }), el('div', { class: 'lookup' }, linkIn, lookBtn), lookErr, found),
      el('section', { class: 'panel' }, el('h2', { text: 'Details' }), form),
    );
    (editing ? f.name : linkIn).focus();
    linkIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lookBtn.click(); } });
  }

  // ── Reviews ──────────────────────────────────────────────────────────────────────────────────────
  let revTab = 'pending', revPage = 0;
  async function showReviews(tab) {
    if (tab) { revTab = tab; revPage = 0; }
    loading();
    let rows;
    try { rows = await rpc('lx_reviews_admin', { p_status: revTab, p_page: revPage }); } catch (e) { return failed(e, () => showReviews()); }
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Which reviews' },
      ...[['pending', 'Waiting'], ['published', 'Published'], ['hidden', 'Hidden']].map(([k, t]) =>
        el('button', { type: 'button', 'aria-pressed': String(k === revTab), text: t, onclick: () => showReviews(k) })));
    const list = el('div');
    for (const r of rows) {
      const fw = firstWords(r.review) || `${r.stars} stars`;
      const act = (action, label, cls) => el('button', { class: `btn sm ${cls}`, type: 'button', text: label, onclick: () => moderate([r.id], action, fw, r.app) });
      list.append(el('article', { class: 'rev' },
        el('div', { class: 'top2' }, el('span', { class: 'who2', text: r.name || 'Someone' }), el('span', { class: 'stars', 'aria-label': `${r.stars} of 5 stars`, text: starText(r.stars) }),
          el('span', { text: r.app }), el('span', { text: when(r.at) })),
        r.review ? el('blockquote', { text: r.review }) : el('p', { class: 'muted', style: { margin: '8px 0 10px' }, text: 'Stars only, no review.' }),
        el('div', { class: 'row' },
          revTab !== 'published' ? act('publish', 'Publish', 'white') : null,
          revTab !== 'hidden' ? act('hide', 'Hide', '') : null,
          act('delete', 'Delete', 'danger'))));
    }
    const more = el('div', { class: 'row' },
      revPage > 0 ? el('button', { class: 'btn sm', type: 'button', text: 'Newer', onclick: () => { revPage--; showReviews(); } }) : null,
      rows.length === 20 ? el('button', { class: 'btn sm', type: 'button', text: 'Older', onclick: () => { revPage++; showReviews(); } }) : null);
    put(
      header('Reviews', 'Stars count at once. Review text is shown in the launcher only after you publish it.'),
      seg,
      rows.length ? list : el('p', { class: 'empty', text: { pending: 'No reviews are waiting.', published: 'No published reviews yet.', hidden: 'No hidden reviews.' }[revTab] }),
      more);
  }
  async function moderate(ids, action, fw, app) {
    const words = { publish: ['Publish', 'It shows in the launcher under the app.'], hide: ['Hide', 'It no longer shows, and its stars stop counting. You can publish it again later.'],
      delete: ['Delete', 'It is gone for good, stars included.'] }[action];
    const ok = await confirmBox({ title: `${words[0]} the review "${fw}"?`, text: `On ${app}. ${words[1]}`, yes: `${words[0]} the review`, danger: action === 'delete' });
    if (!ok) return;
    try { await rpc('lx_moderate', { p_ids: ids, p_action: action }); toast({ publish: 'Published.', hide: 'Hidden.', delete: 'Deleted.' }[action]); showReviews(); refreshPending(); }
    catch (e) { toast(plain(e), true); }
  }
  async function refreshPending() {
    try { const a = await rpc('lx_admin_apps'); const n = a.reduce((s, x) => s + Number(x.pending || 0), 0); const pc = $('#pendingCount'); pc.textContent = n; pc.classList.toggle('hide', !n); } catch { /* the badge waits */ }
  }

  // ── System check ────────────────────────────────────────────────────────────────────────────────
  async function workflow(file) {
    try {
      const r = await fetch(`https://api.github.com/repos/${C.repo}/actions/workflows/${file}/runs?per_page=1`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) return null;
      return ((await r.json()).workflow_runs || [])[0] || { none: true };
    } catch { return null; }
  }
  async function showSystem() {
    loading();
    let s;
    try { s = await rpc('lx_system'); } catch (e) { return failed(e, showSystem); }
    const [awake, copy] = await Promise.all([workflow('supabase-keep-awake.yml'), workflow('supabase-backup.yml')]);
    const row = (state, title, text) => el('li', {}, el('i', { class: `dot ${state}` }), el('b', { text: title }), el('span', { text }));
    const hours = (iso) => iso ? (Date.now() - new Date(iso)) / 3600000 : Infinity;
    const jobs = s.jobs || [];
    const job = (n) => jobs.find((j) => j.name === n);
    const lxc = job('lx-check'), col = job('lx-collect');
    const items = [
      row('ok', 'Database', `Answering, version ${s.version}.`),
      row(s.tables_without_rls === 0 && s.api_grants === 0 ? 'ok' : 'bad', 'Security',
        s.tables_without_rls === 0 && s.api_grants === 0 ? `All ${s.tables} tables have row security, and the public has no rights on any of them.`
          : `${s.tables_without_rls} table${s.tables_without_rls == 1 ? '' : 's'} without row security and ${s.api_grants} public right${s.api_grants == 1 ? '' : 's'}. Ask Claude to look at this now.`),
      row(s.checks_set_up ? (hours(lxc?.last_run) < 2 ? 'ok' : 'warn') : 'bad', 'Version checks',
        s.checks_set_up ? `Every hour; last ran ${ago(lxc?.last_run)}${lxc?.last_status && lxc.last_status !== 'succeeded' ? ` (${lxc.last_status})` : ''}. Answers are read every minute${col?.last_run ? `, last ${ago(col.last_run)}` : ''}.`
          : 'Not set up on this database.'),
      row(s.failing ? 'warn' : 'ok', 'Apps answering', s.failing ? `${s.failing} app${s.failing == 1 ? '' : 's'} did not answer ${s.failing == 1 ? 'its' : 'their'} last check. See Apps.` : `Every app answered its last check (${ago(s.last_check_at)}).`),
      row(awake == null ? 'warn' : awake.none ? 'warn' : awake.conclusion === 'success' && hours(awake.updated_at) < 72 ? 'ok' : 'bad', 'Kept awake',
        awake == null ? 'GitHub could not be asked just now.' : awake.none ? 'The keep-awake job has not run yet.'
          : `Last touched ${ago(awake.updated_at)}${awake.conclusion === 'success' ? '' : ` (it ${awake.conclusion || 'is running'})`}. Supabase pauses a free project after about a week without visits.`),
      row(copy == null ? 'warn' : copy.none ? 'warn' : copy.conclusion === 'success' ? 'ok' : 'bad', 'Weekly copy',
        copy == null ? 'GitHub could not be asked just now.' : copy.none ? 'No weekly copy yet. It starts once the two GitHub secrets are set (see the setup notes).'
          : `Last ran ${ago(copy.updated_at)}${copy.conclusion === 'success' ? '' : ` (it ${copy.conclusion || 'is running'})`}.`),
      row('ok', 'Owners', `${s.owners} sign-in${s.owners == 1 ? '' : 's'} can use the Engine Room.`),
    ];
    put(header('System check', `Checked ${when(s.checked_at)}.`, el('button', { class: 'btn', type: 'button', text: 'Check again', onclick: showSystem })),
      el('ul', { class: 'checks' }, ...items));
  }

  // ── Activity ────────────────────────────────────────────────────────────────────────────────────
  let actPage = 0;
  const ACTION = {
    save_app: (d, id) => `Saved ${d.name || id}`, order_apps: () => 'Changed the order of the apps', set_listed: (d, id) => `${d.listed ? 'Showed' : 'Hid'} ${id}`,
    remove_app: (d, id) => `Removed ${id}`, moderate: (d) => `${{ publish: 'Published', hide: 'Hid', delete: 'Deleted' }[d.action] || 'Changed'} ${d.count} review${d.count == 1 ? '' : 's'}`,
    check_now: (d, id) => `Checked ${id}'s version`,
  };
  async function showActivity(page) {
    if (page != null) actPage = page;
    loading();
    let rows;
    try { rows = await rpc('lx_activity_list', { p_page: actPage }); } catch (e) { return failed(e, () => showActivity()); }
    const list = el('ul', { class: 'acts-list' }, ...rows.map((r) => el('li', {}, el('time', { datetime: r.at, text: when(r.at) }),
      el('div', {}, (ACTION[r.action] || (() => r.action))(r.detail || {}, r.app_id || ''), el('small', { text: r.who })))));
    put(header('Activity', 'Every change made in the Engine Room, newest first.'),
      rows.length ? list : el('p', { class: 'empty', text: 'Nothing changed yet.' }),
      el('div', { class: 'row', style: { 'margin-top': '12px' } },
        actPage > 0 ? el('button', { class: 'btn sm', type: 'button', text: 'Newer', onclick: () => showActivity(actPage - 1) }) : null,
        rows.length === 30 ? el('button', { class: 'btn sm', type: 'button', text: 'Older', onclick: () => showActivity(actPage + 1) }) : null));
  }

  // ── Start ──────────────────────────────────────────────────────────────────────────────────────
  (async () => {
    const { data } = await sb.auth.getSession();
    session = data.session;
    if (!session) return showSignIn();
    const last = stored();
    if (!last || Date.now() - last > IDLE_MIN * 60000) return signOut(`Signed out after ${IDLE_MIN} minutes away.`);
    try { if (await rpc('lx_is_owner')) return enter(); } catch { /* fall through */ }
    await signOut('Sign in to continue.');
  })();
})();
