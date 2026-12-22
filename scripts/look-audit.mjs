/* The look audit: fails when a stylesheet picks up one of the habits that make an app look machine-made.
 *   - labels in spaced-out capitals (sentence case reads faster and looks calmer);
 *   - gradients as decoration (flat colour; hatching, loading shimmer and colour pickers are allowed below);
 *   - blurred see-through bars;
 *   - thick coloured stripes down the side of a card (a timetable cell may use one: there it says which subject).
 * Something that truly needs one of these goes in ALLOW with its reason.
 *   node scripts/look-audit.mjs */
import { readFileSync } from 'node:fs';
import { FILES, ALLOW } from './look-allow.mjs';
const bad = [], used = new Set();
for (const file of FILES) {
  const css = readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].split(';').pop().trim().replace(/\s+/g, ' '), body = m[2], line = css.slice(0, m.index + m[1].length).split('\n').length;
    const say = (kind, words) => {
      const k = Object.keys(ALLOW[kind] || {}).find((s) => sel.split(',').some((x) => x.trim().endsWith(s)));
      if (k) used.add(kind + k); else bad.push(`${file}:${line} ${sel.slice(0, 60)}: ${words}`);
    };
    if (/text-transform:\s*uppercase/.test(body)) say('capitals', 'a label in capitals; write it in sentence case');
    const ls = /letter-spacing:\s*(\d*\.?\d+)em/.exec(body); if (ls && Number(ls[1]) > .04) say('capitals', `letters spaced ${ls[1]}em apart`);
    if (/(?<!repeating-)(linear|radial|conic)-gradient\(/.test(body)) say('gradient', 'a gradient as decoration; use a flat colour');
    if (/backdrop-filter:\s*(?!none)/.test(body)) say('blur', 'a blurred see-through surface; use a solid one');
    if (/box-shadow:[^;]*inset [3-9]px 0 0/.test(body)) say('stripe', 'a thick coloured stripe down one side');
    if (/border-(left|inline-start):\s*[3-9]px/.test(body)) say('stripe', 'a thick coloured stripe down one side');
  }
}
for (const [kind, list] of Object.entries(ALLOW)) for (const k of Object.keys(list)) if (!used.has(kind + k)) bad.push(`look-allow.mjs: ${kind} "${k}" is no longer used; remove it`);
bad.forEach((b) => console.log('  ✗ ' + b));
console.log(bad.length ? `\n${bad.length} to put right` : '  ✓ no spaced capitals, decorative gradients, blurred bars or side stripes');
process.exit(bad.length ? 1 : 0);
