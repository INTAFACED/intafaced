import { createHash } from 'node:crypto';
import type { Plugin, Rolldown } from 'vite';
import { DESK_OUTLINE_KEY } from './desk-outline';
import { DESK_PATHS } from './desk-paths';
import { ASKING, FRONT_MEMORY } from './front';

const HOME_PATHS = ['/', '/home', '/home/'];
const FRAME_CAP_MS = 8000;

const deskOutlineScript = `
    if (${JSON.stringify([...DESK_PATHS])}.indexOf(location.pathname) >= 0) {
      drop();
      var kept = JSON.parse(localStorage.getItem(${JSON.stringify(DESK_OUTLINE_KEY)}) || 'null');
      var asked = new URLSearchParams(location.search);
      var plain = Array.from(asked.keys()).every(function (name) { return name === 'symbol' || name === 'layout'; });
      var sameLayout = !asked.get('layout') || (kept && asked.get('layout') === kept.layout);
      var sameWindow = kept && kept.width === innerWidth && kept.height === innerHeight;
      if (!plain || !sameLayout || !sameWindow || html.getAttribute('data-product') !== 'desktop') return;
      var draw = function (surface) {
        var part = document.createElement('div');
        Object.assign(part.style, surface.look, {
          position: 'fixed',
          left: surface.box[0] + 'px',
          top: surface.box[1] + 'px',
          width: surface.box[2] + 'px',
          height: surface.box[3] + 'px',
        });
        return part;
      };
      var outline = document.createElement('div');
      outline.id = 'desk-outline';
      outline.setAttribute('aria-hidden', 'true');
      Object.assign(outline.style, { position: 'fixed', inset: '0', zIndex: '2147483647', backgroundColor: kept.room.look.backgroundColor });
      [kept.room].concat(kept.panels).forEach(function (surface) { outline.append(draw(surface)); });
      html.append(outline);
      var hold = function (visibility) {
        var root = document.getElementById('root');
        if (root && root.style.visibility !== visibility) root.style.visibility = visibility;
        return root;
      };
      var reveal = function () {
        outline.remove();
        hold('');
        follow.disconnect();
        removeEventListener('error', failed, true);
        clearTimeout(limit);
      };
      var failed = function (event) {
        if (!event.target || event.target.nodeName !== 'IMG') reveal();
      };
      var stands = function () {
        var root = hold('hidden');
        if (!root) return false;
        var panel = root.querySelector('.pd-slot[data-panel]');
        if (panel) return panel.getBoundingClientRect().width > 0;
        if (root.querySelector('[role="alert"], [data-venue-reconnecting]')) return true;
        var screen = root.querySelector('main') || root;
        return !root.querySelector('.loading, .room-loading, [aria-busy="true"]') && screen.textContent.trim() !== '';
      };
      var twoFramesOn = function () {
        if (outline.isConnected && stands()) reveal();
      };
      var follow = new MutationObserver(function () {
        if (stands()) requestAnimationFrame(function () { requestAnimationFrame(twoFramesOn); });
      });
      follow.observe(document, { childList: true, subtree: true, characterData: true });
      addEventListener('error', failed, true);
      var limit = setTimeout(reveal, ${FRAME_CAP_MS});
      return;
    }`;

/** The head script of a page whose old front needs these style sheets. */
export const bootScript = (oldSheets: readonly string[]) => `(function () {
  var html = document.documentElement;
  // the product whose colours and sizes the frame is drawn in, until the app follows it (shared/product.ts)
  html.setAttribute('data-product', matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'phone');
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
  // the server gave this browser's account the new front last time: the page asks again before it draws (front.ts)
  var asking = false;
  try {
    asking = localStorage.getItem('${FRONT_MEMORY}') === 'next';
  } catch (e) {}
  if (asking) {
    // no old sheet, no old look, no old picture of Home; main.tsx goes by this mark, so the two can't disagree
    html.setAttribute('${ASKING}', '');
    html.removeAttribute('data-look');
    html.removeAttribute('data-product');
    return drop();
  }
  // written while the head is parsed, so they hold the first paint back exactly as links in the page would
  ${JSON.stringify(oldSheets)}.forEach(function (href) {
    document.write('<link rel="stylesheet" crossorigin href="' + href + '">');
  });
  try {
    ${deskOutlineScript}
    if (${JSON.stringify(HOME_PATHS)}.indexOf(location.pathname) < 0) return drop();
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
export const BOOT_SCRIPT = bootScript([]);

const OLD_FRONT = /\/src\/app\/old-front\.tsx$/;
const NEXT_FRONT = /\/src\/next\/boot\.tsx$/;
const PAGE = /\/src\/main\.tsx$/;
const DOOR = /\/src\/app\/next-door\.ts$/;
const HOME_SCREEN = /\/src\/features\/home\/screen\/index\.tsx$/;
const DESK_SHELL = /\/src\/features\/trade\/screen\/perps\/DeskShell\.tsx$/;
const FUTURES_SCREEN = /\/src\/features\/trade\/screen\/futures\/index\.tsx$/;
const MONEY_SCREEN = /\/src\/features\/money\/screen\/index\.tsx$/;
const PROTOCOL_ROUTES = /\/src\/features\/protocol\/ProtocolRoutes\.tsx$/;
const SKIP_ROOM_GROUP = /\.css(?:\?|$)|\/node_modules\/lightweight-charts\//;

/** What the old front loads at its start: its sheets, and its scripts with those they import. */
function oldFrontFiles(bundle: Rolldown.OutputBundle): { sheets: string[]; scripts: string[] } {
  const sheets = new Set<string>();
  const scripts = new Set<string>();
  const add = (chunk: Rolldown.OutputChunk) => {
    if (scripts.has(chunk.fileName)) return;
    scripts.add(chunk.fileName);
    for (const name of chunk.imports) {
      const imported = bundle[name];
      if (imported?.type === 'chunk') add(imported);
    }
    for (const sheet of chunk.viteMetadata?.importedCss ?? []) sheets.add(sheet);
  };
  for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk' && chunk.moduleIds.some((id) => OLD_FRONT.test(id))) add(chunk);
  return { sheets: [...sheets], scripts: [...scripts] };
}

/**
 * The way from the new front to the old one, file by file, or null when no file of the new front loads the old one, not even
 * later. Two fronts in one page are two sign-ins, and each one's renewal ends the other's: every order is refused.
 */
export function wayToTheOldFront(bundle: Rolldown.OutputBundle): string[] | null {
  const holds = (name: string, front: RegExp) => {
    const file = bundle[name];
    return file?.type === 'chunk' && file.moduleIds.some((id) => front.test(id));
  };
  const from = new Map<string, string | null>();
  for (const name of Object.keys(bundle)) if (holds(name, NEXT_FRONT)) from.set(name, null);
  // a Map also walks what is added on the way
  for (const name of from.keys()) {
    if (holds(name, OLD_FRONT)) {
      const way: string[] = [];
      for (let at: string | null | undefined = name; at; at = from.get(at)) way.unshift(at);
      return way;
    }
    const file = bundle[name];
    if (file?.type !== 'chunk') continue;
    for (const next of [...file.imports, ...file.dynamicImports]) if (!from.has(next)) from.set(next, name);
  }
  return null;
}

/**
 * One file for what the old front starts with, as before the new one existed, and one for what both fronts start with,
 * so that opening the new front never brings an old module or sheet along.
 */
export function frontChunks(): Rolldown.CodeSplittingGroup[] {
  type Graph = {
    old: Set<string>;
    next: Set<string>;
    home: Set<string>;
    desk: Set<string>;
    money: Set<string>;
    protocol: Set<string>;
    entries: Set<string>;
  };
  let graph: Graph | null = null;
  const reach = (from: string, ctx: Rolldown.ChunkingContext, later = false) => {
    const seen = new Set<string>();
    const queue = [from];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      const info = ctx.getModuleInfo(id);
      queue.push(...(info?.importedIds ?? []), ...((later && info?.dynamicallyImportedIds) || []));
    }
    return seen;
  };
  const resolve = (id: string, ctx: Rolldown.ChunkingContext): Graph | null => {
    if (!graph) {
      const roots = new Map<string, string>();
      const seen = new Set<string>();
      const queue = [id];
      // Walk the connected module graph once to locate both fronts and the main old-front room entries.
      for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
        if (seen.has(at)) continue;
        seen.add(at);
        if (OLD_FRONT.test(at)) roots.set('old', at);
        if (NEXT_FRONT.test(at)) roots.set('next', at);
        if (PAGE.test(at)) roots.set('page', at);
        if (DOOR.test(at)) roots.set('door', at);
        if (HOME_SCREEN.test(at)) roots.set('home', at);
        if (DESK_SHELL.test(at)) roots.set('desk', at);
        if (FUTURES_SCREEN.test(at)) roots.set('futures', at);
        if (MONEY_SCREEN.test(at)) roots.set('money', at);
        if (PROTOCOL_ROUTES.test(at)) roots.set('protocol', at);
        const info = ctx.getModuleInfo(at);
        queue.push(
          ...(info?.importers ?? []),
          ...(info?.dynamicImporters ?? []),
          ...(info?.importedIds ?? []),
          ...(info?.dynamicallyImportedIds ?? []),
        );
      }
      // asked first about something no front leads to (the page's own HTML): leave it, and look again at the next one
      if (!roots.has('old') || !roots.has('next') || !roots.has('page') || !roots.has('door')) return null;
      const set = (name: string, later = false) => {
        const root = roots.get(name);
        return root ? reach(root, ctx, later) : new Set<string>();
      };
      const entries = new Set<string>();
      for (const name of ['home', 'desk', 'futures', 'money', 'protocol']) {
        const root = roots.get(name);
        if (root) entries.add(root);
      }
      // The page's own start and the door that asks the server run without the old front too. So does whatever the new front
      // fetches later: a file of its own that leaned on the old front's start would draw the old front over it.
      graph = {
        old: set('old'),
        next: new Set([...set('next', true), ...set('page'), ...set('door')]),
        home: set('home'),
        desk: new Set([...set('desk'), ...set('futures')]),
        money: set('money'),
        protocol: set('protocol'),
        entries,
      };
    }
    return graph;
  };
  const roomGroup = (id: string, ctx: Rolldown.ChunkingContext): string | null => {
    const g = resolve(id, ctx);
    if (!g || g.old.has(id) || g.next.has(id) || g.entries.has(id) || SKIP_ROOM_GROUP.test(id)) return null;
    const inHome = g.home.has(id);
    const inDesk = g.desk.has(id);
    const inMoney = g.money.has(id);
    const inProtocol = g.protocol.has(id);
    if (inHome && inDesk) return 'home-desk-shared';
    if (inDesk && !inHome && !inMoney && !inProtocol) return 'desk-room';
    if (inHome && !inDesk && !inMoney && !inProtocol) return 'home-room';
    if (inHome && inMoney && !inDesk && !inProtocol) return 'home-money-shared';
    return null;
  };
  return [
    {
      name: (id, ctx) => {
        const g = resolve(id, ctx);
        return g && g.old.has(id) && g.next.has(id) ? 'both-fronts' : null;
      },
      priority: 20,
    },
    {
      name: (id, ctx) => {
        const g = resolve(id, ctx);
        return g && g.old.has(id) && !g.next.has(id) ? 'entry-core' : null;
      },
      priority: 10,
    },
    { name: roomGroup, priority: 6 },
  ];
}

export function homeBoot(small: (script: string) => string = (script) => script): Plugin {
  let base = '/';
  return {
    name: 'intafaced:home-boot',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      base = config.base;
    },
    generateBundle(_options, bundle) {
      const { sheets, scripts } = oldFrontFiles(bundle);
      const isApp = Object.values(bundle).some((chunk) => chunk.type === 'chunk' && chunk.moduleIds.some((id) => PAGE.test(id)));
      if (isApp && scripts.length === 0) return this.error('home-boot: no file holds the old front');
      const way = wayToTheOldFront(bundle);
      if (way) return this.error(`home-boot: opening the new front would start the old one too: ${way.join(' -> ')}`);
      const source = small(bootScript(sheets.map((name) => base + name)));
      const fileName = `assets/boot-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName, source });
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset' || typeof html.source !== 'string') return this.error('home-boot: index.html is missing');
      if (!html.source.includes('</title>')) return this.error('home-boot: index.html has no <title>');
      const linked = sheets.find((name) => (html.source as string).includes(name));
      if (linked) return this.error(`home-boot: the page itself loads ${linked}, so the new front would open with old styles`);
      // The old front is what nearly everybody opens, so the page itself still asks for its files early. A hint only
      // fetches: in the new front none of them runs or draws.
      const hints = [
        ...scripts.map((name) => `<link rel="modulepreload" crossorigin href="${base}${name}">`),
        ...sheets.map((name) => `<link rel="preload" as="style" crossorigin href="${base}${name}">`),
      ].filter((hint) => !(html.source as string).includes(hint));
      const head = [`<script src="${base}${fileName}"></script>`, ...hints].map((tag) => `\n    ${tag}`).join('');
      html.source = html.source.replace('</title>', `</title>${head}`);
    },
  };
}
