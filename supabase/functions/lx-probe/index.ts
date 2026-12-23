// lx-probe: the Engine Room's "Look it up". Reads a new app's details from its link, for LetxCode's owner only.
// The logic is in probe-core.mjs (tested in Node: tests/probe.test.mjs); this file is the Deno wrapper.
// Env (set by Supabase): SUPABASE_URL, SUPABASE_ANON_KEY. Env (set by us): LX_ENGINE_ORIGINS, a comma-separated
// list of the Engine Room's addresses allowed to call it from a browser.
import { probe } from './probe-core.mjs';

// The Engine Room's and the Hub's own addresses, plus any listed in LX_ENGINE_ORIGINS. (CORS only decides which pages may read the
// answer; every call still needs the owner's sign-in.)
const ORIGINS = ['https://letxcode-apps.netlify.app', 'https://letxcode-apps.pages.dev',
  'https://hub-e.netlify.app', 'https://hub-e.pages.dev',
  ...(Deno.env.get('LX_ENGINE_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)];

function headersFor(origin: string): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (ORIGINS.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'authorization, apikey, content-type, x-client-info';
    h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    h['Vary'] = 'Origin';
  }
  return h;
}

const answer = (status: number, body: unknown, origin: string) =>
  new Response(JSON.stringify(body), { status, headers: headersFor(origin) });

// Addresses for a host: Deno's resolver where the runtime has it, else DNS over HTTPS (Cloudflare).
async function resolve(host: string): Promise<string[]> {
  const out: string[] = [];
  // deno-lint-ignore no-explicit-any
  const d = Deno as any;
  if (typeof d.resolveDns === 'function') {
    for (const t of ['A', 'AAAA']) {
      try { out.push(...(await d.resolveDns(host, t))); } catch { /* none of this kind */ }
    }
    if (out.length) return out;
  }
  for (const t of ['A', 'AAAA']) {
    try {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${t}`,
        { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) });
      const j = await r.json();
      for (const a of j.Answer ?? []) if (a.type === 1 || a.type === 28) out.push(String(a.data));
    } catch { /* try the next kind */ }
  }
  return out;
}

async function isOwner(auth: string): Promise<boolean> {
  if (!/^Bearer \S+$/.test(auth)) return false;
  try {
    const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/lx_is_owner`, {
      method: 'POST',
      headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '', Authorization: auth, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(5000),
    });
    return r.ok && (await r.json()) === true;
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  if (req.method === 'OPTIONS') return new Response(null, { status: ORIGINS.includes(origin) ? 204 : 403, headers: headersFor(origin) });
  if (req.method !== 'POST') return answer(405, { error: 'BAD_REQUEST: Use POST.' }, origin);
  if (!(await isOwner(req.headers.get('authorization') ?? ''))) {
    return answer(401, { error: 'NOT_OWNER: Only LetxCode\'s owner can look up apps. Sign in again.' }, origin);
  }
  let url = '';
  try {
    const text = await req.text();
    if (text.length > 4000) throw new Error();
    url = String(JSON.parse(text).url ?? '');
  } catch {
    return answer(400, { error: 'BAD_URL: Send the app\'s link.' }, origin);
  }
  try {
    return answer(200, await probe(url, { fetch, resolve }), origin);
  } catch (e) {
    const msg = String((e as Error)?.message ?? '');
    if (/^(BAD_URL|PRIVATE|TOO_BIG|UNREACHABLE): /.test(msg)) return answer(400, { error: msg }, origin);
    console.error('lx-probe', e);
    return answer(500, { error: 'SERVER: The lookup failed on our side. Try again in a moment.' }, origin);
  }
});
