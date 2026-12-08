import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import { IDENTITY_AUTH_REFRESH } from '@intafaced/contracts/identity-auth-procedures';
import { callUrl } from '../shared/api-address';
import { BOOT_READS_GLOBAL, DESK_PATH_LIST, SYMBOL_SLOT, bootReadUrls } from './early-reads';

/** Where the layout preference lives (shared/preferences.ts, held equal by boot.test.ts); Simple unless it says Pro. */
export const VIEW_KEY = 'intafaced.customer.view.v1';
/** The paths that draw Home: `/` sends a signed-in person there, and a signed-out one sees the frame only until the app runs. */
const HOME_PATHS = ['/', '/home', '/home/'];
/** The longest the frame may stand in for the app: past it, #root shows whatever the app has (its own loading or error). */
const FRAME_CAP_MS = 8000;

/**
 * The boot script: a classic, same-origin file (the CSP allows no inline script) that runs before the app's module.
 * The look needs nothing from it: index.html's root carries data-look="lit" (Volt, the only look). On Simple Home's paths it marks the page (`data-boot="home"`), so
 * index.html's static frame shows and #root waits hidden, and it takes the mark off once Home's root is in #root, or
 * once #root shows something other than Home with no loading state left (a signed-out landing page, a refusal). Pro
 * Home has another layout, so it gets no frame (a Pro choice kept only on the account, not yet on this device, shows
 * the Simple frame until the app runs). It reads nothing but the path and the layout preference and
 * #root. On any error of its own, a resource that fails to load, an uncaught error or after FRAME_CAP_MS, it takes the
 * mark off, so a failed start shows the app's own state rather than a skeleton that never ends.
 *
 * It preloads nothing: measured on the phone profiles, fetching Home's chunk alongside the entry moved LCP by nothing
 * on fast 4G (CPU-bound) and made it later on slow 4G (the same bytes, competing with the entry).
 */
export const BOOT_SCRIPT = `(function () {
  var html = document.documentElement;
  // the frame leaves the page once it is done (or at once where it never shows), so nothing outside #root matches a
  // page's own selectors (issue 13567); the script runs in the head, before the frame is parsed
  var drop = function () {
    var go = function () {
      var frame = document.getElementById('boot-frame');
      if (frame) frame.remove();
    };
    if (document.readyState === 'loading') addEventListener('DOMContentLoaded', go);
    else go();
  };
  try {
    if (${JSON.stringify(HOME_PATHS)}.indexOf(location.pathname) < 0) return drop();
    var view = {};
    try { view = JSON.parse(localStorage.getItem(${JSON.stringify(VIEW_KEY)}) || '{}') || {}; } catch (e) {}
    if (view.layoutMode === 'pro') return drop();
    html.setAttribute('data-boot', 'home');
    // Home's root ends the frame; before it, the shell and its loading states ("Opening room…") are still the frame's
    // to cover, and any other content with no loading state left is not Home. Checked once per DOM batch, and the
    // watch ends with the frame
    var settle = function () {
      var root = document.getElementById('root');
      if (!root) return false;
      if (root.querySelector('[data-testid="if-home"]')) return true;
      return !root.querySelector('.loading') && root.textContent.trim() !== '';
    };
    var done = function () {
      html.removeAttribute('data-boot');
      drop();
      watch.disconnect();
      removeEventListener('error', done, true);
      clearTimeout(cap);
    };
    var watch = new MutationObserver(function () {
      if (settle()) done();
    });
    watch.observe(document, { childList: true, subtree: true, characterData: true });
    // a script or stylesheet that fails to load, or an uncaught error, ends the frame (capture: load errors don't bubble)
    addEventListener('error', done, true);
    var cap = setTimeout(done, ${FRAME_CAP_MS});
  } catch (e) {
    html.removeAttribute('data-boot');
    drop();
  }
})();
`;

/** The session refresh's cross-tab lock and the page's globals (session-restore.ts, shared/api.ts), held equal by boot.test.ts. */
export const REFRESH_LOCK = 'ifc-session-refresh';
export const EARLY_REFRESH_GLOBAL = '__ifcEarlyRefresh';
export const PRIMED_GLOBAL = '__ifcPrimed';
/** How long the boot script waits for an answer to begin, as the app's refresh does (session-restore.ts REFRESH_TIMEOUT_MS). */
const BOOT_WAIT_MS = 5000;

/**
 * On the desk's addresses, the boot script has a worker send the page's boot refresh, then, with its token, the desk's
 * opening reads (app/early-reads.ts). Measured on the desk bench's phone, the refresh waited behind the desk's 80 files
 * (cold) and the app's start (warm), and the reads behind it; and the page's own thread is busy for about a second
 * while the entry runs, so only a worker sends them at once. It sends what the app would: the refresh under the same
 * cross-tab lock, whose answer the app's first refresh takes (EARLY_REFRESH_GLOBAL); each read with that token, its
 * answer kept as the API client keys it, so the one part that asks for it takes it once (PRIMED_GLOBAL). On any failure
 * it sends nothing more, and what it has not answered goes out from the app as always.
 */
export function deskReadsWorker(): string {
  const urls = bootReadUrls();
  return `self.onmessage = function (event) {
  self.onmessage = null;
  var wanted = event.data && event.data.wanted;
  var timed = function (url, init) {
    var stop = new AbortController();
    var wait = setTimeout(function () { stop.abort(); }, ${BOOT_WAIT_MS});
    init.signal = stop.signal;
    return fetch(url, init).then(function (answer) {
      return answer.text().then(function (body) {
        clearTimeout(wait);
        return { status: answer.status, type: answer.headers.get('content-type'), id: answer.headers.get('x-request-id'), body: body };
      });
    }).catch(function () { clearTimeout(wait); return null; });
  };
  var send = function () {
    return timed(${JSON.stringify(callUrl(IDENTITY_AUTH_REFRESH, undefined))}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' });
  };
  var locks = self.navigator && self.navigator.locks;
  var refresh = locks && typeof locks.request === 'function'
    ? new Promise(function (resolve) {
        var ran = false;
        locks.request(${JSON.stringify(REFRESH_LOCK)}, function () { ran = true; var answer = send(); resolve(answer); return answer; })
          .catch(function () { if (!ran) resolve(send()); });
      })
    : send();
  refresh.then(function (answer) {
    var token = null;
    try {
      var data = answer && answer.status === 200 && JSON.parse(answer.body).result.data;
      if (data && typeof data.accessToken === 'string' && data.accessToken !== '') token = data.accessToken;
    } catch (e) {}
    self.postMessage({ kind: 'refresh', answer: answer, token: token });
    if (!token) return self.close();
    var get = function (url) {
      return timed(url, { method: 'GET', credentials: 'same-origin', headers: { authorization: 'Bearer ' + token } }).then(function (answer) {
        self.postMessage({ kind: 'read', url: url, answer: answer });
        return answer;
      });
    };
    var reads = ${JSON.stringify(urls.reads)};
    for (var i = 0; i < reads.length; i++) get(reads[i]);
    get(${JSON.stringify(urls.markets)}).then(function (answer) {
      var pick = null;
      try {
        var rows = answer && answer.status === 200 ? JSON.parse(answer.body).value : [];
        var perps = (Array.isArray(rows) ? rows : []).filter(function (m) { return m && m.kind === 'perpetual' && typeof m.symbol === 'string'; });
        pick = (perps.filter(function (m) { return m.symbol === wanted; })[0] || perps[0] || {}).symbol || null;
      } catch (e) {}
      if (!pick) return;
      var slot = new URLSearchParams({ s: pick }).toString().slice(2);
      var market = ${JSON.stringify(urls.market)}.map(function (url) { return url.split(${JSON.stringify(SYMBOL_SLOT)}).join(slot); });
      self.postMessage({ kind: 'market', urls: market });
      for (var j = 0; j < market.length; j++) get(market[j]);
    });
  });
};
`;
}

/** The page's side: starts the worker on the desk's addresses and keeps each answer where the app looks for it. */
export function deskReadsScript(workerUrl: string): string {
  const urls = bootReadUrls();
  return `(function () {
  try {
    if (${JSON.stringify(DESK_PATH_LIST)}.indexOf(location.pathname) < 0 || typeof Worker !== 'function' || typeof Map !== 'function') return;
    var page = window;
    var primed = page[${JSON.stringify(PRIMED_GLOBAL)}] || (page[${JSON.stringify(PRIMED_GLOBAL)}] = new Map());
    var settle;
    page[${JSON.stringify(EARLY_REFRESH_GLOBAL)}] = new Promise(function (resolve) { settle = resolve; });
    var waiting = {};
    var token = null;
    var response = function (answer) {
      if (!answer) return null;
      var headers = {};
      if (answer.type) headers['content-type'] = answer.type;
      if (answer.id) headers['x-request-id'] = answer.id;
      return new Response(answer.body, { status: answer.status, headers: headers });
    };
    var expect = function (url) {
      var entry = { at: performance.now() };
      entry.response = new Promise(function (resolve) { entry.resolve = resolve; });
      waiting[url] = entry;
      primed.set('same-origin ' + token + ' ' + url, { at: entry.at, response: entry.response });
    };
    var giveUp = function () {
      settle(null);
      for (var url in waiting) waiting[url].resolve(null);
      waiting = {};
    };
    var worker = new Worker(${JSON.stringify(workerUrl)});
    worker.onerror = giveUp;
    worker.onmessage = function (event) {
      var m = event.data || {};
      if (m.kind === 'refresh') {
        token = m.token;
        if (token) {
          page[${JSON.stringify(BOOT_READS_GLOBAL)}] = true;
          var reads = ${JSON.stringify([...urls.reads, urls.markets])};
          for (var i = 0; i < reads.length; i++) expect(reads[i]);
        }
        settle(response(m.answer));
      } else if (m.kind === 'market' && token) {
        for (var j = 0; j < m.urls.length; j++) expect(m.urls[j]);
      } else if (m.kind === 'read' && waiting[m.url]) {
        waiting[m.url].resolve(response(m.answer));
        delete waiting[m.url];
      }
    };
    worker.postMessage({ wanted: new URLSearchParams(location.search).get('symbol') });
  } catch (e) {}
})();
`;
}

/**
 * Publishes the boot script under /assets/ with its own content hash (immutable like every asset, and index.html's only
 * script outside the module graph is still a same-origin /assets/ file) and loads it in index.html's head, after the
 * title and ahead of the app's stylesheet and module.
 */
export function homeBoot(): Plugin {
  let base = '/';
  return {
    name: 'intafaced:home-boot',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      base = config.base;
    },
    generateBundle(_options, bundle) {
      const worker = deskReadsWorker();
      const workerName = `assets/boot-reads-${createHash('sha256').update(worker).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName: workerName, source: worker });
      const source = BOOT_SCRIPT + deskReadsScript(base + workerName);
      const fileName = `assets/boot-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName, source });
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset' || typeof html.source !== 'string') return this.error('home-boot: index.html is missing');
      if (!html.source.includes('</title>')) return this.error('home-boot: index.html has no <title>');
      html.source = html.source.replace('</title>', `</title>\n    <script src="${base}${fileName}"></script>`);
    },
  };
}
