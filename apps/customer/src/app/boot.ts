import { createHash } from 'node:crypto';
import type { Plugin, Rolldown } from 'vite';
import { DESK_OUTLINE_KEY } from './desk-outline';
import { DESK_PATHS } from './desk-paths';
import { ASKING, COULD_NOT_OPEN, FOR_EVERYBODY, FRONT_MEMORY, LET_IT_REST_MS } from './front';
import { NARROW, NEXT_COIN, NEXT_DEAL, NEXT_PATHS, pageAt, type NextPage } from './next-paths';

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

/** The files that the new front starts with, and those of each of its pages. */
type NextFiles = { readonly start: readonly string[] } & Readonly<Record<NextPage, readonly string[]>>;
/** Which page each address opens in a wide window, where that isn't Home. */
const NEXT_PAGES = Object.fromEntries(NEXT_PATHS.map((path) => [path, pageAt(path)]).filter(([, page]) => page !== 'home'));

/** The head script of a page whose old front needs these style sheets, and whose new front these files. */
export const bootScript = (oldSheets: readonly string[], next: NextFiles) => `(function () {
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
  // the server gave this browser's account the new front last time, or gives it to everybody: the page asks before it draws (front.ts)
  var asking = false;
  try {
    // only where the new front has a page: everything else is today's app (next-paths.ts)
    var path = location.pathname.replace(/(.)\\/+$/, '$1');
    var coin = path.indexOf('${NEXT_COIN}') === 0 && path.indexOf('/', ${NEXT_COIN.length}) < 0;
    if (coin || ${NEXT_DEAL}.test(path) || ${JSON.stringify(NEXT_PATHS)}.indexOf(path) >= 0)
      asking =
        localStorage.getItem('${FRONT_MEMORY}') === 'next' ||
        (html.hasAttribute('${FOR_EVERYBODY}') && Date.now() - Number(sessionStorage.getItem('${COULD_NOT_OPEN}') || 0) >= ${LET_IT_REST_MS});
  } catch (e) {}
  if (asking) {
    // no old sheet, no old look, no old picture of Home; main.tsx goes by this mark, so the two can't disagree
    html.setAttribute('${ASKING}', '');
    html.removeAttribute('data-look');
    html.removeAttribute('data-product');
    // Each file names the next one only once it runs, a step to the server every time. So all of them are asked for here, in one.
    var files = ${JSON.stringify(next)};
    var narrow = Math.min(screen.width, screen.height) < ${NARROW} || innerWidth < ${NARROW};
    var page = ${JSON.stringify(NEXT_PAGES)}[path] || 'home';
    files.start.concat(files[page !== 'door' && narrow ? 'phone' : page]).forEach(function (href) {
      var hint = document.createElement('link');
      hint.rel = /[.]js$/.test(href) ? 'modulepreload' : 'preload';
      if (hint.rel === 'preload') hint.as = /[.]css$/.test(href) ? 'style' : 'font';
      hint.crossOrigin = '';
      hint.setAttribute('href', href);
      document.head.append(hint);
    });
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

const OLD_FRONT = /\/src\/app\/old-front\.tsx$/;
const NEXT_FRONT = /\/src\/next\/boot\.tsx$/;
const PAGE = /\/src\/main\.tsx$/;
const DOOR = /\/src\/app\/next-door\.ts$/;

const NEXT_PAGE: Readonly<Record<NextPage, RegExp>> = {
  desk: /\/src\/next\/ui\/desk\/index\.tsx$/,
  home: /\/src\/next\/ui\/glass\/index\.tsx$/,
  phone: /\/src\/next\/ui\/phone\/index\.tsx$/,
  door: /\/src\/next\/ui\/door\/index\.tsx$/,
};

/** The letters each page writes with. Until they are there it shows no figure, and by itself a browser asks for them only once the first word is laid out. */
const LETTERS: Readonly<Record<NextPage, readonly string[]>> = {
  desk: ['src/next/base/fonts/inter.woff2'],
  home: ['src/next/ui/glass/glass.woff2', 'src/next/ui/columns/geist.woff2'],
  phone: ['src/next/ui/glass/glass.woff2'],
  door: ['src/next/ui/glass/glass.woff2'],
};

/** What a part of the app loads at its start: its sheets, and its scripts with those they import. */
function filesOf(bundle: Rolldown.OutputBundle, part: RegExp): { sheets: string[]; scripts: string[] } {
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
  for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk' && chunk.moduleIds.some((id) => part.test(id))) add(chunk);
  return { sheets: [...sheets], scripts: [...scripts] };
}

/** What the head script asks for when the new front opens. What the page itself links comes without it. */
function nextFiles(bundle: Rolldown.OutputBundle, page: string, base: string): NextFiles {
  const files = (...parts: readonly RegExp[]) => {
    const all = parts.map((part) => filesOf(bundle, part));
    const names = new Set([...all.flatMap((one) => one.scripts), ...all.flatMap((one) => one.sheets)]);
    return [...names].filter((name) => !page.includes(name)).map((name) => base + name);
  };
  const start = files(DOOR, NEXT_FRONT);
  const letters = (is: NextPage) =>
    Object.values(bundle).flatMap((one) =>
      one.type === 'asset' && one.originalFileNames.some((name) => LETTERS[is].includes(name)) ? [base + one.fileName] : [],
    );
  const more = (is: NextPage) => [...files(NEXT_PAGE[is]).filter((name) => !start.includes(name)), ...letters(is)];
  return { start, desk: more('desk'), home: more('home'), phone: more('phone'), door: more('door') };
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
  let starts: { old: Set<string>; next: Set<string> } | null = null;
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
  const both = (id: string, ctx: Rolldown.ChunkingContext): boolean | null => {
    if (!starts) {
      const roots = new Map<string, string>();
      const seen = new Set<string>();
      const queue = [id];
      // any module leads back to the page's entry through its importers, and from there to both fronts
      for (let at = queue.pop(); at !== undefined && roots.size < 4; at = queue.pop()) {
        if (seen.has(at)) continue;
        seen.add(at);
        if (OLD_FRONT.test(at)) roots.set('old', at);
        if (NEXT_FRONT.test(at)) roots.set('next', at);
        if (PAGE.test(at)) roots.set('page', at);
        if (DOOR.test(at)) roots.set('door', at);
        const info = ctx.getModuleInfo(at);
        queue.push(...(info?.importers ?? []), ...(info?.dynamicImporters ?? []), ...(info?.dynamicallyImportedIds ?? []));
      }
      // asked first about something no front leads to (the page's own HTML): leave it, and look again at the next one
      if (roots.size < 4) return null;
      const set = (name: string, later = false) => (roots.has(name) ? reach(roots.get(name)!, ctx, later) : new Set<string>());
      // The page's own start and the door that asks the server run without the old front too. So does whatever the new front
      // fetches later: a file of its own that leaned on the old front's start would draw the old front over it.
      starts = { old: set('old'), next: new Set([...set('next', true), ...set('page'), ...set('door')]) };
    }
    return starts.old.has(id) ? starts.next.has(id) : null;
  };
  return [
    { name: (id, ctx) => (both(id, ctx) === true ? 'both-fronts' : null), priority: 20 },
    { name: (id, ctx) => (both(id, ctx) === false ? 'entry-core' : null), priority: 10 },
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
      const { sheets, scripts } = filesOf(bundle, OLD_FRONT);
      const isApp = Object.values(bundle).some((chunk) => chunk.type === 'chunk' && chunk.moduleIds.some((id) => PAGE.test(id)));
      if (isApp && scripts.length === 0) return this.error('home-boot: no file holds the old front');
      const lost = Object.entries(NEXT_PAGE).find(([, part]) => isApp && filesOf(bundle, part).scripts.length === 0);
      if (lost) return this.error(`home-boot: no file holds the new front's ${lost[0]}, so it would open a step later`);
      const mute = Object.values(LETTERS)
        .flat()
        .find((name) => isApp && !Object.values(bundle).some((one) => one.type === 'asset' && one.originalFileNames.includes(name)));
      if (mute) return this.error(`home-boot: no file holds the letters ${mute}, so a page would show its figures a step later`);
      const way = wayToTheOldFront(bundle);
      if (way) return this.error(`home-boot: opening the new front would start the old one too: ${way.join(' -> ')}`);
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset' || typeof html.source !== 'string') return this.error('home-boot: index.html is missing');
      const source = small(
        bootScript(
          sheets.map((name) => base + name),
          nextFiles(bundle, html.source, base),
        ),
      );
      const fileName = `assets/boot-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName, source });
      if (!html.source.includes('</title>')) return this.error('home-boot: index.html has no <title>');
      const linked = sheets.find((name) => (html.source as string).includes(name));
      if (linked) return this.error(`home-boot: the page itself loads ${linked}, so the new front would open with old styles`);
      // The old front is what nearly everybody opens, so the page itself still asks for its files early. A hint only
      // fetches: in the new front none of them runs or draws, and its own files go before them.
      const early = (name: string) => !(html.source as string).includes(name);
      const hints = [
        ...scripts.filter(early).map((name) => `<link rel="modulepreload" crossorigin fetchpriority="low" href="${base}${name}">`),
        ...sheets.map((name) => `<link rel="preload" as="style" crossorigin fetchpriority="low" href="${base}${name}">`),
      ];
      const head = [`<script src="${base}${fileName}"></script>`, ...hints].map((tag) => `\n    ${tag}`).join('');
      html.source = html.source.replace('</title>', `</title>${head}`);
    },
  };
}
