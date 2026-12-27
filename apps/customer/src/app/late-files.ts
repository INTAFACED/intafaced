/**
 * A file that never comes, before anything of the app is here that could say so. A browser's request can stay open for good, and then the page stood there
 * as it was, without a word. The head script (`boot.ts`) runs this for every page. Once the app stands, it speaks for itself (`stopped.ts`,
 * `next/enter/late.ts`).
 *
 * A slow line isn't a dead one. So whatever is on its way goes on coming, and the missing files are asked for once more beside it, behind everything else.
 * If those are the ones that come, the page opens again and finds them in the browser's cache.
 */
import { ONCE_IN_MS, OPENED_AGAIN } from './stopped';

/** So long without any file of ours, or as long as all of them took so far where that is longer: the last ones are the largest. */
export const LATE_MS = 6_000;

/** `framed`: the desk's frame stands there, and the words belong in its middle. */
export const watchFiles = `function (framed) {
  var line, asked, over, looked = Infinity;
  function stands() {
    var root = document.getElementById('root');
    return over || (root && root.firstChild) || document.getElementById('stopped');
  }
  /** The files that this page asked for and doesn't have, and when the last one came. What the app fetches at rest, long after the one that hangs, isn't it. */
  function files() {
    var ours = /[/]assets[/]/, came = {}, last = 0, missing = [];
    performance.getEntriesByType('resource').forEach(function (one) {
      if (one.initiatorType === 'fetch' || !ours.test(one.name)) return;
      if (!(one.startTime > looked)) last = Math.max(last, one.responseEnd);
      came[one.name] = !(one.responseStatus > 399);
    });
    document.querySelectorAll('link,script').forEach(function (one) {
      var name = one.href || one.src;
      if (ours.test(name) && !came[name] && missing.indexOf(name) < 0) missing.push(name);
    });
    return { last: last, missing: missing };
  }
  function say(words) {
    line = document.querySelector('.opening');
    if (framed) line.style.cssText = 'z-index:2;top:50%;left:50%;transform:translate(-50%,-50%);gap:12px;padding:10px 16px;border-radius:5px;background:#131415;box-shadow:0 0 0 1px rgb(233 239 237 / 0.1);white-space:nowrap';
    line.lastChild.textContent = words;
  }
  function reload() { location.reload(); }
  /** Once a minute at most: whatever hangs again right after that would open the page for ever. */
  function open() {
    try {
      if (Date.now() - sessionStorage.getItem('${OPENED_AGAIN}') < ${ONCE_IN_MS}) return lost();
      sessionStorage.setItem('${OPENED_AGAIN}', Date.now());
    } catch (e) { return lost(); }
    reload();
  }
  function lost() {
    if (stands()) return;
    over = true;
    say(navigator.onLine === false ? 'You are offline.' : 'INTAFACED isn’t opening.');
    var again = document.createElement('button');
    again.type = 'button';
    again.textContent = 'Try again';
    again.style.cssText = 'height:' + (framed ? 28 : 44) + 'px;padding:0 1.2em;border:1px solid rgb(247 251 249 / 0.3);border-radius:5px;background:rgb(247 251 249 / 0.05);color:#f7fbf9;font:inherit;cursor:pointer';
    again.addEventListener('click', reload);
    line.append(again);
    addEventListener('online', reload, { once: true });
  }
  function look() {
    if (stands()) return;
    var now = files(), wait = now.last + Math.max(${LATE_MS}, now.last) - performance.now();
    looked = performance.now();
    if (wait > 0) return void setTimeout(look, wait);
    // With all of them here it is the app's turn.
    if (!now.missing.length) return;
    if (asked) {
      // Nothing comes on any connection. The page itself would wait behind whatever hangs there.
      window.stop();
      return open();
    }
    asked = true;
    say('Some files haven’t arrived. Asking again…');
    setTimeout(look, ${LATE_MS});
    Promise.all(now.missing.map(function (name) {
      return fetch(name, { cache: 'reload', priority: 'low' }).then(function (file) {
        if (file.status > 499) throw file;
        return file.blob();
      });
    })).then(function () { if (!stands() && files().missing.length) open(); }, lost);
  }
  setTimeout(look, ${LATE_MS});
}`;
