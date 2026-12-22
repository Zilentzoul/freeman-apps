// QR codes for the LetxCode Apps page, the Windows launcher and the Engine Room (one file, copied to each when built).
// Made here, on the device: nothing is sent anywhere, and they work without a connection.
(() => {
  'use strict';
  const HOME = 'https://letxcode-apps.netlify.app/', NS = 'http://www.w3.org/2000/svg', DARK = '#0e1013', QUIET = 4;
  const here = document.currentScript?.src || location.href;
  let lib;
  // the maker itself is only fetched when a code is first wanted
  const ready = () => lib || (lib = new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = new URL('vendor/qrcode-2.0.4.js', here).href;
    s.onload = () => ok(window.qrcode); s.onerror = () => { lib = null; s.remove(); no(new Error('The QR code could not be made. Check the connection and try again.')); };
    document.head.append(s);
  }));
  // Where a code leads: the app's own place on the LetxCode Apps page, or the page itself. Always the one address, as
  // codes get printed.
  const link = (id) => HOME + (id ? `#/app/${encodeURIComponent(id)}` : '');
  async function grid(text) {
    const q = (await ready())(0, 'H'); q.addData(text); q.make();   // H: still read with the mark over the middle
    const n = q.getModuleCount(); let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) { let w = 1; while (x + w < n && q.isDark(y, x + w)) w++; d += `M${x + QUIET} ${y + QUIET}h${w}v1h-${w}z`; x += w - 1; }
    return { size: n + QUIET * 2, d };
  }
  const MARK = 0.2;   // how much of the width the mark in the middle takes
  async function svg(text, label, mark) {
    const { size, d } = await grid(text), s = document.createElementNS(NS, 'svg'), add = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); s.append(e); };
    s.setAttribute('viewBox', `0 0 ${size} ${size}`); s.setAttribute('role', 'img'); s.setAttribute('aria-label', label); s.setAttribute('shape-rendering', 'crispEdges');
    add('rect', { width: size, height: size, fill: '#fff' }); add('path', { d, fill: DARK, stroke: 'none' });
    const m = size * MARK, at = (size - m) / 2;
    add('rect', { x: at - 0.6, y: at - 0.6, width: m + 1.2, height: m + 1.2, rx: m * 0.24, fill: '#fff' }); add('image', { x: at, y: at, width: m, height: m, href: new URL(mark, here).href });
    return s;
  }
  // A picture to print or share: the code, the app's name and what to do with it.
  async function png(text, title, mark) {
    const W = 1200, H = 1500, side = 1000, { size, d } = await grid(text), c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'), k = side / size, left = (W - side) / 2, top = 60;
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    x.save(); x.translate(left, top); x.scale(k, k); x.fillStyle = DARK; x.fill(new Path2D(d)); x.restore();
    const i = new Image(); i.src = new URL(mark, here).href;
    try { await i.decode(); const m = side * MARK, a = left + (side - m) / 2, b = top + (side - m) / 2; x.fillStyle = '#fff'; x.fillRect(a - 14, b - 14, m + 28, m + 28); x.drawImage(i, a, b, m, m); } catch { /* the code alone is enough */ }
    x.textAlign = 'center'; x.fillStyle = DARK;
    let px = 84; const font = (w, n) => `${w} ${n}px J, "Segoe UI", system-ui, sans-serif`;
    do { x.font = font(700, px); px -= 4; } while (x.measureText(title).width > W - 120 && px > 30);
    x.fillText(title, W / 2, 1180);
    x.font = font(400, 44); x.fillText('Scan with your phone\u2019s camera to open it', W / 2, 1260);
    x.fillStyle = '#5b6472'; x.font = font(400, 36); x.fillText('letxcode-apps.netlify.app', W / 2, 1380);
    return new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error('The picture could not be made.')), 'image/png'));
  }
  async function save(text, title, mark) {
    const url = URL.createObjectURL(await png(text, title, mark)), a = document.createElement('a');
    a.href = url; a.download = `${title.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/ +/g, ' ').trim() || 'LetxCode Apps'} QR code.png`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  window.LXQR = { link, svg, save };
})();
