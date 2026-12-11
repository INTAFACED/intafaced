#!/usr/bin/env node
/**
 * LOOK GATE — renders the kit gallery and every Customer room from their built folders, under the production security
 * headers, and checks what a person would see. No service runs. A Customer room is the TEST account's
 * (apps/customer/tests/real-app/look-fixtures.mjs: signed in, with the screen tests' wire fixtures), and every `/api/`
 * call that account has no fixture for answers a typed refusal, so a room without fixtures shows its honest refuse state.
 *
 * Each page is opened at a phone (390x844) and a computer (1440x900), with the clock frozen, Math.random seeded, motion
 * reduced and animations stopped, then checked for:
 *   axe          WCAG 2.2 A/AA, serious and critical findings;
 *   contrast     the worst background pixel under every text box (a shot with all text hidden), 4.5:1, or 3:1 for
 *                large text (B4 rules, section 1);
 *   money        a money figure (`[data-slot="money"]`) on a panel less than 80% opaque;
 *   gpu          the GPU budget (gpu-budget.mjs): blur only on nav and sheet layers, at most 3 blurred surfaces and one
 *                3D canvas a screenful, a canvas at most 1.5x its box, no 3D on a confirm or review step;
 *   targets      a control smaller than 24x24 px with no 24 px of clear space (WCAG 2.5.8);
 *   focus        a focused control hidden under a `data-obscures` bar (WCAG 2.4.11), over the first 25 tab stops;
 *   csp          any Content-Security-Policy violation (in-page events and report-uri reports);
 *   font         text drawn in a system fallback instead of the web font its font-family names first (a Geist→Arial
 *                swap, a font file that failed to load, a blocked font);
 *   cut, overlap on the phone, a control cut off or over another, at the window's own size (layout-fit.mjs).
 * Each shot is kept in the artifact (`shots/<room>/<viewport>.png`); none is stored in the repository or compared with
 * a stored one (#12937): a pull request's look is judged before and after, from its own builds (`--pr` below).
 * On the phone it also renders right-to-left, at 200% text size, in forced colours and with every string in
 * pseudo-English 130% long (@intafaced/i18n/fixtures: text, placeholders and button values; not aria labels or CSS
 * content), and reports axe, sideways overflow and obscured focus there, and for 130% copy any box that cuts off its
 * text at the phone's height.
 *
 * Reports for two weeks; then a failure on the kit gallery or on a page drawn in the new look blocks a pull request
 * that changes the kit or a migrated room (policy.mjs). CI runs main's copy.
 *
 * The key rooms are shot a second time with the venue on, as the beta runs it (`venue /trade`, `venue signed-out /`;
 * venueTargets): answered by the demo world `pnpm shots` draws on (apps/customer/tests/demo-world/page.mjs), at the
 * recording's time, with the seeded trader's TEST wallet; their shots are `shots/venue-<room>/`. The perp desk is shot
 * once more as a new tester opens it, signed in with no wallet (`venue new-tester /trade/futures`, NEW_TESTER_ROOMS).
 *
 * The founder console (apps/admin) is shot too, signed in as a TEST founder against a stand-in Edge (admin.mjs), at a
 * phone and a computer with no variants. Rooms whose calls have no
 * fixture in look-fixtures.mjs still show their refuse state, said so in every report.
 *
 *   node tooling/ci/look-gate/look-gate.mjs [--shard 1/4] [--out <dir>] [--only gallery|customer|admin] [--routes /a,/b]
 *        [--changed-from origin/main]
 *   node tooling/ci/look-gate/look-gate.mjs --pr --before <base's apps/customer/dist> [--after <dist>] [--shard 1/3]
 *        [--out <dir>] [--routes /a,/b] [--parent <the culprit's parent's dist, on main-bisect's revert>]
 *   node tooling/ci/look-gate/look-gate.mjs --self-test
 *
 * `--pr` is a pull request's run (#9325): every Customer room is shot at the phone and the computer from the base's
 * build and from the head's, one after the other on the same port. The rooms whose pictures differ are the rooms the
 * change reaches; only those get every check above, at the base and at the head, and the run fails when the head adds a
 * finding on a new-look page (policy.mjs newFindings, prVerdict). It keeps each reached room's before, after and diff
 * pictures in `<out>/pictures/<room>/` with `pictures-<k>-of-<n>.json` naming them, for the CI review. On main-bisect's
 * proven revert of X (revert.mjs revertParent), `--parent` is X^'s build: a new finding X^ already had is restored, not
 * added, and blocks nobody (policy.mjs restoredFindings; project-state#3697).
 */
import { execFileSync } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync, appendFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { securityHeaders } from '../../../apps/customer/deployment/render-security-headers.mjs';
import { crop, decodePng, encodePng } from './png.mjs';
import * as policy from './policy.mjs';
import { revertParent } from './revert.mjs';
import * as gpu from './gpu-budget.mjs';
import { KIT_CONFIG, judgeKit, measureKit, offKitSection } from './kit-set.mjs';

export { KIT_CONFIG, judgeKit, measureKit, offKit, offKitSection } from './kit-set.mjs';
import { sweepRoutes } from './rooms.mjs';
import * as world from '../../../apps/customer/tests/real-app/look-fixtures.mjs';
import { fixtureAnswer as answerAt } from './fixture-answer.mjs';
import { adminRoutes, edgeAnswer, isAddressInUse, sealSession, startAdmin } from './admin.mjs';
import { DEMO_ROOMS, LOADING, connectDemoWallet, prepareDemoPage, startDemoNode } from '../../../apps/customer/tests/demo-world/page.mjs';
import { readFit } from './layout-fit.mjs';

export { LOADING };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const VIEWPORTS = { phone: { width: 390, height: 844 }, computer: { width: 1440, height: 900 } };

/**
 * The gate's browser: the machine's Chromium when LOOK_GATE_CHROMIUM names one, else Playwright's. A 2D canvas is drawn
 * in software: on the GPU path a chart's dotted last-price line, where it crosses the candles' tops, came out up to 4
 * levels apart between two runs of one build (/charts, #11479); in software it is the same picture every run.
 */
export function launchBrowser(chromium, env) {
  return chromium.launch({
    ...(env.LOOK_GATE_CHROMIUM ? { executablePath: env.LOOK_GATE_CHROMIUM } : {}),
    args: ['--disable-accelerated-2d-canvas'],
  });
}
// After the newest date in the screen fixtures the TEST account is built from (look-fixtures.mjs).
const FROZEN = new Date('2026-10-21T12:00:00Z');
const SEED = 20261026;
const REPORT_PATH = '/__csp-report';
// The gate's fixed ports: the app, the gallery, then the console and its stand-in Edge (admin.mjs). LOOK_GATE_PORT_BASE
// moves them for a second run on the same machine; its shots then show other addresses.
const PORT_BASE = Number(process.env.LOOK_GATE_PORT_BASE ?? 47300);
const REFUSAL = { code: 'look_gate.no_services', message: 'The look gate renders rooms without services.' };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function args(argv) {
  const out = { shard: [1, 1], out: join(ROOT, 'look-gate-out'), only: null, routes: null, changedFrom: null, pr: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--shard') {
      const [k, n] = argv[++i].split('/').map(Number);
      if (!(k >= 1 && n >= k)) throw new Error(`--shard wants k/n, got ${argv[i]}`);
      out.shard = [k, n];
    } else if (a === '--out') out.out = resolve(argv[++i]);
    else if (a === '--only') {
      out.only = argv[++i];
      if (!['gallery', 'customer', 'admin'].includes(out.only)) throw new Error(`--only takes gallery, customer or admin, not ${out.only}`);
    } else if (a === '--routes') out.routes = argv[++i].split(',');
    else if (a === '--changed-from') out.changedFrom = argv[++i];
    else if (a === '--self-test') out.selfTest = true;
    else if (a === '--pr') out.pr = true;
    else if (a === '--before') out.before = resolve(argv[++i]);
    else if (a === '--after') out.after = resolve(argv[++i]);
    else if (a === '--parent') out.parent = resolve(argv[++i]);
    else throw new Error(`unknown argument ${a}`);
  }
  if (out.pr && !out.before) throw new Error('--pr needs --before <the base build of apps/customer/dist>');
  return out;
}

/** Every route the Customer app's navigation and menus name: the room report's own list. */
export const customerRoutes = sweepRoutes;
/** The kit page (apps/customer/src/app/App.tsx), shot on a pull request beside the rooms. */
export const KIT_ROUTE = '/kit';

/** The room name of a route (policy.mjs, where a row's room decides what blocks). */
export const roomName = policy.roomName;

/**
 * The signed-in desk as a new tester opens it (#13124): on the demo world, signed in, with no wallet in the browser, as
 * the desk's fit checks open it (perps-fit.pw.mjs openNewTester). The seeded trader's desk alone never draws what a new
 * tester sees there (the account panel's next step, and on a phone the order of the stack around it), so a change to it
 * (#13111) reached no picture and the CI review never saw it.
 */
export const NEW_TESTER_ROOMS = ['/trade/futures'];

/**
 * Desk states a room's first load never draws, each opened on the demo world by pressing what a trader presses (RC1,
 * project-state#4687): on a phone the Scanner layout drew its headlines under the dock (#14753), and nothing saw it before
 * merge. A new state is one row here.
 */
/** The desk's own rooms, which fit their window: what sits under their bars at rest stays there (layout-fit.mjs). */
const DESK_PATH = /^\/trade\/(?:futures|spot|perps)(?:\/|$)/;

export const DESK_STATES = [{ path: '/trade/futures', kind: 'scanner ', presses: ['perps-layout-add', 'perps-preset-scanner'] }];

/**
 * The key rooms again on the demo world (apps/customer/tests/demo-world), with the venue on as the beta runs it: the
 * TEST account's fixtures switch the venue off, so without these the beta's code path went unjudged. Each is
 * signed in or out as `pnpm shots` draws it; `routes` narrows them as it narrows the rooms. `node` is the demo chain's
 * node the signed-in TEST wallet reads (startDemoNode).
 */
export function venueTargets(routes, node) {
  const rooms = [
    ...DEMO_ROOMS.map((r) => ({ ...r, kind: r.signedIn ? '' : 'signed-out ', wallet: r.signedIn })),
    ...NEW_TESTER_ROOMS.map((path) => ({ path, signedIn: true, kind: 'new-tester ', wallet: false })),
    ...DESK_STATES.map(({ path, kind, presses }) => ({ path, signedIn: true, kind, wallet: true, presses })),
  ];
  return rooms
    .filter((r) => !routes || routes.includes(r.path))
    .map((r) => {
      const name = `venue ${r.kind}${r.path}`;
      return {
        name,
        path: r.path,
        room: policy.placeOf(name).room,
        customer: true,
        // A new tester has no wallet in the browser: none is installed, and none is connected on landing.
        venue: { signedIn: r.signedIn, node: r.wallet ? node : null, wallet: r.wallet, ...(r.presses ? { presses: r.presses } : {}) },
      };
    });
}

/** Signed in on the demo world, the room connects the TEST wallet where it asks, once it has loaded. */
async function landed(page, target) {
  if (target.venue?.wallet) await connectDemoWallet(page, target.venue);
  // A desk state (DESK_STATES): what a trader presses to open it. A key gone from the build fails the row (its error).
  for (const id of target.venue?.presses ?? []) await page.getByTestId(id).click({ timeout: 10_000 });
  await parkPointer(page);
}

/**
 * The pointer off the page, so no hover is drawn in the shot: a click on landing (Connect TEST Wallet) left it over
 * /trade/spot's chart, which drew its crosshair where it sat, at a different place on each side (#11334).
 */
export async function parkPointer(page) {
  await page.mouse.move(-1, -1);
}

/** A static server for a built folder, with the production headers and a report endpoint. SPA fallback to index.html. */
function serve(dir, reports, port) {
  const headers = securityHeaders({ reportUri: REPORT_PATH });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === REPORT_PATH && req.method === 'POST') {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => (body += c.length + body.length < 65536 ? c : ''));
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          for (const r of Array.isArray(parsed) ? parsed.map((x) => x.body ?? x) : [parsed['csp-report'] ?? parsed]) reports.push(r);
        } catch {
          reports.push({ 'effective-directive': 'unreadable report', 'blocked-uri': body.slice(0, 80) });
        }
        res.writeHead(204, headers).end();
      });
      return;
    }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) {
      res.writeHead(503, { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(REFUSAL));
      return;
    }
    let target;
    try {
      target = resolve(dir, `.${decodeURIComponent(url.pathname)}`);
    } catch {
      return void res.writeHead(400, headers).end();
    }
    if (!target.startsWith(dir + sep) && target !== dir) return void res.writeHead(403, headers).end();
    if (!existsSync(target) || statSync(target).isDirectory()) target = join(dir, 'index.html');
    res.writeHead(200, { ...headers, 'content-type': MIME[extname(target)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(target));
  });
  // A fixed port: a room can print its own address (Receive's QR code holds a link), so a port drawn per run would
  // change the shot.
  return new Promise((ok, fail) => {
    server.once('error', (error) => fail(new Error(`the look gate needs port ${port}: ${error.message}`)));
    server.listen(port, '127.0.0.1', () => ok({ server, origin: `http://127.0.0.1:${port}` }));
  });
}

const INIT = `(() => {
  Math.random = (${policy.mulberry32.toString()})(${SEED});
  // Ids drawn for a form (a request id) count up per page, so a shot never shows a fresh one.
  if (window.crypto?.randomUUID) {
    let n = 0;
    crypto.randomUUID = () => '00000000-0000-4000-8000-' + String(++n).padStart(12, '0');
  }
  window.__lookCsp = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    window.__lookCsp.push({ directive: e.effectiveDirective, blocked: e.blockedURI, source: e.sourceFile, line: e.lineNumber, sample: e.sample });
  });
})();`;

// Scrollbars hidden too: an overlay scrollbar fades on its own clock, so a shot could catch it half drawn.
const FREEZE_CSS = `*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition: none !important; caret-color: transparent !important; } * { scrollbar-width: none !important; }`;
export const HIDE_TEXT_CSS = `* { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; } ::placeholder { color: transparent !important; }`;

/** Text boxes, money figures, controls and font probes, measured in the page. Runs in the browser. */
export function measure({ maxText }) {
  // Any computed colour (rgb, color(srgb ...), oklch, a color-mix result) as sRGB 0-255 and alpha 0-1, read back from
  // a canvas so the browser does the conversion.
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const seenColours = new Map();
  const rgba = (s) => {
    if (!s) return null;
    if (seenColours.has(s)) return seenColours.get(s);
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    const out = [r, g, b, a / 255];
    seenColours.set(s, out);
    return out;
  };
  // Drawn: the browser's own answer (checkVisibility) of whether it paints the element. It is false with no box (display:
  // none on it or an ancestor, the hidden attribute), under visibility: hidden, at opacity 0 on it or an ancestor, and in
  // skipped content: a closed <details> or hidden="until-found", whose boxes getBoundingClientRect still lays out where
  // they would be if open (#9596's false red). Text off-screen, under a bar or scrolled away is still drawn and judged,
  // and so is content-visibility: auto, which only defers painting what is off-screen.
  const visible = (el) => {
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const c = getComputedStyle(el);
    return c.visibility !== 'hidden' && c.display !== 'none' && Number(c.opacity) > 0.05;
  };
  const sy = window.scrollY;
  const sx = window.scrollX;
  const box = (r) => ({ x: r.left + sx, y: r.top + sy, width: r.width, height: r.height });
  const nameOf = (el) => {
    const id = el.getAttribute('data-testid') || el.id;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
    return `${el.tagName.toLowerCase()}${id ? `#${id}` : cls ? `.${cls}` : ''}`;
  };

  // A closed <details> draws only its summary: the rest has boxes but no paint, so nobody can read it there.
  const undrawn = (el) => {
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) {
      const summary = d.querySelector(':scope > summary');
      if (!summary?.contains(el)) return true;
    }
    return false;
  };
  // Text on an inactive control (a disabled button, input, select or textarea, or aria-disabled) has no contrast
  // requirement (WCAG 1.4.3, "Incidental"), and axe's color-contrast skips it the same way.
  const INACTIVE = 'button:disabled, input:disabled, select:disabled, textarea:disabled, [aria-disabled="true"]';
  const texts = [];
  let probe = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (texts.length >= maxText) break;
    if (el.closest('script,style,noscript,svg,[aria-hidden="true"]') || !visible(el) || undrawn(el)) continue;
    const nodes = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
    if (!nodes.length) continue;
    const c = getComputedStyle(el);
    const colour = rgba(c.color);
    if (!colour || colour[3] === 0) continue;
    // Text cut off by an ancestor (an ellipsis chip, a scroller) is drawn only inside that ancestor's box.
    // and a line box taller than its own element (a pill button) is drawn inside that element's border.
    const own = el.getBoundingClientRect();
    const bw = (side) => parseFloat(c[`border${side}Width`]) || 0;
    let clip = { left: own.left + bw('Left'), top: own.top + bw('Top'), right: own.right - bw('Right'), bottom: own.bottom - bw('Bottom') };
    if (c.display === 'inline') clip = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
        const b = n.getBoundingClientRect();
        clip = {
          left: Math.max(clip.left, b.left),
          top: Math.max(clip.top, b.top),
          right: Math.min(clip.right, b.right),
          bottom: Math.min(clip.bottom, b.bottom),
        };
      }
    }
    const rects = [];
    for (const n of nodes) {
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        const left = Math.max(r.left, clip.left);
        const top = Math.max(r.top, clip.top);
        const right = Math.min(r.right, clip.right);
        const bottom = Math.min(r.bottom, clip.bottom);
        if (right - left >= 1 && bottom - top >= 1) rects.push(box({ left, top, width: right - left, height: bottom - top }));
      }
    }
    if (!rects.length) continue;
    el.setAttribute('data-look-font', String(probe++));
    texts.push({
      name: nameOf(el),
      text: el.textContent.trim().slice(0, 40),
      colour,
      fontSize: parseFloat(c.fontSize),
      fontWeight: Number(c.fontWeight) || 400,
      fontFamily: c.fontFamily,
      rects,
      inactive: Boolean(el.closest(INACTIVE)),
    });
  }

  const opaqueBehind = (el) => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const bg = rgba(getComputedStyle(n).backgroundColor);
      if (bg && bg[3] > 0) return bg[3];
    }
    return 1;
  };
  const money = [...document.querySelectorAll('[data-slot="money"]')]
    .filter(visible)
    .map((el) => ({ name: nameOf(el), text: el.textContent.trim().slice(0, 30), alpha: opaqueBehind(el) }))
    .filter((m) => m.alpha < 0.8);

  const CONTROL =
    'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="switch"], [tabindex]:not([tabindex="-1"])';
  // The kit gallery's picture of a page (inert, marked data-look-gate-picture) can't be focused or pressed: it holds
  // no targets. Only that marker counts; inert content anywhere else is measured as usual.
  // Where a control is drawn: its box cut to the padding box of every ancestor that clips it (overflow, on each axis,
  // other than visible: clip, hidden, auto, scroll). Only ancestors on its containing-block chain clip it: a fixed
  // control escapes all but a transformed, filtered or contained one, an absolute one every static one. A control
  // scrolled out of its scroller is drawn nowhere (null), so it is no target and crowds nothing (#13422's chart logo,
  // scrolled below its panel, over the orders panel's keys). The body's overflow clips only when the root's does not
  // take it over (CSS Overflow 3, 3.3: the body's overflow propagates to the viewport).
  const holdsFixed = (s) =>
    s.transform !== 'none' || s.perspective !== 'none' || s.filter !== 'none' || /paint|layout|strict|content/.test(s.contain);
  const rootClips = (() => {
    const s = getComputedStyle(document.documentElement);
    return s.overflowX !== 'visible' || s.overflowY !== 'visible';
  })();
  const drawnBox = (el) => {
    const r = el.getBoundingClientRect();
    let { left, top, right, bottom } = r;
    let pos = getComputedStyle(el).position;
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (pos === 'fixed' && !holdsFixed(s)) continue;
      if (pos === 'absolute' && s.position === 'static' && !holdsFixed(s)) continue;
      pos = s.position;
      if (n === document.body && !rootClips) continue;
      const b = n.getBoundingClientRect();
      if (s.overflowX !== 'visible') {
        left = Math.max(left, b.left + n.clientLeft);
        right = Math.min(right, b.left + n.clientLeft + n.clientWidth);
      }
      if (s.overflowY !== 'visible') {
        top = Math.max(top, b.top + n.clientTop);
        bottom = Math.min(bottom, b.top + n.clientTop + n.clientHeight);
      }
    }
    return right - left >= 1 && bottom - top >= 1 ? { left, top, right, bottom, width: right - left, height: bottom - top } : null;
  };
  // Its size is its whole box (scrolled into view it is that big); where it sits and what it crowds is its drawn box.
  const controls = [...document.querySelectorAll(CONTROL)]
    .filter((el) => visible(el) && !el.closest('[inert][data-look-gate-picture]'))
    .map((el) => ({ el, r: el.getBoundingClientRect(), d: drawnBox(el) }))
    .filter(({ d }) => d);
  const inText = (el) =>
    el.tagName === 'A' && [...el.parentElement.childNodes].some((n) => n !== el && n.nodeType === 3 && n.textContent.trim());
  const small = [];
  for (const { el, r, d } of controls) {
    if (r.width >= 24 && r.height >= 24) continue;
    // A visually hidden input (1x1, the sr-only pattern) is not the target: its label is.
    if (r.width <= 2 || r.height <= 2) continue;
    if (inText(el)) continue;
    const cx = d.left + d.width / 2;
    const cy = d.top + d.height / 2;
    const clash = controls.some(({ el: other, d: o }) => {
      if (other === el || other.contains(el) || el.contains(other)) return false;
      const dx = Math.max(o.left - cx, 0, cx - o.right);
      const dy = Math.max(o.top - cy, 0, cy - o.bottom);
      return Math.hypot(dx, dy) < 12;
    });
    if (clash) small.push(`${nameOf(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }

  const declared = [...new Set([...document.fonts].map((f) => f.family.replace(/^['"]|['"]$/g, '')))];
  const lit = !!document.querySelector('[data-look="lit"]');
  return { texts, money, small, declared, lit, overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth) };
}

/** What the app draws in place of a whole room while its code loads or the session restores (RoomLoading.tsx, ui.tsx). */
export const ROOM_LOADER = '.room-loading, .loading--room';

/**
 * Waits up to `timeout` ms for what a page still loading draws (LOADING) to go. A part's own busy region that stays is
 * the room's real state: noted, still judged. A room still behind its loader is not the room (#10999: /login shot as
 * the skeleton): it fails as not settled, and false tells the caller to judge nothing of it.
 */
export async function roomLoaded(page, row, timeout = 8_000) {
  await page
    .waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout })
    .catch(() => row.notes.push(`still loading after ${timeout / 1000} s`));
  const loader = await page.evaluate((sels) => sels.find((s) => document.querySelector(s)) ?? null, ROOM_LOADER.split(', '));
  if (!loader) return true;
  row.findings.settled = [
    `not settled: the room's loader (${loader}) still drawn after ${timeout / 1000} s, so its picture shows the loader, not the room`,
  ];
  return false;
}

/** Wait until the page's size and text stop changing for a second (at most 6 s); false when they never do. */
async function settle(page) {
  let last = '';
  let stableSince = Date.now();
  const end = Date.now() + 6_000;
  while (Date.now() < end) {
    const now = await page.evaluate(
      () => `${document.documentElement.scrollHeight}:${document.body.innerText.length}:${document.querySelectorAll('*').length}`,
    );
    if (now !== last) {
      last = now;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= 1_000) return true;
    await page.waitForTimeout(150);
  }
  return false;
}

/**
 * The whole page in one viewport (at most 12,000 px), so the boxes measured are where the shot draws them, and settled
 * there. The height is read again after each resize until it holds: content sized by the viewport's height (a vh
 * clamp, a desk grid) grows with it, and a page left taller than its viewport sets the fixed bars down over content its
 * bottom padding keeps clear at a real screen's height, so the bar's own grey is measured as the text's background
 * (/trade/spot's "Market" at 1.05:1, /charts' note at 1.07:1, 22 Nov). `fits` is false when it still grows after
 * `tries` resizes, `settled` when the layout never stopped moving.
 *
 * A page that reads the same height past every viewport it is given (a shell at least as tall as the viewport, under a
 * header: the console's trade desk, `min-height: calc(100vh - 64px)` below ~295 px) has no height that holds; each
 * resize grew it again, to 900 + 6 × 231 = 2286 px, two thirds empty (#11446). Its rows end at H whatever the
 * viewport, so at the floor less that excess it reads max(H, floor): it is shot at that height, the shell's empty
 * excess below the shot.
 */
export async function fitToPage(page, { tries = 6 } = {}) {
  const { width, height: floor } = page.viewportSize();
  const scrollHeight = () => page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
  const want = async () => Math.min(Math.max(floor, await scrollHeight()), 12_000);
  let settled = false;
  let regrown = false;
  let excess = null;
  for (let i = 0; i < tries; i++) {
    const height = page.viewportSize().height;
    const over = (await scrollHeight()) - height;
    if (i > 0 && over > 0 && over === excess) {
      // Grown by just what the viewport grew: sized by the viewport, with no height of its own to hold to.
      await page.setViewportSize({ width, height: Math.max(1, floor - over) });
      settled = await settle(page);
      if (!settled) break;
      const own = await want();
      await page.setViewportSize({ width, height: own });
      settled = await settle(page);
      // The shell's empty excess may be left out; anything drawn below it (a footer after a min-height: 100vh main)
      // sits below every viewport, so the shot never holds it (#11849).
      return { settled, fits: settled && !(await page.evaluate(drawnBelow)) };
    }
    excess = over;
    const full = await want();
    if (i > 0 && full === page.viewportSize().height) {
      if (regrown || full === floor) return { settled, fits: true };
      // scrollHeight never reads less than the viewport, so a room that was taller while it loaded still reads the
      // height it was grown to, its last rows empty (/p2p/methods shot 1759 px on one side, 1183 on the other: #11334).
      // Once, from the floor again: the height it grows to now is the settled room's own.
      regrown = true;
      await page.setViewportSize({ width, height: floor });
      settled = await settle(page);
      if (!settled) break;
      i = 0;
      continue;
    }
    if (full !== page.viewportSize().height) await page.setViewportSize({ width, height: full });
    settled = await settle(page);
    // A layout that never stops moving gives no height to hold to.
    if (!settled) break;
  }
  return { settled, fits: (await want()) === page.viewportSize().height };
}

/**
 * Whether anything is drawn below the viewport's bottom edge: words, a replaced element or control, or a box with no
 * element inside it that paints a background, border or shadow. A shell that only reaches below (its min-height in
 * vh) draws nothing there of its own; what an ancestor's overflow clips is not drawn. Runs in the browser.
 */
export function drawnBelow() {
  const edge = innerHeight + 0.5;
  const clipped = (el) => {
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowY !== 'visible' && a.getBoundingClientRect().bottom <= edge) return true;
    }
    return false;
  };
  const shown = (el) => {
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && Number(s.opacity) > 0;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.data.trim() || !t.parentElement) continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    if ([...range.getClientRects()].some((r) => r.width > 0 && r.bottom > edge) && shown(t.parentElement) && !clipped(t.parentElement))
      return true;
  }
  const replaced = new Set([
    'IMG',
    'SVG',
    'CANVAS',
    'VIDEO',
    'IFRAME',
    'INPUT',
    'SELECT',
    'TEXTAREA',
    'BUTTON',
    'PICTURE',
    'OBJECT',
    'EMBED',
  ]);
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0 && r.bottom > edge)) continue;
    const s = getComputedStyle(el);
    if (s.position === 'fixed') continue;
    const paints =
      replaced.has(el.tagName.toUpperCase()) ||
      (el.childElementCount === 0 &&
        (s.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
          s.backgroundImage !== 'none' ||
          s.boxShadow !== 'none' ||
          ['Top', 'Bottom', 'Left', 'Right'].some(
            (side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none',
          )));
    if (paints && shown(el) && !clipped(el)) return true;
  }
  return false;
}

/**
 * A generated id (React's useId on the client `_r_…_` or server `_R_…_`, base-ui, Radix) changes between pages and
 * renders, so a control named by it would be listed once per id. Passed into the page as a source string.
 */
export const GENERATED_ID = String.raw`[:«»]|^(?:base-ui|radix)-|^_r_\w*_$`;

/**
 * Tab through the first stops; a focused box a `data-obscures` bar paints over fails (inside the bar's band and under
 * it in the stacking order). Runs in the browser after each Tab.
 */
export function focusState(generatedId) {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const box = el.getBoundingClientRect();
  const tops = [...document.querySelectorAll('[data-obscures="top"]')].map((b) => b.getBoundingClientRect().bottom);
  const bottoms = [...document.querySelectorAll('[data-obscures="bottom"]')].map((b) => b.getBoundingClientRect().top);
  const top = Math.max(0, ...tops);
  const bottom = Math.min(innerHeight, ...bottoms);
  // A box taller than the space between the bars can't clear both: the app keeps its top in view (focusScroll,
  // packages/ui/src/a11y/focus.ts), and WCAG 2.4.11 asks that it not be entirely hidden. Its first 24 px (the target
  // floor, 2.5.8) are judged, wherever it sits. Judged whole, its tail under the dock failed or passed by where the
  // middle of that tail fell, on or below the screen: /money's 945 px table at 200% text (#11127).
  const r = box.height > bottom - top ? { left: box.left, right: box.right, width: box.width, top: box.top, bottom: box.top + 24 } : box;
  const under = (tops.length || bottoms.length) && (r.top < top - 0.5 || r.bottom > bottom + 0.5) && !el.closest('[data-obscures]');
  // Under a bar's band is not yet hidden: the bar must paint over it there. A control stacked above the bar (the skip
  // link, fixed at z-index 100) stays seen.
  // The middle of each overlap with a band, at its two ends and centre. elementFromPoint skips `pointer-events: none`
  // layers, so a bar must take pointer events over the part that hides a control (the kit's bars do).
  const inset = Math.min(2, r.width / 4);
  const xs = [r.left + inset, (r.left + r.right) / 2, r.right - inset];
  // Each overlap as far as the screen shows it, so its middle is never a point off the screen.
  const ys = [
    ...(r.top < top ? [(Math.max(r.top, 0) + Math.min(r.bottom, top)) / 2] : []),
    ...(r.bottom > bottom ? [(Math.max(r.top, bottom) + Math.min(r.bottom, innerHeight)) / 2] : []),
  ];
  const covered =
    under &&
    ys.some((y) =>
      xs.some((x) => {
        const hit = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null;
        return hit && !el.contains(hit) && !!hit.closest('[data-obscures]');
      }),
    );
  return {
    name: `${el.tagName.toLowerCase()}${el.id && !new RegExp(generatedId, 'i').test(el.id) ? `#${el.id}` : ''} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`,
    covered: !!covered,
  };
}

/** The platform fonts drawing each probed text node, through the DevTools protocol. */
async function renderedFonts(page, ids) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const out = new Map();
    for (const id of ids) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-look-font="${id}"]` });
      if (!nodeId) continue;
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      out.set(String(id), fonts);
    }
    return out;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** Which text probes the font check reads: headings, controls, body copy and figures, a few of each. */
function fontProbes(texts) {
  const picked = [];
  const kinds = new Map();
  texts.forEach((t, i) => {
    const kind = t.name.split(/[.#]/)[0];
    const n = kinds.get(kind) ?? 0;
    if (n < 3) picked.push(i);
    kinds.set(kind, n + 1);
  });
  return picked.slice(0, 40);
}

/** Text drawn in a fallback instead of its first web font, over a few probes of measure()'s `m.texts`. */
export async function fontFindings(page, m) {
  const probes = fontProbes(m.texts);
  const fonts = await renderedFonts(page, probes);
  const fontFails = [];
  for (const i of probes) {
    const t = m.texts[i];
    // Nothing drawn is not drawn in the wrong font.
    if (!(fonts.get(String(i)) ?? []).length) continue;
    const why = policy.judgeFont({ fontFamily: t.fontFamily, declared: m.declared, platform: fonts.get(String(i)) ?? [] });
    if (why) fontFails.push(`${t.name} "${t.text}": ${why}`);
  }
  return [...new Set(fontFails)].slice(0, 15);
}

/** The TEST account's answer at the gate's frozen time (fixture-answer.mjs). */
const fixtureAnswer = (href, method, body, { signedIn }) => answerAt(href, method, body, { signedIn, now: FROZEN.getTime() });

/**
 * The same start for every page: frozen clock, seeded random, CSP listener, no socket. A Customer room is the TEST
 * account's (signed in unless look-fixtures.mjs lists it as signed out, in its default view); every service call that
 * account has no fixture for is refused.
 */
async function prepare(page, target = {}) {
  // A venue-on room runs at the recording's time, answered by the demo world (venueTargets).
  if (!target.venue) await page.clock.setFixedTime(FROZEN);
  await page.addInitScript({ content: INIT });
  if (target.customer)
    await page.addInitScript(
      ([key, view]) => {
        try {
          if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(view));
        } catch {
          // A frame with no storage (about:blank, sandboxed) keeps the app's own default.
        }
      },
      ['intafaced.customer.view.v1', world.VIEW],
    );
  if (target.venue) return prepareDemoPage(page, { signedIn: target.venue.signedIn, node: target.venue.node, refusal: REFUSAL });
  const signedIn = Boolean(target.customer) && !world.SIGNED_OUT.includes(target.path);
  // The console's own /api is its server talking to the stand-in Edge (admin.mjs), which already refuses.
  if (!target.admin)
    await page.route('**/api/**', (route) => {
      const request = route.request();
      const answer = target.customer ? fixtureAnswer(request.url(), request.method(), request.postData(), { signedIn }) : null;
      if (answer) return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.json) });
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify(REFUSAL) });
    });
  await page.routeWebSocket(/\/ws(\/|$)/, (ws) => ws.close({ code: 1011, reason: REFUSAL.code }));
}

/**
 * The contrast findings for `texts` (measure()'s), each judged on its worst background pixel in `blank`, the shot taken
 * with all text hidden (HIDE_TEXT_CSS); `offset` is where a scoped shot starts on the page.
 */
export function contrastFindings(texts, blank, offset = { x: 0, y: 0 }) {
  const contrast = [];
  const worstOf = (t) => {
    let worst = { ratio: Infinity };
    for (const r of t.rects) {
      const px = crop(blank, { ...r, x: r.x - offset.x, y: r.y - offset.y });
      if (!px.length) continue;
      const w = policy.worstContrast(t.colour, px);
      if (w.ratio < worst.ratio) worst = w;
    }
    return worst;
  };
  for (const t of texts) {
    if (t.inactive) continue;
    const w = worstOf(t);
    const min = policy.minimumFor(t);
    const [r0] = t.rects;
    if (w.ratio < min)
      contrast.push(
        `${t.name} "${t.text}" ${(Math.floor(w.ratio * 100) / 100).toFixed(2)} < ${min} (worst pixel under it rgb(${w.at.join(',')}), box at ${Math.round(r0.x)},${Math.round(r0.y)})`,
      );
  }
  return contrast;
}

async function check(context, origin, target, vpName, opts) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) =>
    errors.push(
      String(e.message ?? e)
        .split('\n')[0]
        .slice(0, 160),
    ),
  );
  await prepare(page, target);
  const row = { target: target.name, viewport: vpName, findings: {}, notes: [], ...(target.customer ? { customer: true } : {}) };
  const add = (kind, items) => items.length && (row.findings[kind] = items);
  try {
    await page.goto(origin + target.path, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});
    await landed(page, target);
    if (target.admin && target.path !== '/login' && new URL(page.url()).pathname === '/login')
      add('signin', ['landed on /login: the console refused the TEST founder session (admin.mjs seals it as founder-session.ts)']);
    row.lit = await page.evaluate(() => !!document.querySelector('[data-look="lit"], [data-moment][data-jurisdiction]'));
    const freeze = await page.addStyleTag({ content: FREEZE_CSS });
    // A lazy room shows its loader first; measure what it settles on, or keep the shot of the loader and judge nothing.
    if (!(await roomLoaded(page, row))) {
      const shotPath = join(opts.out, 'shots', target.room, `${vpName}.png`);
      mkdirSync(dirname(shotPath), { recursive: true });
      await (target.scope ? page.locator(target.scope) : page).screenshot({
        path: shotPath,
        animations: 'disabled',
        caret: 'hide',
        timeout: 30_000,
      });
      return row;
    }
    await page.evaluate(() => document.fonts.ready);
    // Layout fit on the phone at the window's own size, before it is stretched to the whole page: a control cut off or
    // over another (layout-fit.mjs), each named, never cut to a count, so one control more can't renumber the rest into
    // new findings. A scoped shot (the kit gallery) is a part of a page, not a screen.
    if (!target.scope && vpName === 'phone') {
      const fit = await page.evaluate(readFit, { desk: DESK_PATH.test(target.path) });
      for (const kind of ['cut', 'overlap']) add(kind, [...new Set(fit[kind])]);
    }
    // The whole page in one viewport (fitToPage), not a full-page shot, which resizes the viewport and so moves fixed
    // bars and anything sized in vh after the boxes are measured.
    const viewport = page.viewportSize();
    if (target.scope) await page.addStyleTag({ content: 'header.sticky{display:none !important}' });
    const fit = target.scope ? { settled: await settle(page), fits: true } : await fitToPage(page);
    if (!fit.settled) row.notes.push('layout still moving after 6 s');
    if (!fit.fits)
      row.notes.push(
        'page not whole in the shot: still taller than its viewport after 6 resizes (content sized in vh), or drawn below a viewport-tall shell',
      );

    // The shots and the measurement back to back, so the boxes are where the pictures draw them.
    const shotOpts = { animations: 'disabled', caret: 'hide', timeout: 30_000 };
    const shoot = (o) => (target.scope ? page.locator(target.scope).screenshot(o) : page.screenshot(o));
    const seen = await shoot(shotOpts);
    const m = await page.evaluate(measure, { maxText: 400 });
    const hide = await page.addStyleTag({ content: HIDE_TEXT_CSS });
    const blankPng = await shoot(shotOpts);
    await hide.evaluate((el) => el.remove());
    const blank = decodePng(blankPng);
    if (process.env.LOOK_GATE_DEBUG) {
      mkdirSync(join(opts.out, 'blank', target.room), { recursive: true });
      writeFileSync(join(opts.out, 'blank', target.room, `${vpName}.png`), blankPng);
    }
    row.lit ||= m.lit;

    // axe
    add(
      'axe',
      (await axeSerious(page, target.scope)).map((v) => `${v.id} ×${v.nodes.length}: ${v.nodes[0]?.target?.join(' ') ?? ''}`),
    );

    // worst-pixel contrast, from the shot taken with all text hidden
    let offset = { x: 0, y: 0 };
    if (target.scope) {
      const b = await page.locator(target.scope).boundingBox();
      const s = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
      offset = { x: b.x + s.x, y: b.y + s.y };
    }
    const contrast = contrastFindings(m.texts, blank, offset);
    add('contrast', contrast.slice(0, 30).concat(contrast.length > 30 ? [`… ${contrast.length - 30} more`] : []));
    add(
      'money',
      m.money.map((x) => `${x.name} "${x.text}" on a panel ${Math.round(x.alpha * 100)}% opaque (needs 80%+)`),
    );
    add('gpu', gpu.judgeGpu(await page.evaluate(gpu.measureGpu), viewport.height));
    add('targets', m.small.slice(0, 20));

    add('font', await fontFindings(page, m));

    // One design system (kit-set.mjs, #13834): a Customer page drawn off the desk's kit, kind by kind. Its durations are
    // read with the freeze off for that one measurement.
    if (target.customer) {
      await freeze.evaluate((el) => (el.disabled = true));
      const kit = judgeKit(await page.evaluate(measureKit, KIT_CONFIG));
      await freeze.evaluate((el) => (el.disabled = false));
      Object.assign(row.findings, kit.findings);
      if (kit.note) row.notes.push(kit.note);
    }

    // focus not obscured
    const focus = [];
    if (!target.scope) {
      await page.setViewportSize(viewport);
      for (let i = 0; i < 25; i++) {
        await page.keyboard.press('Tab');
        const f = await page.evaluate(focusState, GENERATED_ID);
        if (f?.covered) focus.push(`${f.name} is under a fixed bar`);
      }
    }
    add('focus', [...new Set(focus)]);

    // csp
    const inPage = await page.evaluate(() => window.__lookCsp ?? []);
    add(
      'csp',
      inPage.map((v) => `${v.directive} blocked ${v.blocked || '(inline)'}${v.source ? ` from ${v.source}:${v.line}` : ''}`),
    );
    if (errors.length) row.notes.push(`page errors: ${errors.slice(0, 3).join(' | ')}`);

    // The shot, kept in the artifact.
    const shotPath = join(opts.out, 'shots', target.room, `${vpName}.png`);
    mkdirSync(dirname(shotPath), { recursive: true });
    writeFileSync(shotPath, seen);
  } catch (error) {
    row.findings.error = [
      String(error?.message ?? error)
        .split('\n')[0]
        .slice(0, 200),
    ];
  } finally {
    await page.close();
  }
  return row;
}

const I18N_FIXTURES = 'packages/i18n/dist/fixtures.js';

/**
 * Whether a string is copy a translation would lengthen. A figure (no letter), a ticker or pair (BTC, BTC-USDT), an
 * amount with its code after it (+50 USDT, 0.1 BTC) and the wordmark keep their text, and so does pseudo copy already
 * applied (a second pass after a re-render).
 */
export function isCopy(text) {
  const amount = /^[+\-−]?\p{Sc}?\d[\d.,\s]*\s?[A-Z][A-Z0-9]{1,9}$/u.test(text);
  return (
    /\p{L}/u.test(text) && !amount && !/^[A-Z0-9][A-Z0-9./-]{0,11}$/.test(text) && !/^intafaced\W*$/i.test(text) && !text.startsWith('⟦')
  );
}

/**
 * Pseudo-English at 130% (B4's `pseudoLocalize`, packages/i18n/src/fixtures.ts) on every visible string: text nodes,
 * placeholders and button values. A money slot and anything marked translate="no" keep theirs. Returns how many
 * strings it changed; run it again after a re-render to catch what React wrote back.
 */
async function pseudoCopy(page) {
  const { pseudoLocalize } = await import(pathToFileURL(join(ROOT, I18N_FIXTURES)).href);
  const found = await page.evaluate(() => {
    const kept = 'script,style,noscript,[data-slot="money"],[translate="no"]';
    const spots = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      if (n.parentElement && !n.parentElement.closest(kept) && n.textContent.trim()) spots.push({ node: n, text: n.textContent.trim() });
    for (const el of document.querySelectorAll('[placeholder], input[type="submit"], input[type="button"], input[type="reset"]')) {
      if (el.closest(kept)) continue;
      const attr = el.hasAttribute('placeholder') ? 'placeholder' : 'value';
      const text = (el.getAttribute(attr) ?? el.value ?? '').trim();
      if (text) spots.push({ el, attr, text });
    }
    window.__lookGateCopy = spots;
    return [...new Set(spots.map((s) => s.text))];
  });
  // The fixture pads with one unbroken run (~·ẅ~·ẅ…), which no translation has: a long sentence's run would spill out
  // of any box. A zero-width space every two groups lets it wrap like words, without making it longer.
  const wrap = (text) => text.replace(/(?:~·ẅ){2}(?=~)/g, '$&\u200B');
  const copy = Object.fromEntries(found.filter(isCopy).map((s) => [s, wrap(pseudoLocalize(s))]));
  return page.evaluate((copy) => {
    let n = 0;
    for (const spot of window.__lookGateCopy ?? []) {
      if (!Object.hasOwn(copy, spot.text)) continue;
      const next = copy[spot.text];
      if (spot.node) {
        if (!spot.node.isConnected) continue;
        spot.node.textContent = spot.node.textContent.replace(spot.text, () => next);
        spot.node.parentElement?.setAttribute('data-look-gate-copy', '');
      } else {
        spot.el.setAttribute(spot.attr, next);
        if (spot.attr === 'value') spot.el.value = next;
        spot.el.setAttribute('data-look-gate-copy', '');
      }
      n++;
    }
    delete window.__lookGateCopy;
    return n;
  }, copy);
}

/**
 * Pseudo copy a person cannot read whole at 130%, as `[box, how]`: its box cuts it off (hidden or clipped overflow, an
 * ellipsis or a line clamp), it spills sideways out of its box over its neighbours, or a box around it that cannot
 * scroll there (a tab list, a clipped row) hides part of it.
 */
export const CLIPPED_COPY = (generatedId) => {
  // A generated id (GENERATED_ID): name the box by its tag and class instead.
  const stable = (id) => id && !new RegExp(generatedId, 'i').test(id);
  const name = (el) => {
    const id = el.getAttribute('data-testid') || (stable(el.id) ? el.id : '');
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
    return `${el.tagName.toLowerCase()}${id ? `#${id}` : cls ? `.${cls}` : ''}`;
  };
  const cuts = (v) => v === 'hidden' || v === 'clip';
  // A box around the text that is visually hidden: clipped to nothing, or a 1 px box that cuts what it holds.
  const hiddenAround = (el) => {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const ac = getComputedStyle(a);
      if (ac.clipPath.startsWith('inset(50%')) return true;
      const ar = a.getBoundingClientRect();
      if ((ar.width <= 1 || ar.height <= 1) && (cuts(ac.overflowX) || cuts(ac.overflowY))) return true;
    }
    return false;
  };
  const out = new Map();
  for (const own of document.querySelectorAll('[data-look-gate-copy]')) {
    // The kit gallery's picture of a page (scaled down, cut by its frame on purpose) is not copy a person reads there.
    // Only that marker counts: inert content anywhere else is still read, so cut copy there is still a finding.
    if (own.closest('[inert][data-look-gate-picture]')) continue;
    // An inline or display: contents element has no box of its own: judge the block that holds it.
    let el = own;
    while (el.parentElement && ['inline', 'contents'].includes(getComputedStyle(el).display)) el = el.parentElement;
    const c = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    // Hidden, never drawn (a closed <details>, display: none; as measure()'s visible), or visually hidden for screen
    // readers (a 1 px clipped box): nobody sees it cut.
    const drawn = el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    if (!drawn || c.visibility === 'hidden' || r.width <= 1 || r.height <= 1 || c.clipPath.startsWith('inset(50%')) continue;
    // Inside a visually hidden box (the kit's .lt-sr: a chart's data table for screen readers), the same: nobody sees it.
    if (hiddenAround(el)) continue;
    const clamp = c.webkitLineClamp && c.webkitLineClamp !== 'none';
    const wide = (cuts(c.overflowX) || c.textOverflow === 'ellipsis') && el.scrollWidth > el.clientWidth + 1;
    const tall = (cuts(c.overflowY) || clamp) && el.scrollHeight > el.clientHeight + 1;
    let how = wide || tall ? 'cuts off its text' : '';
    if (!how && own.matches('input, textarea')) continue;
    // The text's own extent: the marked element's own text nodes, never a child box (a tooltip, a caret) placed elsewhere.
    const t = { left: Infinity, right: -Infinity, width: 0 };
    for (const node of own.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const b = range.getBoundingClientRect();
      if (!b.width) continue;
      t.left = Math.min(t.left, b.left);
      t.right = Math.max(t.right, b.right);
      t.width = t.right - t.left;
    }
    if (!how && t.width > 0 && (t.left < r.left - 1 || t.right > r.right + 1)) how = 'spills out of its box';
    // A box further out that clips this text where it cannot scroll to show it. A fixed box escapes every clip above it
    // (its own still cuts: the dock, the top bar); an absolute one escapes the boxes between it and its containing block
    // (the nearest positioned box).
    let escaped = c.position === 'absolute';
    for (let a = el.parentElement; !how && a && a !== document.body && c.position !== 'fixed'; a = a.parentElement) {
      const ac = getComputedStyle(a);
      const last = ac.position === 'fixed';
      const skip = escaped && ac.position === 'static';
      if (ac.position !== 'static') escaped = ac.position === 'absolute';
      if (skip || (ac.overflowX === 'visible' && ac.overflowY === 'visible')) {
        if (last) break;
        continue;
      }
      const ar = a.getBoundingClientRect();
      const scrolls = (v) => v === 'auto' || v === 'scroll';
      const x = Math.abs(a.scrollLeft);
      const room = a.scrollWidth - a.clientWidth;
      // Scrollable toward the hidden part counts as reachable; the start of a centred row that overflows never is.
      const startHidden = t.left < ar.left - 1 && !(scrolls(ac.overflowX) && x > 0);
      const endHidden = t.right > ar.right + 1 && !(scrolls(ac.overflowX) && x < room - 1);
      // Text wholly outside the box (a slide not shown, a closed panel) is hidden, not cut.
      const overlaps = t.right > ar.left && t.left < ar.right;
      if (t.width > 0 && overlaps && (startHidden || endHidden)) how = `is cut by ${name(a)}`;
      if (last) break;
    }
    if (how && !out.has(name(el))) out.set(name(el), how);
    if (out.size >= 12) break;
  }
  return [...out];
};

/** Marks the elements that keep their author colours under forced colours (`forced-color-adjust: none`). */
const FORCED_KEEPS = 'data-look-gate-keeps-colour';

/**
 * axe's serious and critical findings on `scope` (or the page). Under forced colours the browser paints every text run
 * in system colours (CanvasText on Canvas), but axe's color-contrast reads the author's colours, so on its own it reports
 * contrast the person never sees (#909090 on white, on a page painted black on white). There, color-contrast is run only
 * on what keeps its author colours, `forced-color-adjust: none`, which is exactly where forced colours can't help; every
 * other rule runs as it does on the plain page.
 */
async function axeSerious(page, scope, { forced = false } = {}) {
  const { default: AxeBuilder } = await import('@axe-core/playwright');
  const tags = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
  const main = new AxeBuilder({ page }).withTags(tags);
  if (scope) main.include(scope);
  if (forced) main.disableRules(['color-contrast']);
  const violations = [...(await main.analyze()).violations];
  if (forced) {
    const kept = await page.evaluate(
      ([attr, sel]) => {
        const root = sel ? document.querySelector(sel) : document.body;
        let n = 0;
        for (const el of root ? [root, ...root.querySelectorAll('*')] : [])
          if (getComputedStyle(el).forcedColorAdjust === 'none') {
            el.setAttribute(attr, '');
            n++;
          }
        return n;
      },
      [FORCED_KEEPS, scope ?? null],
    );
    if (kept > 0) {
      const own = await new AxeBuilder({ page }).withRules(['color-contrast']).include(`[${FORCED_KEEPS}]`).analyze();
      violations.push(...own.violations);
    }
  }
  return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

/**
 * The phone-only variants: right-to-left, 200% text, forced colours and 130% copy. axe, sideways overflow and obscured
 * focus; for 130% copy also text its box cuts off, and a shot in the artifact (`shots/<room>/phone-copy-130.png`).
 */
async function variants(browser, origin, target, opts) {
  const out = [];
  for (const [name, setup] of [
    ['rtl', { css: '', attr: true }],
    ['text-200', { css: 'html { font-size: 200% !important; }' }],
    ['forced-colors', { forced: true }],
    ['copy-130', { pseudo: true }],
  ]) {
    const context = await browser.newContext({
      viewport: VIEWPORTS.phone,
      reducedMotion: 'reduce',
      forcedColors: setup.forced ? 'active' : 'none',
      timezoneId: 'UTC',
      locale: 'en-GB',
    });
    const page = await context.newPage();
    const row = { target: target.name, viewport: `phone ${name}`, findings: {}, notes: [] };
    try {
      await prepare(page, target);
      await page.goto(origin + target.path, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});
      await landed(page, target);
      await page.addStyleTag({ content: FREEZE_CSS });
      if (setup.attr) await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
      // A lazy room shows its loader first; judge (and lengthen) what it settles on, or nothing.
      if (!(await roomLoaded(page, row))) continue;
      if (setup.pseudo) row.notes.push(`${await pseudoCopy(page)} strings at 130%`);
      if (setup.css) await page.addStyleTag({ content: setup.css });
      if (!(await settle(page))) row.notes.push('layout still moving after 6 s');
      // What a re-render wrote back in English while the layout settled.
      if (setup.pseudo && (await pseudoCopy(page)) && !(await settle(page))) row.notes.push('layout still moving after 6 s');
      const serious = await axeSerious(page, target.scope, { forced: !!setup.forced });
      if (serious.length) row.findings.axe = serious.map((v) => `${v.id} ×${v.nodes.length}`);
      const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));
      if (overflow > 0) row.findings.overflow = [`${overflow}px wider than the screen`];
      if (setup.pseudo) {
        const clipped = await page.evaluate(CLIPPED_COPY, GENERATED_ID);
        if (clipped.length) row.findings.copy = clipped.map(([box, how]) => `${box} ${how} at 130%`);
        const dir = join(opts.out, 'shots', target.room);
        mkdirSync(dir, { recursive: true });
        // The whole page in one viewport, as the main shots are, so fixed bars stay where a person sees them.
        if (target.scope) await settle(page);
        else await fitToPage(page);
        const path = join(dir, 'phone-copy-130.png');
        const shotOpts = { path, animations: 'disabled', caret: 'hide', timeout: 30_000 };
        await (target.scope ? page.locator(target.scope).screenshot(shotOpts) : page.screenshot(shotOpts));
        // Back to the phone, so the focus walk below sees bars where a person does.
        await page.setViewportSize(VIEWPORTS.phone);
      }
      const focus = [];
      if (!target.scope)
        for (let i = 0; i < 15; i++) {
          await page.keyboard.press('Tab');
          const f = await page.evaluate(focusState, GENERATED_ID);
          if (f?.covered) focus.push(`${f.name} is under a fixed bar`);
        }
      if (focus.length) row.findings.focus = [...new Set(focus)];
    } catch (error) {
      row.findings.error = [
        String(error?.message ?? error)
          .split('\n')[0]
          .slice(0, 200),
      ];
    } finally {
      await context.close();
      out.push(row);
    }
  }
  return out;
}

/** The pull request's changed paths, or null when git cannot say (no base, a shallow clone): never an empty list. */
function changedFiles(base) {
  try {
    return execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
  } catch (error) {
    console.error(`::warning::look gate: could not list the changed paths against ${base}: ${String(error.message).split('\n')[0]}`);
    return null;
  }
}

/** Whether a Customer room folder imports the new look's kit. */
function importsLit(folder) {
  try {
    return (
      execFileSync('git', ['grep', '-l', '-E', "from '@intafaced/ui/lit|from '@intafaced/ui/src/lit", '--', folder], {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      }).trim().length > 0
    );
  } catch {
    return false;
  }
}

/** Whether a row's findings count toward the verdict: the kit gallery or a page drawn in the new look. */
export function isBlockable(r, litTargets) {
  return r.target.startsWith('kit ') || litTargets.has(r.target);
}

/**
 * Old-room focus debt, for stage C: each control an old room's bar paints over when it takes focus, once. Report only;
 * the same finding on a new-look page blocks with the rest.
 */
export function focusDebt(rows, litTargets) {
  const seen = new Map();
  for (const r of rows)
    if (!isBlockable(r, litTargets))
      for (const f of r.findings.focus ?? []) {
        const key = `${r.target}: ${f}`;
        // The first viewport that shows it, in row order (the plain phone before its variants).
        if (!seen.has(key)) seen.set(key, `${r.target} (${r.viewport}): ${f}`);
      }
  if (!seen.size) return [];
  return [`## Old-room focus debt (stage C): ${seen.size}`, '', ...[...seen.values()].map((l) => `- ${l.replace(/\|/g, '/')}`), ''];
}

function report(rows, opts) {
  const failing = rows.filter((r) => Object.keys(r.findings).length);
  // A target is drawn in the new look when any of its shots found it so: its variant and error rows count too.
  const litTargets = new Set(rows.filter((r) => r.lit).map((r) => r.target));
  const blockable = failing.filter((r) => isBlockable(r, litTargets));
  const kinds = {};
  for (const r of failing) for (const k of Object.keys(r.findings)) kinds[k] = (kinds[k] ?? 0) + 1;
  const changed = opts.changedFrom ? changedFiles(opts.changedFrom) : [];
  const v = policy.verdict({ failing: blockable, changed, today: new Date().toISOString().slice(0, 10), importsLit });
  const lines = [
    `# Look gate (shard ${opts.shard.join('/')})`,
    '',
    `${rows.length} page shots, ${failing.length} with findings (${
      Object.entries(kinds)
        .map(([k, n]) => `${k} ${n}`)
        .join(', ') || 'none'
    }). Blockable (kit gallery or new-look pages): ${blockable.length}.`,
    '',
    `Verdict: **${v.mode}**${v.why ? ` (${v.why})` : ''}${v.blocking?.length ? `; blocking paths changed: ${v.blocking.slice(0, 5).join(', ')}` : ''}.`,
    '',
    `Rows on what this pull request changes, which decide the verdict: ${v.rows.length ? v.rows.join(', ') : 'none'}.`,
    '',
    `Not checked yet: rooms with no fixture in apps/customer/tests/real-app/look-fixtures.mjs show their refuse state.`,
    '',
    ...focusDebt(rows, litTargets),
    ...offKitSection(rows),
    '## Every page',
    '',
    '| Page | Viewport | Findings | Notes |',
    '| --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.target} | ${r.viewport} | ${Object.entries(r.findings)
          .map(([k, list]) => `**${k}** ${list.length}: ${list.slice(0, 2).join('; ')}`)
          .join('<br>')
          .replace(/\|/g, '/')} | ${r.notes.join('; ').replace(/\|/g, '/')} |`,
    ),
  ];
  const md = lines.join('\n');
  mkdirSync(opts.out, { recursive: true });
  writeFileSync(join(opts.out, `report-${opts.shard.join('-of-')}.md`), md + '\n');
  writeFileSync(join(opts.out, `report-${opts.shard.join('-of-')}.json`), JSON.stringify({ verdict: v, rows }, null, 2) + '\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.slice(0, 900_000) + '\n');
  console.log(lines.slice(0, 8).join('\n'));
  for (const r of failing.slice(0, 40)) console.log(`  ${r.target} ${r.viewport}: ${Object.keys(r.findings).join(', ')}`);
  return v;
}

async function main(opts) {
  const { chromium } = await import('@playwright/test');
  const customerDist = join(ROOT, 'apps/customer/dist');
  const galleryDist = join(ROOT, 'packages/ui/.gallery-dist');
  const reports = [];
  const servers = [];
  const targets = [];
  const browser = await launchBrowser(chromium, process.env);

  if (!existsSync(join(ROOT, I18N_FIXTURES)))
    throw new Error(`no @intafaced/i18n build for the 130% copy pass (${I18N_FIXTURES}): pnpm --filter @intafaced/i18n build`);
  if (!opts.only || opts.only === 'gallery') {
    if (!existsSync(join(galleryDist, 'index.html')))
      throw new Error(`no kit gallery build in ${galleryDist}: pnpm --filter @intafaced/ui gallery:build`);
    const g = await serve(galleryDist, reports, PORT_BASE + 1);
    servers.push(g.server);
    const page = await browser.newPage();
    await page.goto(g.origin + '/', { waitUntil: 'networkidle' });
    const ids = await page.$$eval('[data-kit-section]', (els) => els.map((e) => e.getAttribute('data-kit-section')));
    await page.close();
    for (const id of ids)
      targets.push({
        name: `kit ${id}`,
        origin: g.origin,
        path: `/?only=${id}`,
        scope: `[data-kit-section="${id}"]`,
        room: `kit-${id}`,
      });
  }
  if (!opts.only || opts.only === 'customer') {
    if (!existsSync(join(customerDist, 'index.html')))
      throw new Error(`no Customer build in ${customerDist}: pnpm turbo run build --filter=@intafaced/customer`);
    const c = await serve(customerDist, reports, PORT_BASE);
    servers.push(c.server);
    for (const route of opts.routes ?? customerRoutes())
      targets.push({
        name: route,
        origin: c.origin,
        path: route,
        room: roomName(route),
        customer: true,
      });
    const node = await startDemoNode();
    servers.push({ close: node.close });
    for (const t of venueTargets(opts.routes, node.url)) targets.push({ ...t, origin: c.origin });
  }
  // `--routes` narrows a run to those Customer rooms, so the console runs only when asked for or in a whole run.
  if (opts.only === 'admin' || (!opts.only && !opts.routes)) {
    const a = await startAdmin(ROOT, { now: FROZEN.getTime(), port: PORT_BASE + 10 });
    servers.push({ close: a.stop });
    for (const route of adminRoutes(ROOT))
      targets.push({
        name: `admin ${route}`,
        origin: a.origin,
        path: route,
        room: `admin-${roomName(route)}`,
        admin: true,
        cookie: a.cookie,
      });
  }

  const [k, n] = opts.shard;
  const mine = targets.filter((_, i) => i % n === k - 1);
  // Pages in parallel (each in its own browser context), rows kept in target order.
  const perTarget = Array.from({ length: mine.length });
  let next = 0;
  const worker = async () => {
    while (next < mine.length) {
      const i = next++;
      const target = mine[i];
      const out = [];
      for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
        const context = await browser.newContext({
          viewport,
          deviceScaleFactor: 1,
          reducedMotion: 'reduce',
          timezoneId: 'UTC',
          locale: 'en-GB',
        });
        if (target.cookie) await context.addCookies([target.cookie]);
        out.push(await check(context, target.origin, target, vpName, opts));
        await context.close();
      }
      // The console is checked at the phone and the computer only; its variants belong to its own redesign.
      if (!target.admin) out.push(...(await variants(browser, target.origin, target, opts)));
      perTarget[i] = out;
      process.stdout.write('.');
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.LOOK_GATE_WORKERS ?? 3) }, worker));
  const rows = perTarget.flat();
  process.stdout.write('\n');
  await browser.close();
  for (const s of servers) s.close();
  if (reports.length) {
    const r = {
      target: 'all pages (report-uri)',
      viewport: '-',
      findings: {
        csp: reports.map(
          (x) =>
            `${x['effective-directive'] ?? x.effectiveDirective} blocked ${x['blocked-uri'] ?? x.blockedURL ?? ''} on ${x['document-uri'] ?? x.documentURL ?? ''}`,
        ),
      },
      notes: [],
      lit: false,
    };
    rows.push(r);
  }
  const v = report(rows, opts);
  if (v.mode === 'block') process.exit(1);
}

/**
 * One room's picture as check() takes it (the same freeze, wait, settle and full-page viewport), with no checks: the
 * cheap first pass of a pull request's run, which finds the rooms the change reaches.
 */
async function picture(browser, origin, target, vpName) {
  const context = await browser.newContext({
    viewport: VIEWPORTS[vpName],
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    timezoneId: 'UTC',
    locale: 'en-GB',
  });
  const page = await context.newPage();
  try {
    await prepare(page, target);
    await page.goto(origin + target.path, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});
    await landed(page, target);
    await page.addStyleTag({ content: FREEZE_CSS });
    // A room still behind its loader is reached: the full checks fail it as not settled.
    if (!(await roomLoaded(page, { findings: {}, notes: [] }))) throw new Error("still behind the room's loader after 8 s");
    await page.evaluate(() => document.fonts.ready);
    // Settled, and the height read again after each resize until it holds (fitToPage): a room still filling in when its
    // height is read is shot cut short, and two shots of one build then differ (seen on /portfolio).
    await fitToPage(page);
    return await page.screenshot({ animations: 'disabled', caret: 'hide', timeout: 30_000 });
  } catch (error) {
    // A page that can't be shot is reached: the full checks say why.
    return `error: ${String(error?.message ?? error)
      .split('\n')[0]
      .slice(0, 200)}`;
  } finally {
    await context.close();
  }
}

/** `items` through `fn` on LOOK_GATE_WORKERS workers, results in item order. */
async function pool(items, fn) {
  const out = Array.from({ length: items.length });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
      process.stdout.write('.');
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.LOOK_GATE_WORKERS ?? 3) }, worker));
  process.stdout.write('\n');
  return out;
}

/** Whether two pictures differ (any pixel past pixelDiff's tolerance, a size change, or a shot that failed). */
function picturesDiffer(a, b) {
  if (typeof a === 'string' || typeof b === 'string') return { differ: true, diff: null };
  const pa = decodePng(a);
  const pb = decodePng(b);
  if (pa.width !== pb.width || pa.height !== pb.height)
    return { differ: true, diff: null, size: `${pa.width}x${pa.height} → ${pb.width}x${pb.height}` };
  const mark = new Uint8Array(pb.data);
  const d = policy.pixelDiff(pa.data, pb.data, pa, 2, mark);
  return {
    differ: d.differing > 0,
    differing: d.differing,
    diff: d.differing > 0 ? encodePng({ width: pb.width, height: pb.height, data: mark }) : null,
  };
}

/** A pull request's run (`--pr`; the header names what it does). */
async function prMain(opts) {
  const { chromium } = await import('@playwright/test');
  const sides = { before: opts.before, after: opts.after ?? join(ROOT, 'apps/customer/dist') };
  for (const [side, dir] of Object.entries(sides))
    if (!existsSync(join(dir, 'index.html'))) throw new Error(`no Customer build for the ${side} side in ${dir}`);
  // X^'s build, on main-bisect's revert (look-pr.yml): read only once revertParent has proven it is X^'s.
  if (opts.parent) sides.parent = opts.parent;
  const git = (args) =>
    execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!existsSync(join(ROOT, I18N_FIXTURES)))
    throw new Error(`no @intafaced/i18n build for the 130% copy pass (${I18N_FIXTURES}): pnpm --filter @intafaced/i18n build`);
  const [k, n] = opts.shard;
  // The rooms, and the kit page (/kit), which draws every kit part: a kit change seen only there reaches it too.
  const node = await startDemoNode();
  const targets = [
    ...(opts.routes ?? [...customerRoutes(), KIT_ROUTE]).map((route) => ({
      name: route,
      path: route,
      room: roomName(route),
      customer: true,
    })),
    ...venueTargets(opts.routes, node.url),
  ].filter((_, i) => i % n === k - 1);
  const browser = await launchBrowser(chromium, process.env);
  const started = Date.now();
  // Each side on the gate's one fixed port in turn, so a room that prints its own address draws the same one.
  const onSide = async (side, fn) => {
    const { server, origin } = await serve(sides[side], [], PORT_BASE);
    try {
      return await fn(origin);
    } finally {
      server.close();
    }
  };

  // 1. Pictures of every room on both sides.
  const shots = {};
  for (const side of ['before', 'after'])
    shots[side] = await onSide(side, (origin) =>
      pool(targets, async (t) =>
        Object.fromEntries(await Promise.all(Object.keys(VIEWPORTS).map(async (vp) => [vp, await picture(browser, origin, t, vp)]))),
      ),
    );
  // A room whose pictures differ is shot again on both sides: it counts as reached only when they differ again. A real
  // change differs every time; antialiasing noise (a few pixels a few levels apart, 3 of 388 pictures in a run of one
  // build against itself) does not repeat.
  const candidates = targets.flatMap((t, i) => {
    const vps = Object.keys(VIEWPORTS).filter((vp) => picturesDiffer(shots.before[i][vp], shots.after[i][vp]).differ);
    return vps.length ? [{ t, i, vps }] : [];
  });
  const again = {};
  for (const side of ['before', 'after'])
    again[side] = await onSide(side, (origin) =>
      pool(candidates, async ({ t, vps }) =>
        Object.fromEntries(await Promise.all(vps.map(async (vp) => [vp, await picture(browser, origin, t, vp)]))),
      ),
    );
  const confirmed = new Set();
  candidates.forEach(({ i, vps }, c) => {
    for (const vp of vps) if (picturesDiffer(again.before[c][vp], again.after[c][vp]).differ) confirmed.add(`${i}|${vp}`);
  });
  const pictured = Date.now();

  // 2. The rooms whose pictures differ, with their before, after and diff pictures kept.
  const reached = [];
  const manifest = [];
  targets.forEach((t, i) => {
    const views = [];
    for (const vp of Object.keys(VIEWPORTS)) {
      const a = shots.before[i][vp];
      const b = shots.after[i][vp];
      if (!confirmed.has(`${i}|${vp}`)) continue;
      const d = picturesDiffer(a, b);
      const dir = join(opts.out, 'pictures', t.room);
      mkdirSync(dir, { recursive: true });
      const files = {};
      for (const [name, png] of [
        ['before', a],
        ['after', b],
        ['diff', d.diff],
      ])
        if (png && typeof png !== 'string') {
          writeFileSync(join(dir, `${vp}.${name}.png`), png);
          files[name] = `pictures/${t.room}/${vp}.${name}.png`;
        }
      views.push({
        viewport: vp,
        ...files,
        differing: d.differing ?? null,
        size: d.size ?? null,
        error: [a, b].find((x) => typeof x === 'string') ?? null,
      });
    }
    if (views.length) {
      reached.push(t);
      manifest.push({ route: t.name, room: t.room, views });
    }
  });

  // 3. Every check on the reached rooms, at the base and at the head.
  const checkSide = async (side, rooms) =>
    (
      await onSide(side, (origin) =>
        pool(rooms, async (t) => {
          const out = [];
          for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
            const context = await browser.newContext({
              viewport,
              deviceScaleFactor: 1,
              reducedMotion: 'reduce',
              timezoneId: 'UTC',
              locale: 'en-GB',
            });
            out.push(await check(context, origin, t, vpName, { ...opts, out: join(opts.out, side) }));
            await context.close();
          }
          out.push(...(await variants(browser, origin, t, { ...opts, out: join(opts.out, side) })));
          return out;
        }),
      )
    ).flat();
  const rows = {};
  for (const side of ['before', 'after']) rows[side] = await checkSide(side, reached);

  // 4. The verdict: what the head adds on the rooms it reaches. On main-bisect's proven revert of X, what X^ already had
  // there is restored, not added: X^'s build is checked on the rooms with a new finding on a new-look page, and only
  // what it lacked is judged.
  const litTargets = new Set(rows.after.filter((r) => r.lit).map((r) => r.target));
  let fresh = policy.newFindings(rows.before, rows.after);
  let restored = [];
  const revert = opts.parent ? revertParent({ env: process.env, base: 'origin/main', read: git, dir: opts.parent }) : null;
  if (revert?.why) console.log(`::notice::${revert.why}`);
  if (revert?.culprit) {
    const rooms = reached.filter((t) => fresh.some((f) => f.target === t.name && litTargets.has(f.target)));
    rows.parent = rooms.length ? await checkSide('parent', rooms) : [];
    ({ kept: fresh, restored } = policy.restoredFindings(fresh, rows.parent));
  }
  await browser.close();
  await node.close();
  const v = policy.prVerdict({ fresh, litTargets, today: new Date().toISOString().slice(0, 10) });
  const minutes = (ms) => (ms / 60_000).toFixed(1);
  const tag = opts.shard.join('-of-');
  const lines = [
    `# Look gate on the rooms this pull request changes (shard ${opts.shard.join('/')})`,
    '',
    `${targets.length} rooms shot at the base and the head (${minutes(pictured - started)} min); ${reached.length} differ: ${
      reached.map((t) => t.name).join(', ') || 'none'
    }. Checked at both (${minutes(Date.now() - pictured)} min).`,
    '',
    `Verdict: **${v.mode}**${v.why ? ` (${v.why})` : ''}. New findings on new-look pages: ${v.blocking.length}; on old-look pages (reported only): ${fresh.length - v.blocking.length}.`,
    '',
    ...(fresh.length
      ? [
          '| Page | Viewport | New finding | Blocks |',
          '| --- | --- | --- | --- |',
          ...fresh.map(
            (f) =>
              `| ${f.target} | ${f.viewport} | **${f.kind}**: ${f.items.slice(0, 3).join('; ').replace(/\|/g, '/')} | ${litTargets.has(f.target) ? 'yes' : 'no'} |`,
          ),
          '',
        ]
      : []),
    ...(revert?.culprit
      ? [
          `main-bisect's proven revert of ${revert.culprit.slice(0, 10)}: ${restored.reduce((n, f) => n + f.items.length, 0)} new finding(s) its parent ${revert.parent.slice(0, 10)} already had are restored, not added, and block nobody.`,
          '',
          ...(restored.length
            ? [
                '| Page | Viewport | Restored finding |',
                '| --- | --- | --- |',
                ...restored.map(
                  (f) => `| ${f.target} | ${f.viewport} | **${f.kind}**: ${f.items.slice(0, 3).join('; ').replace(/\|/g, '/')} |`,
                ),
                '',
              ]
            : []),
        ]
      : []),
    "Findings the base already has on these rooms are main's, in the daily run's report; they block nobody here.",
    '',
  ];
  const md = lines.join('\n');
  mkdirSync(opts.out, { recursive: true });
  writeFileSync(
    join(opts.out, `pictures-${tag}.json`),
    JSON.stringify({ shard: opts.shard, rooms: targets.length, reached: manifest }, null, 2) + '\n',
  );
  writeFileSync(join(opts.out, `report-pr-${tag}.md`), md + '\n');
  writeFileSync(join(opts.out, `report-pr-${tag}.json`), JSON.stringify({ verdict: v, fresh, restored, revert, rows }, null, 2) + '\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.slice(0, 900_000) + '\n');
  console.log(md);
  if (v.mode === 'block') process.exit(1);
}

/** The copy finder on small fixed pages, in a real browser: what only layout can show. */
async function selfTestBrowser(eq) {
  const { chromium } = await import('@playwright/test');
  const browser = await launchBrowser(chromium, process.env);
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
    const cut = (outer) =>
      page.setContent(
        `<body style="margin:0">${outer.replace('%', '<span class="label" data-look-gate-copy style="display:block;width:max-content">A long pseudo label that runs on</span>')}</body>`,
      );
    const box = 'width:120px;overflow:hidden';
    await cut(`<div class="row" style="${box}">%</div>`);
    eq(await page.evaluate(CLIPPED_COPY, GENERATED_ID), [['span.label', 'is cut by div.row']], 'a clipping row cuts its label');
    await cut(`<nav class="dock" style="position:fixed;bottom:0;${box}">%</nav>`);
    eq(await page.evaluate(CLIPPED_COPY, GENERATED_ID), [['span.label', 'is cut by nav.dock']], 'a fixed bar cuts its own label');
    await cut(`<div class="row" style="${box}"><nav class="dock" style="position:fixed;top:0;left:0;width:400px">%</nav></div>`);
    eq(await page.evaluate(CLIPPED_COPY, GENERATED_ID), [], 'a fixed bar escapes the row around it');
    await cut(`<div class="row" style="${box}"><div style="transform:translateX(300px)">%</div></div>`);
    eq(await page.evaluate(CLIPPED_COPY, GENERATED_ID), [], 'text wholly outside the row is hidden, not cut');
    await cut(`<div inert data-look-gate-picture><div class="row" style="${box}">%</div></div>`);
    eq(await page.evaluate(CLIPPED_COPY, GENERATED_ID), [], 'the gallery picture of a page is not copy that is cut');
    await cut(`<div inert><div class="row" style="${box}">%</div></div>`);
    eq(
      await page.evaluate(CLIPPED_COPY, GENERATED_ID),
      [['span.label', 'is cut by div.row']],
      'inert copy outside the picture marker is still cut',
    );
    await cut(`<div data-look-gate-picture><div class="row" style="${box}">%</div></div>`);
    eq(await page.evaluate(CLIPPED_COPY, GENERATED_ID), [['span.label', 'is cut by div.row']], 'the marker without inert is no exemption');
    await cut('<div class="lt-sr" style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">%</div>');
    eq(await page.evaluate(CLIPPED_COPY, GENERATED_ID), [], 'text inside a visually hidden box is not cut');

    // Layout fit (layout-fit.mjs), each planted fault failing only its own check and a clean page none: a strip that
    // scrolls across, a list that scrolls in a clipped box, a handle drawn behind its header's key and a visually hidden
    // button are all fine; a fixed bar over content is a finding on the desk only.
    const key = (label, style = '') => `<button style="display:block;width:60px;height:32px;${style}">${label}</button>`;
    const fitOf = async (html, desk = false) => {
      await page.setContent(`<body style="margin:0">${html}</body>`);
      const read = await page.evaluate(readFit, { desk });
      return ['cut', 'overlap'].filter((kind) => read[kind].length);
    };
    const strip = `<div style="overflow-x:auto;width:200px;white-space:nowrap">${[1, 2, 3, 4, 5].map((i) => key(`s${i}`, 'display:inline-block')).join('')}</div>`;
    eq(
      await fitOf(
        `<div style="overflow:hidden;height:120px"><div style="overflow-y:auto;height:120px">${[1, 2, 3, 4, 5, 6].map((i) => key(`row${i}`)).join('')}</div></div><div style="position:relative;width:200px;height:40px"><button style="position:absolute;inset:0">Move the panel</button><button style="position:absolute;right:4px;top:4px;width:30px;height:30px">Menu</button></div>${key('a')}${key('b')}${strip}<span style="position:absolute;width:1px;height:1px;clip-path:inset(50%)"><button>hidden</button></span>`,
      ),
      [],
      'layout fit: a clean page has no finding',
    );
    eq(
      await fitOf(`${key('a')}${key('edge', 'position:relative;left:360px')}`),
      ['cut'],
      'layout fit: a control past the window side is cut',
    );
    eq(
      await fitOf(`<div style="overflow:hidden;height:40px">${key('b')}${key('hid')}</div>`),
      ['cut'],
      "layout fit: a control past its clipping box's edge is cut (#12302)",
    );
    eq(await fitOf(`${key('a')}${key('b', 'margin-top:-12px')}`), ['overlap'], 'layout fit: a control over another overlaps (#14753)');
    const dock = `${key('row', 'margin-top:360px')}<nav style="position:fixed;left:0;bottom:0;width:400px;height:30px">${key('Home')}</nav><p style="height:600px"></p>`;
    eq(await fitOf(dock), [], 'layout fit: on a page that scrolls, a row under the dock at rest is no finding');
    eq(await fitOf(dock, true), ['overlap'], 'layout fit: on the desk, a row under the dock at rest overlaps it (#14753)');

    // Targets: two 16 px buttons stacked edge to edge clash; the same inside an inert picture of a page are no targets.
    const pair =
      '<button style="display:block;width:20px;height:16px;padding:0">+</button><button style="display:block;width:20px;height:16px;padding:0">-</button>';
    await page.setContent(`<body style="margin:40px">${pair}</body>`);
    eq((await page.evaluate(measure, { maxText: 50 })).small.length, 2, 'two stacked 16 px buttons are small targets');
    await page.setContent(`<body style="margin:40px"><div inert data-look-gate-picture>${pair}</div></body>`);
    eq((await page.evaluate(measure, { maxText: 50 })).small, [], 'inside the gallery picture of a page they are no targets');
    await page.setContent(`<body style="margin:40px"><div inert>${pair}</div></body>`);
    eq((await page.evaluate(measure, { maxText: 50 })).small.length, 2, 'inert buttons outside the picture marker are still measured');
    // A small button scrolled out of view inside a scroller is drawn nowhere: what lies at its coordinates (a button
    // below the scroller) is not crowded by it (#13422's chart logo over the orders panel). Scrolled into view, the
    // same pair clashes again.
    const scroller = (top) =>
      `<body style="margin:40px"><div style="height:40px;overflow:auto"><div style="height:${top}px"></div><button style="display:block;width:20px;height:16px;padding:0">+</button></div><button style="display:block;width:20px;height:16px;padding:0">-</button></body>`;
    await page.setContent(scroller(40));
    eq((await page.evaluate(measure, { maxText: 50 })).small, [], 'a button scrolled out of its scroller crowds nothing');
    await page.setContent(scroller(24));
    eq((await page.evaluate(measure, { maxText: 50 })).small.length, 2, 'the same button visible at the scroller edge still clashes');
    await page.setContent(
      `<body style="margin:40px"><div style="height:40px;overflow:hidden"><div style="height:40px"></div><button style="position:fixed;top:96px;left:40px;width:20px;height:16px;padding:0">+</button></div><button style="display:block;width:20px;height:16px;padding:0">-</button></body>`,
    );
    eq((await page.evaluate(measure, { maxText: 50 })).small.length, 2, 'a fixed button escapes the clipping box around it');

    // Contrast: text inside a closed <details> (anything but its summary) is not drawn, so it is not measured, as it is
    // not for font; an open one, and the summary, still are.
    const details = (open) =>
      page.setContent(
        `<body style="margin:0;background:#fff"><details${open ? ' open' : ''}><summary class="sum">Availability details</summary><span class="body" style="color:#fff">Not audited</span><details open><summary class="inner">Inner</summary><span class="deep">Deeper</span></details></details></body>`,
      );
    const textNames = async () => (await page.evaluate(measure, { maxText: 50 })).texts.map((t) => t.name);
    await details(false);
    eq(await textNames(), ['summary.sum'], 'a closed details: only its summary is measured');
    await details(true);
    eq(await textNames(), ['summary.sum', 'span.body', 'summary.inner', 'span.deep'], 'an open details: its body is measured too');

    // Forced colours: the browser paints authored grey as CanvasText, so it is no finding; a box that keeps its own
    // colours (forced-color-adjust: none) is measured as painted, and low contrast there is.
    const forced = await browser.newContext({ viewport: { width: 400, height: 400 }, forcedColors: 'active' });
    const fp = await forced.newPage();
    const grey = 'color:#909090;font-size:13px';
    const contrastOn = async (html) => {
      await fp.setContent(`<html lang="en"><body style="background:#fff"><main>${html}</main></body></html>`);
      return (await axeSerious(fp, null, { forced: true })).filter((v) => v.id === 'color-contrast').map((v) => v.nodes.length);
    };
    eq(
      await contrastOn(`<p style="${grey}">Secondary text the browser repaints</p>`),
      [],
      'forced colours: repainted grey text is no finding',
    );
    eq(
      await contrastOn(
        `<p style="${grey}">Repainted</p><p style="forced-color-adjust:none;${grey};background:#fff">Kept grey on white</p>`,
      ),
      [1],
      'forced colours: grey that keeps its own colours is a finding, and only it',
    );
    await forced.close();
    // The plain page still measures every text run.
    const plain = await browser.newContext({ viewport: { width: 400, height: 400 } });
    const pp = await plain.newPage();
    await pp.setContent(`<html lang="en"><body style="background:#fff"><main><p style="${grey}">Grey on white</p></main></body></html>`);
    eq(
      (await axeSerious(pp, null)).filter((v) => v.id === 'color-contrast').map((v) => v.nodes.length),
      [1],
      'plain colours: grey on white is a finding',
    );
    await plain.close();
  } finally {
    await browser.close();
  }
}

async function selfTest() {
  let n = 0;
  const eq = (got, want, what) => {
    n++;
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  };
  const ok = (cond, what) => eq(!!cond, true, what);
  gpu.selfTest(eq);
  // contrast
  eq(Number(policy.contrast([0, 0, 0], [255, 255, 255]).toFixed(1)), 21, 'black on white is 21:1');
  eq(Number(policy.contrast([118, 118, 118], [255, 255, 255]).toFixed(2)), 4.54, '#767676 on white is 4.54:1');
  const glass = new Uint8Array([20, 20, 30, 255, 200, 200, 210, 255]);
  ok(policy.worstContrast([255, 255, 255, 1], glass).ratio < 2, 'white text over a bright glass pixel: the worst pixel decides');
  eq(policy.worstContrast([255, 255, 255, 1], glass).at, [200, 200, 210], 'the worst pixel is named');
  eq(policy.minimumFor({ fontSize: 16, fontWeight: 400 }), 4.5, 'body text needs 4.5');
  eq(policy.minimumFor({ fontSize: 19, fontWeight: 700 }), 3, 'large bold text needs 3');
  eq(policy.minimumFor({ fontSize: 18.6, fontWeight: 700 }), 4.5, 'just under the large bold size needs 4.5');
  ok(
    policy.worstContrast([255, 255, 255, 0.5], new Uint8Array([255, 255, 255, 255])).ratio < 1.01,
    'translucent text is blended over the pixel',
  );
  // font
  const declared = ['Geist Variable', 'Geist Mono Variable'];
  eq(
    policy.judgeFont({
      fontFamily: "'Geist Variable', Geist, sans-serif",
      declared,
      platform: [{ familyName: 'Geist', isCustomFont: true, glyphCount: 12 }],
    }),
    null,
    'the web font draws the text',
  );
  ok(
    /instead of Geist Variable/.test(
      policy.judgeFont({
        fontFamily: "'Geist Variable', sans-serif",
        declared,
        platform: [{ familyName: 'Liberation Sans', isCustomFont: false, glyphCount: 12 }],
      }),
    ),
    'a font file that never loaded: drawn in a fallback',
  );
  ok(
    /not a web font/.test(
      policy.judgeFont({
        fontFamily: 'Arial, sans-serif',
        declared,
        platform: [{ familyName: 'Arial', isCustomFont: false, glyphCount: 9 }],
      }),
    ),
    'a Geist→Arial swap fails',
  );
  ok(/no glyphs/.test(policy.judgeFont({ fontFamily: 'Geist Variable', declared, platform: [] })), 'nothing drawn');
  eq(policy.firstFamily(`"Inter Variable", Inter`), 'Inter Variable', 'first family unquoted');
  // pixels and png
  eq(
    policy.pixelDiff(new Uint8Array([1, 2, 3, 255]), new Uint8Array([2, 3, 4, 255]), { width: 1, height: 1 }).differing,
    0,
    'anti-alias noise within 2 passes',
  );
  eq(
    policy.pixelDiff(new Uint8Array([1, 2, 3, 255]), new Uint8Array([9, 2, 3, 255]), { width: 1, height: 1 }).differing,
    1,
    'a changed pixel fails',
  );
  const img = { width: 3, height: 2, data: new Uint8Array([...Array(24).keys()].map((i) => (i * 37) % 256)) };
  const back = decodePng(encodePng(img));
  eq([back.width, back.height, [...back.data]], [3, 2, [...img.data]], 'PNG round trip');
  eq([...crop(img, { x: 1, y: 1, width: 1, height: 1 })], [...img.data.slice(16, 20)], 'crop one pixel');
  // policy
  const kitRow = [{ target: 'kit table' }];
  const statusRow = [{ target: '/status' }];
  const lit = () => true;
  eq(
    policy.verdict({ failing: kitRow, changed: ['packages/ui/src/lit/x.css'], today: '2026-11-01' }).mode,
    'report',
    'report-only for two weeks',
  );
  eq(
    policy.verdict({ failing: kitRow, changed: ['packages/ui/src/lit/x.css'], today: '2026-11-09' }).mode,
    'block',
    'then a kit change blocks on a failing kit row',
  );
  eq(
    policy.verdict({ failing: kitRow, changed: ['packages/ui/gallery/sections.tsx'], today: '2026-11-09' }).mode,
    'block',
    'a kit gallery change blocks on a failing kit row',
  );
  eq(
    policy.verdict({ failing: statusRow, changed: ['packages/ui/src/lit/x.css'], today: '2026-11-09' }).mode,
    'block',
    'a kit change blocks on a failing new-look room too: the kit draws it',
  );
  eq(
    policy.verdict({ failing: statusRow, changed: ['apps/customer/src/features/home/screen/x.tsx'], today: '2026-12-01' }).mode,
    'report',
    'an unmigrated room never blocks',
  );
  eq(
    policy.verdict({
      failing: statusRow,
      changed: ['apps/customer/src/features/public/StatusPage.tsx'],
      today: '2026-12-01',
      importsLit: lit,
    }),
    { mode: 'block', blocking: ['apps/customer/src/features/public/StatusPage.tsx'], rows: ['/status'] },
    'a migrated room blocks on a failing row of its own',
  );
  eq(
    policy.verdict({
      failing: kitRow,
      changed: ['apps/customer/src/features/public/StatusPage.tsx'],
      today: '2026-12-01',
      importsLit: lit,
    }),
    {
      mode: 'report',
      why: 'no failing row is on a room this pull request changes',
      blocking: ['apps/customer/src/features/public/StatusPage.tsx'],
      rows: [],
    },
    'a migrated room does not block on a failing kit gallery row',
  );
  eq(
    policy.verdict({
      failing: [...kitRow, ...statusRow],
      changed: ['apps/customer/src/features/public/StatusPage.tsx'],
      today: '2026-12-01',
      importsLit: lit,
    }).rows,
    ['/status'],
    'with both failing, only its own row decides',
  );
  eq(
    policy.verdict({
      failing: [{ target: 'admin /academy-ops' }],
      changed: ['apps/customer/src/features/public/StatusPage.tsx'],
      today: '2026-12-01',
      importsLit: lit,
    }).mode,
    'report',
    'a Customer room does not block on a founder console row',
  );
  // Planted (CI review on 362d8a9c): a row the gate can't place blocks every blocking change.
  eq(
    policy.verdict({
      failing: [{ target: 'mystery page' }],
      changed: ['apps/customer/src/features/public/StatusPage.tsx'],
      today: '2026-12-01',
      importsLit: lit,
    }).mode,
    'block',
    'an unplaced row blocks a migrated room change',
  );
  // A stored picture decides nothing (#12937): a PNG committed anywhere is no blocking path.
  eq(
    policy.verdict({ failing: [{ target: '/' }], changed: ['apps/customer/shots/root/phone.png'], today: '2026-12-01' }).mode,
    'report',
    'a committed picture blocks nothing',
  );
  eq(policy.verdict({ failing: [], changed: ['packages/ui/src/lit/x.css'], today: '2026-12-01' }).mode, 'pass', 'nothing failing passes');
  eq(
    policy.verdict({ failing: kitRow, changed: null, today: '2026-12-01' }),
    { mode: 'block', why: 'the changed paths could not be read, so every failure counts', blocking: [], rows: ['kit table'] },
    'unreadable changed paths never pass silently',
  );
  eq(policy.verdict({ failing: kitRow, changed: null, today: '2026-11-01' }).mode, 'report', 'but only report while report-only');
  eq(
    [policy.placeOf('kit table').room, policy.placeOf('admin /a/b').room, policy.placeOf('/trade/spot/BTC-USDT').room],
    ['kit-table', 'admin-a-b', 'trade-spot-btc-usdt'],
    'a row names its room as the runner names its shots',
  );
  eq(
    venueTargets(['/', '/trade'], 'http://127.0.0.1:1/demo-node').map((t) => [t.name, t.room, t.venue.signedIn]),
    [
      ['venue signed-out /', 'venue-signed-out-root', false],
      ['venue signed-out /trade', 'venue-signed-out-trade', false],
      ['venue /trade', 'venue-trade', true],
    ],
    'the key rooms run again venue-on, each named and placed as its own room',
  );
  eq(
    venueTargets(['/trade/futures'], 'http://127.0.0.1:1/demo-node').map((t) => [t.name, t.room, t.venue.node !== null, t.venue.wallet]),
    [
      ['venue /trade/futures', 'venue-trade-futures', true, true],
      ['venue new-tester /trade/futures', 'venue-new-tester-trade-futures', false, false],
      ['venue scanner /trade/futures', 'venue-scanner-trade-futures', true, true],
    ],
    'the signed-in desk is drawn as the seeded trader, as a new tester with no wallet, and in each desk state',
  );
  eq(roomName('/'), 'root', 'root room');
  // The TEST account: signed in, its fixtures wrapped as tRPC results, at the frozen time, and nothing it has no fixture for.
  const api = (path, method = 'GET', body = null, signedIn = true) => fixtureAnswer('http://x' + path, method, body, { signedIn });
  eq(api('/api/identity/trpc/auth.refresh', 'POST', '{}')?.json.result.data.userId, world.session(0).userId, 'signed in');
  eq(api('/api/identity/trpc/auth.refresh', 'POST', '{}', false), null, 'signed out leaves the refresh refused');
  eq(api('/api/bank/trpc/auth.refresh', 'POST', '{}'), null, 'only identity signs in');
  const balance = api('/api/v1/account/balance')?.json;
  eq([balance?.timestamp, balance?.balances.USDT.total], [FROZEN.getTime(), '4100.00'], 'REST fixture at the frozen time');
  const one = api('/api/bank/trpc/activity.list?input=' + encodeURIComponent(JSON.stringify({ limit: 1 })))?.json.result.data;
  eq(one?.items.length, 1, 'tRPC input reaches the fixture');
  eq(api('/api/v1/ohlcv/BTC-USDT')?.json.at(-1)[4], '67812.40', 'candles by symbol');
  eq(api('/api/bank/trpc/transfers.create', 'POST', '{}'), null, 'a call with no fixture is refused');
  eq([api('/api/v1/constructor'), api('/api/bank/trpc/constructor')], [null, null], 'no prototype key is a fixture');
  eq(api('/api/identity/trpc/me')?.status, 200, 'a module answers its own procedure');
  eq(api('/api/trade/trpc/me'), null, 'and no other module answers it');
  eq(api('/api/pay/trpc/workItems.list')?.json.result.data.items, [], 'every owner answers the work list');
  eq(api('/api/v1/orders/open', 'DELETE'), null, 'only reads are fixtures');
  eq(api('/api/bank/trpc/%E0'), null, 'a malformed call is refused');
  const money = (input) => api('/api/bank/trpc/activity.list?input=' + encodeURIComponent(JSON.stringify(input)))?.json.result.data;
  ok(money({}).nextCursor && money({ cursor: money({}).nextCursor }).nextCursor === null, 'the history pages end');
  ok(
    money({ direction: 'out' }).items.every((i) => i.direction === 'out'),
    'the history filters by direction',
  );
  ok(world.SIGNED_OUT.includes('/') && world.SIGNED_OUT.every((r) => customerRoutes().includes(r)), 'signed-out rooms are swept routes');
  eq(roomName('/trade/spot/BTC-USDT'), 'trade-spot-btc-usdt', 'route room');
  eq(
    focusDebt(
      [
        { target: '/pay', viewport: 'phone', findings: { focus: ['a "Send" is under a fixed bar'] } },
        { target: '/pay', viewport: 'phone rtl', findings: { focus: ['a "Send" is under a fixed bar'] } },
        { target: '/lit', viewport: 'phone', findings: { focus: ['a "x" is under a fixed bar'] } },
      ],
      new Set(['/lit']),
    ).filter((l) => l.startsWith('- ')),
    ['- /pay (phone): a "Send" is under a fixed bar'],
    'old-room focus debt: one line per control at its first viewport, new-look pages left to the blocking list',
  );
  // The founder console: its rooms, the founder check the stand-in Edge answers, and a cookie the console can open.
  const consoleRooms = adminRoutes(ROOT);
  ok(['/', '/login', '/ledger'].every((r) => consoleRooms.includes(r)) && !consoleRooms.some((r) => /[[(]/.test(r)), 'console rooms');
  eq(edgeAnswer('/api/identity/trpc/accountControls.operatorStatus?input=%7B%7D').json.result.data.status, 'enabled', 'founder check');
  eq(edgeAnswer('/api/ops/trpc/consoleMode.get').status, 503, 'every other console call is refused');
  eq(
    [
      '⨯ Failed to start server\nError: listen EADDRINUSE: address already in use 127.0.0.1:47310',
      'Error: Could not find a production build',
      '',
    ].map(isAddressInUse),
    [true, false, false],
    'only a taken port starts the console again',
  );
  const sealKey = Buffer.alloc(32, 7);
  const sealed = Buffer.from(sealSession({ a: 1 }, sealKey, 'http://127.0.0.1:1'), 'base64url');
  const opened = createDecipheriv('aes-256-gcm', sealKey, sealed.subarray(0, 12));
  opened.setAuthTag(sealed.subarray(12, 28));
  opened.setAAD(Buffer.from('__Host-intafaced-admin\nhttp://127.0.0.1:1\nv1'));
  eq(JSON.parse(Buffer.concat([opened.update(sealed.subarray(28)), opened.final()]).toString()), { a: 1 }, 'the session seal opens');
  eq(
    [
      'Send money',
      'Bitcoin',
      'BTC',
      'BTC-USDT',
      '12,481.91',
      'intafaced·',
      '⟦Šéñð ~·⟧',
      'Send',
      '+50 USDT',
      '0.1 BTC',
      'Send 50 BTC',
      'TOP 10',
    ].map(isCopy),
    [true, true, false, false, false, false, false, true, false, false, true, true],
    '130% copy lengthens words, not tickers, figures, amounts, the wordmark or copy it already lengthened',
  );
  ok(customerRoutes().length > 50 && customerRoutes().includes('/coin/BTC'), 'routes are the room report list');
  const fakeMark = new Uint8Array(8);
  eq(
    policy.pixelDiff(
      new Uint8Array([0, 0, 0, 255, 9, 9, 9, 255]),
      new Uint8Array([0, 0, 0, 255, 90, 9, 9, 255]),
      { width: 2, height: 1 },
      2,
      fakeMark,
    ).differing,
    1,
    'diff counted once',
  );
  eq([...fakeMark], [0, 0, 0, 0, 255, 0, 80, 255], 'and the differing pixel is marked');
  // A pull request's run (#9325): only what the head adds on a room it reaches blocks.
  const base = [
    {
      target: '/pay',
      viewport: 'phone',
      findings: { contrast: ['p "Send" 3.10 < 4.5 (worst pixel under it rgb(1,2,3), box at 10,20)'] },
    },
    { target: '/old', viewport: 'phone', findings: {} },
  ];
  const head = [
    {
      target: '/pay',
      viewport: 'phone',
      findings: {
        contrast: [
          'p "Send" 3.02 < 4.5 (worst pixel under it rgb(1,2,4), box at 10,64)',
          'span.label "Fee" 2.00 < 4.5 (worst pixel under it rgb(9,9,9), box at 4,4)',
          '… 3 more',
        ],
      },
    },
    { target: '/old', viewport: 'phone', findings: { axe: ['color-contrast ×2: p'] } },
    { target: '/new', viewport: 'computer', findings: { error: ['net::ERR_ABORTED'] } },
  ];
  const fresh = policy.newFindings(base, head);
  eq(
    fresh,
    [
      {
        target: '/pay',
        viewport: 'phone',
        kind: 'contrast',
        items: ['span.label "Fee" 2.00 < 4.5 (worst pixel under it rgb(9,9,9), box at 4,4)'],
      },
      { target: '/old', viewport: 'phone', kind: 'axe', items: ['color-contrast ×2: p'] },
      { target: '/new', viewport: 'computer', kind: 'error', items: ['net::ERR_ABORTED'] },
    ],
    'pr: a moved box or shifted ratio is the same finding; a new text, a new rule and a page the base never drew are new',
  );
  eq(policy.newFindings(base, base), [], 'pr: a head that draws what the base drew adds nothing');
  eq(
    policy.prVerdict({ fresh, litTargets: new Set(['/pay']), today: '2026-11-22' }).mode,
    'block',
    'pr: a new finding on a new-look page blocks',
  );
  eq(
    policy.prVerdict({ fresh: fresh.slice(1), litTargets: new Set(['/pay']), today: '2026-11-22' }).mode,
    'pass',
    'pr: a new finding on an old-look page is reported, never blocks',
  );
  eq(
    policy.prVerdict({ fresh, litTargets: new Set(['/pay']), today: '2026-11-01' }).mode,
    'report',
    'pr: report-only before BLOCKING_FROM',
  );
  eq(
    policy.restoredFindings(fresh, [
      {
        target: '/pay',
        viewport: 'phone',
        findings: { contrast: ['span.label "Fee" 2.10 < 4.5 (worst pixel under it rgb(9,9,9), box at 4,9)'] },
      },
    ]),
    { kept: fresh.slice(1), restored: fresh.slice(0, 1) },
    "pr: on main-bisect's revert, a new finding the culprit's parent already had is restored; one it lacked, or on a page it never drew, is kept",
  );
  const h = securityHeaders({ reportUri: REPORT_PATH })['Content-Security-Policy'];
  ok(/script-src 'self';/.test(h) && /font-src 'self';/.test(h), 'the gate serves the production policy');
  await selfTestBrowser(eq);
  console.log(`✓ look-gate --self-test OK (${n} checks)`);
}

// Run as a script only: look-gate.test.mjs imports its in-page checks.
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const opts = args(process.argv.slice(2));
  if (opts.selfTest) await selfTest();
  else if (opts.pr) await prMain(opts);
  else await main(opts);
}
