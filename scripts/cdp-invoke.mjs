// Test helper: evaluate an expression in LetxCode Apps' own window through WebView2's debugging port.
// node scripts/cdp-invoke.mjs <port> "<expression>"   (Node 22: global fetch and WebSocket)
const [port, expr] = process.argv.slice(2);
let pages = [];
for (let i = 0; i < 40 && !pages.length; i++) {
  try { pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(p => p.type === 'page' && /tauri\.localhost/.test(p.url)); }
  catch { /* not up yet */ }
  if (!pages.length) await new Promise(r => setTimeout(r, 500));
}
if (!pages.length) { console.log('no LetxCode Apps page on the debugging port'); process.exit(2); }
const ws = new WebSocket(pages[0].webSocketDebuggerUrl);
const timer = setTimeout(() => { console.log('no answer within 25 s (the call is stuck)'); process.exit(3); }, 25000);
ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id !== 1) return;
  clearTimeout(timer);
  console.log(JSON.stringify(m.result?.result?.value ?? m.result ?? m.error));
  process.exit(0);
};
