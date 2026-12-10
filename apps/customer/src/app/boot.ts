import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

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

/** The desk's addresses (way-in.ts DESK_PATH, and /trade/perps, which forwards there) and the screen they draw (screens.ts). */
const DESK_PATHS = ['/trade/futures', '/trade/perps'];
const DESK_SCREEN = /\/src\/features\/trade\/screen\/futures\/index\.tsx$/;

type BundleChunk = {
  type: 'chunk';
  fileName: string;
  isEntry?: boolean;
  facadeModuleId?: string | null;
  imports?: string[];
  viteMetadata?: { importedCss?: Set<string> };
};

/**
 * The files the desk's screen needs before it draws (its chunk, every chunk it imports, and their stylesheets), from the
 * build's own bundle, less what the entry already loads. Empty when the bundle has no desk screen.
 */
export function deskFiles(bundle: Record<string, { type: string }>): string[] {
  const chunks = Object.values(bundle).filter((c): c is BundleChunk => c.type === 'chunk');
  const desk = chunks.find((c) => DESK_SCREEN.test(c.facadeModuleId ?? ''));
  if (!desk) return [];
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const walk = (c: BundleChunk | undefined, into: Set<string>) => {
    if (!c || into.has(c.fileName)) return;
    into.add(c.fileName);
    for (const name of c.imports ?? []) walk(byName.get(name), into);
  };
  const entry = new Set<string>();
  for (const c of chunks) if (c.isEntry) walk(c, entry);
  const files = new Set<string>();
  walk(desk, files);
  const js = [...files].filter((f) => !entry.has(f));
  const css = js.flatMap((f) => [...(byName.get(f)?.viteMetadata?.importedCss ?? [])]);
  return [...js, ...css];
}

/**
 * On the desk's addresses, the entry script's first line asks for the desk's own files, so they download while the
 * entry runs. Without it they are asked for only once the entry has run, and the link sits idle meanwhile; asked for
 * any earlier, they share the link with the entry and hold it back. One line, so the entry's map stays true past it.
 */
export function deskPreloadScript(base: string, files: readonly string[]): string {
  if (files.length === 0) return '';
  const paths = JSON.stringify(DESK_PATHS);
  const list = JSON.stringify(files.map((f) => base + f));
  return `(function(){try{if(${paths}.indexOf(location.pathname)<0)return;var f=${list};for(var i=0;i<f.length;i++){var l=document.createElement('link');if(f[i].slice(-4)==='.css'){l.rel='preload';l.as='style'}else{l.rel='modulepreload';l.crossOrigin=''}l.href=f[i];document.head.appendChild(l)}}catch(e){}})();`;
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
      const entry = Object.values(bundle).find((c) => c.type === 'chunk' && (c as BundleChunk).isEntry) as
        (BundleChunk & { code: string }) | undefined;
      const preload = deskPreloadScript(base, deskFiles(bundle));
      if (entry && preload) entry.code = preload + entry.code;
      const source = BOOT_SCRIPT;
      const fileName = `assets/boot-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName, source });
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset' || typeof html.source !== 'string') return this.error('home-boot: index.html is missing');
      if (!html.source.includes('</title>')) return this.error('home-boot: index.html has no <title>');
      html.source = html.source.replace('</title>', `</title>\n    <script src="${base}${fileName}"></script>`);
    },
  };
}
