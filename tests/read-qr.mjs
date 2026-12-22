// Reads a QR code out of a PNG in a real page, with a reader that has nothing to do with the maker (jsQR).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const lib = readFileSync(createRequire(import.meta.url).resolve('jsqr'), 'utf8');
let reader;
export async function readQr(browser, png) {
  if (!reader) { reader = await (await browser.newContext()).newPage(); await reader.setContent('<canvas></canvas>'); await reader.addScriptTag({ content: lib }); }
  return reader.evaluate(async (b64) => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, c.width, c.height); return window.jsQR(d.data, d.width, d.height)?.data || null; }, Buffer.from(png).toString('base64'));
}
