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
 * On the desk's addresses, the boot script sends the page's boot refresh itself, then, with its token, the desk's
 * opening reads (app/early-reads.ts): measured on the desk bench's phone, the refresh waited behind the desk's 80 files
 * and the reads behind the app's start, about 2 s warm and 3.7 s cold. It sends what the app would: the refresh under
 * the same cross-tab lock, which the app's first refresh then takes (EARLY_REFRESH_GLOBAL); each read keyed as the API
 * client keys it, so the one part that asks for it takes it once, within the client's 10 s (PRIMED_GLOBAL). It keeps no
 * token beyond those calls, writes nothing, and on any error of its own sends nothing more: the app sends as always.
 */
export function deskReadsScript(): string {
  const urls = bootReadUrls();
  return `(function () {
  try {
    if (${JSON.stringify(DESK_PATH_LIST)}.indexOf(location.pathname) < 0 || typeof fetch !== 'function' || typeof Map !== 'function') return;
    var page = window;
    var primed = page[${JSON.stringify(PRIMED_GLOBAL)}] || (page[${JSON.stringify(PRIMED_GLOBAL)}] = new Map());
    var timed = function (url, init) {
      var stop = new AbortController();
      var wait = setTimeout(function () { stop.abort(); }, ${BOOT_WAIT_MS});
      init.signal = stop.signal;
      return fetch(url, init).then(
        function (answer) { clearTimeout(wait); return answer; },
        function () { clearTimeout(wait); return null; }
      );
    };
    var send = function () {
      return timed(${JSON.stringify(callUrl(IDENTITY_AUTH_REFRESH, undefined))}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' });
    };
    var locks = navigator.locks;
    var refresh = locks && typeof locks.request === 'function'
      ? new Promise(function (resolve) {
          var ran = false;
          locks.request(${JSON.stringify(REFRESH_LOCK)}, function () { ran = true; var answer = send(); resolve(answer); return answer; })
            .catch(function () { if (!ran) resolve(send()); });
        })
      : send();
    page[${JSON.stringify(EARLY_REFRESH_GLOBAL)}] = refresh;
    refresh.then(function (answer) { return answer && answer.ok ? answer.clone().json() : null; }).then(function (body) {
      var token = body && body.result && body.result.data && body.result.data.accessToken;
      if (typeof token !== 'string' || token === '') return;
      var get = function (url) {
        var answer = timed(url, { method: 'GET', credentials: 'same-origin', headers: { authorization: 'Bearer ' + token } });
        primed.set('same-origin ' + token + ' ' + url, { at: performance.now(), response: answer });
        return answer;
      };
      page[${JSON.stringify(BOOT_READS_GLOBAL)}] = true;
      get(${JSON.stringify(urls.markets)}).then(function (answer) { return answer && answer.ok ? answer.clone().json() : null; }).then(function (list) {
        var rows = list && Array.isArray(list.value) ? list.value : [];
        var wanted = new URLSearchParams(location.search).get('symbol');
        var perps = rows.filter(function (m) { return m && m.kind === 'perpetual' && typeof m.symbol === 'string'; });
        var pick = perps.filter(function (m) { return m.symbol === wanted; })[0] || perps[0];
        if (!pick) return;
        var slot = new URLSearchParams({ s: pick.symbol }).toString().slice(2);
        var market = ${JSON.stringify(urls.market)};
        for (var j = 0; j < market.length; j++) get(market[j].split(${JSON.stringify(SYMBOL_SLOT)}).join(slot));
        if (page.${DESK_PRELOAD}) page.${DESK_PRELOAD}();
      }).catch(function () {});
      // The venue's markets went first: the market's own reads wait on its answer (early-reads.ts).
      var reads = ${JSON.stringify(urls.reads)};
      for (var i = 0; i < reads.length; i++) get(reads[i]);
    }).catch(function () {});
  } catch (e) {}
})();
`;
}

/**
 * Publishes the boot script under /assets/ with its own content hash (immutable like every asset, and index.html's only
 * script outside the module graph is still a same-origin /assets/ file) and loads it in index.html's head, after the
 * title and ahead of the app's stylesheet and module.
 */
const DESK_PRELOAD = '__ifcDeskPreload';
/**
 * On the desk's addresses, the desk's own files (its route chunk, every chunk it imports that the entry does not, their
 * styles and the chart library) are fetched as soon as the boot reads are out, or 1.5 s in: the phone's link is then
 * never idle while the entry runs or before the route asks for them.
 */
export function deskPreloadScript(files: string[]): string {
  return `(function () {
  try {
    if (${JSON.stringify(DESK_PATH_LIST)}.indexOf(location.pathname) < 0) return;
    var done = false;
    var go = window.${DESK_PRELOAD} = function () {
      if (done) return;
      done = true;
      var files = ${JSON.stringify(files)};
      for (var i = 0; i < files.length; i++) {
        var l = document.createElement('link');
        if (/\\.css$/.test(files[i])) { l.rel = 'preload'; l.as = 'style'; } else l.rel = 'modulepreload';
        l.href = files[i];
        document.head.appendChild(l);
      }
    };
    setTimeout(go, 1500);
  } catch (e) {}
})();
`;
}
type Chunk = {
  type: 'chunk';
  fileName: string;
  isEntry: boolean;
  facadeModuleId: string | null;
  imports: string[];
  viteMetadata?: { importedCss: Set<string> };
};
/** The desk route's chunk and every chunk it statically imports that the entry's closure does not, with their styles. */
export function deskFiles(bundle: Record<string, { type: string }>, base: string): string[] {
  const chunks = Object.values(bundle).filter((c): c is Chunk => c.type === 'chunk') as Chunk[];
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const closure = (start: Chunk[], out = new Set<string>()) => {
    const walk = (c: Chunk | undefined) => {
      if (!c || out.has(c.fileName)) return;
      out.add(c.fileName);
      for (const i of c.imports) walk(byName.get(i));
    };
    start.forEach(walk);
    return out;
  };
  const entry = closure(chunks.filter((c) => c.isEntry));
  const route = chunks.filter((c) =>
    /src\/screens\/trade\/futures\/index\.tsx$|lightweight-charts\.standalone\.production\.js$/.test(c.facadeModuleId ?? ''),
  );
  const files = [...closure(route)].filter((f) => !entry.has(f));
  const css = files.flatMap((f) => [...(byName.get(f)?.viteMetadata?.importedCss ?? [])]);
  return [...new Set([...css, ...files])].map((f) => base + f);
}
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
      const source = BOOT_SCRIPT + deskPreloadScript(deskFiles(bundle, base)) + deskReadsScript();
      const fileName = `assets/boot-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName, source });
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset' || typeof html.source !== 'string') return this.error('home-boot: index.html is missing');
      if (!html.source.includes('</title>')) return this.error('home-boot: index.html has no <title>');
      html.source = html.source.replace('</title>', `</title>\n    <script src="${base}${fileName}"></script>`);
    },
  };
}
