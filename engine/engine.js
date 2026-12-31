// LetxCode Engine Room: add, edit, order, hide and remove apps; check versions; moderate reviews; System check;
// Activity. Everything goes through the LetxCode database's owner-only functions with the owner's own sign-in.
// Text from apps and people is only ever set with textContent or attributes.
(() => {
  'use strict';
  const APP_VERSION = '2.4.3';   // the same as version.json, which open pages compare with
  const C = window.LX_CONFIG;
  // Arriving from a password-reset email: read before the library takes the link's secret part out of the address.
  const LINK = { token: /[#&]type=recovery(&|$)/.test(location.hash) && /[#&]access_token=([^&]+)/.exec(location.hash)?.[1], bad: /[#&]error(_code)?=/.test(location.hash) };
  const MIN_PASS = 10;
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
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  };
  function icon(name) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = ICONS[name]; // fixed shapes from this file only
    return s;
  }
  const colourOf = (a) => (/^#[0-9a-f]{6}$/i.test(a?.colour || '') ? a.colour : '#3b4fd8');
  // an app's own colour, and whichever of white or black reads better on it
  const face = (a) => { const c = colourOf(a), l = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return { '--c': c, '--on': 1.05 / (.2126 * l[0] + .7152 * l[1] + .0722 * l[2] + .05) >= 4.5 ? '#fff' : '#000' }; };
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

  // 2.4.2: Escape never throws away what was typed in the small window; its own buttons still close it, and so does a second Escape
  { const d = $('#plan'); let typed = false; d.addEventListener('input', () => { typed = true; }); d.addEventListener('close', () => { typed = false; });
    d.addEventListener('cancel', (e) => { if (!typed) return; typed = false; e.preventDefault(); const err = $('#plErr'); err.textContent = 'You have typed something here. Save it, or press Cancel to leave it.'; err.classList.remove('hide'); }); }

  function confirmBox({ title, text, more = '', yes, no = 'Cancel', danger = false }) {
    const d = $('#confirm'); $('#cfNo').textContent = no;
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
  let session = null, me = { email: '', username: '' }, lastUse = Date.now(), view = 'apps';
  let inside = false;  // the Engine Room is open, not the sign-in or the form a reset link opens
  let dirty = false;   // something typed in an app's form that is not saved
  function touch() {
    lastUse = Date.now();
    try { if (inside && lastUse - stored() > 15000) localStorage.setItem(LAST, String(lastUse)); } catch { /* private mode: this page only */ }
  }
  async function signOut(msg) {
    for (const d of [$('#confirm'), $('#qr')]) if (d.open) d.close();
    try { await sb.auth.signOut({ scope: 'local' }); } catch { /* signed out anyway */ }
    try { localStorage.removeItem(LAST); } catch { /* fine */ }
    appQuery = ''; appFilter = 'all'; actQuery = ''; actKind = 'all'; actPage = 0; me = { email: '', username: '' }; clearReviews(); revTab = 'pending'; apps = []; view = 'apps'; dirty = false;
    session = null; showSignIn(msg);
  }
  ['pointerdown', 'keydown'].forEach((ev) => addEventListener(ev, () => { if (session) touch(); }, { passive: true }));
  setInterval(() => { if (session && Date.now() - lastUse > IDLE_MIN * 60000) signOut(`Signed out after ${IDLE_MIN} minutes away.`); }, 30000);

  // A password box with Show and a Caps Lock warning. hide() puts it back to dots before it is sent, so the browser
  // never keeps it as plain text.
  function passField(id, label, autocomplete, hint) {
    const input = el('input', { type: 'password', id, autocomplete, required: true, spellcheck: 'false', autocapitalize: 'off' });
    const caps = el('small', { class: 'caps hide', text: 'Caps Lock is on.' });
    const what = label.charAt(0).toLowerCase() + label.slice(1);
    const reveal = el('button', { class: 'reveal', type: 'button', text: 'Show', 'aria-label': `Show the ${what}`, 'aria-pressed': 'false', 'aria-controls': id });
    const shown = (on) => {
      input.type = on ? 'text' : 'password';
      reveal.textContent = on ? 'Hide' : 'Show'; reveal.setAttribute('aria-pressed', String(on));
      reveal.setAttribute('aria-label', `${on ? 'Hide' : 'Show'} the ${what}`);
    };
    reveal.addEventListener('click', () => { shown(input.type === 'password'); input.focus(); });
    const capsCheck = (e) => caps.classList.toggle('hide', !e.getModifierState?.('CapsLock'));
    input.addEventListener('keydown', capsCheck); input.addEventListener('keyup', capsCheck);
    input.addEventListener('blur', () => caps.classList.add('hide'));
    return { input, hide: () => shown(false),
      box: el('div', { class: 'f pw' }, el('label', { for: id, text: label }), el('div', { class: 'pwbox' }, input, reveal), hint ? el('small', { class: 'hint', text: hint }) : null, caps) };
  }
  const swapForm = (form) => { $('form.signin').replaceWith(form); sketch(); $('input:not([hidden])', form).focus(); };
  const NO_MATCH = 'That username or email and password do not match.';

  function signInForm(msg = '') {
    const err = el('p', { class: 'err', role: 'alert', text: msg });
    const login = el('input', { type: 'text', id: 'login', autocomplete: 'username', required: true, spellcheck: 'false', autocapitalize: 'none', maxlength: 200 });
    const pass = passField('password', 'Password', 'current-password');
    const go = el('button', { class: 'btn gold block', type: 'submit', text: 'Sign in' });
    const form = el('form', { class: 'signin', novalidate: true, 'aria-labelledby': 'siTitle' },
      el('span', { class: 'sk sk-door', 'data-sk': 'key', 'aria-hidden': 'true' }), el('h1', { id: 'siTitle', text: 'Sign in' }),
      el('p', { class: 'lede', text: 'Use the LetxCode owner account. Other accounts are signed out straight away.' }),
      el('label', { class: 'f', for: 'login' }, el('span', { text: 'Username or email' })), login,
      pass.box, go, err,
      el('button', { class: 'btn ghost under', type: 'button', text: 'Forgot your password?', onclick: () => swapForm(forgotForm(login.value.trim())) }),
      el('p', { class: 'fine', text: `For your safety, the Engine Room signs you out after ${IDLE_MIN} minutes without a tap or key, even if this page stays open.` }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = ''; pass.hide();
      const typed = login.value.trim();
      if (!typed || !pass.input.value) { err.textContent = 'Type your username or email, and your password.'; (typed ? pass.input : login).focus(); return; }
      await busy(go, async () => {
        go.textContent = 'Signing in…';
        let email = typed;
        if (!typed.includes('@')) {   // a username: the database gives its email back only when the password is right too
          const { data, error } = await sb.rpc('lx_sign_in_email', { p_username: typed, p_password: pass.input.value });
          if (error) { err.textContent = plain(error); return; }
          if (data?.error === 'TOO_MANY') { err.textContent = 'Too many wrong tries. Wait 15 minutes, or sign in with your email.'; return; }
          if (!data?.email) { err.textContent = NO_MATCH; return; }
          email = data.email;
        }
        const { data, error } = await sb.auth.signInWithPassword({ email, password: pass.input.value });
        if (error) { err.textContent = /invalid/i.test(error.message) ? NO_MATCH : plain(error); return; }
        session = data.session;
        let owner = false;
        try { owner = await rpc('lx_is_owner'); } catch { owner = false; }
        if (!owner) { await sb.auth.signOut({ scope: 'local' }); session = null; err.textContent = NOT_OWNER; return; }
        pass.input.value = ''; enter();
      });
    });
    return form;
  }
  // 2.1.0: the key by the sign-in is drawn once the page is idle; never on a slow line or with data saving
  function sketch() {
    const n = navigator.connection || {};
    if (window.LXSketch) { window.LXSketch.mount(document.body); return; }
    if (n.saveData || /2g/.test(n.effectiveType || '') || $('#lx-sk')) return;
    (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(() => { const s = el('script', { id: 'lx-sk', src: 'sketch.js' }); s.onload = () => window.LXSketch.mount(document.body); document.head.append(s); }, { timeout: 4000 });
  }
  const NOT_OWNER = 'This sign-in is not LetxCode\u2019s owner, so it was signed out.';

  // Forgot your password?: Supabase emails a link that comes back here. The answer never says whether the email is right.
  function forgotForm(typed = '') {
    const err = el('p', { class: 'err', role: 'alert' }), sent = el('p', { class: 'sent', role: 'status' });
    const email = el('input', { type: 'text', inputmode: 'email', id: 'resetEmail', autocomplete: 'email', required: true, spellcheck: 'false', autocapitalize: 'none', maxlength: 200 });
    email.value = typed.includes('@') ? typed : '';
    const go = el('button', { class: 'btn gold block', type: 'submit', text: 'Send the link' });
    const form = el('form', { class: 'signin', novalidate: true, 'aria-labelledby': 'siTitle' },
      el('h1', { id: 'siTitle', text: 'Choose a new password' }),
      el('p', { class: 'lede', text: 'Type the owner\u2019s email. A link to choose a new password is sent there. It works once, for one hour.' }),
      el('label', { class: 'f', for: 'resetEmail' }, el('span', { text: 'Email' })), email, go, err, sent,
      el('button', { class: 'btn ghost under', type: 'button', text: 'Back to sign in', onclick: () => swapForm(signInForm()) }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = ''; sent.textContent = '';
      const to = email.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { err.textContent = to && !to.includes('@') ? 'Type the email address, not the username: the link is sent by email.' : 'Type the full email address.'; email.focus(); return; }
      await busy(go, async () => {
        go.textContent = 'Sending…';
        const { error } = await sb.auth.resetPasswordForEmail(to, { redirectTo: new URL('.', location.href).href });
        if (error?.status === 429) { const n = /after (\d+) second/.exec(error.message)?.[1]; err.textContent = n ? `A link was asked for a moment ago. Try again in ${n} seconds.` : 'Too many links were asked for. Try again in an hour.'; return; }
        if (error) { err.textContent = plain(error); return; }
        sent.textContent = 'If that is the owner\u2019s email, the link is on its way. Look in Spam too if it is not there in a few minutes.';
      });
    });
    return form;
  }

  // Saves a new password, ends every other sign-in and writes in Activity that it happened. Answers what went wrong, or ''.
  function badPair(a, b) {
    return a.length < MIN_PASS ? `Use at least ${MIN_PASS} characters.` : a.length > 72 ? 'Use at most 72 characters.' : a !== b ? 'The two new passwords are not the same.' : '';
  }
  async function savePassword(password, linkFor) {
    const { error } = await sb.auth.updateUser({ password });
    if (error) {
      if (error.code === 'same_password') return 'That is the password you have now. Choose a different one.';
      if (error.code === 'weak_password') return 'That password is too easy to guess. Choose a longer or less common one.';
      if (error.name === 'AuthSessionMissingError' || error.code === 'session_not_found' || error.status === 401 || error.status === 403) return 'This sign-in has ended, so nothing was changed. Ask for a new link.';
      return plain(error);
    }
    // After a reset link: sign in afresh, so the link's own sign-in ends with the others and the link in the browser's
    // history opens nothing.
    if (linkFor) { const r = await sb.auth.signInWithPassword({ email: linkFor, password }); if (r.data?.session) session = r.data.session; }
    let ended = false;
    try { ended = !(await sb.auth.signOut({ scope: 'others' })).error; } catch { /* said below */ }
    try { await rpc('lx_password_changed'); } catch { /* the password is saved; only the note in Activity is missing */ }
    toast(ended ? 'Your new password is saved. Every other device is signed out.' : 'Your new password is saved, but other devices could not be signed out. Change it once more to try again.', !ended);
    return '';
  }
  // When a reset link opened its form: kept in this browser, so a reload and a second tab show the same form, for as long
  // as anyone may be away. Only a link Supabase accepted sets it, and signing in or out takes it away.
  const NEWPASS = 'lx-engine-newpass';
  function newPassForm(email, username) {
    const err = el('p', { class: 'err', role: 'alert' });
    const a = passField('rPass', 'New password', 'new-password', `At least ${MIN_PASS} characters. A short sentence is easy to remember and hard to guess.`), b = passField('rAgain', 'New password again', 'new-password');
    const go = el('button', { class: 'btn gold block', type: 'submit', text: 'Save the new password' });
    const form = el('form', { class: 'signin', novalidate: true, 'aria-labelledby': 'siTitle' },
      el('h1', { id: 'siTitle', text: 'Choose a new password' }),
      el('p', { class: 'lede', text: `For ${email}. The old password stops working as soon as you save, and every other device is signed out.` }),
      el('input', { type: 'text', autocomplete: 'username', value: username || email, hidden: true }), a.box, b.box, go, err,
      el('button', { class: 'btn ghost under', type: 'button', text: 'Cancel and sign out', onclick: () => signOut('Nothing was changed.') }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); a.hide(); b.hide(); err.textContent = badPair(a.input.value, b.input.value);
      if (err.textContent) return;
      await busy(go, async () => {
        go.textContent = 'Saving…'; err.textContent = await savePassword(a.input.value, email);
        if (!err.textContent && session) enter();
      });
    });
    return form;
  }

  // The sign-in page: on a wide screen, what is in LetxCode Apps right now (the public catalog, read with the public key)
  // beside the form; on a phone, the form first and the list under it.
  function showSignIn(msg = '') { mem(browser, NEWPASS, null); showGate(signInForm(msg)); }
  function showGate(form) {
    inside = false;
    document.body.classList.add('out');
    $('#nav').classList.add('hide'); $('#signout').classList.add('hide'); $('#who').textContent = '';

    const live = el('ul', { class: 'live', 'aria-busy': 'true' });
    const liveNote = el('p', { class: 'live-note', text: 'Reading the list…' });
    const side = el('section', { class: 'side', 'aria-labelledby': 'sideTitle' },
      el('div', { class: 'lockup' }, el('img', { src: 'icons/icon.svg', alt: '', width: 36, height: 36 }),
        el('div', {}, el('b', { text: 'LetxCode' }), el('span', { text: 'Engine Room' }))),
      el('div', { class: 'pitch' },
        el('h2', { id: 'sideTitle', text: 'Everything in LetxCode Apps, looked after from one place.' }),
        el('p', { text: 'Add and order apps, see each one\u2019s version as it is checked every hour, answer reviews, and keep an eye on the database behind it all.' })),
      el('div', { class: 'board' }, el('h3', { text: 'In the launcher now' }), live, liveNote));
    put(el('div', { class: 'gate' }, el('div', { class: 'formside' }, el('div', { class: 'lockup' }, el('img', { src: 'icons/icon.svg', alt: '', width: 32, height: 32 }), el('div', {}, el('b', { text: 'LetxCode' }), el('span', { text: 'Engine Room' }))), form), side));
    sketch();
    $('input:not([hidden])', form).focus();

    sb.rpc('lx_catalog').then(({ data, error }) => {
      live.removeAttribute('aria-busy');
      const apps = !error && Array.isArray(data?.apps) ? data.apps : null;
      if (!apps) { liveNote.textContent = 'The list could not be read just now. Signing in still works.'; return; }
      if (!apps.length) { liveNote.textContent = 'No apps are shown in the launcher yet.'; return; }
      liveNote.textContent = `${apps.length} app${apps.length === 1 ? '' : 's'} offered to everyone with the launcher.`;
      live.replaceChildren(...apps.slice(0, 8).map((a) => el('li', { style: face(a) },
        iconOf(a),
        el('span', { class: 'nm' }, el('b', { text: a.name || a.id }), el('small', { text: a.tagline || '' })),
        el('span', { class: 'vr' }, el('b', { text: a.version ? `Version ${a.version}` : 'No version yet' }),
          el('small', { text: a.last_ok_at ? `Checked ${ago(a.last_ok_at)}` : 'Not checked yet' })))));
    }).catch(() => { live.removeAttribute('aria-busy'); liveNote.textContent = 'The list could not be read just now. Signing in still works.'; });
  }

  function enter() {
    inside = true; mem(browser, NEWPASS, null);
    document.body.classList.remove('out');
    $('#nav').classList.remove('hide'); $('#signout').classList.remove('hide');
    me = { email: session?.user?.email || '', username: '' }; $('#who').textContent = me.email;
    rpc('lx_me').then((m) => { if (session && m) { me = m; $('#who').textContent = m.username || m.email; } }).catch(() => { /* the email stays */ });
    try { localStorage.setItem(LAST, String(Date.now())); } catch { /* fine */ }
    lastUse = Date.now(); go(view === 'edit' ? 'apps' : view);
  }
  $('#signout').addEventListener('click', () => signOut('You are signed out.'));
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-view]'); if (b) go(b.dataset.view); });

  main.addEventListener('input', (e) => { if (view === 'edit' && e.target.id !== 'projSearch') dirty = true; });
  function go(v, arg) {
    view = v; dirty = false;
    const here = v === 'edit' ? 'apps' : v;
    for (const b of document.querySelectorAll('#nav button')) {
      if (b.dataset.view === here) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    ({ apps: showApps, edit: showEdit, reviews: showReviews, system: showSystem, storage: showStorage, care: showCare, activity: showActivity, account: showAccount })[v](arg);
    main.focus({ preventScroll: true }); scrollTo(0, 0);
  }

  function header(title, text, ...right) {
    return el('div', { class: 'head' }, el('div', { class: 'grow' }, el('h1', { text: title }), text ? el('p', { text }) : null), ...right);
  }
  // A slow answer must not paint over the sign-in, or over another section opened since.
  const here = (v) => !!session && view === v;
  function loading() { put(el('p', { class: 'empty', text: 'Loading…' })); }
  function failed(e, retry) {
    if (!session) return;   // the sign-in has ended and its form is showing: leave it there
    put(el('p', { class: 'err', role: 'alert', text: plain(e) }), el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: retry }));
  }

  // ── Apps ─────────────────────────────────────────────────────────────────────────────────────────
  let apps = [];
  function iconOf(a) {
    const box = el('div', { class: 'ico', style: face(a), 'aria-hidden': 'true' });
    if (a.icon_url && /^https:\/\//.test(a.icon_url)) {
      const img = el('img', { src: a.icon_url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => { img.remove(); box.textContent = (a.name || '?').slice(0, 1).toUpperCase(); });
      box.append(img);
    } else box.textContent = (a.name || '?').slice(0, 1).toUpperCase();
    return box;
  }
  // Search and filter stay as they were while you work (they are this page's own, not saved).
  let appQuery = '', appFilter = 'all';
  const APP_FILTERS = [['all', 'All'], ['shown', 'Shown'], ['hidden', 'Hidden'], ['failing', 'Not answering'], ['removed', 'Removed']];
  const NONE = { shown: 'No apps are shown in the launcher.', hidden: 'No apps are hidden.', failing: 'Every app answered its last check.', removed: 'No apps have been removed.' };
  const failingApp = (a) => { const c = (a.checks || [])[0]; return !a.removed_at && a.version_source !== 'none' && c && !c.ok; };
  const appIs = { all: () => true, shown: (a) => a.listed && !a.removed_at, hidden: (a) => !a.listed && !a.removed_at,
    failing: failingApp, removed: (a) => !!a.removed_at };
  async function showApps() {
    loading();
    try { apps = await rpc('lx_admin_apps'); } catch (e) { return here('apps') ? failed(e, showApps) : undefined; }
    if (!here('apps')) return;
    const pending = apps.reduce((n, a) => n + Number(a.pending || 0), 0);
    const pc = $('#pendingCount'); pc.textContent = pending; pc.classList.toggle('hide', !pending);
    const add = el('button', { class: 'btn gold', type: 'button', onclick: () => go('edit') }, icon('plus'), 'Add an app');
    const search = el('input', { type: 'search', id: 'appSearch', placeholder: 'Search by name, line or address', 'aria-label': 'Search the apps',
      autocomplete: 'off', spellcheck: 'false', value: appQuery });
    const seg = el('div', { class: 'seg', id: 'appFilter', role: 'group', 'aria-label': 'Which apps' });
    const count = el('p', { class: 'count', id: 'appCount', 'aria-live': 'polite' });
    const box = el('div');
    const paint = () => {
      const q = appQuery.trim().toLowerCase();
      const hit = (a) => !q || [a.name, a.tagline, a.open_url, a.id].some((v) => String(v || '').toLowerCase().includes(q));
      seg.replaceChildren(...APP_FILTERS.map(([k, t]) => el('button', { type: 'button', 'data-f': k, 'aria-pressed': String(k === appFilter),
        onclick: () => { appFilter = k; paint(); } }, t, el('span', { class: 'n', text: String(apps.filter(appIs[k]).length) }))));
      const shown = apps.filter((a) => appIs[appFilter](a) && hit(a));
      const narrowed = !!q || appFilter !== 'all';
      count.textContent = narrowed ? `Showing ${shown.length} of ${apps.length} apps` : '';
      const live = apps.filter((a) => !a.removed_at);
      const liveShown = shown.filter((a) => !a.removed_at), removed = shown.filter((a) => a.removed_at);
      const list = el('ul', { class: 'apps' });
      // The order can only be changed on the full list, so the arrows rest while a search or filter is on.
      liveShown.forEach((a) => list.append(appRow(a, narrowed ? -1 : live.indexOf(a), narrowed ? [] : live)));
      const clear = el('button', { class: 'linkish', type: 'button', text: 'Clear the search', onclick: () => { appQuery = ''; appFilter = 'all'; search.value = ''; paint(); search.focus(); } });
      box.replaceChildren(...[
        !apps.length ? el('p', { class: 'empty', text: 'No apps yet. Press Add an app to choose the first one.' }) : null,
        apps.length && !shown.length ? el('p', { class: 'empty' }, q ? `No apps match \u201c${appQuery.trim()}\u201d. ` : `${NONE[appFilter]} `, clear) : null,
        narrowed && liveShown.length ? el('p', { class: 'hint' }, clear, ' to change the order of the apps.') : null,
        liveShown.length ? list : null,
        removed.length ? el('div', {}, appFilter === 'removed' ? null : el('h2', { class: 'sub2', text: 'Removed' }),
          (() => { const u = el('ul', { class: 'apps' }); removed.forEach((a) => u.append(appRow(a, -1, []))); return u; })()) : null,
      ].filter(Boolean));
    };
    search.addEventListener('input', () => { appQuery = search.value; paint(); });
    put(header('Apps', 'Every app in LetxCode Apps, in the order the launcher shows them. Versions are checked every hour.', add),
      apps.length ? el('div', { class: 'tools' }, el('div', { class: 'searchbox' }, icon('search'), search), seg, count) : null, box);
    paint();
  }
  function appRow(a, i, list) {
    const last = (a.checks || [])[0];
    const status = a.removed_at ? el('span', { class: 'chip off', text: 'Removed' })
      : a.listed ? el('span', { class: 'chip on', text: 'Shown' }) : el('span', { class: 'chip', text: 'Hidden' });
    const facts = el('div', { class: 'facts' });
    if (a.version_source === 'none') facts.append(el('span', {}, el('i', { class: 'dot warn' }), 'Updates are not followed: no version file'));
    else if (!last) facts.append(el('span', {}, el('i', { class: 'dot' }), a.version ? `Version ${a.version} · not checked yet` : 'Not checked yet'));
    else if (last.ok) facts.append(el('span', {}, el('i', { class: 'dot ok' }), `Version ${a.version || '?'} · checked ${ago(last.at)}`));
    else facts.append(el('span', { class: 'bad' }, el('i', { class: 'dot bad' }), `${/GitHub \(404\)/.test(last.message) ? 'GitHub shows no public releases for it. Press Edit, then Save changes, to follow its own site' : last.message} · ${ago(last.at)}`));
    const n = Number(a.stars_n || 0);
    facts.append(n ? el('span', {}, el('span', { class: 'stars', 'aria-hidden': 'true', text: starText(a.stars_avg) }), ` ${a.stars_avg} from ${n} rating${n === 1 ? '' : 's'}`)
      : el('span', { text: 'No ratings yet' }));
    if (Number(a.pending)) facts.append(el('button', { class: 'linkish', type: 'button', text: `${a.pending} review${a.pending == 1 ? '' : 's'} waiting`, onclick: () => { clearReviews(); revTab = 'pending'; revApp = a.id; go('reviews'); } }));

    const acts = el('div', { class: 'acts' });
    const name = a.name;
    if (!a.removed_at) {
      acts.append(
        el('button', { class: 'btn sm', type: 'button', text: 'Edit', 'aria-label': `Edit ${name}`, onclick: () => go('edit', a) }),
        a.version_source !== 'none' ? el('button', { class: 'btn sm', type: 'button', text: 'Check now', 'aria-label': `Check ${name}'s version now`, onclick: (e) => checkNow(a, e.currentTarget) }) : null,
        a.listed ? el('button', { class: 'btn sm', type: 'button', text: 'QR code', 'aria-label': `QR code for ${name}`, onclick: () => showCode(a) }) : null,
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Move ${name} up`, disabled: i <= 0, onclick: () => move(list, i, -1) }, icon('up')),
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Move ${name} down`, disabled: i >= list.length - 1, onclick: () => move(list, i, 1) }, icon('down')),
        el('span', { class: 'grow' }),
        a.listed ? el('button', { class: 'btn sm ghost', type: 'button', text: `Hide ${name}`, onclick: () => hide(a) })
          : el('button', { class: 'btn sm', type: 'button', text: `Show ${name}`, onclick: () => show(a) }),
        el('button', { class: 'btn sm danger', type: 'button', text: `Remove ${name}`, onclick: () => removeApp(a) }),
      );
    } else acts.append(el('button', { class: 'btn sm', type: 'button', text: `Bring ${name} back`, onclick: () => bringBack(a) }));

    return el('li', { class: 'app' + (a.listed && !a.removed_at ? '' : ' off'), style: face(a) },
      iconOf(a),
      el('div', { class: 'body' }, el('h3', {}, name, status), a.tagline ? el('p', { class: 'line', text: a.tagline }) : null,
        el('p', { class: 'line', text: a.open_url }), facts),
      acts);
  }
  // A QR code that opens the app on a phone, to print on a poster or send to a school.
  let coded = null;
  async function showCode(a) {
    coded = a; $('#qrTitle').textContent = `${a.name} on a phone`; $('#qrLink').textContent = LXQR.link(a.id); $('#qrCopy').textContent = 'Copy link'; $('#qrCode').replaceChildren(); $('#qr').showModal();
    try { $('#qrCode').replaceChildren(await LXQR.svg(LXQR.link(a.id), `QR code that opens ${a.name} on a phone`, '../icon.png')); } catch (e) { toast(e.message, true); }
  }
  $('#qrClose').addEventListener('click', () => $('#qr').close());
  $('#qrSave').addEventListener('click', (e) => busy(e.currentTarget, async () => { try { await LXQR.save(LXQR.link(coded.id), coded.name, '../icon.png'); toast('The picture is saved in your downloads.'); } catch (x) { toast(x.message, true); } }));
  $('#qrCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(LXQR.link(coded.id)); $('#qrCopy').textContent = 'Copied'; } catch { toast('Select the link and copy it.', true); } });
  // Show the new versions once the checks are in, but never while someone is typing in the search.
  function refreshApps(ms) {
    setTimeout(() => { if (!here('apps')) return; if (document.activeElement?.id === 'appSearch') refreshApps(5000); else showApps(); }, ms);
  }
  async function checkNow(a, btn) {
    await busy(btn, async () => {
      btn.textContent = 'Checking…';
      try {
        await rpc('lx_check_now', { p_app: a.id });
        toast(`Asked ${a.name} for its version. The answer shows within a minute.`);
        refreshApps(65000);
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
  // Adding is three small steps: choose a GitHub project (or give a link), look at the card, press one button.
  // Everything the launcher needs beyond the name, the short line and the kind is filled in and kept under More details.
  const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  const ASK = 'Publish assets/version.json with version, built and notes, like TimeMaster\u2019s: {"version":"1.0.0","built":"2026-12-22","notes":[{"version":"1.0.0","items":["What changed, in plain words"]}]}. Update it with every release.';
  const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
  const letters = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // The same app is the same address: the site and the page on it, as several apps can share one site.
  const placeOf = (u) => { try { const x = new URL(u); return x.hostname.toLowerCase() + x.pathname.replace(/index\.html$/, '').replace(/\/+$/, ''); } catch { return ''; } };
  const appAt = (...urls) => { const h = urls.map(placeOf).filter(Boolean); return apps.find((a) => [a.open_url, a.mirror_url].some((u) => u && h.includes(placeOf(u)))); };
  // A link name nobody uses yet, made from the app's name.
  function freeId(name) {
    let base = slug(name); if (base.length < 3) base = `${base || 'my'}-app`;
    let id = base;
    for (let n = 2; apps.some((a) => a.id === id); n++) id = `${base.slice(0, 40 - String(n).length - 1)}-${n}`;
    return id;
  }

  // GitHub, read without signing in: only what anyone can see on github.com.
  async function github(path, asText = false) {
    let r;
    try { r = await fetch(`https://api.github.com/${path}`, { headers: { Accept: asText ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' } }); }
    catch { throw new Error('GITHUB: GitHub could not be reached. Check the connection and try again.'); }
    if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) {
      const min = Math.max(1, Math.ceil((Number(r.headers.get('x-ratelimit-reset')) * 1000 - Date.now()) / 60000)) || 60;
      throw new Error(`GITHUB: GitHub has been asked too many times this hour. Try again in ${min} min, or use a link instead.`);
    }
    if (r.status >= 500) throw new Error('GITHUB: GitHub is having trouble just now. Try again in a moment, or use a link instead.');
    if (!r.ok) return null;
    return asText ? r.text() : r.json();
  }
  let projects = null, projectsAt = 0;
  async function loadProjects() {
    if (projects && Date.now() - projectsAt < 120000) return projects;   // a new project shows within two minutes
    let lists;
    try { lists = await Promise.all(C.githubOwners.map((o) => github(`users/${o}/repos?per_page=100&sort=pushed`))); }
    catch (e) { if (projects) return projects; throw e; }   // the list from a few minutes ago is better than none
    if (lists.every((l) => !l)) throw new Error('GITHUB: GitHub did not give the list just now. Try again in a moment, or use a link instead.');
    projects = lists.flatMap((l) => l || []).filter((p) => !p.fork && !p.archived && p.full_name !== C.repo && !p.name.startsWith('.'))
      .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at));
    projectsAt = Date.now(); return projects;
  }
  // Where a project is online: the address set on it, then where Netlify or Cloudflare says it put it, then an address
  // in its description page that carries the project's own name.
  const hostedAt = (runs) => {
    const netlify = [], pages = [];
    for (const k of runs?.check_runs || []) {
      const by = k.app?.slug, link = String(k.details_url || '');
      if (by === 'netlify') netlify.push(/\/(?:projects|sites)\/([a-z0-9-]+)/.exec(link)?.[1]);
      if (by === 'cloudflare-workers-and-pages') pages.push(/([a-z0-9-]+)\.pages\.dev/.exec(k.output?.summary || '')?.[1]);
    }
    return [...netlify.filter(Boolean).map((s) => `https://${s}.netlify.app`), ...pages.filter(Boolean).map((s) => `https://${s}.pages.dev`)];
  };
  async function addressesOf(p) {
    const out = [];
    if (/^https:\/\//i.test(p.homepage || '')) out.push(p.homepage);
    if (p.has_pages) out.push(`https://${p.owner.login.toLowerCase()}.github.io/${p.name}/`);
    try { out.push(...hostedAt(await github(`repos/${p.full_name}/commits/HEAD/check-runs?per_page=100`))); }
    catch (e) { if (!out.length) throw e; }
    if (!out.length) {
      const last = (await github(`repos/${p.full_name}/pulls?state=all&per_page=1`))?.[0];
      if (last?.head?.sha) out.push(...hostedAt(await github(`repos/${p.full_name}/commits/${last.head.sha}/check-runs?per_page=100`)));
    }
    if (!out.length) {
      const words = await github(`repos/${p.full_name}/readme`, true) || '';
      for (const [u, site] of words.matchAll(/https:\/\/([a-z0-9-]+)\.(?:netlify\.app|pages\.dev|vercel\.app)/g)) if (letters(site) === letters(p.name)) out.push(u);
    }
    return [...new Set(out)];
  }
  // The page's own details: its name, short line, colour, icon and version file.
  async function probe(url) {
    const { data: s } = await sb.auth.getSession();
    if (!s.session) { await signOut('Your sign-in has ended. Sign in again.'); throw new Error('SIGNED_OUT: Your sign-in has ended.'); }
    const r = await fetch(`${C.url}/functions/v1/lx-probe`, { method: 'POST',
      headers: { Authorization: `Bearer ${s.session.access_token}`, apikey: C.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { await signOut('Your sign-in has ended. Sign in again.'); throw new Error('SIGNED_OUT: Your sign-in has ended.'); }
    if (!r.ok) throw new Error(d.error || '');
    return d;
  }
  async function withRelease(d, p) {
    if (d.version || !p) return d;
    const v = /^v?(\d+(?:\.\d+){0,3})$/.exec((await github(`repos/${p.full_name}/releases/latest`).catch(() => null))?.tag_name || '')?.[1];
    return v ? { ...d, version: v, version_source: 'github', version_url: null } : d;
  }

  let addRun = 0;   // each step of adding has a number, so an answer to an earlier step is ignored
  const backBtn = () => el('button', { class: 'btn ghost', type: 'button', onclick: () => go('apps') }, icon('back'), 'Back to the apps');
  const againBtn = () => el('button', { class: 'btn', type: 'button', onclick: () => showChoose() }, 'Choose another project');

  async function showChoose() {
    const mine = ++addRun; dirty = false;
    const current = () => here('edit') && mine === addRun;
    const useLink = el('button', { class: 'linkish', type: 'button', text: 'Use a link instead', onclick: () => showAsk() });
    const page = (...kids) => put(header('Add an app', 'Choose one of your GitHub projects. Its name, icon and version are filled in for you.', backBtn()), ...kids,
      el('p', { class: 'aside' }, 'Private projects are not listed. ', useLink));
    page(el('p', { class: 'empty', text: 'Reading your projects…' }));
    let list;
    try { list = await loadProjects(); }
    catch (e) { if (current()) page(el('div', { class: 'panel' }, el('p', { class: 'err flat', role: 'alert', text: plain(e) }), el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: showChoose }))); return; }
    if (!current()) return;
    const search = el('input', { type: 'search', id: 'projSearch', placeholder: 'Search your projects', 'aria-label': 'Search your projects', autocomplete: 'off', spellcheck: 'false' });
    const box = el('ul', { class: 'projects' });
    const none = el('p', { class: 'empty hide' });
    const paint = () => {
      const q = search.value.trim().toLowerCase();
      const hits = list.filter((p) => !q || `${p.name} ${p.description || ''}`.toLowerCase().includes(q));
      box.replaceChildren(...hits.map((p) => {
        const there = apps.find((a) => a.github_repo && a.github_repo.toLowerCase() === p.full_name.toLowerCase());
        return el('li', {}, el('div', { class: 'pj' }, el('b', { text: p.name }), p.description ? el('span', { text: p.description }) : null, el('small', { text: `Last changed ${ago(p.pushed_at)}` })),
          there && !there.removed_at ? el('span', { class: 'chip on', text: 'Added' })
            : el('button', { class: 'btn sm', type: 'button', text: 'Choose', 'aria-label': `Choose ${p.name}`, onclick: () => take(p) }));
      }));
      none.classList.toggle('hide', !!hits.length);
      none.textContent = list.length ? `No project matches \u201c${search.value.trim()}\u201d.` : 'No public projects were found on GitHub.';
    };
    search.addEventListener('input', paint);
    page(list.length > 5 ? el('div', { class: 'tools' }, el('div', { class: 'searchbox' }, icon('search'), search)) : null, box, none);
    paint();
  }

  // A project was chosen: find where it is online, read it, and show the card.
  async function take(p) {
    const mine = ++addRun;
    const current = () => here('edit') && mine === addRun;
    put(header('Add an app', '', backBtn()), el('p', { class: 'empty', role: 'status', text: `Looking at ${p.name}…` }));
    let found = [], tried = '';
    try { found = await addressesOf(p); } catch (e) { if (current()) showAsk(p, plain(e)); return; }
    for (const [i, u] of found.slice(0, 3).entries()) {
      if (!current()) return;
      try {
        const d = await withRelease(await probe(u), p);
        if (!current()) return;
        // a second address is kept only when it opens the same app
        const next = found.slice(i + 1).find((x) => placeOf(x) !== placeOf(d.open_url));
        const twin = next ? await probe(next).catch(() => null) : null;
        if (!current()) return;
        return showCheck({ ...d, asked: u, name: d.name || p.name, mirror_url: twin && d.name && twin.name === d.name ? next : '', github_repo: p.full_name });
      } catch (e) { tried = tried || `${u} did not open: ${plain(e)}`; }
    }
    if (current()) showAsk(p, tried);
  }

  // The one question when the address is not known.
  function showAsk(p = null, why = '') {
    const mine = ++addRun;
    const current = () => here('edit') && mine === addRun;
    const link = el('input', { type: 'text', id: 'appLink', inputmode: 'url', placeholder: 'newapp.netlify.app', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const err = el('p', { class: 'err', role: 'alert', text: why });
    const hand = el('button', { class: 'linkish hide', type: 'button', text: 'Fill it in myself', onclick: () => showCheck({ name: p?.name || '', open_url: address() || '', github_repo: p?.full_name || '', version_source: 'none' }) });
    const address = () => { const t = link.value.trim(); if (!t) return ''; const u = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`; return /^https:\/\/[^\s/]+\.[^\s/]+/i.test(u) ? u : ''; };
    const next = el('button', { class: 'btn gold', type: 'submit', text: 'Continue' });
    const form = el('form', { novalidate: true }, el('label', { class: 'f', for: 'appLink' }, el('span', { text: p ? `Where does ${p.name} open?` : 'Where does the app open?' })),
      el('div', { class: 'lookup' }, link, next),
      el('p', { class: 'muted small', text: 'Open the app in your browser, copy the address at the top, and paste it here.' }), err, hand);
    form.addEventListener('submit', (e) => {
      e.preventDefault(); err.textContent = '';
      const u = address();
      if (!u) { err.textContent = 'Paste the app\u2019s address, like newapp.netlify.app.'; link.focus(); return; }
      busy(next, async () => {
        next.textContent = 'Looking…';
        try {
          const d = await withRelease(await probe(u), p);
          if (current()) showCheck({ ...d, asked: u, name: d.name || p?.name || '', github_repo: p?.full_name || d.github_repo || '' });
        } catch (x) { if (current()) { err.textContent = plain(x); hand.classList.remove('hide'); } }
      });
    });
    put(header('Add an app', '', backBtn()), el('section', { class: 'panel narrow' }, form), el('p', {}, againBtn()));
    link.focus();
  }

  // The card, as the launcher will show it, and the one button. Or, when the app is there already, that.
  function showCheck(d) {
    ++addRun;
    // "LoveToRead: free classic books for…" is too long for a card, so it goes by its name alone
    if (d.name?.length > 30 && /^.{2,30}?: /.test(d.name)) d = { ...d, name: d.name.split(': ')[0] };
    const there = appAt(d.open_url, d.mirror_url, d.asked);
    if (there) {
      put(header('Add an app', '', backBtn()),
        el('section', { class: 'panel narrow' }, el('div', { class: 'preview flat' }, iconOf(there), el('div', { class: 'meta' }, el('b', { text: there.name }), el('span', { text: there.open_url }))),
          el('p', { class: 'after', text: there.removed_at ? `${there.name} was removed from LetxCode Apps before. You can bring it back.` : `${there.name} is already in LetxCode Apps, so there is nothing to add.` }),
          el('div', { class: 'row' }, there.removed_at ? el('button', { class: 'btn gold', type: 'button', text: `Bring ${there.name} back`, onclick: () => { go('apps'); bringBack(there); } })
            : el('button', { class: 'btn', type: 'button', text: `Edit ${there.name}`, onclick: () => go('edit', there) }), againBtn())));
      return;
    }
    put(header('Add an app', 'This is how it will look in the launcher.', backBtn()), detailsForm(null, d), el('p', {}, againBtn()));
    $('#appName').focus({ preventScroll: true });
  }

  function showEdit(a) {
    dirty = false;
    if (!a) return showChoose();
    ++addRun;
    put(header(`Edit ${a.name}`, 'Changes show in every launcher the next time it opens.', backBtn()), detailsForm(a, a));
    $('#appName').focus({ preventScroll: true });
  }

  function detailsForm(a, d) {
    const editing = !!a;
    const f = {};
    const field = (key, label, input, help) => { f[key] = input; input.setAttribute('data-k', key); return el('label', { class: 'f' }, el('span', { text: label }), input, help ? el('small', { text: help }) : null); };
    const text = (key, attrs = {}) => el('input', { type: 'text', value: d[key] || '', ...attrs });
    const pick = (value, ...o) => { const s = el('select', {}, ...o.map(([v, t]) => el('option', { value: v, text: t }))); s.value = value; return s; };
    const colour = el('input', { type: 'color', 'data-k': 'colour', value: colourOf(d).toLowerCase() }); f.colour = colour;
    const err = el('p', { class: 'err', role: 'alert' });
    const save = el('button', { class: 'btn gold', type: 'submit' });
    const card = el('div', { class: 'preview' });
    const more = el('details', { class: 'more' }, el('summary', { text: 'More details' }),
      el('div', { class: 'cols' },
        field('open_url', 'Address', el('input', { type: 'url', placeholder: 'https://', value: d.open_url || '' })),
        field('mirror_url', 'Second address (optional)', el('input', { type: 'url', placeholder: 'https://', value: d.mirror_url || '' }), 'Used if the first one is down.')),
      field('description', 'About the app (optional)', el('textarea', { maxlength: 600 })),
      el('div', { class: 'cols' },
        field('icon_url', 'Icon address (optional)', el('input', { type: 'url', placeholder: 'https://', value: d.icon_url || '' }), 'A square picture, 192 pixels or more.'),
        el('label', { class: 'f' }, el('span', { text: 'Colour' }), colour, el('small', { text: 'Behind its first letter when it has no icon.' })),
        field('version_source', 'Updates', pick(d.version_source || 'none', ['file', 'From its version file'], ['github', 'From its GitHub releases'], ['none', 'Not followed'])),
        field('version_url', 'Address of its version file', el('input', { type: 'url', placeholder: 'https://', value: d.version_url || '' })),
        field('github_repo', 'GitHub project (optional)', text('github_repo', { placeholder: 'owner/name', autocapitalize: 'off', spellcheck: 'false' })),
        editing ? field('id', 'Link name', text('id', { disabled: true }), 'It cannot change: launchers know the app by it.') : null),
      editing ? null : el('label', { class: 'check' }, (f.listed = el('input', { type: 'checkbox', checked: true })), el('span', { text: 'Show it in the launcher now' })));
    f.description.value = d.description || '';
    const updates = editing || d.version ? null : el('div', { class: 'note' }, el('p', { text: 'It opens fine from the launcher. It just won\u2019t show its updates there yet.' }),
      el('details', {}, el('summary', { text: 'How to show its updates' }),
        el('div', { class: 'ask' }, el('p', { text: 'Send this to the Claude that built it:' }), el('p', { class: 'req', text: ASK }),
          el('button', { class: 'btn sm', type: 'button', text: 'Copy the request', 'data-keep': '1', onclick: async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(ASK); b.textContent = 'Copied'; } catch { toast('Select the text and copy it.', true); } } }))));
    const noIcon = editing || d.icon_url ? null : el('p', { class: 'note', id: 'noIcon', text: 'No icon was found on its site, so its card shows a letter. You can give one under More details.' });
    const form = el('form', { class: 'panel', novalidate: true }, card, noIcon,
      field('name', 'Name', text('name', { id: 'appName', maxlength: 40 })),
      field('tagline', 'Short line', text('tagline', { maxlength: 90 }), 'Shown under the name.'),
      field('category', 'Kind of app', pick(d.category || 'school', ['school', 'School'], ['business', 'Business'], ['tools', 'Tools'])),
      updates, more, err,
      el('div', { class: 'row end' }, editing ? el('button', { class: 'btn ghost', type: 'button', text: 'Cancel', onclick: () => go('apps') }) : null, save));

    const paint = () => {
      const now = { name: f.name.value.trim(), colour: colour.value, icon_url: f.icon_url.value.trim() };
      card.replaceChildren(iconOf(now), el('div', { class: 'meta' }, el('b', { text: now.name || 'Name' }), el('span', { text: f.tagline.value.trim() || 'Its short line' }),
        el('small', { text: [d.version ? `Version ${d.version}` : null, hostOf(f.open_url.value)].filter(Boolean).join(', ') })));
      noIcon?.classList.toggle('hide', !!now.icon_url);
      save.textContent = editing ? 'Save changes' : `Add ${now.name || 'the app'}`;
      f.version_url.closest('label').classList.toggle('hide', f.version_source.value !== 'file');
    };
    form.addEventListener('input', paint); paint();

    form.addEventListener('submit', (e) => {
      e.preventDefault(); err.textContent = '';
      const v = (k) => f[k].value.trim();
      const p = { id: editing ? a.id : freeId(v('name') || 'app'), name: v('name'), tagline: v('tagline'), description: v('description'), category: v('category'), colour: colour.value,
        open_url: v('open_url'), mirror_url: v('mirror_url'), icon_url: v('icon_url'), version_source: v('version_source'),
        version_url: v('version_source') === 'file' ? v('version_url') : '', github_repo: v('github_repo') };
      if (!editing) { p.listed = f.listed.checked; p.mode = 'add'; }
      const wrong = (k, msg) => { err.textContent = msg; if (more.contains(f[k])) more.open = true; f[k].focus(); };
      if (!p.name) return wrong('name', 'Give the app a name.');
      if (!/^https:\/\//.test(p.open_url)) return wrong('open_url', 'The app\u2019s address must start with https://.');
      if (p.version_source === 'file' && !p.version_url) return wrong('version_url', 'Give the version file\u2019s address, or set Updates to Not followed.');
      if ((p.github_repo || p.version_source === 'github') && !/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(p.github_repo)) return wrong('github_repo', 'Write the GitHub project as owner/name.');
      const mine = addRun, still = () => view === 'edit' && mine === addRun;
      busy(save, async () => {
        const was = save.textContent; save.textContent = 'Saving…';
        let moved = '';
        try {
          // A private project, or one with no releases, answers "not found" to everyone: the app's own site is asked instead.
          if (p.version_source === 'github') {
            const rel = await github(`repos/${p.github_repo}/releases/latest`).catch(() => 'unknown');
            if (!rel) {
              const d = await probe(p.open_url).catch(() => 'unknown');
              if (d !== 'unknown' && d.version_source !== 'file') { save.textContent = was; if (!still()) toast(`${p.name} was not saved: its updates follow a GitHub project with no public releases.`, true); else wrong('version_source', `GitHub shows no public releases for ${p.github_repo} (it may be private), and its site has no version file. Set Updates to Not followed.`); return; }
              if (d !== 'unknown') { p.version_source = 'file'; p.version_url = d.version_url; moved = ' Its updates now come from its own site, as GitHub shows no public releases for it.'; }
            }
          }
          try { await rpc('lx_save_app', { p }); }
          catch (x) {   // another tab took the name since this list was read: use the next free one, unless it is this same app
            if (editing || !/^TAKEN/.test(x.message)) throw x;
            apps = await rpc('lx_admin_apps');
            const same = appAt(p.open_url);
            if (same) throw new Error(`TAKEN: ${same.name} is already in LetxCode Apps at this address.`);
            p.id = freeId(p.name); await rpc('lx_save_app', { p });
          }
          if (p.version_source !== 'none') { try { await rpc('lx_check_now', { p_app: p.id }); } catch { /* the hourly check will do it */ } }
          toast((editing ? `${p.name} is saved.` : `${p.name} is added${p.listed ? ' and shown in the launcher' : ''}.`) + moved);
          if (still()) go('apps'); else if (here('apps')) showApps();
        } catch (x) { if (!still()) toast(`${p.name} was not saved. ${plain(x)}`, true); err.textContent = plain(x); save.textContent = was; }
      });
    });
    return form;
  }

  // ── Reviews ──────────────────────────────────────────────────────────────────────────────────────
  let revTab = 'pending', revPage = 0;
  let revApp = '', revStars = '', revQuery = '';
  const clearReviews = () => { revApp = revStars = revQuery = ''; revPage = 0; };
  // A search box that waits for a pause in typing before asking the database.
  // What was typed is kept at once, so it is never lost by changing tab.
  function searchBox(id, label, placeholder, value, keep, ask) {
    const input = el('input', { type: 'search', id, placeholder, 'aria-label': label, autocomplete: 'off', spellcheck: 'false', value });
    let t; input.addEventListener('input', () => { keep(input.value); clearTimeout(t); t = setTimeout(() => { if (input.isConnected) ask(); }, 300); });
    return el('div', { class: 'searchbox' }, icon('search'), input);
  }
  async function showReviews(tab) {
    if (tab) { revTab = tab; revPage = 0; }
    let appList = apps;
    if (!appList.length) { try { appList = apps = await rpc('lx_admin_apps'); } catch { appList = []; } if (!here('reviews')) return; }
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Which reviews' },
      ...[['pending', 'Waiting'], ['published', 'Published'], ['stars', 'Stars only'], ['hidden', 'Hidden']].map(([k, t]) =>
        el('button', { type: 'button', 'aria-pressed': String(k === revTab), text: t, onclick: () => showReviews(k) })));
    const appSel = el('select', { id: 'revApp', 'aria-label': 'Which app' }, el('option', { value: '', text: 'All apps' }),
      ...appList.map((a) => el('option', { value: a.id, text: a.name })));
    appSel.value = revApp;
    const starSel = el('select', { id: 'revStars', 'aria-label': 'How many stars' }, el('option', { value: '', text: 'Any stars' }),
      ...[5, 4, 3, 2, 1].map((n) => el('option', { value: String(n), text: `${n} star${n === 1 ? '' : 's'}` })));
    starSel.value = revStars;
    const box = el('div', { 'aria-live': 'polite' });
    let asked = 0; // only the newest answer is shown: a slower, earlier search must not replace it
    const load = async () => {
      const mine = ++asked;
      box.replaceChildren(el('p', { class: 'empty', text: 'Loading…' }));
      let rows;
      try {
        rows = await rpc('lx_reviews_admin', { p_status: revTab, p_page: revPage, p_app: revApp || null, p_stars: revStars ? Number(revStars) : null, p_query: revQuery.trim() || null });
      } catch (e) { if (mine === asked) box.replaceChildren(el('p', { class: 'err', role: 'alert', text: plain(e) }), el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: load })); return; }
      if (mine !== asked) return;
      const narrowed = !!(revApp || revStars || revQuery.trim());
      const list = el('div');
      if (revTab === 'stars') {
        for (const r of rows) {
          const n = Number(r.n) || 1;
          list.append(el('article', { class: 'rev' },
            el('div', { class: 'top2' }, el('span', { class: 'who2', text: n > 1 ? `${n} ratings from one connection` : 'One rating' }),
              el('span', { class: 'stars', 'aria-label': `${r.stars} of 5 stars`, text: starText(r.stars) }), n > 1 ? el('span', { text: `${r.stars} on average` }) : null, el('span', { text: r.app }), el('span', { text: when(r.at) })),
            el('div', { class: 'row', style: { 'margin-top': '10px' } }, el('button', { class: 'btn sm', type: 'button', text: n > 1 ? `Stop counting all ${n}` : 'Stop counting it', onclick: () => stopCounting(r, n) }))));
        }
      } else for (const r of rows) {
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
      const clear = el('button', { class: 'linkish', type: 'button', text: 'Clear the search', onclick: () => { clearReviews(); showReviews(); } });
      const more = el('div', { class: 'row' },
        revPage > 0 ? el('button', { class: 'btn sm', type: 'button', text: 'Newer', onclick: () => { revPage--; load(); } }) : null,
        rows.length === 20 ? el('button', { class: 'btn sm', type: 'button', text: 'Older', onclick: () => { revPage++; load(); } }) : null);
      box.replaceChildren(...[
        rows.length ? list : narrowed ? el('p', { class: 'empty' }, 'No reviews match. ', clear)
          : el('p', { class: 'empty', text: { pending: 'No reviews are waiting.', published: 'No published reviews yet.', stars: 'No ratings without words yet.', hidden: 'No hidden reviews.' }[revTab] }),
        more]);
    };
    appSel.addEventListener('change', () => { revApp = appSel.value; revPage = 0; load(); });
    starSel.addEventListener('change', () => { revStars = starSel.value; revPage = 0; load(); });
    put(
      header('Reviews', 'Stars count at once. Review text is shown in the launcher only after you publish it.'),
      seg,
      el('div', { class: 'tools' }, searchBox('revSearch', 'Search the reviews', 'Search the words or the name', revQuery, (v) => { revQuery = v; revPage = 0; }, () => load()), appSel, starSel),
      box);
    await load();
  }
  // Many ratings from one connection can be a class sharing the school's internet, or one person: the owner decides.
  async function stopCounting(r, n) {
    const what = n > 1 ? `${n} ratings` : 'This rating';
    const ok = await confirmBox({ title: n > 1 ? `Stop counting ${n} ratings?` : 'Stop counting this rating?', yes: n > 1 ? `Stop counting ${n} ratings` : 'Stop counting it',
      text: `On ${r.app}. ${what} from one connection leave${n > 1 ? '' : 's'} its score.`, more: 'A class sharing the school\u2019s internet looks like one connection too. You can count them again from Hidden, with Publish.' });
    if (!ok) return;
    try { await rpc('lx_moderate', { p_ids: r.ids, p_action: 'hide' }); toast(n > 1 ? 'They no longer count.' : 'It no longer counts.'); showReviews(); } catch (e) { toast(plain(e), true); }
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
  // Everything in one file, saved where the browser saves downloads. Apostrophes are written as \u0027, so nothing
  // anyone typed in a review can end the quoted text when the file is put back with lx_restore('…').
  async function saveCopy(btn) {
    await busy(btn, async () => {
      btn.textContent = 'Saving…';
      try {
        const made = await rpc('lx_copy_now');
        const data = await rpc('lx_copy_data', { p_id: made.id });
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1).replace(/'/g, '\\u0027')], { type: 'application/json' }));
        const a = el('a', { href: url, download: `LetxCode copy ${new Date().toISOString().slice(0, 10)}.json` });
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
        toast('The copy is saved in your downloads.');
        if (here('system')) showSystem();
      } catch (e) { toast(plain(e), true); }
    });
  }
  async function showSystem() {
    loading();
    let s;
    try { s = await rpc('lx_system'); } catch (e) { return here('system') ? failed(e, showSystem) : undefined; }
    if (!here('system')) return;
    const row = (state, title, text, extra) => el('li', {}, el('i', { class: `dot ${state}` }), el('b', { text: title }), el('span', { text }), extra);
    const hours = (iso) => iso ? (Date.now() - new Date(iso)) / 3600000 : Infinity;
    const jobs = s.jobs || [];
    const job = (n) => jobs.find((j) => j.name === n);
    const lxc = job('lx-check'), col = job('lx-collect');
    const copyLate = hours(s.last_copy_at) > 8 * 24, savedLate = hours(s.last_saved_at) > 45 * 24;
    const items = [
      row('ok', 'Database', `Answering, version ${s.version}.`),
      row(s.tables_without_rls === 0 && s.api_grants === 0 ? 'ok' : 'bad', 'Security',
        s.tables_without_rls === 0 && s.api_grants === 0 ? `All ${s.tables} tables are locked, and the public has no rights on any of them.`
          : `${s.tables_without_rls} table${s.tables_without_rls == 1 ? '' : 's'} not locked and ${s.api_grants} public right${s.api_grants == 1 ? '' : 's'}. Ask Claude to look at this now.`),
      row(s.checks_set_up ? (hours(lxc?.last_run) < 2 ? 'ok' : 'warn') : 'bad', 'Version checks',
        s.checks_set_up ? `Every hour; last ran ${ago(lxc?.last_run)}${lxc?.last_status && lxc.last_status !== 'succeeded' ? ` (${lxc.last_status})` : ''}. Answers are read every minute${col?.last_run ? `, last ${ago(col.last_run)}` : ''}.`
          : 'Not set up on this database.'),
      row(s.failing ? 'warn' : 'ok', 'Apps answering', s.failing ? `${s.failing} app${s.failing == 1 ? '' : 's'} did not answer ${s.failing == 1 ? 'its' : 'their'} last check. See Apps.` : `Every app answered its last check (${ago(s.last_check_at)}).`),
      row(!s.last_visit_at || hours(s.last_visit_at) > 72 ? 'warn' : 'ok', 'Kept awake',
        !s.last_visit_at ? 'The first visit has not come yet. It comes by itself within two days.'
          : `Visited ${ago(s.last_visit_at)}${hours(s.last_visit_at) > 72 ? ', so it is overdue: ask Claude to look at it' : ', and again every other day by itself'}. Supabase pauses a free project after about a week without visits.`),
      row(copyLate || savedLate ? 'warn' : 'ok', 'Weekly copy',
        (s.last_copy_at ? `Made by itself every Sunday; last ${ago(s.last_copy_at)}${copyLate ? ', so it is overdue: ask Claude to look at it' : ''}.` : 'No copy has been made yet.')
          + (s.last_saved_at ? ` You saved one to a computer ${ago(s.last_saved_at)}.${savedLate ? ' It is time for a fresh one.' : ''}` : ' Save one to this computer too, in case the whole database is ever lost.'),
        el('button', { class: 'btn sm', type: 'button', text: 'Save a copy to this computer', onclick: (e) => saveCopy(e.currentTarget) })),
      row('ok', 'Owners', `${s.owners} sign-in${s.owners == 1 ? '' : 's'} can use the Engine Room.`),
    ];
    put(header('System check', `Checked ${when(s.checked_at)}.`, el('button', { class: 'btn', type: 'button', text: 'Check again', onclick: showSystem })),
      el('ul', { class: 'checks' }, ...items));
  }

  // ── Storage ──
  // 2.2.0: how full LetxCode's database, files, Google Drive and Google Sheets are, against the Supabase plan, and the last
  // night's numbers of every other app. Read only when this page is opened; the launcher and the apps never wait for it.
  const size = (b) => { const t = (n, d) => String(+n.toFixed(d)); return b >= 2 ** 40 ? `${t(b / 2 ** 40, 1)} TB` : b >= 2 ** 30 ? `${t(b / 2 ** 30, b < 10 * 2 ** 30 ? 1 : 0)} GB` : b >= 2 ** 20 ? `${t(b / 2 ** 20, b < 10 * 2 ** 20 ? 1 : 0)} MB` : `${Math.max(b ? 1 : 0, Math.round(b / 1024))} KB`; };
  const cells = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)} million` : Math.round(n).toLocaleString('en-GB'));
  const SAY = { space: { warn: 'Remove what is no longer needed, or move to a bigger plan.', full: 'Move to a bigger plan soon: when no room is left, nothing more can be saved.' },
    files: { warn: 'Old files can go, or the plan can grow.', full: 'New files may be refused soon. Move to a bigger plan.' },
    drive: { warn: 'Empty the bin in Drive, or move to a bigger Google plan.', full: 'Backups can’t be saved and mail stops when Drive is full. Make room, or move to a bigger Google plan.' },
    sheet: { warn: 'Move old rows out of this Sheet.', full: 'Google will soon refuse new rows in this Sheet. Move old rows out of it.' } };
  function roomRow(name, m, kind, about = '', unit = size, tail = '') {
    const bar = m.limit ? el('div', { class: `bar ${m.state}`, role: 'img', 'aria-label': `${m.pct}% used` }, el('i', { style: { width: `${Math.min(100, Math.max(.6, m.pct))}%` } })) : null;
    return el('li', {}, el('div', { class: 'rm-t' }, el('b', { text: name }), el('span', { text: m.limit ? `${unit(m.used)} of ${unit(m.limit)}${tail}` : `${unit(m.used)}, with no limit` })), bar,
      el('p', {}, m.limit ? `${m.pct}% used. ` : '', m.state !== 'ok' ? el('b', { class: m.state, text: m.state === 'full' ? 'Full. ' : 'Nearly full. ' }) : null, m.state !== 'ok' ? `${SAY[kind][m.state]} ` : '', about));
  }
  let room = null;
  async function showStorage() {
    loading();
    try { room = await rpc('lx_room_get'); } catch (e) {
      if (!here('storage')) return undefined;
      return failed(/lx_room_get/.test(String(e.message)) ? new Error('NOT_YET: Storage shows once the database update 1.3.0 has been run in Supabase.') : e, showStorage);
    }
    if (here('storage')) drawStorage();
  }
  function drawStorage() {
    const R = room, own = [roomRow('Database', R.space, 'space', 'The launcher, the LetxCode site, joining and the app checks.'), roomRow('Files', R.files, 'files', R.files.files ? `${R.files.files} file${R.files.files == 1 ? '' : 's'} in the store.` : 'LetxCode keeps no files here.')];
    for (const a of R.google || []) {
      own.push(roomRow(`Google Drive, ${a.account}`, a.drive, 'drive', `${a.drive.ours ? `${size(a.drive.ours)} of it is LetxCode’s Sheets and files. ` : ''}Gmail and Photos fill the same room.${a.old ? ' This reading is more than three days old.' : ''}`));
      const s = (a.sheets || [])[0]; if (s) own.push(roomRow(`${a.sheets.length > 1 ? 'Fullest Google Sheet' : 'Google Sheet'}: ${s.name}`, s, 'sheet', 'Google lets one Sheet hold 10 million cells.', cells, ' cells'));
    }
    const plan = R.picked === 'auto' ? (R.plan === 'free' ? 'Limits follow Supabase’s Free plan. If you have moved to a bigger one, choose it here.' : `Limits follow Supabase’s ${R.plan_name} plan, seen from the size of its computer.`) : R.picked === 'own' ? 'Limits are your own numbers.' : `Limits follow Supabase’s ${R.plan_name} plan.`;
    const others = R.apps || [], waiting = 'shows here after the first night the Storage reader has run in your Google account.';
    put(header('Storage', 'How much room is left, and what is filling it. No app waits for this page: it reads only when you open it.', el('button', { class: 'btn', type: 'button', text: 'Read again', onclick: showStorage }), el('button', { class: 'btn gold', type: 'button', text: 'Change the plan', onclick: askPlan })),
      el('section', {}, el('h2', { text: 'LetxCode' }), el('p', { class: 'muted', text: `${plan} You are warned at ${R.warn}%.${R.plan === 'free' ? ' On Free, every database in the same Supabase account shares this room.' : ''}` }), el('ul', { class: 'rooms' }, ...own), (R.google || []).length ? null : el('p', { class: 'muted', text: `Google Drive and Google Sheets: what they use ${waiting}` })),
      el('section', {}, el('h2', { text: 'Every other app' }), others.length ? el('p', { class: 'muted', text: 'Read once a night. Change an app’s plan in that app’s own Storage page.' }) : el('p', { class: 'muted', text: `How full each app is ${waiting}` }),
        ...others.map((a) => el('div', {}, el('h3', { text: a.app }), a.space ? el('ul', { class: 'rooms' }, roomRow('Database', a.space, 'space', a.plan ? `${a.plan} plan. ` : ''), roomRow('Files', a.files, 'files')) : null, el('p', { class: 'muted', text: a.ok ? `Read ${ago(a.at)}.` : a.space ? `It did not answer last night. These numbers are from ${ago(a.at)}.` : 'It has not answered yet.' })))));
  }
  function askPlan() {
    const R = room, now = (R.plans.find((p) => p.code === R.seen) || {}).name || 'Free', d = $('#plan'), err = $('#plErr'); err.classList.add('hide');
    const pick = (k, t, x) => el('label', {}, el('input', { type: 'radio', name: 'plan', value: k, checked: k === R.picked }), el('span', {}, el('b', { text: t }), el('small', { text: x })));
    const num = (id, t, v) => el('label', { class: 'num' }, el('span', { text: t }), el('input', { id, type: 'text', inputmode: 'numeric', value: String(v) }));
    const mine = el('div', { class: 'nums', hidden: R.picked !== 'own' }, num('plS', 'Database, in MB', R.space.limit_mb), num('plF', 'Files, in MB', R.files.limit_mb));
    const set = el('div', { class: 'picks', role: 'radiogroup', 'aria-label': 'Plan', onchange: () => { mine.hidden = $('input:checked', set).value !== 'own'; } },
      pick('auto', 'Let the Engine Room tell', `${now} now. It moves up by itself when the database’s computer grows. Choose the plan yourself if it doesn’t.`), ...R.plans.map((p) => pick(p.code, p.name, `${size(p.space_mb * 2 ** 20)} database, ${size(p.files_mb * 2 ** 20)} files`)), pick('own', 'My own numbers', 'For add-ons, or a limit you set in Supabase.'));
    $('#plBody').replaceChildren(set, mine, el('div', { class: 'nums' }, num('plW', 'Warn at, percent', R.warn), num('plX', 'Call it full at, percent', R.stop)));
    $('#plNo').onclick = () => d.close();
    $('#plYes').onclick = (e) => busy(e.currentTarget, async () => {
      try {
        const n = (id) => { const v = $(id).value.trim(); if (!/^\d+$/.test(v)) throw new Error('BAD_ROOM: Use whole numbers.'); return Number(v); };
        const p = { plan: $('input:checked', set).value, warn: n('#plW'), stop: n('#plX') }; if (p.plan === 'own') Object.assign(p, { space_mb: n('#plS'), files_mb: n('#plF') });
        room = { ...await rpc('lx_room_set', { p }) }; d.close(); if (here('storage')) drawStorage(); toast('Saved.');
      } catch (x) { err.textContent = plain(x); err.classList.remove('hide'); }
    });
    d.showModal();
  }

  // ── Maintenance: a check of every app and website from outside, with the report by email ─────────
  const CARE_STATE = { fine: 'Fine', care: 'Look at this', wrong: 'Wrong', skip: 'Not checked' };
  const CARE_NAME = { opens: 'Opens', https: 'Safe address', words: 'Right page', version: 'Version', twin: 'Hosts agree', headers: 'Protection', scripts: 'Scripts', keys: 'Secret keys', files: 'Files', links: 'Links', install: 'Can be installed', weight: 'Size', health: 'Answers', signup: 'Sign-up', closed: 'Private data' };
  const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  let care = null, careTicks = null, careShown = null, careTimer = 0;
  const careMark = (s) => el('b', { class: `mk ${s}`, text: CARE_STATE[s] || s });
  const careSays = (r) => r.state === 'failed' ? 'It did not finish' : r.wrong ? `${r.wrong} ${r.wrong === 1 ? 'thing is' : 'things are'} wrong` : r.care ? `Nothing is wrong. ${r.care} ${r.care === 1 ? 'thing' : 'things'} to look at` : 'Everything checked is fine';
  const hourOf = (h) => `${h % 12 || 12}:00 ${h < 12 ? 'in the morning' : h < 17 ? 'in the afternoon' : 'in the evening'}`;
  async function showCare() {
    loading(); clearTimeout(careTimer);
    try { care = await rpc('lx_care'); } catch (e) {
      if (!here('care')) return undefined;
      return failed(/lx_care/.test(String(e.message)) ? new Error('NOT_YET: Maintenance shows once the database update 1.4.0 has been run in Supabase.') : e, showCare);
    }
    if (!careTicks) careTicks = new Set(care.sites.filter((s) => s.checked).map((s) => s.id));
    const last = care.runs.find((r) => r.state === 'done');
    if (last && careShown?.id !== last.id) { try { careShown = await rpc('lx_care_run', { p_id: last.id }); } catch { careShown = null; } }
    if (here('care')) drawCare();
    return undefined;
  }
  // while one runs, ask every five seconds; nothing else on the page moves or loses its place
  async function careWait() {
    clearTimeout(careTimer); if (!here('care')) return;
    let now; try { now = await rpc('lx_care'); } catch { careTimer = setTimeout(careWait, 8000); return; }
    if (!here('care')) return; const was = care.runs[0]; care = now; const r = now.runs[0];
    if (r && (r.state === 'waiting' || r.state === 'running')) { if (was?.state !== r.state) drawCareTop(); careTimer = setTimeout(careWait, 5000); return; }
    await showCare(); toast(r?.state === 'done' ? `${careSays(r)}. ${r.mailed ? 'The report is in your email.' : r.problem}` : (r?.problem || 'It did not finish.'), r?.state !== 'done');
  }
  const careTop = el('div', { 'aria-live': 'polite' });
  function drawCareTop() {
    const r = care.runs[0], on = r && (r.state === 'waiting' || r.state === 'running'), n = careTicks.size;
    careTop.replaceChildren(on
      ? el('p', { class: 'note' }, el('span', { class: 'spin', 'aria-hidden': 'true' }), el('span', {}, el('b', { text: r.state === 'waiting' ? 'Starting. ' : `Looking at ${r.n} address${r.n === 1 ? '' : 'es'}. ` }), 'It takes up to four minutes. You can leave this page: the report comes by email.'))
      : el('div', { class: 'row' }, el('button', { class: 'btn gold', type: 'button', disabled: !n, text: n === care.sites.length ? `Check all ${n} addresses` : n ? `Check ${n} address${n === 1 ? '' : 'es'}` : 'Tick what to check first', onclick: (e) => busy(e.currentTarget, async () => {
          try { const ids = [...careTicks]; await rpc('lx_care_start', { p_ids: ids }); rpc('lx_care_plan', { p: { checked: ids } }).catch(() => {}); care = await rpc('lx_care'); drawCareTop(); careWait(); } catch (x) { toast(plain(x), true); } }) }),
        !care.ready ? el('span', { class: 'muted', text: 'The mail script is not connected yet, so no report can be made.' }) : null, r?.state === 'failed' ? el('span', { class: 'err', text: `The last check did not finish. ${r.problem}` }) : null));
  }
  function careReport() {
    const r = careShown?.result; if (!r) return el('section', {}, el('h2', { text: 'The last report' }), el('p', { class: 'empty', text: 'No check has been made yet.' }));
    const bad = r.sites.flatMap((s) => s.checks.filter((c) => c[1] === 'wrong' || c[1] === 'care').map((c) => [c[1], s, c])).sort((a, b) => (a[0] === 'wrong' ? 0 : 1) - (b[0] === 'wrong' ? 0 : 1));
    return el('section', {}, el('h2', { text: `${careSays({ ...r, state: 'done' })}` }), el('p', { class: 'muted', text: `${when(careShown.at)}. ${r.sites.length} address${r.sites.length === 1 ? '' : 'es'}: ${r.fine} checks fine, ${r.care} to look at, ${r.wrong} wrong.${r.compared && r.fixed.length ? ` Put right since the check before: ${r.fixed.slice(0, 4).join('; ')}.` : ''}` }),
      bad.length ? el('ul', { class: 'finds' }, ...bad.map(([st, s, c]) => el('li', {}, careMark(st), el('div', {}, el('b', { text: `${s.app}, ${s.name}` }), el('small', { text: s.host }), el('p', {}, `${CARE_NAME[c[0]] || c[0]}: ${c[2]}`))))) : null,
      el('details', { class: 'every' }, el('summary', { text: `Every address and every check` }), ...r.sites.map((s) => el('details', {}, el('summary', {}, el('span', { class: 'grow' }, el('b', { text: `${s.app}, ${s.name}` }), el('small', { text: `${s.host}${s.version ? `, version ${s.version}` : ''}${s.ms == null ? '' : `, ${(s.ms / 1000).toFixed(1)} seconds`}` })), careMark(s.state)), el('ul', { class: 'finds' }, ...s.checks.map((c) => el('li', {}, careMark(c[1]), el('p', {}, el('b', { text: `${CARE_NAME[c[0]] || c[0]}. ` }), c[2]))))))));
  }
  function careList() {
    const box = el('div', { class: 'care-list' }), groups = [...new Set(care.sites.map((s) => s.app))], lastOf = new Map((careShown?.result?.sites || []).map((s) => [s.id, s.state]));
    const draw = () => box.replaceChildren(...groups.map((g) => { const L = care.sites.filter((s) => s.app === g), on = L.filter((s) => careTicks.has(s.id)).length, all = el('input', { type: 'checkbox', checked: on === L.length, 'aria-label': `Everything of ${g}`, onchange: (e) => { L.forEach((s) => e.target.checked ? careTicks.add(s.id) : careTicks.delete(s.id)); keepOpen(draw); drawCareTop(); } }); all.indeterminate = on > 0 && on < L.length;
      return el('div', { class: 'grp' }, el('label', { class: 'all' }, all), el('details', { 'data-g': g }, el('summary', {}, el('b', { class: 'grow', text: g }), el('span', { class: 'muted', text: on === L.length ? `All ${L.length}` : `${on} of ${L.length}` })), el('ul', {}, ...L.map((s) => el('li', {}, el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: careTicks.has(s.id), onchange: (e) => { e.target.checked ? careTicks.add(s.id) : careTicks.delete(s.id); keepOpen(draw, e.target.dataset.s); drawCareTop(); }, 'data-s': String(s.id) }), el('span', {}, s.name, el('small', { text: s.url.replace('https://', '') }))), lastOf.has(s.id) ? careMark(lastOf.get(s.id)) : null, s.host === 'Supabase' ? null : el('button', { class: 'btn ghost sm', type: 'button', text: 'Edit', 'aria-label': `Edit ${s.app}, ${s.name}, ${s.host}`, onclick: () => askSite(s) })))))); }));
    const keepOpen = (f, id) => { const o = [...box.querySelectorAll('details[open]')].map((d) => d.dataset.g), app = document.activeElement?.getAttribute('aria-label'); f(); box.querySelectorAll('details').forEach((d) => { d.open = o.includes(d.dataset.g); }); (id ? box.querySelector(`[data-s="${id}"]`) : app && [...box.querySelectorAll('.all input')].find((i) => i.getAttribute('aria-label') === app))?.focus(); };
    draw(); const every = (v) => { careTicks = new Set(v ? care.sites.map((s) => s.id) : []); keepOpen(draw); drawCareTop(); };
    return el('section', {}, el('h2', { text: 'What to check' }), el('p', { class: 'muted', text: 'Tick whole apps, or open one and choose addresses. Your ticks are kept for next time.' }), el('div', { class: 'row' }, el('button', { class: 'btn sm', type: 'button', text: 'Tick everything', onclick: () => every(true) }), el('button', { class: 'btn sm', type: 'button', text: 'Untick everything', onclick: () => every(false) }), el('button', { class: 'btn sm', type: 'button', text: 'Add an address', onclick: () => askSite({}) })), box);
  }
  function carePlan() {
    const k = care.set, ev = el('select', { id: 'cEvery' }, ...[['off', 'Only when I press the button'], ['day', 'Every day'], ['week', 'Once a week'], ['month', 'On the first of each month']].map(([v, t]) => el('option', { value: v, text: t }))), wd = el('select', { id: 'cDay' }, ...WEEK.map((t, i) => el('option', { value: String(i), text: t }))), hr = el('select', { id: 'cHour' }, ...Array.from({ length: 24 }, (_, i) => el('option', { value: String(i), text: hourOf(i) }))), qu = el('input', { type: 'checkbox', id: 'cQuiet', checked: k.quiet }); ev.value = k.every; wd.value = String(k.weekday); hr.value = String(k.hour);
    const f = (t, x) => el('label', { class: 'f' }, el('span', { text: t }), x), day = f('Day', wd), hour = f('Time, in Ghana', hr), quiet = el('label', { class: 'check' }, qu, el('span', { text: 'Email me only when something is wrong or needs a look' })), show = () => { day.hidden = ev.value !== 'week'; hour.hidden = quiet.hidden = ev.value === 'off'; }; ev.addEventListener('change', show); show();
    return el('section', {}, el('h2', { text: 'Check by itself' }), el('p', { class: 'muted', text: 'It checks what is ticked, within the hour you choose, and emails the report.' }), el('div', { class: 'trio' }, f('How often', ev), day, hour), quiet, el('button', { class: 'btn', type: 'button', text: 'Save the schedule', onclick: (e) => busy(e.currentTarget, async () => { try { await rpc('lx_care_plan', { p: { every: ev.value, weekday: Number(wd.value), hour: Number(hr.value), quiet: qu.checked, checked: [...careTicks] } }); toast('Saved.'); } catch (x) { toast(plain(x), true); } }) }));
  }
  function askSite(s) {
    const d = $('#plan'), err = $('#plErr'), t = $('#plTitle'), was = t.textContent; err.classList.add('hide'); t.textContent = s.id ? 'Edit an address' : 'Add an address'; d.addEventListener('close', () => { t.textContent = was; }, { once: true });
    const inp = (id, label, v, hint, x = {}) => el('label', { class: 'f' }, el('span', { text: label }), el('input', { id, type: 'text', value: v || '', autocomplete: 'off', ...x }), hint ? el('small', { text: hint }) : null);
    $('#plBody').replaceChildren(inp('csApp', 'App', s.app, 'Addresses with the same app stand together.', { maxlength: '40' }), inp('csName', 'What it is', s.name, 'Give both hosts of one site the same name, and their versions are compared.', { maxlength: '60' }), inp('csUrl', 'Address', s.url, '', { inputmode: 'url', placeholder: 'https://', autocapitalize: 'none', spellcheck: 'false' }), inp('csWords', 'Words the page must have (optional)', s.words, 'If they are missing, something else is at that address.', { maxlength: '80' }), inp('csVer', 'Its version file (optional)', s.version_path, 'For example /version.json', { autocapitalize: 'none', spellcheck: 'false' }),
      s.id ? el('button', { class: 'btn danger', type: 'button', text: 'Delete this address', onclick: async () => { d.close(); if (await confirmBox({ title: `Delete ${s.app}, ${s.name}?`, text: 'It leaves this list only. The site itself is not touched.', yes: 'Delete the address', danger: true })) { try { await rpc('lx_care_delete', { p_id: s.id }); careTicks.delete(s.id); showCare(); } catch (x) { toast(plain(x), true); } } } }) : null);
    $('#plNo').onclick = () => d.close();
    $('#plYes').onclick = (e) => busy(e.currentTarget, async () => { try { const id = await rpc('lx_care_save', { p: { id: s.id || '', app: $('#csApp').value, name: $('#csName').value, url: $('#csUrl').value.trim(), words: $('#csWords').value, version_path: $('#csVer').value.trim() } }); if (!s.id) careTicks.add(id); d.close(); await showCare(); toast('Saved.'); } catch (x) { err.textContent = plain(x); err.classList.remove('hide'); } });
    d.showModal();
  }
  function drawCare() {
    const old = care.runs.filter((r) => r.state === 'done' || r.state === 'failed'); drawCareTop();
    put(header('Maintenance', 'Looks at every app and website from outside, on both hosts, the way a visitor’s phone does. The report comes to your email as a PDF.'), careTop, el('div', { class: 'maint' }, el('div', {}, careReport()), el('div', {}, careList(), carePlan(),
      old.length > 1 ? el('section', {}, el('h2', { text: 'Earlier checks' }), el('ul', { class: 'runs' }, ...old.map((r) => el('li', {}, el('button', { type: 'button', disabled: r.state !== 'done', 'aria-current': r.id === careShown?.id ? 'true' : null, onclick: async () => { try { careShown = await rpc('lx_care_run', { p_id: r.id }); drawCare(); scrollTo(0, 0); } catch (x) { toast(plain(x), true); } } }, el('b', { text: careSays(r) }), el('small', { text: `${when(r.at)}, ${r.n} address${r.n === 1 ? '' : 'es'}${r.mine ? '' : ', by itself'}${r.mailed ? '' : ', not emailed'}` })))))) : null)));
    const r = care.runs[0]; if (r && (r.state === 'waiting' || r.state === 'running')) { clearTimeout(careTimer); careTimer = setTimeout(careWait, 4000); }
  }

  // ── Activity ────────────────────────────────────────────────────────────────────────────────────
  let actPage = 0;
  const nameOf = (id) => apps.find((a) => a.id === id)?.name || id;
  const ACTION = {
    save_app: (d, id) => `Saved ${d.name || id}`, order_apps: () => 'Changed the order of the apps', set_listed: (d, id) => `${d.listed ? 'Showed' : 'Hid'} ${nameOf(id)}`,
    remove_app: (d, id) => `Removed ${nameOf(id)}`, moderate: (d, id) => `${{ publish: 'Published', hide: 'Hid', delete: 'Deleted' }[d.action] || 'Changed'} ${d.count} review${d.count == 1 ? '' : 's'}${id ? ` of ${nameOf(id)}` : ''}`,
    check_now: (d, id) => `Checked ${nameOf(id)}\u2019s version`, save_copy: () => 'Saved a copy of everything', set_room: (d) => `Chose the Supabase plan: ${d.plan === 'auto' ? 'let the Engine Room tell' : d.plan === 'own' ? 'own numbers' : d.plan}`,
    care_start: (d) => `Checked ${d.n} address${d.n == 1 ? '' : 'es'} in Maintenance`, care_save: (d) => `Saved ${d.name} in Maintenance`, care_delete: (d) => `Deleted ${d.name} from Maintenance`, care_plan: (d) => `Set the maintenance check: ${{ off: 'only by hand', day: 'every day', week: 'once a week', month: 'once a month' }[d.every] || d.every}`,
    set_username: (d) => d.removed ? 'Stopped using a username' : 'Changed the username', set_password: () => 'Changed the password',
  };
  let actQuery = '', actKind = 'all';
  async function showActivity(page) {
    if (page != null) actPage = page;
    const kind = el('select', { id: 'actKind', 'aria-label': 'Which changes' },
      ...[['all', 'All changes'], ['apps', 'Apps'], ['reviews', 'Reviews'], ['checks', 'Version checks'], ['signin', 'Sign-in']].map(([v, t]) => el('option', { value: v, text: t })));
    kind.value = actKind;
    const box = el('div', { 'aria-live': 'polite' });
    let asked = 0;
    const load = async () => {
      const mine = ++asked;
      box.replaceChildren(el('p', { class: 'empty', text: 'Loading…' }));
      let rows;
      try { rows = await rpc('lx_activity_list', { p_page: actPage, p_query: actQuery.trim() || null, p_kind: actKind }); }
      catch (e) { if (mine === asked) box.replaceChildren(el('p', { class: 'err', role: 'alert', text: plain(e) }), el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: load })); return; }
      if (mine !== asked) return;
      const narrowed = !!actQuery.trim() || actKind !== 'all';
      const list = el('ul', { class: 'acts-list' }, ...rows.map((r) => el('li', {}, el('time', { datetime: r.at, text: when(r.at) }),
        el('div', {}, (ACTION[r.action] || (() => r.action))(r.detail || {}, r.app_id || ''), el('small', { text: r.who })))));
      const clear = el('button', { class: 'linkish', type: 'button', text: 'Clear the search', onclick: () => { actQuery = ''; actKind = 'all'; actPage = 0; showActivity(); } });
      box.replaceChildren(
        rows.length ? list : narrowed ? el('p', { class: 'empty' }, 'No changes match. ', clear) : el('p', { class: 'empty', text: 'Nothing changed yet.' }),
        el('div', { class: 'row', style: { 'margin-top': '12px' } },
          actPage > 0 ? el('button', { class: 'btn sm', type: 'button', text: 'Newer', onclick: () => { actPage--; load(); } }) : null,
          rows.length === 30 ? el('button', { class: 'btn sm', type: 'button', text: 'Older', onclick: () => { actPage++; load(); } }) : null));
    };
    kind.addEventListener('change', () => { actKind = kind.value; actPage = 0; load(); });
    put(header('Activity', 'Every change made in the Engine Room, newest first.'),
      el('div', { class: 'tools' }, searchBox('actSearch', 'Search the activity', 'Search by app, change or who made it', actQuery, (v) => { actQuery = v; actPage = 0; }, () => load()), kind),
      box);
    await load();
  }

  // ── Account: the owner's username and password ───────────────────────────────────────────────────
  async function showAccount() {
    loading();
    try { me = await rpc('lx_me'); } catch (e) { return here('account') ? failed(e, showAccount) : undefined; }
    if (!here('account')) return;
    const uErr = el('p', { class: 'err', role: 'alert' });
    const name = el('input', { type: 'text', id: 'username', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', maxlength: 32, value: me.username });
    const uGo = el('button', { class: 'btn white', type: 'submit', text: 'Save the username' });
    const user = el('form', { class: 'panel', id: 'userForm', novalidate: true }, el('h2', { text: 'Your username' }),
      el('label', { class: 'f' }, el('span', { text: 'Username' }), name, el('small', { text: '3 to 32 letters, numbers, dots, dashes or underscores. Capitals make no difference when you sign in. Leave it empty to use only your email.' })), uGo, uErr);
    user.addEventListener('submit', async (e) => {
      e.preventDefault(); uErr.textContent = '';
      await busy(uGo, async () => {
        uGo.textContent = 'Saving…';
        try { me.username = (await rpc('lx_set_username', { p_username: name.value })).username; }
        catch (x) { uErr.textContent = plain(x); return; }
        name.value = me.username; $('#who').textContent = me.username || me.email;
        toast(me.username ? `Saved. Sign in with ${me.username} or your email.` : 'Saved. Sign in with your email.');
      });
    });

    const pErr = el('p', { class: 'err', role: 'alert' });
    const now = passField('pwNow', 'Current password', 'current-password'), a = passField('pwNew', 'New password', 'new-password', `At least ${MIN_PASS} characters. A short sentence is easy to remember and hard to guess.`), b = passField('pwAgain', 'New password again', 'new-password');
    const pGo = el('button', { class: 'btn white', type: 'submit', text: 'Change the password' });
    const pass = el('form', { class: 'panel', id: 'passForm', novalidate: true }, el('h2', { text: 'Your password' }),
      el('input', { type: 'text', autocomplete: 'username', value: me.username || me.email, hidden: true }), now.box, a.box, b.box,
      el('p', { class: 'hint', text: 'Every other device is signed out when you change it. This one stays signed in.' }), pGo, pErr);
    pass.addEventListener('submit', async (e) => {
      e.preventDefault(); for (const f of [now, a, b]) f.hide();
      pErr.textContent = !now.input.value ? 'Type your current password.' : badPair(a.input.value, b.input.value);
      if (pErr.textContent) return;
      await busy(pGo, async () => {
        pGo.textContent = 'Changing…';
        const { data, error } = await sb.auth.signInWithPassword({ email: me.email, password: now.input.value });
        if (error) { pErr.textContent = /invalid/i.test(error.message) ? 'Your current password is not right.' : plain(error); return; }
        session = data.session;
        pErr.textContent = await savePassword(a.input.value);
        if (!pErr.textContent) for (const f of [now, a, b]) f.input.value = '';
      });
    });
    put(header('Account', `Signed in as ${me.email}.`), user, pass,
      el('p', { class: 'aside narrow', text: `If you forget the password, press Forgot your password? on the sign-in page. The link to choose a new one goes to ${me.email}.` }));
  }

  // ── Updates to the Engine Room itself ────────────────────────────────────────────────────────────
  // When a new version is published, a banner drops from the top with what changed and Refresh. Looked for shortly after
  // opening, when the page comes back into view, and every 5 minutes. Later puts it away for 15 minutes.
  const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  const mem = (s, k, v) => { try { if (v === undefined) return s().getItem(k); if (v === null) s().removeItem(k); else s().setItem(k, v); } catch { /* private mode */ } return null; };
  const tab = () => sessionStorage, browser = () => localStorage;
  async function published() {
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('no version file');
    const v = await r.json(); if (!/^\d+(\.\d+){0,2}$/.test(v?.version || '')) throw new Error('not a version'); return v;
  }
  let laterUntil = 0, refreshing = false;
  function banner(title, items, ...buttons) {
    $('#update')?.remove();
    const list = el('ul', { class: 'upd-list hide', id: 'updateList' }, ...items.map((t) => el('li', { text: t })));
    const more = items.length ? el('button', { class: 'btn sm ghost', type: 'button', text: 'What\u2019s new', 'aria-expanded': 'false', 'aria-controls': 'updateList',
      onclick: (e) => { const shut = list.classList.toggle('hide'); e.currentTarget.setAttribute('aria-expanded', String(!shut)); } }) : null;
    const b = el('div', { id: 'update', class: 'update', role: 'region', 'aria-label': 'Engine Room update' }, el('p', { text: title }), el('div', { class: 'row' }, more, ...buttons), list);
    document.body.prepend(b); $('#say').textContent = title;
    requestAnimationFrame(() => b.classList.add('show'));
    return { b, open: () => { list.classList.remove('hide'); more?.remove(); } };
  }
  const putAway = () => { $('#update')?.remove(); $('#say').textContent = ''; main.focus({ preventScroll: true }); };
  const notesBetween = (v, from, to) => (Array.isArray(v.notes) ? v.notes : []).filter((n) => newer(n.version, from) && !newer(n.version, to)).flatMap((n) => n.items || []).slice(0, 8);
  async function lookForUpdate() {
    if (document.hidden || refreshing || Date.now() < laterUntil) return;
    let v; try { v = await published(); } catch { return; }
    const up = $('#update');
    if (!newer(v.version, APP_VERSION) || up?.dataset.v === v.version || Date.now() < laterUntil) return;
    const { b } = banner('A new version of the Engine Room is ready', notesBetween(v, APP_VERSION, v.version),
      el('button', { class: 'btn sm ghost', type: 'button', text: 'Later', onclick: () => { laterUntil = Date.now() + 15 * 60000; putAway(); setTimeout(lookForUpdate, 15 * 60000 + 50); } }),
      el('button', { class: 'btn sm gold', type: 'button', text: 'Refresh', onclick: (e) => refresh(e.currentTarget) }));
    b.dataset.v = v.version;
  }
  // The new files are fetched first; the page only reloads once they are here. You stay signed in, on the same section.
  async function refresh(btn) {
    if (refreshing) return;
    if (dirty && !(await confirmBox({ title: 'Refresh now?', text: 'What you typed here is not saved yet, and refreshing clears it.', yes: 'Refresh and clear it', no: 'Keep editing' }))) return;
    refreshing = true; btn.disabled = true;
    try {
      await published();
      const files = [location.pathname, ...[...document.querySelectorAll('script[src],link[rel=stylesheet]')].map((n) => n.src || n.href)];
      const got = await Promise.all(files.map((u) => fetch(u, { cache: 'reload' })));
      if (got.some((r) => !r.ok)) throw new Error('not all there');
    } catch {
      refreshing = false; btn.disabled = false;
      toast('The new files could not be reached. Nothing was changed: check the connection and try again.', true); return;
    }
    mem(tab, 'lx-engine-back', view === 'edit' ? 'apps' : view); mem(tab, 'lx-engine-refreshed', '1');
    location.reload();
  }
  $('#refresh').addEventListener('click', (e) => refresh(e.currentTarget));
  async function startUpdates() {
    const seen = mem(browser, 'lx-engine-seen'), just = mem(tab, 'lx-engine-refreshed');
    mem(tab, 'lx-engine-refreshed', null); mem(browser, 'lx-engine-seen', APP_VERSION);
    setInterval(lookForUpdate, 5 * 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) lookForUpdate(); });
    setTimeout(lookForUpdate, 3000);
    let v; try { v = await published(); } catch { return; }
    if (just) toast(newer(v.version, APP_VERSION) ? 'The new version is still on its way. Refresh again in a minute.' : `Up to date: version ${APP_VERSION}.`);
    if (seen && newer(APP_VERSION, seen)) {
      const { open } = banner(`Updated to version ${APP_VERSION}`, notesBetween(v, seen, APP_VERSION),
        el('button', { class: 'btn sm', type: 'button', text: 'Close', onclick: putAway }));
      open();
    }
  }

  // ── Start ──────────────────────────────────────────────────────────────────────────────────────
  startUpdates();
  (async () => {
    view = ['reviews', 'system', 'activity', 'account'].find((v) => v === mem(tab, 'lx-engine-back')) || 'apps'; mem(tab, 'lx-engine-back', null);
    const { data } = await sb.auth.getSession();
    session = data.session;
    if (LINK.token || LINK.bad) history.replaceState(null, '', location.pathname);
    // The form for a new password opens only when Supabase accepted this very link: then the sign-in it made carries the
    // link's own token. With a made-up link the library keeps the sign-in from before, which must not open the form.
    const accepted = !!LINK.token && session?.access_token === LINK.token;
    if (accepted) mem(browser, NEWPASS, String(Date.now()));
    if (session && (accepted || (!LINK.token && !LINK.bad && Date.now() - Number(mem(browser, NEWPASS) || 0) < IDLE_MIN * 60000))) {
      let owner = false, name = '';
      try { owner = await rpc('lx_is_owner'); if (owner) name = (await rpc('lx_me')).username; } catch (e) { return signOut(plain(e)); }
      return owner ? showGate(newPassForm(session.user.email, name)) : signOut(NOT_OWNER);
    }
    mem(browser, NEWPASS, null);
    const fresh = session && stored() && Date.now() - stored() < IDLE_MIN * 60000;
    if ((LINK.token || LINK.bad) && !fresh) return signOut('That link has expired or was already used. Press Forgot your password? for a new one.');
    if (!session) return showSignIn();
    const last = stored();
    if (!last || Date.now() - last > IDLE_MIN * 60000) return signOut(`Signed out after ${IDLE_MIN} minutes away.`);
    try { if (await rpc('lx_is_owner')) return enter(); } catch { /* fall through */ }
    await signOut('Sign in to continue.');
  })();
})();
