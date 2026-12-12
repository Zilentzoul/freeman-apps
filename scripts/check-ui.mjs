// Checks the launcher window's files: every file it loads exists, nothing comes from another site, no emoji,
// every button says what it does, and the built-in list of apps is valid.
import { readFileSync, existsSync } from 'node:fs';
const ui = new URL('../ui/', import.meta.url);
const html = readFileSync(new URL('index.html', ui), 'utf8');
const css = readFileSync(new URL('app.css', ui), 'utf8');
const js = readFileSync(new URL('app.js', ui), 'utf8');
const fail = [];
for (const [, ref] of html.matchAll(/(?:src|href)="([^"]+)"/g)) if (!existsSync(new URL(ref, ui))) fail.push(`missing ${ref}`);
for (const [, ref] of css.matchAll(/url\(([^)]+)\)/g)) if (!existsSync(new URL(ref.replace(/["']/g, ''), ui))) fail.push(`missing ${ref}`);
if (/https?:\/\/(?!ffasante\.)/.test(html + css)) fail.push('a file loads something from another site');
if (/\p{Extended_Pictographic}/u.test(html + css + js)) fail.push('emoji found');
for (const b of ['OK', 'Yes', 'Submit', 'Go', 'Delete', 'Remove', 'Clear']) if (new RegExp(`>\\s*${b}\\s*<`).test(html)) fail.push(`vague button "${b}"`);
const cat = JSON.parse(readFileSync(new URL('apps.json', ui), 'utf8'));
if (!Array.isArray(cat.apps) || cat.apps.length < 2) fail.push('apps.json has fewer than 2 apps');
for (const a of cat.apps || []) for (const k of ['id', 'name', 'open', 'icon']) if (!a[k]) fail.push(`${a.id || '?'} has no ${k}`);
for (const a of cat.apps || []) if (!/^https:\/\//.test(a.open)) fail.push(`${a.id} opens a non-https address`);
if (fail.length) { console.error(fail.join('\n')); process.exit(1); }
console.log(`UI check passed: ${cat.apps.length} apps, no missing files.`);
