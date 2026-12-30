/**
 * LetxCode maintenance checks 1.0.0. A second file beside Enquiries.gs, in the same Apps Script project.
 *
 * The Engine Room of LetxCode Apps asks for a check. The database sends a one-time code here; with it this script asks which addresses to
 * look at, looks at each one the way a visitor's browser does, emails you the report as a PDF, and leaves the findings in the Engine Room.
 * It signs in nowhere, types nothing and changes nothing: it only reads pages anybody can read.
 *
 * To put it live: add this file, and in Enquiries.gs keep the line `if (d.care) return out_(care_(String(d.care)));` in doPost. Then
 * Deploy > Manage deployments > pencil > New version > Deploy. testCare() checks two addresses and emails a short report.
 *
 * What it uses of Google's free day: about 25 page reads for each address, out of 20,000, and one email out of 100.
 */
var CARE_STATE = { fine: 'Fine', care: 'Look at this', wrong: 'Wrong', skip: 'Not checked' };
var CARE_KEYS = /sb_secret_[A-Za-z0-9_-]{12,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|xkeysib-[a-f0-9]{20,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}/;

function care_(code) {
  if (!/^[0-9a-f]{48}$/.test(code)) return 'bad';
  var job = ask_('lx_care_take', { p_code: code });
  if (!job || !job.sites) return 'nothing';
  var end = Date.now() + 280000, R = careLook_(job, end), mailed = false, why = '';
  if (job.quiet && !job.mine && !R.wrong && !R.care) why = 'Everything was fine, so no email was sent.';
  else try { careMail_(R); mailed = true; } catch (e) { why = 'The report was not emailed: ' + String((e && e.message) || e).slice(0, 140); }
  for (var i = 0; i < 3; i++) { try { ask_('lx_care_done', { p_code: code, p_result: R, p_mailed: mailed, p_problem: why }); break; } catch (e2) { Utilities.sleep(1500); } }
  return mailed ? 'sent' : 'done';
}

/* ── Looking ── */
function careLook_(job, end) {
  var out = [], twins = {};
  job.sites.forEach(function (s) {
    var r = { id: s.id, app: s.app, name: s.name, host: s.host, url: s.url, ms: null, version: '', checks: [] };
    if (Date.now() > end) r.checks.push(['opens', 'skip', 'There was no time left for this one. Check it by itself.']);
    else try { s.host === 'Supabase' ? careServer_(s, r) : careSite_(s, r); } catch (e) { r.checks.push(['opens', 'wrong', 'The check stopped: ' + String((e && e.message) || e).slice(0, 160)]); }
    out.push(r); if (r.version) (twins[s.app + '|' + s.name] = twins[s.app + '|' + s.name] || []).push(r);
  });
  Object.keys(twins).forEach(function (k) { var T = twins[k]; if (T.length < 2) return; var same = T.every(function (r) { return r.version === T[0].version; });
    T.forEach(function (r) { r.checks.push(['twin', same ? 'fine' : 'wrong', same ? 'The same version on every host.' : 'The hosts differ: ' + T.map(function (x) { return x.host + ' has ' + x.version; }).join(', ') + '.']); }); });
  var n = { wrong: 0, care: 0, fine: 0, skip: 0 }, before = job.before || {}, fresh = [], fixed = [];
  out.forEach(function (r) { var was = before[String(r.id)] || {}; r.state = 'fine'; r.checks.forEach(function (c) { n[c[1]]++; if (c[1] === 'wrong') r.state = 'wrong'; else if (c[1] === 'care' && r.state !== 'wrong') r.state = 'care';
    var bad = c[1] === 'wrong' || c[1] === 'care', wasBad = was[c[0]] === 'wrong' || was[c[0]] === 'care', t = r.app + ', ' + r.name + ' (' + r.host + '): ' + (CARE_NAMES[c[0]] || c[0]).toLowerCase(); if (bad && was[c[0]] === 'fine') fresh.push(t); if (c[1] === 'fine' && wasBad) fixed.push(t); }); });
  return { at: new Date().toISOString(), sites: out, wrong: n.wrong, care: n.care, fine: n.fine, skip: n.skip, fresh: fresh, fixed: fixed, compared: Object.keys(before).length > 0 };
}
var CARE_NAMES = { opens: 'Opens', https: 'Safe address', words: 'Right page', version: 'Version', twin: 'Hosts agree', headers: 'Protection', scripts: 'Scripts', keys: 'Secret keys', files: 'Files', links: 'Links', install: 'Can be installed', weight: 'Size', health: 'Answers', signup: 'Sign-up', closed: 'Private data' };
function careGet_(url, o) { return Object.assign({ url: url, muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'LetxCode maintenance check', 'Cache-Control': 'no-cache' } }, o || {}); }
function careHead_(res) { var h = {}, a = res.getAllHeaders ? res.getAllHeaders() : res.getHeaders(); Object.keys(a).forEach(function (k) { h[k.toLowerCase()] = String(a[k]); }); return h; }
function careOne_(url, o) { var q = careGet_(url, o), u = q.url; delete q.url; return UrlFetchApp.fetch(u, q); }
/** Many at once. One that cannot be reached must not lose the others. */
function careMany_(urls) {
  if (!urls.length) return [];
  try { return UrlFetchApp.fetchAll(urls.map(function (u) { return careGet_(u); })); } catch (e) { return urls.map(function (u) { try { return careOne_(u); } catch (x) { return null; } }); }
}
function careJoin_(base, ref) {
  ref = String(ref).replace(/&amp;/g, '&').split('#')[0]; if (!ref || /^(data|blob|mailto|tel|javascript|whatsapp|sms):/i.test(ref)) return ''; if (/^https?:\/\//i.test(ref)) return ref; if (/^\/\//.test(ref)) return 'https:' + ref;
  var m = /^(https:\/\/[^\/]+)(\/[^?#]*)?/.exec(base), dir = (m[2] || '/').replace(/[^\/]*$/, ''); if (ref.charAt(0) === '?') return m[1] + (m[2] || '/') + ref;
  var path = (ref.charAt(0) === '/' ? '' : dir) + ref, q = path.indexOf('?'), tail = q < 0 ? '' : path.slice(q), L = []; (q < 0 ? path : path.slice(0, q)).split('/').forEach(function (p, i) { if (p === '..') { if (L.length > 1) L.pop(); } else if (p !== '.') L.push(p); }); return m[1] + (L.join('/').charAt(0) === '/' ? '' : '/') + L.join('/') + tail;
}
function careAttr_(html, tag, attr) { var L = [], re = new RegExp('<' + tag + '\\b[^>]*>', 'gi'), m; while ((m = re.exec(html))) { var a = new RegExp('\\s' + attr + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(m[0]); if (a) L.push([a[2] || a[3] || a[4] || '', m[0]]); } return L; }
function careKb_(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; }

function careSite_(s, r) {
  var add = function (k, st, t) { r.checks.push([k, st, t]); }, t0 = Date.now(), res;
  try { res = careOne_(s.url); } catch (e) { return add('opens', 'wrong', 'It could not be reached.'); }
  r.ms = Date.now() - t0; var code = res.getResponseCode(), html = code < 400 ? res.getContentText() : '', H = careHead_(res);
  if (code >= 400) return add('opens', 'wrong', code === 404 ? 'There is nothing at this address (404).' : code >= 500 ? 'The host answered with a fault (' + code + ').' : 'The host refused (' + code + ').');
  add('opens', r.ms > 6000 ? 'care' : 'fine', 'It answered in ' + (r.ms / 1000).toFixed(1) + ' seconds' + (r.ms > 6000 ? ', which is slow. Google measures this from its own computers, so check it once more.' : '.'));
  try { var p = careOne_(s.url.replace(/^https:/, 'http:'), { followRedirects: false }), to = careHead_(p).location || ''; add('https', p.getResponseCode() >= 300 && p.getResponseCode() < 400 && /^https:/.test(to) ? 'fine' : 'wrong', /^https:/.test(to) ? 'An old http address goes to the safe one.' : 'The http address does not go to the safe one.'); } catch (e) { add('https', 'fine', 'There is no unsafe address at all.'); }
  var title = ((/<title[^>]*>([^<]*)/i.exec(html) || [])[1] || '').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, '’').replace(/&quot;/g, '"').trim(); if (s.words) add('words', html.toLowerCase().indexOf(s.words.toLowerCase()) >= 0 ? 'fine' : 'wrong', html.toLowerCase().indexOf(s.words.toLowerCase()) >= 0 ? 'It is the right page: ' + (title || s.words) + '.' : 'The page does not say “' + s.words + '”. Its title is “' + title.slice(0, 60) + '”.'); else add('words', title ? 'fine' : 'care', title ? 'Its title is “' + title.slice(0, 60) + '”.' : 'The page has no title.');
  // the files the page needs, and pages it links to on the same site
  var origin = /^https:\/\/[^\/]+/.exec(s.url)[0], uniq = {}, own = function (u) { return u && u.indexOf(origin + '/') === 0 && !uniq[u] && (uniq[u] = 1); };
  var js = careAttr_(html, 'script', 'src').map(function (x) { return careJoin_(s.url, x[0]); }).filter(own), css = careAttr_(html, 'link', 'href').filter(function (x) { return /stylesheet/i.test(x[1]); }).map(function (x) { return careJoin_(s.url, x[0]); }).filter(own);
  var pics = careAttr_(html, 'img', 'src').map(function (x) { return careJoin_(s.url, x[0]); }).concat(careAttr_(html, 'link', 'href').filter(function (x) { return /icon/i.test(x[1]); }).map(function (x) { return careJoin_(s.url, x[0]); })).filter(own).slice(0, 12);
  var man = careAttr_(html, 'link', 'href').filter(function (x) { return /rel\s*=\s*["']?manifest/i.test(x[1]); }).map(function (x) { return careJoin_(s.url, x[0]); }).filter(own).slice(0, 1), links = careAttr_(html, 'a', 'href').map(function (x) { return careJoin_(s.url, x[0]); }).filter(own).slice(0, 12), ver = s.version_path ? [origin + s.version_path + '?check=' + Date.now()] : [];
  js = js.slice(0, 16); css = css.slice(0, 8); var all = js.concat(css, pics, man, links, ver), got = careMany_(all), at = {}; all.forEach(function (u, i) { at[u] = got[i]; }); var ok = function (u) { return at[u] && at[u].getResponseCode() < 400; }, name = function (u) { return u.replace(origin, '').split('?')[0]; };
  var gone = js.concat(css, pics).filter(function (u) { return !ok(u); }), fake = js.concat(css).filter(function (u) { return ok(u) && /text\/html/i.test(careHead_(at[u])['content-type'] || ''); }); gone = gone.concat(fake); add('files', gone.length ? 'wrong' : 'fine', gone.length ? 'Missing: ' + gone.slice(0, 4).map(name).join(', ') + '.' : 'All ' + (js.length + css.length + pics.length) + ' files the first page asks for are there.');
  if (links.length) { var dead = links.filter(function (u) { return !ok(u); }); add('links', dead.length ? 'wrong' : 'fine', dead.length ? 'These lead nowhere: ' + dead.slice(0, 4).map(name).join(', ') + '.' : links.length + ' link' + (links.length === 1 ? '' : 's') + ' to its own pages tried. All open.'); }
  if (ver.length) { var v = ''; try { v = ok(ver[0]) ? String(JSON.parse(at[ver[0]].getContentText()).version || '') : ''; } catch (e) { v = ''; } r.version = v.slice(0, 20); add('version', v ? 'fine' : 'care', v ? 'Version ' + r.version + '.' : 'Its version file could not be read.'); }
  // protection: the rules the host sends, and the rule for scripts, which may be in the page instead
  var meta = careAttr_(html, 'meta', 'content').filter(function (x) { return /content-security-policy/i.test(x[1]); }).map(function (x) { return x[0].replace(/&#39;/g, "'"); }).join('; '), csp = (H['content-security-policy'] || '') + '; ' + meta, miss = [];
  if (!H['strict-transport-security']) miss.push('always use https'); if (!H['x-frame-options'] && !/frame-ancestors/.test(H['content-security-policy'] || '')) miss.push('refuse to be shown inside another site'); if (!/nosniff/i.test(H['x-content-type-options'] || '')) miss.push('trust file types'); add('headers', miss.length ? 'care' : 'fine', miss.length ? 'The browser is not told to: ' + miss.join(', ') + '.' : 'Always https, never inside another site, file types trusted.');
  var sc = (/(?:^|;)\s*script-src\s+([^;]*)/i.exec(csp) || /(?:^|;)\s*default-src\s+([^;]*)/i.exec(csp) || [])[1] || ''; add('scripts', !sc ? 'care' : /'unsafe-inline'/.test(sc) && !/'(nonce|sha256)-/.test(sc) ? 'care' : 'fine', !sc ? 'There is no rule saying which scripts may run.' : /'unsafe-inline'/.test(sc) && !/'(nonce|sha256)-/.test(sc) ? 'Scripts written inside the page may run. Only its own files should.' : 'Only the site’s own scripts may run.');
  var size = html.length, leak = CARE_KEYS.test(html) ? 'the page itself' : ''; js.concat(css).forEach(function (u) { if (!ok(u)) return; var t = at[u].getContentText(); size += t.length; if (!leak && CARE_KEYS.test(t)) leak = name(u); });
  add('keys', leak ? 'wrong' : 'fine', leak ? 'Something that looks like a secret key is in ' + leak + '. Replace that key today.' : 'No secret key in the page or its ' + js.length + (js.length === 1 ? ' script.' : ' scripts.')); add('weight', size > 3145728 ? 'care' : 'fine', careKb_(size) + ' of page, scripts and styles before it is squeezed for sending' + (size > 3145728 ? '. That is heavy on a phone.' : '.'));
  if (man.length) { var m = null; try { m = ok(man[0]) ? JSON.parse(at[man[0]].getContentText()) : null; } catch (e) { m = null; } var ic = m && m.icons ? m.icons.map(function (i) { return careJoin_(man[0], i.src); }).filter(function (u) { return u.indexOf(origin) === 0; }).slice(0, 4) : [], bad = careMany_(ic).filter(function (x) { return !x || x.getResponseCode() >= 400; }).length; add('install', !m || !ic.length || bad ? 'wrong' : 'fine', !m ? 'The file that lets phones install it cannot be read.' : !ic.length ? 'It has no icon for the home screen.' : bad ? 'An icon for the home screen is missing.' : 'It can go on the home screen, with its icons.'); }
}

/* A database, seen as a stranger with the public key would see it. */
function careServer_(s, r) {
  var add = function (k, st, t) { r.checks.push([k, st, t]); }, H = { apikey: s.key }, t0 = Date.now(), a; if (!s.key) return add('health', 'skip', 'No public key is kept for it, so only its owner can check it.');
  try { a = careOne_(s.url + '/auth/v1/settings', { headers: H }); } catch (e) { return add('health', 'wrong', 'The database’s server could not be reached.'); } r.ms = Date.now() - t0;
  var c = a.getResponseCode(); if (c !== 200) return add('health', 'wrong', c === 540 || c === 503 ? 'The project looks asleep or paused. Open it in Supabase and press Restore.' : 'The server answered ' + c + '. Open the project in Supabase.'); add('health', r.ms > 6000 ? 'care' : 'fine', 'Awake. It answered in ' + (r.ms / 1000).toFixed(1) + ' seconds.');
  var j = {}; try { j = JSON.parse(a.getContentText()); } catch (e) { j = {}; } add('signup', j.disable_signup === true ? 'fine' : 'wrong', j.disable_signup === true ? 'Strangers cannot make themselves an account.' : 'Open sign-up is on. Turn it off in Supabase: Authentication, Sign In / Providers.');
  if (s.version_fn) { var v = ''; try { var q = careOne_(s.url + '/rest/v1/rpc/' + s.version_fn, { method: 'post', contentType: 'application/json', payload: '{}', headers: H }); v = q.getResponseCode() === 200 ? String(JSON.parse(q.getContentText())) : ''; } catch (e) { v = ''; } r.version = /^\d+(\.\d+){1,3}$/.test(v) ? v : ''; add('version', r.version ? 'fine' : 'care', r.version ? 'Database version ' + r.version + '.' : 'It did not say its version.'); }
  if (s.closed) { var x = null; try { x = careOne_(s.url + '/rest/v1/' + s.closed + '?select=*&limit=1', { headers: Object.assign({ Prefer: 'count=none' }, H) }); } catch (e) { x = null; } var k = x ? x.getResponseCode() : 0, body = x && k === 200 ? x.getContentText().replace(/\s/g, '') : ''; add('closed', k === 401 || k === 403 || body === '[]' ? 'fine' : k === 200 || k === 206 ? 'wrong' : 'skip', k === 401 || k === 403 ? 'A stranger asking for private records is refused.' : body === '[]' ? 'A stranger asking for private records gets nothing.' : k === 200 || k === 206 ? 'A stranger can read “' + s.closed + '”. Close it today: turn on row security for it in Supabase.' : 'The question about private records had no clear answer (' + k + ').'); }
}

/* ── The report ── */
function careWhen_(iso) { return Utilities.formatDate(new Date(iso), 'Africa/Accra', "EEEE d MMMM yyyy, h:mm a"); }
function careSay_(R) { return R.wrong ? R.wrong + (R.wrong === 1 ? ' thing is wrong' : ' things are wrong') : R.care ? 'Nothing is wrong. ' + R.care + (R.care === 1 ? ' thing to look at' : ' things to look at') : 'Everything checked is fine'; }
function careHtml_(R) {
  var C = { fine: '#17664f', care: '#8a5a00', wrong: '#b3261e', skip: '#46564f' }, bad = [], h = [];
  R.sites.forEach(function (r) { r.checks.forEach(function (c) { if (c[1] === 'wrong' || c[1] === 'care') bad.push([c[1], r, c]); }); }); bad.sort(function (a, b) { return (a[0] === 'wrong' ? 0 : 1) - (b[0] === 'wrong' ? 0 : 1); });
  h.push('<html><head><meta charset="utf-8"><style>@page{size:A4;margin:16mm 15mm}body{font-family:Arial,Helvetica,sans-serif;font-size:10.5pt;color:#0f1d1a;line-height:1.45}h1{font-size:22pt;margin:0 0 2mm}h2{font-size:14pt;margin:9mm 0 2mm;border-bottom:1.5pt solid #0e3b35;padding-bottom:1.5mm}h3{font-size:11.5pt;margin:5mm 0 1mm}p{margin:0 0 2mm}table{width:100%;border-collapse:collapse}td,th{text-align:left;vertical-align:top;padding:1.6mm 2mm 1.6mm 0;border-bottom:.5pt solid #dbe3de}th{font-size:9.5pt;color:#46564f}.d{color:#46564f}.n{text-align:right;white-space:nowrap}tr{page-break-inside:avoid}.site{page-break-inside:avoid}</style></head><body>');
  h.push('<p class="d">LetxCode maintenance report</p><h1>' + esc_(careSay_(R)) + '.</h1><p class="d">' + esc_(careWhen_(R.at)) + '. ' + R.sites.length + ' address' + (R.sites.length === 1 ? '' : 'es') + ', ' + (R.wrong + R.care + R.fine) + ' checks: ' + R.fine + ' fine, ' + R.care + ' to look at, ' + R.wrong + ' wrong' + (R.skip ? ', ' + R.skip + ' not checked' : '') + '.</p>');
  if (R.compared) h.push('<p><b>Since the last check:</b> ' + (R.fresh.length ? 'new: ' + esc_(R.fresh.slice(0, 8).join('; ')) + '. ' : 'nothing new went wrong. ') + (R.fixed.length ? 'Put right: ' + esc_(R.fixed.slice(0, 8).join('; ')) + '.' : '') + '</p>');
  h.push('<h2>What needs you</h2>'); if (!bad.length) h.push('<p>Nothing. Every check passed.</p>'); else h.push('<table><tr><th>How it stands</th><th>Where</th><th>What was found</th></tr>' + bad.map(function (b) { return '<tr><td style="color:' + C[b[0]] + ';font-weight:bold;white-space:nowrap">' + CARE_STATE[b[0]] + '</td><td>' + esc_(b[1].app + ', ' + b[1].name) + '<br><span class="d">' + esc_(b[1].host) + '</span></td><td><b>' + esc_(CARE_NAMES[b[2][0]] || b[2][0]) + '.</b> ' + esc_(b[2][2]) + '</td></tr>'; }).join('') + '</table>');
  h.push('<h2>Every address</h2><table><tr><th>App</th><th>Address</th><th>Version</th><th class="n">Answered in</th><th class="n">Result</th></tr>' + R.sites.map(function (r) { return '<tr><td><b>' + esc_(r.app) + '</b><br>' + esc_(r.name) + '</td><td>' + esc_(r.url.replace('https://', '')) + '<br><span class="d">' + esc_(r.host) + '</span></td><td>' + esc_(r.version || '–') + '</td><td class="n">' + (r.ms == null ? '–' : (r.ms / 1000).toFixed(1) + ' s') + '</td><td class="n" style="color:' + C[r.state] + ';font-weight:bold">' + CARE_STATE[r.state] + '</td></tr>'; }).join('') + '</table>');
  h.push('<h2>Every check</h2>' + R.sites.map(function (r) { return '<div class="site"><h3>' + esc_(r.app + ', ' + r.name) + ' <span class="d">on ' + esc_(r.host) + '</span></h3><table>' + r.checks.map(function (c) { return '<tr><td style="width:26mm">' + esc_(CARE_NAMES[c[0]] || c[0]) + '</td><td style="width:26mm;color:' + C[c[1]] + ';font-weight:bold">' + CARE_STATE[c[1]] + '</td><td>' + esc_(c[2]) + '</td></tr>'; }).join('') + '</table></div>'; }).join(''));
  h.push('<h2>What this check can’t see</h2><p>It looks from outside, as a visitor. It does not sign in, so it can’t tell whether marks, votes or timetables are right, or how a page looks on a phone. The speed is measured from Google’s computers, not from Ghana. The full tests before each release cover the rest.</p></body></html>'); return h.join('');
}
function careMail_(R) {
  if (MailApp.getRemainingDailyQuota() < 1) throw new Error('Gmail has sent its 100 emails for today.');
  var day = Utilities.formatDate(new Date(R.at), 'Africa/Accra', 'yyyy-MM-dd HH.mm'), pdf = Utilities.newBlob(careHtml_(R), 'text/html', 'report.html').getAs('application/pdf').setName('LetxCode maintenance report ' + day + '.pdf'), L = [];
  R.sites.forEach(function (r) { r.checks.forEach(function (c) { if (c[1] === 'wrong') L.push('- ' + r.app + ', ' + r.name + ' (' + r.host + '): ' + c[2]); }); });
  var text = careSay_(R) + '.\n\n' + (L.length ? L.slice(0, 12).join('\n') + '\n\n' : '') + R.sites.length + ' addresses were checked: ' + R.fine + ' checks fine, ' + R.care + ' to look at, ' + R.wrong + ' wrong. The whole report is in the PDF with this email.';
  MailApp.sendEmail({ to: TO, subject: 'Maintenance report: ' + careSay_(R).toLowerCase(), body: text, htmlBody: page_(text), name: 'LetxCode maintenance', attachments: [pdf] });
}
/** Checks two addresses and emails a short report, without the Engine Room. */
function testCare() { var R = careLook_({ before: {}, sites: [{ id: 1, app: 'LetxCode', name: 'Website', host: 'Netlify', url: 'https://letxcode.netlify.app', words: 'LetxCode', version_path: '/version.json' }, { id: 2, app: 'LetxCode', name: 'Database', host: 'Supabase', url: DB, key: KEY, version_fn: 'lx_version', closed: 'lx_requests' }] }, Date.now() + 120000); careMail_(R); Logger.log(careSay_(R)); }
