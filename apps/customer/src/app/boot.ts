import { createHash } from 'node:crypto';
import type { Plugin, Rolldown } from 'vite';
import { askEarly } from '../shared/early-question';
import { askAhead, askPublicAhead } from './ask-ahead';
import { asksAround } from './asks-around';
import { watchFiles } from './late-files';
import { MANUAL, NARROW, NEXT_PATHS, OPEN_PAGES, pageAt, type NextPage } from './next-paths';

/** The files that each page of the app starts with, beside those that every page needs. */
type PageFiles = Readonly<Record<NextPage, readonly string[]>>;
/** Which page each address opens in a wide window, where that isn't Home. */
const PAGES = Object.fromEntries(NEXT_PATHS.map((path) => [path, pageAt(path)]).filter(([, page]) => page !== 'home'));

/**
 * Whoever comes from the film sees its last picture until ours stands (`next/base/first-picture.ts`). When that takes longer than this (Chrome on a Mac drops that picture for white after four seconds), the desk's own
 * boxes stand there, empty, each where it will be, with a quiet word that the desk is opening: no figure, and nothing to press.
 */
const HELD_MS = 2_500;
/** So long after that nothing of the app has come, and the person decides. */
const LOST_MS = 17_500;

/** The desk that the film's link opens for a visitor (`next/enter/from-film.ts`), or null where it opens another room. */
export const SEAT = `function (search) {
  var said = new URLSearchParams(search), place = said.get('place');
  if (/^(home|markets|me)$/.test(place)) return null;
  return place === 'trading' || place === 'focus' ? place : said.get('layout') === '2' ? 'flow' : 'open';
}`;

/**
 * The boxes of one of those desks, in the page's own pixels, the main chart first: the sums of `ready()` (`next/ui/desk/boxes/desks.ts`), written once more
 * because this runs when no file of the app has come. On a phone it is the one sheet they arrive on.
 */
export const STILL = `function (desk, narrow, W, H) {
  if (narrow) return [[0, 12, W, H + 12, '56 32 Bitcoin']];
  var fit = function (a, v, b) { return Math.max(a, Math.min(v, b)); };
  var w = W - 8, wide = w >= 1850, ultra = w >= 3000, flow = desk === 'flow', bare = desk === 'focus' || (desk === 'open' && w < 1250);
  var seen = flow ? w >= 1800 : !bare && w >= 1250;
  var rail = !seen ? 0 : wide ? fit(244, W * 0.1145, 330) : fit(214, W * 0.157, 246);
  var three = wide ? [fit(243, W * 0.105, 295), fit(217, W * 0.086, 252), fit(286, W * 0.1172, 344)] : [195, 185, 264];
  if (flow && w < 2100) three = [195, seen ? 200 : 185, 264], rail = seen ? 214 : 0;
  var middle = three[0] + three[1] + three[2];
  var share = ultra ? 0.5 : seen ? 0.53 : w - middle - 16 >= 880 ? 0.47 : 0;
  var bar = wide ? 47 : 46, top = 43 + bar, low = H - 23, left = rail ? rail + 8 : 4, room = W - 4 - left;
  var out = [], row = function (y, h, sizes, from, names) {
    sizes.forEach(function (size, i) { out.push([from, y, size, h, names[i]]); from += size + 4; });
  };
  var none = [], one = ['12 16 Positions', '12 16 Open orders'], lists = ['30 16 BTC|69 16 Order book', '30 16 BTC|68 16 Trades'];
  if (!flow) {
    var ticket = wide ? three[2] : fit(264, W * 0.193, 295), under = wide ? fit(226, H * 0.19, 320) : fit(192, H * 0.261, 300);
    var near = desk === 'open' && !bare, many = wide ? 3 : 2, i;
    if (near) under = Math.min(under, low - top - 164 * many);
    var book = wide ? three[0] : fit(218, W * 0.16, 260), all = w - ticket - 4, end = low - under - 4, tall = end - top;
    var beside = bare || w < 1090 ? [] : ultra || (wide && desk === 'trading') ? [book, three[1]] : [book], some = all + 4 - left - (near ? 4 : 0);
    beside.forEach(function (size) { some -= size + 4; });
    var small = near ? Math.max(ultra ? 524 : 260, some - some / (ultra ? 1.98 : wide ? 1.47 : 1.38)) : 0, large = some - small;
    out.push([left, top, large, tall, '27 17 BTC'], [left, 39, all + 4 - left, bar, '32 23 BTC-PERP'], [W - 4 - ticket, 39, ticket, low - 39, '30 17 BTC|69 17 Order']);
    if (rail) out.push([4, 39, rail, 183, '12 16 Trading'], [4, 226, rail, end - 226, '12 17 Watchlist']);
    for (i = 0; near && i < many; i++) row(top + (i * (tall + 4)) / many, (tall + 4) / many - 4, ultra ? [small / 2 - 2, small / 2 - 2] : [small], left + large + 4, none);
    row(top, tall, beside, left + large + 4 + (near ? small + 4 : 0), lists);
    var parts = bare || !wide ? [1] : ultra ? [15 / 37, 11 / 37, 11 / 37] : [165 / 265, 100 / 265];
    row(low - under, under, parts.map(function (part) { return part * (all + 4 - 4 * parts.length); }), 4, one.concat('12 16 History'));
    return out;
  }
  var foot = wide ? fit(226, H * 0.19, 320) : 192;
  var high = low - foot - 4 - top, charts = room - middle - (share ? 16 : 12), main = charts * (1 - share), side = charts * share;
  var first = seen ? (high - 4) * 0.61 : high, x = left;
  out.push([left, top, main, first, '27 17 BTC'], [4, 39, w, bar, '32 23 BTC-PERP']);
  if (rail) out.push([4, top, rail, 183, '12 16 Trading'], [4, top + 187, rail, low - top - 187, '12 17 Watchlist']);
  if (seen) row(top + first + 4, high - first - 4, [(main - 4) / 2, (main - 4) / 2], left, none);
  row(top, high, three, (x += main + 4), lists.concat('30 17 BTC|69 17 Order'));
  x += middle + 12;
  [0, 1].forEach(function (i) {
    if (share) row(top + (i * (high + 4)) / 2, (high - 4) / 2, seen ? [(side - 4) / 2, (side - 4) / 2] : [side], x, none);
  });
  if (ultra) row(low - foot, foot, [main, middle, (side + 4) * 0.64, (side + 4) * 0.36], left, [one[0], '12 16 History', one[1], '12 16 Funding']);
  else row(low - foot, foot, seen ? [room - side - 4, side] : [room], left, one);
  return out;
}`;

/**
 * What runs in the head, before any file of the app is there: it asks who is signed in, and asks for the files of the page that this address opens.
 * Each file names the next one only once it runs, a step to the server every time, so all of them are asked for here, in one.
 */
export const bootScript = (
  files: PageFiles,
  frame = '',
  sheets: readonly string[] = [],
  rest?: string,
  last?: string,
  around: readonly string[] = [],
  aroundPhone?: string,
  keys = '',
  spanish: readonly string[] = [],
  coinFiles: readonly string[] = [],
) => `(function () {
  try {${askEarly}
  } catch (e) {}
  var files = ${JSON.stringify(files)};
  var narrow = Math.min(screen.width, screen.height) < ${NARROW} || innerWidth < ${NARROW};
  var path = location.pathname.replace(/(.)\\/+$/, '$1');
  if (${MANUAL}.test(path) || ${OPEN_PAGES}.test(path)) return;
  var page = ${JSON.stringify(PAGES)}[path] || 'home';
  // Whoever asks for it is shown around first, over the desk that this ends at.
  // A phone gets its own (\`next/ui/phone-around/\`), and the film's link leads it elsewhere.
  var isNew = false, shows = narrow ? ${JSON.stringify(aroundPhone ?? '')} : ${JSON.stringify(around[0] ?? '')};
  if (shows && !(narrow && /[?&]from=film(&|$)/.test(location.search))) try {
    isNew = window.__ifcAround = (${asksAround})(location);
    // It begins at the beginning, also where this tab was in the middle of it.
    if (isNew) sessionStorage.removeItem('intafaced.next.around.at');
    isNew = isNew || ((narrow ? /^[/](home|trade([/]futures)?)?$/ : /^[/](home|trade[/]futures)?$/).test(path) && sessionStorage.getItem('intafaced.next.around.at') !== null);
  } catch (e) {}
  if (isNew && !narrow) page = 'desk';
  if (asked && page === 'desk' && !narrow && !isNew) asked.begins = ${askAhead};
  // A link can select a desk and explicitly open the tour. Welcome is then the first frame,
  // so it must not wait behind the film's render-blocking hold sheet.
  var tourFirst = isNew && !narrow && new URLSearchParams(location.search).has('around');
  if (!tourFirst && (path === '/' || page === 'desk') && /[?&]from=film(&|$)/.test(location.search)) {
    // Read now: the app takes the film's words out of the address as soon as it starts.
    var seat = (${SEAT})(location.search), held = document.createElement('link');
    held.id = 'film-held';
    held.rel = 'stylesheet';
    held.setAttribute('blocking', 'render');
    held.setAttribute('href', '/hold.css');
    document.head.append(held);
    setTimeout(function () {
      // Whoever is signed in sits down at a desk of their own, and by now the question above may have its answer.
      var who = asked && asked.answer && asked.answer.then(function (one) { return one.status < 500 ? one.ok : undefined; });
      Promise.race([new Promise(function (go) { setTimeout(go, 40); })].concat(who || []))
        .catch(function () {})
        .then(function (signedIn) {
          if (held.isConnected) still(seat, signedIn);
          held.remove();
        });
    }, ${HELD_MS});
  }
  function still(desk, signedIn) {
    var plain = devicePixelRatio < 1.5, z = narrow ? 1 : plain ? 0.84 : 0.76, theirs = false;
    try {
      if (!narrow) z = +localStorage.getItem('intafaced.next.size.desk.' + (plain ? 'plain' : 'sharp')) || z;
      // Somebody who arranged a desk here comes back to that one. While nobody has said who this is, any desk kept here may be the one.
      theirs = Object.keys(localStorage).some(function (key) {
        return /^intafaced[.]next[.].+[.]desk:boxes$/.test(key) && signedIn !== /[.]visitor[.]/.test(key);
      });
    } catch (e) {}
    var W = innerWidth / z, H = innerHeight / z, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Of a desk nobody knows here, only its outside: a box in a wrong place would jump. Of another room nothing but the words.
    // An ultrawide begins on the Pro desk (\`next/ui/desk/boxes/desks.ts\`), whose many boxes aren't written here.
    if (signedIn && desk) desk = 'open';
    var boxes = !desk ? [] : !narrow && (theirs || (desk === 'open' && W >= 3008)) ? [[4, 39, W - 8, H - 62]] : (${STILL})(desk, narrow, W, H);
    var main = boxes[0] || [0, 0, W, H], what = !desk ? 'This page' : narrow ? 'Bitcoin' : 'The desk';
    var under = document.createElement('div'), line = document.querySelector('.opening'), size = 'calc(' + 1200 / innerWidth + ' * var(--vw, 1vw))';
    var rects = function (some, look) {
      return some.map(function (b) {
        return '<rect x="' + b[0] + '" y="' + b[1] + '" width="' + b[2] + '" height="' + b[3] + '" rx="' + (narrow ? 11 : 5) + '" pathLength="1" ' + look + '/>';
      }).join('');
    };
    var names = boxes.map(function (b) {
      return !b[4] ? '' : b[4].split('|').map(function (one) {
        var at = one.split(' ');
        return '<text x="' + (b[0] + +at[0]) + '" y="' + (b[1] + +at[1]) + '">' + at.slice(2).join(' ') + '</text>';
      }).join('');
    }).join('');
    under.id = 'film-still';
    under.setAttribute('aria-hidden', 'true');
    under.style.cssText = 'position:fixed;inset:0;z-index:0;background:#070808';
    // Drawn in the desk's own pixels and stretched to the window, so it stands still when the app sets the page's size.
    under.innerHTML = '<svg width="100%" height="100%" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" fill="none">' +
      '<linearGradient id="film-tone" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + H + '"><stop stop-color="#1f2123"/><stop offset="0.12" stop-color="#1b1d1f"/><stop offset="0.36" stop-color="#131415"/><stop offset="0.72" stop-color="#0c0c0d"/></linearGradient>' +
      (narrow || !desk ? '' : '<rect width="' + W + '" height="39" fill="url(#film-tone)"/>') +
      rects(boxes, 'fill="url(#film-tone)" stroke="#e9efed" stroke-opacity="0.07"') +
      rects(boxes, 'class="way" stroke="#e9efed" stroke-opacity="0.5" stroke-dasharray="1 1" stroke-dashoffset="1"') +
      rects(boxes.slice(0, 1), 'class="on" stroke="#e9efed" stroke-opacity="0.5" opacity="' + (calm ? 0.6 : 0) + '"') +
      '<g fill="#f3f4f4" fill-opacity="0.72" font-family="Inter,system-ui,sans-serif" font-size="' + (narrow ? 17 : 13) + '" font-weight="580" dominant-baseline="central">' + names + '</g></svg>';
    document.body.prepend(under);
    if (!calm && under.animate) {
      under.querySelectorAll('.way').forEach(function (one, i) {
        var far = Math.hypot(boxes[i][0] - main[0], boxes[i][1] - main[1]) / Math.hypot(W, H);
        one.animate([{ strokeDashoffset: 1, opacity: 1 }, { strokeDashoffset: 0, opacity: 1, offset: 0.7 }, { strokeDashoffset: 0, opacity: 0 }], { duration: 1500, delay: far * 700, easing: 'ease-out' });
      });
      under.querySelectorAll('.on').forEach(function (one) {
        one.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1500, delay: 1400, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' });
      });
    }
    if (!line) return;
    line.style.cssText = 'z-index:1;gap:0.8em;transform:translate(-50%,-50%);white-space:nowrap;font-size:' + size + ';left:' + ((main[0] + main[2] / 2) / W) * 100 + '%;top:' + ((main[1] + main[3] / 2) / H) * 100 + '%';
    if (line.firstElementChild) line.firstElementChild.style.cssText = 'width:1.5em;height:1.5em';
    line.lastChild.textContent = desk ? 'Opening ' + what.replace('The', 'the') + '…' : 'Opening…';
    // Opened out of sight, while the film still stands there, it isn't late before somebody waits for it.
    var wait = function (go) { setTimeout(go, ${LOST_MS}); };
    var wanted = document.prerendering
      ? function (go) { document.addEventListener('prerenderingchange', function () { wait(go); }, { once: true }); }
      : wait;
    wanted(function () {
      if (!under.isConnected) return;
      var again = document.createElement('button');
      again.type = 'button';
      again.textContent = 'Try again';
      again.style.cssText = 'height:' + (narrow ? 44 : 32) + 'px;padding:0 1.2em;border:1px solid rgb(247 251 249 / 0.3);border-radius:5px;background:rgb(247 251 249 / 0.05);color:#f7fbf9;font:inherit;cursor:pointer';
      again.addEventListener('click', function () { location.reload(); });
      line.lastChild.textContent = what + ' isn’t opening.';
      line.append(again);
    });
  }
  var is = page !== 'door' && narrow ? 'phone' : page, own = files[is], lettered;
  if (is !== 'door' && !isNew) try { (${askPublicAhead})(); } catch (e) {}
  var letters = own.find(function (href) { return /[.]woff2$/.test(href); });
  // Until the files are here a frame of that page stands (\`next/frame/\`), for everybody who doesn't come from the film. The desk's asks for its other half
  // itself, and on a first visit for its letters. The name of this script is the version: it holds the names of all files.
  if (isNew && !held) {
    document.documentElement.classList.add('comes-new');
    var first = document.createElement('script');
    first.type = 'module';
    first.crossOrigin = '';
    first.src = shows;
    first.setAttribute('fetchpriority', 'high');
    // What it brings along is asked for with it.
    (narrow ? [] : ${JSON.stringify(around.slice(1))}).forEach(function (href) {
      var beside = document.createElement('link');
      beside.rel = 'modulepreload';
      beside.setAttribute('fetchpriority', 'high');
      beside.setAttribute('href', href);
      document.head.append(beside);
    });
    document.head.append(first);
    // Its words wait for the desk's own letters, so they never change their shape.
    if (letters) try { document.fonts.add(new FontFace(narrow ? 'Glass' : 'Inter', 'url(' + letters + ')', narrow ? { weight: '400 900', stretch: '100% 104%', display: 'swap' } : { weight: '400 900' })); } catch (e) {}
  }
  if (is !== 'door' && !held && !isNew) try {
    ${frame}
    var desk = is === 'desk';
    lettered = deskFrame({
      page: is,
      sheets: desk ? ${JSON.stringify(sheets)} : [],
      letters: letters,
      rest: desk ? ${JSON.stringify(rest)} : undefined,
      last: ${JSON.stringify(last)},
      version: (document.currentScript || {}).src,
      asked: asked,
    });
  } catch (e) {}
  // The desk's search and Home's line. The film's link leads to the desk too, and one of them to its search. The welcome hears its own keys.
  if (!narrow && !isNew && (held ? seat !== null : is === 'desk' || is === 'home')) try {
    ${keys}
    deskKeys(!!held && /[?&]place=search(&|$)/.test(location.search));
  } catch (e) {}
  own.forEach(function (href) {
    if (href === ${JSON.stringify(rest ?? '')} || (lettered && href === letters)) return;
    // For letters that are asked for ahead of it Chrome holds back the page's first picture, up to 100 ms. Where that is the frame, the others come right after.
    if (lettered && /[.]woff2$/.test(href)) requestAnimationFrame(function () { setTimeout(ask, 0, href); });
    else ask(href);
  });
  // On a phone opening a coin or desk link, preload the sheet/coin/candles chunks in parallel instead of waiting for 3 sequential lazy hops after mount.
  if (is === 'phone' && !isNew && /^\\/(?:trade\\/(?:futures|perps|spot)|coin\\/)/.test(path)) {
    ${JSON.stringify(coinFiles)}.forEach(ask);
  }
  function ask(href) {
    var hint = document.createElement('link');
    hint.rel = /[.]js$/.test(href) ? 'modulepreload' : 'preload';
    if (hint.rel === 'preload') hint.as = /[.]css$/.test(href) ? 'style' : 'font';
    hint.crossOrigin = '';
    hint.setAttribute('href', href);
    document.head.append(hint);
  }
  // What stands there before the app does is said in the language of the app (\`next/speech/lang.ts\`), and only Spanish has words for it (\`next/speech/app/spanish/ahead.ts\`).
  try {
    var spoken = localStorage.getItem('if.speech');
    if (!/^(en|es|id)$/.test(spoken)) spoken = (navigator.languages || []).map(function (one) { return one.slice(0, 2).toLowerCase(); }).find(function (one) { return /^(en|es|id)$/.test(one); });
    if (spoken === 'es') ${JSON.stringify(spanish)}.forEach(function (href, i) {
      var says = document.createElement(i ? 'link' : 'script');
      if (i) says.rel = 'modulepreload';
      else says.type = 'module';
      says.crossOrigin = '';
      says.setAttribute(i ? 'href' : 'src', href);
      document.head.append(says);
    });
  } catch (e) {}
  if (!held) (${watchFiles})(!!window.__ifcFrame || isNew);
})();
`;

const APP = /\/src\/next\/boot\.tsx$/;
const PAGE = /\/src\/main\.tsx$/;
const DOOR = /\/src\/app\/next-door\.ts$/;
/** What others wrote. It changes only when one of their versions does, or when the app begins to use another piece of it. */
const PACKAGE = /\/node_modules\//;

const NEXT_PAGE: Readonly<Record<NextPage, RegExp>> = {
  desk: /\/src\/next\/ui\/desk\/index\.tsx$/,
  home: /\/src\/next\/ui\/glass\/index\.tsx$/,
  phone: /\/src\/next\/ui\/phone\/index\.tsx$/,
  door: /\/src\/next\/ui\/door\/index\.tsx$/,
};
/** What the desk's frame has beside its first picture. The head script asks for it, and no other file. */
const REST = /\/src\/next\/frame\/run\.ts$/;
/** What shows somebody their own last picture. Only where one is kept, so a first visit never loads it. */
const LAST = /\/src\/next\/frame\/last-run\.ts$/;
/** The way around, for whoever asks for it. Nobody else ever loads it. */
const AROUND = /\/src\/next\/ui\/around\/first-run\.ts$/;
const AROUND_PHONE = /\/src\/next\/ui\/phone-around\/run\.ts$/;
/** What says those in Spanish. Only whoever chose it loads this file. */
const SPANISH = /\/src\/next\/speech\/app\/spanish\/ahead\.ts$/;
/** The phone sheet (which brings PhoneCoin + PhoneCandles): preloaded only on phone coin/desk URLs. */
const PHONE_SHEET = /\/src\/next\/ui\/phone\/sheet\.tsx$/;

/** The letters each page writes with. Until they are there it shows no figure, and by itself a browser asks for them only once the first word is laid out. */
const LETTERS: Readonly<Record<NextPage, readonly string[]>> = {
  desk: ['src/next/base/fonts/inter-first.woff2'],
  home: ['src/next/ui/glass/glass-first.woff2', 'src/next/base/fonts/geist-first.woff2'],
  phone: ['src/next/ui/glass/glass-first.woff2'],
  door: ['src/next/ui/glass/glass-first.woff2'],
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

/** What the page asks for at once: `start` for every page of the app, and what each page has beside it. What the page itself links comes without it. */
function firstFiles(bundle: Rolldown.OutputBundle, page: string, base: string): { start: readonly string[]; pages: PageFiles } {
  const files = (...parts: readonly RegExp[]) => {
    const all = parts.map((part) => filesOf(bundle, part));
    const names = new Set([...all.flatMap((one) => one.scripts), ...all.flatMap((one) => one.sheets)]);
    return [...names].filter((name) => !page.includes(name)).map((name) => base + name);
  };
  const start = files(DOOR, APP);
  // The first of them are those that nearly all of the page is written in.
  const letters = (is: NextPage) =>
    LETTERS[is].flatMap((name) =>
      Object.values(bundle).flatMap((one) => (one.type === 'asset' && one.originalFileNames.includes(name) ? [base + one.fileName] : [])),
    );
  const more = (is: NextPage, first: readonly string[] = []) => [
    ...new Set([...first, ...files(NEXT_PAGE[is]).filter((name) => !start.includes(name)), ...letters(is)]),
  ];
  return { start, pages: { desk: more('desk', files(REST)), home: more('home'), phone: more('phone'), door: more('door') } };
}

/** What the modules of a build belong to. Every set holds whatever its members import, too. */
interface Parts {
  readonly page: ReadonlySet<string>;
  readonly door: ReadonlySet<string>;
  readonly start: ReadonlySet<string>;
  /** The four top-level pages of the app, by name. */
  readonly pages: ReadonlyMap<NextPage, ReadonlySet<string>>;
  /** Whatever else the app fetches later, with the pages that can load it (`null` if reachable outside any single page). */
  readonly more: readonly { readonly name: string; readonly owners: ReadonlySet<NextPage> | null; readonly modules: ReadonlySet<string> }[];
}

/** Every room that came later (`/my`), as one part: what they share with a page is cut out once, and not once more for each new room. */
const LATER_ROOM = /\/next\/(?:live|ui)\/rooms\//;
/** Standalone entries that load without a main app page: keep their shared chunks isolated from eager page chunks. */
const STANDALONE_ROOT = /\/next\/(?:manual|open|frame|testing|speech|enter\/by-mail|ui\/(?:around|phone-around))\b/;
const APP_INTERNAL_ROOT = /\/src\/next\//;
const OPEN_ROOMS: ReadonlySet<NextPage> = new Set<NextPage>(['home', 'phone']);

function partsOf(id: string, ctx: Rolldown.ChunkingContext): Parts | null {
  const reach = (from: string, later = false, stop?: (at: string) => boolean) => {
    const seen = new Set<string>();
    const queue = [from];
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      if (seen.has(at) || stop?.(at)) continue;
      seen.add(at);
      const info = ctx.getModuleInfo(at);
      queue.push(...(info?.importedIds ?? []), ...((later && info?.dynamicallyImportedIds) || []));
    }
    return seen;
  };
  let [app, page, door]: (string | undefined)[] = [];
  const seen = new Set<string>();
  const queue = [id];
  // any module leads back to the page's entry through its importers, and from there to the door and the app
  for (let at = queue.pop(); at !== undefined && !(app && page && door); at = queue.pop()) {
    if (seen.has(at)) continue;
    seen.add(at);
    if (APP.test(at)) app = at;
    if (PAGE.test(at)) page = at;
    if (DOOR.test(at)) door = at;
    const info = ctx.getModuleInfo(at);
    queue.push(...(info?.importers ?? []), ...(info?.dynamicImporters ?? []), ...(info?.dynamicallyImportedIds ?? []));
  }
  if (!app || !page || !door) return null;
  const pageRoots = new Map<NextPage, string>();
  const pages = new Map<NextPage, Set<string>>();
  const otherRoots = new Set<string>();
  for (const from of reach(app, true)) {
    for (const root of ctx.getModuleInfo(from)?.dynamicallyImportedIds ?? []) {
      if (root === app) continue;
      const found = Object.entries(NEXT_PAGE).find(([, is]) => is.test(root))?.[0] as NextPage | undefined;
      if (found) {
        pageRoots.set(found, root);
        pages.set(found, reach(root));
      } else {
        otherRoots.add(root);
      }
    }
  }
  // A lazy chunk loaded only from inside one page (such as a room under Home or a sheet under Phone) never needs its imports split out
  // of that page's own chunk, because that page is already loaded; it only needs splits against OTHER pages so it won't pull them in.
  const isPageRoot = (at: string) => Object.values(NEXT_PAGE).some((is) => is.test(at));
  const unowned = new Set<string>();
  for (const from of reach(app, true, isPageRoot)) {
    for (const root of ctx.getModuleInfo(from)?.dynamicallyImportedIds ?? []) if (otherRoots.has(root)) unowned.add(root);
  }
  const ownersByRoot = new Map<string, Set<NextPage>>();
  for (const [pageName, pRoot] of pageRoots) {
    // Replay can open Desk from Home or Phone. Once it does, Desk owns its own dialogs.
    // Counting them under all three pages can pull Desk into Home's first download.
    for (const from of reach(pRoot, true, (at) => at !== pRoot && isPageRoot(at))) {
      for (const root of ctx.getModuleInfo(from)?.dynamicallyImportedIds ?? []) {
        if (!otherRoots.has(root)) continue;
        let owners = ownersByRoot.get(root);
        if (!owners) ownersByRoot.set(root, (owners = new Set()));
        owners.add(pageName);
      }
    }
  }
  const more = [...otherRoots].map((root) => {
    const room = LATER_ROOM.test(root);
    // The engine of a later room is asked for by Home and Phone, whoever holds the way to it.
    const owners = room && unowned.has(root) ? OPEN_ROOMS : unowned.has(root) ? null : (ownersByRoot.get(root) ?? null);
    const rawName = room
      ? 'rooms'
      : !owners && APP_INTERNAL_ROOT.test(root) && !STANDALONE_ROOT.test(root)
        ? 'app_later'
        : root.replace(/^.*\/src\/|(\/index)?\.\w+$/g, '').replaceAll('/', '_');
    const name = owners && owners.size > 0 && !room ? `${[...owners].sort().join('_')}_later` : rawName;
    return { name, owners, modules: reach(root) };
  });
  // Nothing of the app imports the rest of the desk's frame: the page itself asks for it. So what it shares with the desk has a file of its own.
  more.push({ name: 'frame', owners: null, modules: reach(app.replace(/boot\.tsx$/, 'frame/run.ts')) });
  return { page: reach(page), door: reach(door), start: reach(app), pages, more };
}

/** A disk takes 255 letters, and the build adds a few of its own. What is cut off still tells two files apart. */
const LONGEST = 160;
const short = (name: string): string =>
  name.length <= LONGEST ? name : `${name.slice(0, LONGEST - 9)}-${createHash('sha256').update(name).digest('hex').slice(0, 8)}`;

/** More than the parts that one module is shared by. */
const SETS = 21;
/** For one page that begins with a module, for two, three and four, and above them the files of the start. */
const RANKS = 4 * SETS + 4;

/**
 * One file for what says that another one didn't come, one for the door that asks who this is, and one for what every page of the app starts with. The
 * packages that every page starts with (React, zod) have a file of their own, the door's too: it keeps its name from one version of the app to the next, so
 * a browser that has it neither loads nor compiles it again. It is taken before the door and the start file, so it never needs one of them. What its pages need beside that is one file for
 * each set of parts that shares it, so nothing comes along that a page doesn't use. Cut by the bundler alone, a page came in a hundred files, most of
 * them tiny.
 */
export function appChunks(): Rolldown.CodeSplittingGroup[] {
  let parts: Parts | null = null;
  const fileOf = (id: string, ctx: Rolldown.ChunkingContext): { name: string; rank: number } | null => {
    // asked first about something that leads nowhere (the page's own HTML): leave it, and look again at the next one
    parts ??= partsOf(id, ctx);
    if (!parts) return null;
    if (parts.page.has(id)) return { name: 'first', rank: RANKS - 1 };
    if (parts.start.has(id) && PACKAGE.test(id)) return { name: 'vendor', rank: RANKS - 2 };
    if (parts.door.has(id)) return { name: 'door', rank: RANKS - 3 };
    if (parts.start.has(id)) return { name: 'start', rank: RANKS - 4 };
    const eager = [...parts.pages].filter(([, all]) => all.has(id)).map(([name]) => name);
    if (eager.length === 0) return null;
    const eagerSet = new Set<NextPage>(eager);
    const by = new Set<string>(eager);
    for (const one of parts.more) {
      if (!one.modules.has(id)) continue;
      if (one.owners && [...one.owners].every((p) => eagerSet.has(p))) continue;
      by.add(one.name);
    }
    return { name: short(`page-${[...by].sort().join('-')}`), rank: (eager.length - 1) * SETS + Math.min(by.size, SETS - 1) };
  };
  // A group takes along what its modules import. Whatever more pages begin with, and then more parts lean on, is therefore taken first, into its own file.
  // By the parts alone two sets were as long, and the desk began with all of Home's kit for the sake of three small files it shares with it.
  return Array.from({ length: RANKS }, (_, rank) => ({
    name: (id, ctx) => {
      const file = fileOf(id, ctx);
      return file?.rank === rank ? file.name : null;
    },
    priority: rank + 1,
  }));
}

/** `frame`: the first picture of the desk as one plain script that holds the function `deskFrame` (`next/frame/first.ts`), and `keys` holds `deskKeys`. */
export function pageBoot(
  small: (script: string) => string = (script) => script,
  frame = async (): Promise<string> => '',
  keys = async (): Promise<string> => '',
): Plugin {
  let base = '/';
  return {
    name: 'intafaced:page-boot',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      base = config.base;
    },
    async generateBundle(_options, bundle) {
      const lost = Object.entries(NEXT_PAGE).find(([, part]) => filesOf(bundle, part).scripts.length === 0);
      if (lost) return this.error(`page-boot: no file holds the app's ${lost[0]}, so it would open a step later`);
      const mute = Object.values(LETTERS)
        .flat()
        .find((name) => !Object.values(bundle).some((one) => one.type === 'asset' && one.originalFileNames.includes(name)));
      if (mute) return this.error(`page-boot: no file holds the letters ${mute}, so a page would show its figures a step later`);
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset' || typeof html.source !== 'string') return this.error('page-boot: index.html is missing');
      if (!html.source.includes('</title>')) return this.error('page-boot: index.html has no <title>');
      const { start, pages } = firstFiles(bundle, html.source, base);
      const [rest] = filesOf(bundle, REST).scripts;
      const late = filesOf(bundle, REST).scripts.find((name) => start.includes(base + name));
      if (late) return this.error(`page-boot: the desk's frame needs ${late}, so it would stand no sooner than the app itself`);
      const lasts = filesOf(bundle, LAST).scripts;
      if (lasts.length > 1) return this.error(`page-boot: the last picture needs ${lasts.join(', ')}, so it would come a step later`);
      const firsts = filesOf(bundle, AROUND).scripts;
      if (firsts.length > 2)
        return this.error(
          `page-boot: the welcome needs ${firsts.join(', ')}. It stands before the app, so nothing of the app may come with it`,
        );
      const phones = filesOf(bundle, AROUND_PHONE).scripts;
      if (phones.length > 1)
        return this.error(`page-boot: the way around on a phone needs ${phones.join(', ')}, so it would come a step later`);
      const spanish = filesOf(bundle, SPANISH).scripts;
      const waits = spanish.find((name) => start.includes(base + name));
      if (waits)
        return this.error(`page-boot: the Spanish of the first picture needs ${waits}, so it would come no sooner than the app itself`);
      // In the order in which the desk loads them: those of every page first.
      const sheets = [...start, ...pages.desk].filter((name) => name.endsWith('.css'));
      const coinSheet = filesOf(bundle, PHONE_SHEET);
      const coinFiles = [...new Set([...coinSheet.scripts, ...coinSheet.sheets])]
        .map((name) => base + name)
        .filter((name) => !start.includes(name) && !pages.phone.includes(name));
      const source = small(
        bootScript(
          pages,
          await frame(),
          sheets,
          rest && base + rest,
          lasts[0] && base + lasts[0],
          firsts.map((name) => base + name),
          phones[0] && base + phones[0],
          await keys(),
          spanish.map((name) => base + name),
          coinFiles,
        ),
      );
      const fileName = `assets/boot-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName, source });
      // Every page needs these, so they stand in the page itself: a browser asks for them before any script has run.
      const links = start.map((name) =>
        name.endsWith('.js')
          ? `<link rel="modulepreload" crossorigin href="${name}">`
          : `<link rel="preload" as="style" crossorigin href="${name}">`,
      );
      html.source = html.source.replace(
        '</title>',
        ['</title>', `<script fetchpriority="high" src="${base}${fileName}"></script>`, ...links].join('\n    '),
      );
    },
  };
}
