/* The keyboard on an iPhone and an iPad. The same file is in every app; it does nothing on any other device.
   An app opened from the Home Screen can be left without its keyboard: a tap puts the cursor in the box and nothing comes up. It happens when a page puts the cursor in a box by
   itself before anybody has touched it, and when the app was away and comes back. iOS shows the keyboard only for a cursor that is placed inside a tap. So:
   1. nothing puts the cursor in a box to type in before the first touch (it could only enlarge the page, never bring the keyboard);
   2. a box lets go of the cursor when the app goes to the background;
   3. when a box is tapped and no keyboard is in sight, the cursor is placed again, inside that same tap. Never while somebody is writing. */
(() => {
  'use strict';
  if (!(/iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1))) return;
  const TYPED = 'textarea, input:not([type]), ' + ['text', 'search', 'email', 'password', 'tel', 'url', 'number'].map(t => `input[type="${t}"]`).join(', ');
  const own = HTMLElement.prototype.focus, v = window.visualViewport, home = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const box = e => !!e?.matches?.(TYPED) && !e.readOnly && !e.disabled && e.inputMode !== 'none';
  let touched = false, before = null, wrote = null, gone = true, tall = 0, wide = 0;
  // how much of the page is in sight, measured against the most there has been since the phone was last turned
  const away = () => { if (!v) return true; const h = v.height * (v.scale || 1); if (innerWidth !== wide) { wide = innerWidth; tall = 0; } tall = Math.max(tall, h, document.documentElement.clientHeight); return h > tall - 120; };
  HTMLElement.prototype.focus = function (o) { return !touched && box(this) ? undefined : own.call(this, o); };
  addEventListener('keydown', () => { touched = true; }, true);   // a keyboard of its own
  addEventListener('touchstart', () => { touched = true; before = document.activeElement; gone = away(); }, { capture: true, passive: true });
  addEventListener('input', ev => { wrote = ev.target; }, true); addEventListener('focusout', () => { wrote = null; }, true);
  if (home) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && box(document.activeElement)) document.activeElement.blur(); });
  addEventListener('click', ev => {
    const e = ev.target; if (!box(e) || !gone || wrote === e || !away()) return;
    if (document.activeElement !== e) { own.call(e, { preventScroll: true }); return; }
    if (!home && before !== e) return;   // in Safari the phone's own way works; there only a box that had the cursor already is helped
    let a = null, b = null; try { a = e.selectionStart; b = e.selectionEnd; } catch { /* an email or a number box doesn't tell */ }
    e.blur(); own.call(e, { preventScroll: true }); if (a !== null) try { e.setSelectionRange(a, b); } catch { /* as above */ }
  }, true);
})();

/* The opening: the mark forms, the name comes, then the mark goes to its place in the page behind it. Shared by the LetxCode sites and the Hub; the look is in open.css.
   The page never waits for this and does not know about it. If this file fails, the stylesheet alone takes the cover away.
   On the cover: data-ready = what must be on the page first, data-to = where the mark lives, data-name = the element whose words are the name (remembered for next time). */
(function () {
  'use strict';
  var box = document.getElementById('launch'), root = document.documentElement; if (!box) return;
  var $ = function (s) { return s ? document.querySelector(s) : null; }, KEY = 'opening-name';
  // each time it is opened. Not on a reload or the back button, not from another page of the same site, and not for somebody who came by a link to one part: they have somewhere to be
  var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0], how = nav ? nav.type : 'navigate';
  var plain = Array.from(new URLSearchParams(location.search).keys()).every(function (k) { return /^(from|source|src|ref|v|fbclid|utm_\w+)$/.test(k); }) && /^(#\/?)?$/.test(location.hash.replace(box.dataset.home || '#', '#'));
  if (how !== 'navigate' || document.referrer.indexOf(location.origin + '/') === 0 || !plain) { box.remove(); return; }
  try { var kept = box.dataset.name && localStorage.getItem(KEY); if (kept) box.querySelector('.launch-name').textContent = kept.slice(0, 60); } catch (e) { /* private window */ }
  root.classList.add('launching'); if (getComputedStyle(box).position !== 'fixed') { root.classList.remove('launching'); box.remove(); return; }   // its stylesheet did not come
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches, MARK_MS = still ? 0 : 960, formed = false, drawn = false, gone = false, waited = false, watch = new MutationObserver(look);
  function leave() {
    if (gone) return; gone = true; watch.disconnect(); removeEventListener('keydown', skip, true);
    var end = function () { root.classList.remove('launching'); box.remove(); try { var n = $(box.dataset.name), t = n && n.textContent.trim(); if (t) localStorage.setItem(KEY, t); } catch (e) { /* private window */ } };
    var mark = box.querySelector('.launch-mark'), to = $(box.dataset.to), a = mark.getBoundingClientRect(), b = to && to.getBoundingClientRect(); if (still || !box.animate) return end();
    var goes = b && b.width > 0 && b.top >= 0 && b.top < innerHeight, T = waited ? 260 : 460, keep = 'forwards';
    if (goes) mark.animate([{ transform: 'none' }, { transform: 'translate(' + (b.left + b.width / 2 - a.left - a.width / 2) + 'px,' + (b.top + b.height / 2 - a.top - a.height / 2) + 'px) scale(' + b.width / a.width + ')' }], { duration: T, easing: 'cubic-bezier(.65,0,.2,1)', fill: keep });
    else mark.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(1.08)' }], { duration: 300, easing: 'ease-out', fill: keep });
    box.querySelectorAll('.launch-words,.launch-wait').forEach(function (e) { e.animate([{ opacity: getComputedStyle(e).opacity }, { opacity: 0 }], { duration: 160, fill: keep }); });
    box.querySelector('.launch-bg').animate([{ opacity: 1 }, { opacity: 0 }], { duration: goes ? T - 60 : 300, delay: goes ? 60 : 0, easing: 'ease-out', fill: 'both' }); setTimeout(end, goes ? T + 10 : 310);
  }
  function look() { if (!drawn && $(box.dataset.ready)) drawn = true; if (drawn && formed) leave(); }
  function skip() { if (root.classList.contains('launch-held')) return; formed = true; look(); }   // a tap or a key: the page as soon as there is one
  function seen() { return document.visibilityState === 'visible' && !document.prerendering; }
  function begin() { root.classList.remove('launch-held'); requestAnimationFrame(function () { setTimeout(function () { waited = !drawn; skip(); }, MARK_MS); }); }
  if (seen()) begin(); else { root.classList.add('launch-held'); var now = function () { if (!seen()) return; document.removeEventListener('visibilitychange', now); document.removeEventListener('prerenderingchange', now); begin(); }; document.addEventListener('visibilitychange', now); document.addEventListener('prerenderingchange', now); }
  box.addEventListener('click', skip); addEventListener('keydown', skip, true); document.addEventListener('DOMContentLoaded', look); watch.observe(root, { childList: true, subtree: true });
})();
