// DESIGN.md as a test: six sizes, three weights, readable colours in light and dark, and words on every door.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const FILES = ['ui/app.css', 'site/site.css', 'engine/engine.css'];
const lum = (h) => { const n = [1, 3, 5].map((i) => parseInt((h.length === 4 ? '#' + [...h.slice(1)].map((c) => c + c).join('') : h).slice(i, i + 2), 16) / 255).map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * n[0] + .7152 * n[1] + .0722 * n[2]; };
const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
for (const f of FILES) {
  const css = read(f).replace(/\/\*[\s\S]*?\*\//g, '');
  test(`${f}: six sizes and three weights`, () => {
    const sizes = [...css.matchAll(/font(?:-size)?:(?:\d{3} )?([\d.]+)px/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(sizes)].filter((x) => !['12', '14', '16', '20', '28', '40'].includes(x)), []);
    const w = [...css.matchAll(/font(?:-weight)?:(\d{3})(?! \d{3})/g)].map((m) => m[1]); assert.deepEqual([...new Set(w)].filter((x) => !['400', '600', '700'].includes(x)), []);
  });
  test(`${f}: words read at 4.5:1 or better, light and dark`, () => {
    const vars = (b) => Object.fromEntries([...b.matchAll(/--([\w-]+):(#[0-9a-f]{3,6})\b/gi)].map((m) => [m[1], m[2]]));
    const blocks = [...css.matchAll(/:root\{([^}]*)\}/g)].map((m) => vars(m[1])).filter((v) => v.bg); assert.equal(blocks.length, 2, 'one light set and one dark');
    for (const [i, t] of blocks.entries()) {
      for (const ink of ['ink', 'ink-2', 'ink-3', 'accent', 'red', 'ok', 'warn', 'star']) for (const on of ['bg', 'panel']) assert.ok(cr(t[ink], t[on]) >= 4.5, `${i ? 'dark' : 'light'}: ${ink} on ${on} is ${cr(t[ink], t[on]).toFixed(2)}`);
      for (const ink of ['ink', 'red']) assert.ok(cr(t[ink], t['card-2']) >= 4.5, `${i ? 'dark' : 'light'}: ${ink} on a button is ${cr(t[ink], t['card-2']).toFixed(2)}`);
      assert.ok(cr(t['on-brand'], t.brand) >= 4.5); assert.ok(cr(t.edge, t.bg) >= 3, 'the edge of a box to type in');
    }
  });
}
test('words on a door are readable whatever colour the owner picks', () => {
  const src = /const shade = [\s\S]*?\]; \};/.exec(read('ui/app.js'))[0], shade = new Function(src + '; return shade;')();
  for (const c of ['#3b4fd8', '#0f766e', '#1f2a44', '#e0a21b', '#ffffff', '#000000', '#ff6838', '#7a7a7a', '#f5e663']) { const [bg, on] = shade(c); assert.ok(cr(bg, on) >= 4.5, `${c}: ${cr(bg, on).toFixed(2)}`); }
  assert.deepEqual(shade('red;}'), ['#0b3a33', '#fff'], 'a colour that is not one is never used');
});
test('the page and the Engine Room choose the same readable letter for an app with no picture', () => {
  const onto = new Function(/const onto = [\s\S]*?'#000'; \};/.exec(read('site/app.js'))[0] + '; return onto;')();
  const face = new Function(/const colourOf = [\s\S]*?\n/.exec(read('engine/engine.js'))[0] + /const face = [\s\S]*?'#000' \}; \};/.exec(read('engine/engine.js'))[0] + '; return face;')();
  for (const c of ['#f5e663', '#ffffff', '#000000', '#7a7a7a', '#3b4fd8']) { assert.ok(cr(c, { '#fff': '#ffffff', '#000': '#000000' }[onto(c)]) >= 4.5, c); assert.equal(face({ colour: c })['--on'], onto(c)); }
  for (const f of ['site/site.css', 'engine/engine.css']) assert.match(read(f), /\.ico\{[^}]*color:var\(--on,#fff\)/);
  assert.doesNotMatch(read('engine/engine.css'), /input:focus[^}]*outline:0/, 'the search box keeps its focus ring');
});
