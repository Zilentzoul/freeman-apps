// Prints the CHANGELOG entry for one version as a single short paragraph (used for the release and the update banner).
import { readFileSync } from 'node:fs';
const v = process.argv[2];
const text = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const m = text.match(new RegExp(`## \\[${v.replace(/\./g, '\\.')}\\][^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`));
if (!m) { console.error(`No CHANGELOG entry for ${v}`); process.exit(1); }
console.log(m[1].split('\n').map(l => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean).join(' '));
