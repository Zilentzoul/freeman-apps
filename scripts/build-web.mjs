// Builds dist/ for Netlify and Cloudflare Pages: the LetxCode Apps page at the root and the Engine Room at /engine/,
// with the security headers both hosts read from _headers.   node scripts/build-web.mjs
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
const out = new URL('../dist/', import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(new URL('../site/', import.meta.url), out, { recursive: true });
cpSync(new URL('../ui/icon.png', import.meta.url), new URL('icon.png', out));
cpSync(new URL('../ui/fonts/', import.meta.url), new URL('fonts/', out), { recursive: true });
cpSync(new URL('../engine/', import.meta.url), new URL('engine/', out), { recursive: true });
for (const to of ['', 'engine/']) {   // one maker of QR codes for the launcher, the page and the Engine Room
  cpSync(new URL('../ui/qr.js', import.meta.url), new URL(`${to}qr.js`, out));
  cpSync(new URL('../ui/vendor/', import.meta.url), new URL(`${to}vendor/`, out), { recursive: true });
}
export const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' https: data:", "font-src 'self'",
  "connect-src 'self' https://vzxizzehiqqtnurjqzoj.supabase.co https://api.github.com",
  "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');
writeFileSync(new URL('_headers', out), `/*
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Content-Security-Policy: ${CSP}
/engine/*
  X-Robots-Tag: noindex, nofollow
  Cache-Control: no-cache
/sw.js
  Cache-Control: no-cache
`);
writeFileSync(new URL('robots.txt', out), 'User-agent: *\nAllow: /\n');
console.log('dist/ built');
