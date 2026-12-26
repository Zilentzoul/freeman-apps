/* Engine Room 2.1.0: a living sketch. A few drawings made of hand-drawn lines that seem to be drawn again while you look, then rest.
 * Four slightly different copies of a drawing stand side by side in one picture, and the picture steps along behind a window, six times a
 * second, for four seconds. Only `transform` moves. Loaded after the page is ready; never on a slow line or with data saving (engine.js).
 * Pictures only: hidden from screen readers, and their places are kept before they arrive. */
(function (g) {
  'use strict';
  const arc = (cx, cy, rx, ry, a = 0, b = 360, n = 12) => Array.from({ length: n + 1 }, (_, i) => { const t = (a + (b - a) * i / n) * Math.PI / 180; return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]; });
  const P = s => s.split(' ').map(p => p.split(',').map(Number)), O = (...a) => ({ p: arc(...a).slice(0, -1), z: 1 }), L = (s, o) => ({ p: P(s), ...o }), S = (s, o) => ({ p: P(s), s: 1, ...o });
  // f: the part filled with colour; the rest are lines. s: a curve through its points. z: closed
  const ART = {
    key: [{ ...O(30, 36, 18, 18), f: 1 }, O(30, 36, 6, 6), L('43,48 84,86'), L('66,69 57,78'), L('76,79 68,87')],
  };
  const rnd = seed => () => (seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x6d2b79f5 | 0, ((seed ^ seed >>> 13) >>> 0) / 4294967296);
  // a line shaken by hand: long straight parts bend a little in the middle, and corners land near, not on, their place
  function path(o, r, k) { let p = o.p; const j = v => v + (r() - .5) * k; if (!o.s && p.length < 9) p = p.flatMap((a, i) => { const b = p[i + 1] || (o.z ? p[0] : null); return !b ? [[...a, 1]] : Math.hypot(b[0] - a[0], b[1] - a[1]) > 14 ? [[...a, 1], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]] : [[...a, 1]]; });
    p = p.map(([x, y, c]) => [j(x), j(y), c]); const f = v => v.toFixed(1), n = p.length, at = i => p[(i + n) % n]; let d = `M${f(p[0][0])} ${f(p[0][1])}`;
    for (let i = 0; i < (o.z ? n : n - 1); i++) { const a = at(i), b = at(i + 1), q = o.z || i ? at(i - 1) : a, e = o.z || i < n - 2 ? at(i + 2) : b, u = a[2] ? 0 : 6, w = b[2] ? 0 : 6; d += `C${f(a[0] + (u && (b[0] - q[0]) / u))} ${f(a[1] + (u && (b[1] - q[1]) / u))} ${f(b[0] - (w && (e[0] - a[0]) / w))} ${f(b[1] - (w && (e[1] - a[1]) / w))} ${f(b[0])} ${f(b[1])}`; }
    return d + (o.z ? 'Z' : ''); }
  const made = {}, svg = k => made[k] || (made[k] = `<svg class="sks-s" viewBox="0 0 400 100" aria-hidden="true" focusable="false">${[0, 1, 2, 3].map(i => { const r = rnd(i * 977 + k.length * 131 + 7); return `<g transform="translate(${i * 100})">${ART[k].map(o => `<path${o.f ? ' class="f"' : ''} d="${path(o, r, 2.3)}"/>`).join('')}</g>`; }).join('')}</svg>`);
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const last = {};   // a page drawn again within a minute keeps its picture at rest
  const play = h => { if (still() || h.classList.contains('sks-on')) return; h.classList.add('sks-on'); };
  // on a sign-in page the drawings come alive again three times, 20 seconds apart, and stop for good once somebody types
  let typed = false, round = 0; const DOOR = '.sk-door'; addEventListener('input', () => { typed = true; }, true);
  function again(root, my, left) { setTimeout(() => { const h = [...root.querySelectorAll(DOOR)]; if (my !== round || typed || !left || !h.length || !root.isConnected) return; if (!document.hidden) h.forEach(play); again(root, my, document.hidden ? left : left - 1); }, 2e4); }
  function mount(root) { root.querySelectorAll('[data-sk]:not(.sks)').forEach(h => { const k = h.dataset.sk; if (!Object.hasOwn(ART, k)) return; h.classList.add('sks'); h.innerHTML = svg(k); h.addEventListener('animationend', () => h.classList.remove('sks-on')); h.addEventListener('pointerenter', () => play(h)); if (!(Date.now() - last[k] < 6e4)) { last[k] = Date.now(); play(h); } }); if (!still() && root.querySelector(DOOR)) { typed = false; again(root, ++round, 3); } }
  g.LXSketch = { mount, play, svg, names: Object.keys(ART) };
})(typeof window === 'undefined' ? globalThis : window);
