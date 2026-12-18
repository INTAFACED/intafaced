#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync, appendFileSync, statSync } from 'node:fs';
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
import { antiSlopFindings, applyCrossRouteDates, drawnFindings, readDrawn, readHeadings } from './drawn-rules.mjs';
import { assertHeadlessBrowserAllowed } from '../../uiproof/playwright-browsers.mjs';

export { LOADING };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const VIEWPORTS = { phone: { width: 390, height: 844 }, computer: { width: 1440, height: 900 } };

/**
 * External: The gate's browser: the machine's Chromium when LOOK_GATE_CHROMIUM names one, else Playwright's. A 2D canvas is drawn
 * in software: on the GPU path a chart's dotted last-price line, where it crosses the candles' tops, came out up to 4
 * levels apart between two runs of one build (/charts, #11479); in software it is the same picture every run.
 */
export function launchBrowser(chromium, env = process.env) {
  assertHeadlessBrowserAllowed({ env });
  return chromium.launch({
    ...(env.LOOK_GATE_CHROMIUM ? { executablePath: env.LOOK_GATE_CHROMIUM } : {}),
    args: ['--disable-accelerated-2d-canvas'],
  });
}
const FROZEN = new Date('2026-10-21T12:00:00Z');
const SEED = 20261026;
const REPORT_PATH = '/__csp-report';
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

export const customerRoutes = sweepRoutes;
export const KIT_ROUTE = '/kit';

export const roomName = policy.roomName;

export const NEW_TESTER_ROOMS = ['/trade/futures'];

const DESK_PATH = /^\/trade\/(?:futures|spot|perps)(?:\/|$)/;

export const DESK_STATES = [{ path: '/trade/futures', kind: 'scanner ', presses: ['perps-layout-add', 'perps-preset-scanner'] }];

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
        venue: { signedIn: r.signedIn, node: r.wallet ? node : null, wallet: r.wallet, ...(r.presses ? { presses: r.presses } : {}) },
      };
    });
}

async function landed(page, target) {
  if (target.venue?.wallet) await connectDemoWallet(page, target.venue);
  for (const id of target.venue?.presses ?? []) await page.getByTestId(id).click({ timeout: 10_000 });
  await parkPointer(page);
}

export async function parkPointer(page) {
  await page.mouse.move(-1, -1);
}

function serve(dir, reports, port) {
  return serveSides({ default: dir }, reports, port, { defaultSide: 'default' });
}

export function serveSides(sideDirs, reports, port, { defaultSide = null } = {}) {
  const headers = securityHeaders({ reportUri: REPORT_PATH });
  const readers = new Map(
    Object.entries(sideDirs).map(([side, dir]) => {
      const cache = new Map();
      return [
        side,
        (pathname) => {
          let entry = cache.get(pathname);
          if (entry !== undefined) return entry;
          let target;
          try {
            target = resolve(dir, `.${decodeURIComponent(pathname)}`);
          } catch {
            return { status: 400 };
          }
          if (!target.startsWith(dir + sep) && target !== dir) return { status: 403 };
          if (!existsSync(target) || statSync(target).isDirectory()) target = join(dir, 'index.html');
          entry = { status: 200, type: MIME[extname(target)] ?? 'application/octet-stream', body: readFileSync(target) };
          cache.set(pathname, entry);
          return entry;
        },
      ];
    }),
  );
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
    const side = String(req.headers['x-look-side'] ?? defaultSide ?? '');
    const readCached = readers.get(side);
    if (!readCached) return void res.writeHead(400, headers).end();
    const entry = readCached(url.pathname);
    if (entry.status !== 200) return void res.writeHead(entry.status, headers).end();
    res.writeHead(200, { ...headers, 'content-type': entry.type, 'cache-control': 'no-store' });
    res.end(entry.body);
  });
  return new Promise((ok, fail) => {
    server.once('error', (error) => fail(new Error(`the look gate needs port ${port}: ${error.message}`)));
    server.listen(port, '127.0.0.1', () => ok({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

export async function bindSide(context, origin, side) {
  if (!side) return;
  await context.route(
    (url) => url.origin === origin,
    (route) => route.continue({ headers: { ...route.request().headers(), 'x-look-side': side } }),
  );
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

const FREEZE_CSS = `*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition: none !important; caret-color: transparent !important; } * { scrollbar-width: none !important; }`;
export const HIDE_TEXT_CSS = `* { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; } ::placeholder { color: transparent !important; }`;

export function measure({ maxText }) {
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

  const undrawn = (el) => {
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) {
      const summary = d.querySelector(':scope > summary');
      if (!summary?.contains(el)) return true;
    }
    return false;
  };
  // External: Text on an inactive control (a disabled button, input, select or textarea, or aria-disabled) has no contrast
  // requirement (WCAG 1.4.3, "Incidental"), and axe's color-contrast skips it the same way.
  const INACTIVE = 'button:disabled, input:disabled, select:disabled, textarea:disabled, [aria-disabled="true"]';
  // External: The page behind an open modal is inactive too (WCAG 1.4.3, "Incidental"), and its veil dims the pixels the check
  // reads but not the colour it reads. Only text under the modal or its veil counts: a toast drawn over them is still seen.
  const MODAL = 'dialog:modal, [aria-modal="true"]';
  const modals = [...document.querySelectorAll(MODAL)].filter(
    (el) => visible(el) && !undrawn(el) && !el.closest('[aria-hidden="true"]') && !el.querySelector(MODAL),
  );
  const hittable = new CSSStyleSheet();
  if (modals.length) {
    hittable.replaceSync('* { pointer-events: auto !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, hittable];
  }
  const topModals = modals.filter((m) => {
    const r = m.getBoundingClientRect();
    const hits = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hits.find((h) => h.closest(MODAL))?.closest(MODAL) === m;
  });
  const behindModal = (el, rects) => {
    if (!topModals.length || topModals.some((m) => m.contains(el)) || el.closest(':popover-open')) return false;
    return rects.every((r) => {
      for (const h of document.elementsFromPoint(r.x - sx + r.width / 2, r.y - sy + r.height / 2)) {
        if (h.contains(el)) return false;
        if (topModals.some((m) => m.contains(h))) return true;
        if (visible(h) && rgba(getComputedStyle(h).backgroundColor)?.[3] > 0) return true;
      }
      return false;
    });
  };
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
      inactive: Boolean(el.closest(INACTIVE)) || behindModal(el, rects),
    });
  }
  if (modals.length) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== hittable);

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
  const holdsFixed = (s) =>
    s.transform !== 'none' || s.perspective !== 'none' || s.filter !== 'none' || /paint|layout|strict|content/.test(s.contain);
  const rootClips = (() => {
    const s = getComputedStyle(document.documentElement);
    return s.overflowX !== 'visible' || s.overflowY !== 'visible';
  })();
  const pinned = (el) => {
    let pin = false;
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (pin && n !== el && holdsFixed(s)) pin = false;
      if (s.position === 'fixed') pin = true;
    }
    return pin;
  };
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
  const controls = [...document.querySelectorAll(CONTROL)]
    .filter((el) => visible(el) && !el.closest('[inert][data-look-gate-picture]'))
    .map((el) => ({ el, r: el.getBoundingClientRect(), d: drawnBox(el), pinned: pinned(el) }))
    .filter(({ d }) => d);
  const scrollTop = document.scrollingElement?.scrollTop ?? scrollY;
  const roomBelow = document.documentElement.scrollHeight - innerHeight - scrollTop > 1;
  const roomAbove = scrollTop > 1;
  const scrollsApart = (a, b) => {
    if (a.pinned === b.pinned) return false;
    const [bar, flow] = a.pinned ? [a.d, b.d] : [b.d, a.d];
    return bar.top + bar.height / 2 >= flow.top + flow.height / 2 ? roomBelow : roomAbove;
  };
  const inText = (el) =>
    el.tagName === 'A' && [...el.parentElement.childNodes].some((n) => n !== el && n.nodeType === 3 && n.textContent.trim());
  const small = [];
  for (const c of controls) {
    const { el, r, d } = c;
    if (r.width >= 24 && r.height >= 24) continue;
    if (r.width <= 2 || r.height <= 2) continue;
    if (inText(el)) continue;
    const cx = d.left + d.width / 2;
    const cy = d.top + d.height / 2;
    const clash = controls.some((oc) => {
      const { el: other, d: o } = oc;
      if (other === el || other.contains(el) || el.contains(other)) return false;
      if (scrollsApart(c, oc)) return false;
      const dx = Math.max(o.left - cx, 0, cx - o.right);
      const dy = Math.max(o.top - cy, 0, cy - o.bottom);
      return Math.hypot(dx, dy) < 12;
    });
    if (clash) small.push(`${nameOf(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }

  const declared = [...new Set([...document.fonts].map((f) => f.family.replace(/^['"]|['"]$/g, '')))];
  const lit = !!document.querySelector('[data-look="lit"], [data-system="app"]:not(.app-bare)');
  return { texts, money, small, declared, lit, overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth) };
}

export const ROOM_LOADER = '.room-loading, .loading--room';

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

async function settle(page, stableMs = 450) {
  let last = '';
  let stableSince = Date.now();
  const end = Date.now() + 6_000;
  const pollMs = stableMs <= 200 ? 50 : 75;
  while (Date.now() < end) {
    const now = await page.evaluate(
      () => `${document.documentElement.scrollHeight}:${document.body.innerText.length}:${document.querySelectorAll('*').length}`,
    );
    if (now !== last) {
      last = now;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= stableMs) return true;
    await page.waitForTimeout(pollMs);
  }
  return false;
}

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
      await page.setViewportSize({ width, height: Math.max(1, floor - over) });
      settled = await settle(page, 150);
      if (!settled) break;
      const own = await want();
      await page.setViewportSize({ width, height: own });
      settled = await settle(page, 150);
      return { settled, fits: settled && !(await page.evaluate(drawnBelow)) };
    }
    excess = over;
    const full = await want();
    if (i > 0 && full === page.viewportSize().height) {
      if (regrown || full === floor) return { settled, fits: true };
      regrown = true;
      await page.setViewportSize({ width, height: floor });
      settled = await settle(page, 150);
      if (!settled) break;
      i = 0;
      continue;
    }
    if (full !== page.viewportSize().height) await page.setViewportSize({ width, height: full });
    settled = await settle(page, !regrown && i === 0 ? 450 : 150);
    if (!settled) break;
  }
  return { settled, fits: (await want()) === page.viewportSize().height };
}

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

export const GENERATED_ID = policy.GENERATED_ID;

export function focusState(generatedId) {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const box = el.getBoundingClientRect();
  const tops = [...document.querySelectorAll('[data-obscures="top"]')].map((b) => b.getBoundingClientRect().bottom);
  const bottoms = [...document.querySelectorAll('[data-obscures="bottom"]')].map((b) => b.getBoundingClientRect().top);
  const top = Math.max(0, ...tops);
  const bottom = Math.min(innerHeight, ...bottoms);
  // External: A box taller than the space between the bars can't clear both: the app keeps its top in view (focusScroll,
  // packages/ui/src/a11y/focus.ts), and WCAG 2.4.11 asks that it not be entirely hidden. Its first 24 px (the target
  // floor, 2.5.8) are judged, wherever it sits. Judged whole, its tail under the dock failed or passed by where the
  // middle of that tail fell, on or below the screen: /money's 945 px table at 200% text (#11127).
  const r = box.height > bottom - top ? { left: box.left, right: box.right, width: box.width, top: box.top, bottom: box.top + 24 } : box;
  const under = (tops.length || bottoms.length) && (r.top < top - 0.5 || r.bottom > bottom + 0.5) && !el.closest('[data-obscures]');
  const inset = Math.min(2, r.width / 4);
  const xs = [r.left + inset, (r.left + r.right) / 2, r.right - inset];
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

export async function fontFindings(page, m) {
  const probes = fontProbes(m.texts);
  const fonts = await renderedFonts(page, probes);
  const fontFails = [];
  for (const i of probes) {
    const t = m.texts[i];
    if (!(fonts.get(String(i)) ?? []).length) continue;
    const why = policy.judgeFont({ fontFamily: t.fontFamily, declared: m.declared, platform: fonts.get(String(i)) ?? [] });
    if (why) fontFails.push(`${t.name} "${t.text}": ${why}`);
  }
  return [...new Set(fontFails)].slice(0, 15);
}

const fixtureAnswer = (href, method, body, { signedIn }) => answerAt(href, method, body, { signedIn, now: FROZEN.getTime() });

async function prepare(page, target = {}) {
  if (!target.venue) await page.clock.setFixedTime(FROZEN);
  await page.addInitScript({ content: INIT });
  if (target.customer)
    await page.addInitScript(
      ([key, view]) => {
        try {
          if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(view));
        } catch {}
      },
      ['intafaced.customer.view.v1', world.VIEW],
    );
  if (target.venue) return prepareDemoPage(page, { signedIn: target.venue.signedIn, node: target.venue.node, refusal: REFUSAL });
  const signedIn = Boolean(target.customer) && !world.SIGNED_OUT.includes(target.path);
  if (!target.admin)
    await page.route(/^https?:\/\/[^/]+\/(?:api|ws)\//, (route) => {
      const request = route.request();
      const answer = target.customer ? fixtureAnswer(request.url(), request.method(), request.postData(), { signedIn }) : null;
      if (answer) return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.json) });
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify(REFUSAL) });
    });
  await page.routeWebSocket(/\/ws(\/|$)/, (ws) => ws.close({ code: 1011, reason: REFUSAL.code }));
}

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

async function settledFit(page, desk = false) {
  await settle(page);
  return page.evaluate(readFit, { desk });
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
    await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
    await landed(page, target);
    if (target.admin && target.path !== '/login' && new URL(page.url()).pathname === '/login')
      add('signin', ['landed on /login: the console refused the TEST founder session (admin.mjs seals it as founder-session.ts)']);
    row.lit = await page.evaluate(
      () => !!document.querySelector('[data-look="lit"], [data-moment][data-jurisdiction], [data-system="app"]:not(.app-bare)'),
    );
    const freeze = await page.addStyleTag({ content: FREEZE_CSS });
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
    if (!target.scope && vpName === 'phone') {
      const desk = DESK_PATH.test(target.path) && (await page.locator('.pd-room').count()) > 0;
      const fit = await settledFit(page, desk);
      for (const kind of ['cut', 'overlap']) add(kind, [...new Set(fit[kind])]);
    }
    const viewport = page.viewportSize();
    if (target.scope) await page.addStyleTag({ content: 'header.sticky{display:none !important}' });
    const fit = target.scope ? { settled: await settle(page), fits: true } : await fitToPage(page);
    if (!fit.settled) row.notes.push('layout still moving after 6 s');
    if (!fit.fits)
      row.notes.push(
        'page not whole in the shot: still taller than its viewport after 6 resizes (content sized in vh), or drawn below a viewport-tall shell',
      );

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

    add(
      'axe',
      (await axeSerious(page, target.scope)).map((v) => `${v.id} ×${v.nodes.length}: ${v.nodes[0]?.target?.join(' ') ?? ''}`),
    );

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

    if (target.customer && (await page.locator('[data-system="app"]:not(.app-bare)').count())) {
      row.drawn = await page.evaluate(readDrawn, {});
      for (const [kind, items] of Object.entries(drawnFindings(row.drawn))) add(kind, items);
      for (const [kind, items] of Object.entries(antiSlopFindings(row.drawn, { route: target.path, viewport: vpName }))) add(kind, items);
    }

    if (target.customer) {
      await freeze.evaluate((el) => (el.disabled = true));
      const kit = judgeKit(await page.evaluate(measureKit, KIT_CONFIG));
      await freeze.evaluate((el) => (el.disabled = false));
      Object.assign(row.findings, kit.findings);
      if (kit.note) row.notes.push(kit.note);
    }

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

    const inPage = await page.evaluate(() => window.__lookCsp ?? []);
    add(
      'csp',
      inPage.map((v) => `${v.directive} blocked ${v.blocked || '(inline)'}${v.source ? ` from ${v.source}:${v.line}` : ''}`),
    );
    if (errors.length) row.notes.push(`page errors: ${errors.slice(0, 3).join(' | ')}`);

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

export function isCopy(text) {
  const amount = /^[+\-−]?\p{Sc}?\d[\d.,\s]*\s?[A-Z][A-Z0-9]{1,9}$/u.test(text);
  return (
    /\p{L}/u.test(text) && !amount && !/^[A-Z0-9][A-Z0-9./-]{0,11}$/.test(text) && !/^intafaced\W*$/i.test(text) && !text.startsWith('⟦')
  );
}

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

export const CLIPPED_COPY = (generatedId) => {
  const stable = (id) => id && !new RegExp(generatedId, 'i').test(id);
  const name = (el) => {
    const id = el.getAttribute('data-testid') || (stable(el.id) ? el.id : '');
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
    return `${el.tagName.toLowerCase()}${id ? `#${id}` : cls ? `.${cls}` : ''}`;
  };
  const cuts = (v) => v === 'hidden' || v === 'clip';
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
    if (own.closest('[inert][data-look-gate-picture]')) continue;
    let el = own;
    while (el.parentElement && ['inline', 'contents'].includes(getComputedStyle(el).display)) el = el.parentElement;
    const c = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const drawn = el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    if (!drawn || c.visibility === 'hidden' || r.width <= 1 || r.height <= 1 || c.clipPath.startsWith('inset(50%')) continue;
    if (hiddenAround(el)) continue;
    const clamp = c.webkitLineClamp && c.webkitLineClamp !== 'none';
    const wide = (cuts(c.overflowX) || c.textOverflow === 'ellipsis') && el.scrollWidth > el.clientWidth + 1;
    const tall = (cuts(c.overflowY) || clamp) && el.scrollHeight > el.clientHeight + 1;
    let how = wide || tall ? 'cuts off its text' : '';
    if (!how && own.matches('input, textarea')) continue;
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
      const startHidden = t.left < ar.left - 1 && !(scrolls(ac.overflowX) && x > 0);
      const endHidden = t.right > ar.right + 1 && !(scrolls(ac.overflowX) && x < room - 1);
      const overlaps = t.right > ar.left && t.left < ar.right;
      if (t.width > 0 && overlaps && (startHidden || endHidden)) how = `is cut by ${name(a)}`;
      if (last) break;
    }
    if (how && !out.has(name(el))) out.set(name(el), how);
    if (out.size >= 12) break;
  }
  return [...out];
};

const FORCED_KEEPS = 'data-look-gate-keeps-colour';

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

const VARIANT_SETUPS = [
  ['rtl', { css: '', attr: true }],
  ['text-200', { css: 'html { font-size: 200% !important; }' }],
  ['forced-colors', { forced: true }],
  ['copy-130', { pseudo: true }],
];

async function checkVariant(browser, origin, target, name, setup, opts, side = null) {
  const context = await browser.newContext({
    viewport: VIEWPORTS.phone,
    reducedMotion: 'reduce',
    forcedColors: setup.forced ? 'active' : 'none',
    timezoneId: 'UTC',
    locale: 'en-GB',
  });
  const row = { target: target.name, viewport: `phone ${name}`, findings: {}, notes: [] };
  try {
    await bindSide(context, origin, side);
    const page = await context.newPage();
    await prepare(page, target);
    await page.goto(origin + target.path, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
    await landed(page, target);
    await page.addStyleTag({ content: FREEZE_CSS });
    if (setup.attr) await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
    if (!(await roomLoaded(page, row))) return row;
    if (setup.pseudo) row.notes.push(`${await pseudoCopy(page)} strings at 130%`);
    if (setup.css) await page.addStyleTag({ content: setup.css });
    if (!(await settle(page))) row.notes.push('layout still moving after 6 s');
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
      if (target.scope) await settle(page);
      else await fitToPage(page);
      const path = join(dir, 'phone-copy-130.png');
      const shotOpts = { path, animations: 'disabled', caret: 'hide', timeout: 30_000 };
      await (target.scope ? page.locator(target.scope).screenshot(shotOpts) : page.screenshot(shotOpts));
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
  }
  return row;
}

async function variants(browser, origin, target, opts) {
  const out = [];
  for (const [name, setup] of VARIANT_SETUPS) out.push(await checkVariant(browser, origin, target, name, setup, opts));
  return out;
}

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

function importsLit(folder) {
  try {
    return (
      execFileSync('git', ['grep', '-l', '-E', 'from [\'"]@intafaced/ui/(src/)?(lit|app)', '--', folder], {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      }).trim().length > 0
    );
  } catch {
    return false;
  }
}

export function isBlockable(r, litTargets) {
  return r.target.startsWith('kit ') || litTargets.has(r.target);
}

export function focusDebt(rows, litTargets) {
  const seen = new Map();
  for (const r of rows)
    if (!isBlockable(r, litTargets))
      for (const f of r.findings.focus ?? []) {
        const key = `${r.target}: ${f}`;
        if (!seen.has(key)) seen.set(key, `${r.target} (${r.viewport}): ${f}`);
      }
  if (!seen.size) return [];
  return [`## Old-room focus debt (stage C): ${seen.size}`, '', ...[...seen.values()].map((l) => `- ${l.replace(/\|/g, '/')}`), ''];
}

function report(rows, opts) {
  const failing = rows.filter((r) => Object.keys(r.findings).length);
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
  applyCrossRouteDates(rows);
  const v = report(rows, opts);
  if (v.mode === 'block') process.exit(1);
}

async function picture(browser, origin, target, vpName, side = null, { captureHeadings = false } = {}) {
  const context = await browser.newContext({
    viewport: VIEWPORTS[vpName],
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    timezoneId: 'UTC',
    locale: 'en-GB',
  });
  try {
    await bindSide(context, origin, side);
    const page = await context.newPage();
    await prepare(page, target);
    await page.goto(origin + target.path, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
    await landed(page, target);
    await page.addStyleTag({ content: FREEZE_CSS });
    if (!(await roomLoaded(page, { findings: {}, notes: [] }))) throw new Error("still behind the room's loader after 8 s");
    await page.evaluate(() => document.fonts.ready);
    await fitToPage(page);
    const png = await page.screenshot({ animations: 'disabled', caret: 'hide', timeout: 30_000 });
    if (!captureHeadings) return png;
    const headings =
      target.customer && (await page.locator('[data-system="app"]:not(.app-bare)').count()) ? await page.evaluate(readHeadings, {}) : [];
    return { png, headings };
  } catch (error) {
    const err = `error: ${String(error?.message ?? error)
      .split('\n')[0]
      .slice(0, 200)}`;
    return captureHeadings ? { png: err, headings: [] } : err;
  } finally {
    await context.close();
  }
}

export function neededBeforeChecks(afterRows, reached) {
  const need = new Set();
  const crossDateVps = new Set();
  for (const r of afterRows ?? []) {
    const findings = r.findings ?? {};
    if (Object.values(findings).some((items) => Array.isArray(items) && items.length > 0)) {
      need.add(`${r.target}|${r.viewport}`);
    }
    if (findings['dates-cross-route']?.length) crossDateVps.add(r.viewport);
  }
  for (const vp of crossDateVps) {
    for (const t of reached ?? []) need.add(`${t.name}|${vp}`);
  }
  return need;
}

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

export function sameBuildDir(beforeDir, afterDir) {
  const listFiles = (root, prefix = '') => {
    const out = [];
    for (const entry of readdirSync(join(root, prefix), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) out.push(...listFiles(root, rel));
      else if (entry.isFile()) out.push(rel);
    }
    return out;
  };
  const aRoot = resolve(beforeDir);
  const bRoot = resolve(afterDir);
  if (!existsSync(aRoot) || !existsSync(bRoot)) return false;
  const aFiles = listFiles(aRoot);
  const bFiles = listFiles(bRoot);
  if (aFiles.length === 0 || aFiles.length !== bFiles.length) return false;
  for (let i = 0; i < aFiles.length; i++) if (aFiles[i] !== bFiles[i]) return false;
  for (const rel of aFiles) {
    const aPath = join(aRoot, rel);
    const bPath = join(bRoot, rel);
    if (statSync(aPath).size !== statSync(bPath).size) return false;
    if (Buffer.compare(readFileSync(aPath), readFileSync(bPath)) !== 0) return false;
  }
  return true;
}

export function picturesDiffer(a, b) {
  if (typeof a === 'string' || typeof b === 'string') return { differ: true, diff: null };
  if (Buffer.isBuffer(a) && Buffer.isBuffer(b) && Buffer.compare(a, b) === 0) return { differ: false, differing: 0, diff: null };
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

async function prMain(opts) {
  const { chromium } = await import('@playwright/test');
  const sides = { before: opts.before, after: opts.after ?? join(ROOT, 'apps/customer/dist') };
  for (const [side, dir] of Object.entries(sides))
    if (!existsSync(join(dir, 'index.html'))) throw new Error(`no Customer build for the ${side} side in ${dir}`);
  if (opts.parent) sides.parent = opts.parent;
  const git = (args) =>
    execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!existsSync(join(ROOT, I18N_FIXTURES)))
    throw new Error(`no @intafaced/i18n build for the 130% copy pass (${I18N_FIXTURES}): pnpm --filter @intafaced/i18n build`);
  const [k, n] = opts.shard;
  const identicalBuild = !opts.parent && sameBuildDir(sides.before, sides.after);
  if (identicalBuild) {
    const rooms = [...(opts.routes ?? [...customerRoutes(), KIT_ROUTE]), ...venueTargets(opts.routes, null)].filter(
      (_, i) => i % n === k - 1,
    ).length;
    const tag = opts.shard.join('-of-');
    const v = policy.prVerdict({ fresh: [], litTargets: new Set(), today: new Date().toISOString().slice(0, 10) });
    const md = [
      `# Look gate on the rooms this pull request changes (shard ${opts.shard.join('/')})`,
      '',
      `${rooms} rooms skipped: before and after Customer builds are byte-identical (0 differ).`,
      '',
      `Verdict: **${v.mode}**. New findings on new-look pages: 0; on old-look pages (reported only): 0.`,
      '',
      "Findings the base already has on these rooms are main's, in the daily run's report; they block nobody here.",
      '',
    ].join('\n');
    mkdirSync(opts.out, { recursive: true });
    writeFileSync(join(opts.out, `pictures-${tag}.json`), JSON.stringify({ shard: opts.shard, rooms, reached: [] }, null, 2) + '\n');
    writeFileSync(join(opts.out, `report-pr-${tag}.md`), md + '\n');
    writeFileSync(
      join(opts.out, `report-pr-${tag}.json`),
      JSON.stringify({ verdict: v, fresh: [], restored: [], revert: null, rows: { before: [], after: [] } }, null, 2) + '\n',
    );
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.slice(0, 900_000) + '\n');
    console.log(md);
    return;
  }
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
  const withSides = async (sideNames, fn) => {
    const served = await serveSides(Object.fromEntries(sideNames.map((s) => [s, sides[s]])), [], PORT_BASE);
    try {
      return await fn(served.origin);
    } finally {
      served.server.close();
    }
  };
  const checkTasks = (sideNames, origin, rooms, onlyKeys = null) => {
    const tasks = [];
    for (const side of sideNames) {
      const sideOpts = { ...opts, out: join(opts.out, side) };
      for (const t of rooms) {
        for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
          if (onlyKeys && !onlyKeys.has(`${t.name}|${vpName}`)) continue;
          tasks.push({
            side,
            run: async () => {
              const context = await browser.newContext({
                viewport,
                deviceScaleFactor: 1,
                reducedMotion: 'reduce',
                timezoneId: 'UTC',
                locale: 'en-GB',
              });
              try {
                await bindSide(context, origin, side);
                return await check(context, origin, t, vpName, sideOpts);
              } finally {
                await context.close();
              }
            },
          });
        }
        for (const [name, setup] of VARIANT_SETUPS) {
          if (onlyKeys && !onlyKeys.has(`${t.name}|phone ${name}`)) continue;
          tasks.push({ side, run: () => checkVariant(browser, origin, t, name, setup, sideOpts, side) });
        }
      }
    }
    return tasks;
  };
  const checkSides = async (sideNames, rooms, onlyKeys = null) => {
    const out = Object.fromEntries(sideNames.map((s) => [s, []]));
    if (!rooms.length || (onlyKeys && onlyKeys.size === 0)) return out;
    await withSides(sideNames, async (origin) => {
      const tasks = checkTasks(sideNames, origin, rooms, onlyKeys);
      if (!tasks.length) return;
      const results = await pool(tasks, (task) => task.run());
      tasks.forEach((task, i) => out[task.side].push(results[i]));
    });
    return out;
  };

  let shots, again, pictured;
  const beforeHeadings = new Map();
  await withSides(['before', 'after'], async (origin) => {
    const ordered = targets.map((t, i) => ({ t, i })).sort((a, b) => Number(Boolean(b.t.venue)) - Number(Boolean(a.t.venue)));
    const shotTasks = ['before', 'after'].flatMap((side) =>
      ordered.flatMap(({ t, i }) => Object.keys(VIEWPORTS).map((vp) => ({ side, i, t, vp }))),
    );
    const shotOut = await pool(shotTasks, ({ side, t, vp }) =>
      picture(browser, origin, t, vp, side, { captureHeadings: side === 'before' }),
    );
    shots = {
      before: Array.from({ length: targets.length }, () => ({})),
      after: Array.from({ length: targets.length }, () => ({})),
    };
    shotTasks.forEach((task, idx) => {
      if (task.side === 'before') {
        shots.before[task.i][task.vp] = shotOut[idx].png;
        beforeHeadings.set(`${task.t.name}|${task.vp}`, shotOut[idx].headings);
      } else {
        shots.after[task.i][task.vp] = shotOut[idx];
      }
    });
    const candidates = targets.flatMap((t, i) => {
      const vps = Object.keys(VIEWPORTS).filter((vp) => picturesDiffer(shots.before[i][vp], shots.after[i][vp]).differ);
      return vps.length ? [{ t, i, vps }] : [];
    });
    again = {
      before: Array.from({ length: candidates.length }, () => ({})),
      after: Array.from({ length: candidates.length }, () => ({})),
    };
    if (candidates.length) {
      const againTasks = ['before', 'after'].flatMap((side) =>
        candidates.flatMap((c, idx) => c.vps.map((vp) => ({ side, idx, i: c.i, t: c.t, vp }))),
      );
      const againOut = await pool(againTasks, ({ side, t, vp }) => picture(browser, origin, t, vp, side));
      againTasks.forEach((task, kIdx) => (again[task.side][task.idx][task.vp] = againOut[kIdx]));
    }
    const confirmed = new Set();
    candidates.forEach(({ i, vps }, c) => {
      for (const vp of vps) if (picturesDiffer(again.before[c][vp], again.after[c][vp]).differ) confirmed.add(`${i}|${vp}`);
    });
    pictured = Date.now();
    shots._confirmed = confirmed;
  });
  const confirmed = shots._confirmed;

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

  const rows = { before: [], after: (await checkSides(['after'], reached)).after };
  applyCrossRouteDates(rows.after);
  const needBefore = neededBeforeChecks(rows.after, reached);
  if (needBefore.size) {
    rows.before = (await checkSides(['before'], reached, needBefore)).before;
    applyCrossRouteDates(rows.before);
  }
  for (const { route, views } of manifest)
    for (const v of views) {
      const on = (side) => rows[side].find((r) => r.target === route && r.viewport === v.viewport && r.drawn)?.drawn;
      if (on('after')) v.drawn = { ...on('after'), before: on('before')?.headings ?? beforeHeadings.get(`${route}|${v.viewport}`) ?? [] };
    }

  const litTargets = new Set(rows.after.filter((r) => r.lit).map((r) => r.target));
  let fresh = policy.newFindings(rows.before, rows.after);
  let restored = [];
  const revert = opts.parent ? revertParent({ env: process.env, base: 'origin/main', read: git, dir: opts.parent }) : null;
  if (revert?.why) console.log(`::notice::${revert.why}`);
  if (revert?.culprit) {
    const rooms = reached.filter((t) => fresh.some((f) => f.target === t.name && litTargets.has(f.target)));
    rows.parent = rooms.length ? (await checkSides(['parent'], rooms)).parent : [];
    applyCrossRouteDates(rows.parent);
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
    const drawn = async (revoke, when) => {
      await page.setContent(
        `<main style="font-size:13px"><div class="app-panel"><span class="app-head">Keys <span class="app-panel__count">3</span></span><h3>Grid bot</h3><div><a href="#a">Rotate</a> <a href="#b" style="font-size:${revoke}">Revoke</a></div><p>9 Dec 2026</p><p>${when}</p></div></main>`,
      );
      const got = await page.evaluate(readDrawn, {});
      return [got.headings, drawnFindings(got)];
    };
    eq(
      await drawn('15px', '10/21/26, 11:58:02 AM'),
      [['Keys'], { sizes: ['keys in one row: "Rotate" 13px, "Revoke" 15px'], dates: ['2 date styles on one page: 9 Dec and 12/9/26'] }],
      'two key sizes in a row and two date styles are findings; a panel goes by its own heading, h2 or not, never an item in it',
    );
    eq(await drawn('13px', '21 Oct, 11:58'), [['Keys'], { sizes: [], dates: [] }], 'one key size and one date style find nothing');
    await page.setContent(
      '<main><div class="app-row"><span data-fallback="lettered" data-asset="TSLA">T</span><span class="app-tag" style="display:inline-block;padding:2px 8px;border:1px solid #fff;border-radius:999px">Active</span></div><p>This is a long explanatory SaaS paragraph that repeats obvious things the interface already shows and exceeds twenty four prose words in a single block on screen.</p></main>',
    );
    const slop = antiSlopFindings(await page.evaluate(readDrawn, {}), { route: '/home', viewport: 'phone' });
    eq(Object.keys(slop).sort(), ['logos', 'prose-wall', 'row-pills'], 'anti-slop catches missing logos, row pills, and prose walls');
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
    const folded = `<details open><summary>Tools</summary>${key('folded')}</details>${key('logo', 'position:relative;margin-top:-12px')}`;
    eq(await fitOf(folded), ['overlap'], 'layout fit: a control in open details overlaps the one after it');
    eq(
      await page.evaluate(
        async ([read, edge]) => {
          const details = document.querySelector('details');
          details.getBoundingClientRect();
          details.open = false;
          document.querySelector('details + button').style.marginTop = edge;
          const fit = new Function(`return (${read})()`)();
          return { folded: details.querySelector('button').getBoundingClientRect().height, overlap: fit.overlap };
        },
        [readFit.toString(), '6px'],
      ),
      { folded: 32, overlap: [] },
      'layout fit: a control folded away in closed details keeps its box but is not drawn, so it overlaps nothing',
    );
    await page.setContent(`<body style="margin:0">${key('a')}</body>`);
    await page.evaluate(
      (late) => setTimeout(() => document.body.insertAdjacentHTML('beforeend', late), 100),
      key('late', 'margin-top:-12px'),
    );
    eq(
      (await settledFit(page)).overlap,
      ['a and late'],
      'layout fit: read once the page stops moving, so a late control is judged every run (#15982)',
    );
    const dock = `${key('row', 'margin-top:360px')}<nav style="position:fixed;left:0;bottom:0;width:400px;height:30px">${key('Home')}</nav><p style="height:600px"></p>`;
    eq(await fitOf(dock), [], 'layout fit: on a page that scrolls, a row under the dock at rest is no finding');
    eq(await fitOf(dock, true), ['overlap'], 'layout fit: on the desk, a row under the dock at rest overlaps it (#14753)');

    const pair =
      '<button style="display:block;width:20px;height:16px;padding:0">+</button><button style="display:block;width:20px;height:16px;padding:0">-</button>';
    await page.setContent(`<body style="margin:40px">${pair}</body>`);
    eq((await page.evaluate(measure, { maxText: 50 })).small.length, 2, 'two stacked 16 px buttons are small targets');
    await page.setContent(`<body style="margin:40px"><div inert data-look-gate-picture>${pair}</div></body>`);
    eq((await page.evaluate(measure, { maxText: 50 })).small, [], 'inside the gallery picture of a page they are no targets');
    await page.setContent(`<body style="margin:40px"><div inert>${pair}</div></body>`);
    eq((await page.evaluate(measure, { maxText: 50 })).small.length, 2, 'inert buttons outside the picture marker are still measured');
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
    const bar = (below) =>
      `<body style="margin:0"><p style="height:350px;margin:0"></p><a href="#l" style="display:block;width:24px;height:20px">l</a><nav style="position:fixed;left:0;bottom:0;width:400px;height:30px"><button style="display:block;width:20px;height:16px;padding:0">+</button></nav><p style="height:${below}px;margin:0"></p></body>`;
    await page.setContent(bar(0));
    eq(
      (await page.evaluate(measure, { maxText: 50 })).small.length,
      2,
      'at the end of the page, a link stuck beside the fixed bar clashes',
    );
    await page.setContent(bar(600));
    eq(
      (await page.evaluate(measure, { maxText: 50 })).small,
      [],
      'on a page cut short, a link the page scrolls on past the fixed bar crowds nothing',
    );
    await page.setContent(
      `<body style="margin:0"><nav style="position:fixed;left:0;top:0;width:400px;height:30px"><button style="display:block;width:20px;height:16px;padding:0">+</button></nav><p style="height:14px;margin:0"></p><a href="#l" style="display:block;width:24px;height:20px">l</a><p style="height:900px;margin:0"></p></body>`,
    );
    eq(
      (await page.evaluate(measure, { maxText: 50 })).small.length,
      2,
      'at the top of a page, a link beside a fixed top bar clashes: scrolling on only moves it under the bar',
    );

    const details = (open) =>
      page.setContent(
        `<body style="margin:0;background:#fff"><details${open ? ' open' : ''}><summary class="sum">Availability details</summary><span class="body" style="color:#fff">Not audited</span><details open><summary class="inner">Inner</summary><span class="deep">Deeper</span></details></details></body>`,
      );
    const textNames = async () => (await page.evaluate(measure, { maxText: 50 })).texts.map((t) => t.name);
    await details(false);
    eq(await textNames(), ['summary.sum'], 'a closed details: only its summary is measured');
    await details(true);
    eq(await textNames(), ['summary.sum', 'span.body', 'summary.inner', 'span.deep'], 'an open details: its body is measured too');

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

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const opts = args(process.argv.slice(2));
  if (opts.selfTest) await selfTest();
  else if (opts.pr) await prMain(opts);
  else await main(opts);
}
