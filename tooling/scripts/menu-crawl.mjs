export const MENU_REACH = 'menu reach';

const NOT_A_PAGE = /^\/(?:api|trpc|assets|static)\/|\.(?:pdf|csv|json|png|jpe?g|svg|zip|txt|xml)$|(?:^|\/)(?:logout|sign-?out)(?:\/|$)/i;

export function linkPath(href, origin) {
  if (!href || /^(?:mailto|tel|javascript|data|blob):/i.test(href)) return null;
  let url;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== new URL(origin).origin) return null;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return NOT_A_PAGE.test(path) ? null : path;
}

export async function crawlFrom(roots, { open, links, roomOf, origin, limit = 500, deadline = Infinity, now = Date.now }) {
  const edges = [];
  const errors = [];
  const opened = [];
  const rooms = new Set();
  const queue = [];
  const enqueue = (path) => {
    const room = roomOf(path);
    if (room === null || rooms.has(room)) return;
    rooms.add(room);
    queue.push(path);
  };
  for (const root of roots) enqueue(root);
  let partial = false;
  while (queue.length) {
    if (opened.length >= limit || now() > deadline) {
      partial = true;
      break;
    }
    const path = queue.shift();
    let at;
    try {
      const shown = await open(path);
      at = typeof shown === 'string' ? shown : shown.at;
      if (typeof shown !== 'string' && shown.problem) errors.push({ path: at, error: shown.problem });
    } catch (e) {
      errors.push({
        path,
        error: String(e?.message ?? e)
          .split('\n')[0]
          .slice(0, 200),
      });
      continue;
    }
    opened.push([path, at]);
    if (at !== path) {
      edges.push([path, at]);
      enqueue(at);
    }
    let hrefs = [];
    try {
      hrefs = await links();
    } catch (e) {
      errors.push({
        path: at,
        error: String(e?.message ?? e)
          .split('\n')[0]
          .slice(0, 200),
      });
    }
    for (const href of new Set(hrefs)) {
      const to = linkPath(href, origin);
      if (to === null || to === at) continue;
      edges.push([at, to]);
      enqueue(to);
    }
  }
  return { edges: dedupe(edges), opened, errors, partial, left: queue.length };
}

const dedupe = (edges) => [...new Map(edges.map((e) => [e.join('\n'), e])).values()];

export async function pageLinks(page, { menus = false } = {}) {
  const read = () => page.$$eval('a[href]', (as) => as.filter((a) => a.checkVisibility()).map((a) => a.getAttribute('href')));
  const hrefs = new Set(await read());
  if (!menus) return [...hrefs].filter(Boolean);
  const add = async () => {
    for (const h of await read()) hrefs.add(h);
  };
  for (const item of await page.locator('[data-testid="tb-item"]').all()) {
    try {
      await item.hover({ timeout: 2_000 });
      await page.locator('[data-testid="tb-menu"] a[href]').first().waitFor({ state: 'visible', timeout: 2_000 });
      await add();
    } catch {}
  }
  const account = page.getByRole('button', { name: 'Account menu', exact: true }).first();
  try {
    if (await account.isVisible()) {
      await account.click({ timeout: 2_000 });
      await add();
      await page.keyboard.press('Escape');
    }
  } catch {}
  return [...hrefs].filter(Boolean);
}

const LOADING = '[aria-busy="true"], .room-loading';
const SETTLE_MS = 8_000;

export async function settled(page, timeout = SETTLE_MS) {
  const done = await page
    .waitForFunction(
      (loading) => {
        const n = document.querySelectorAll('a[href]').length;
        const busy = [...document.querySelectorAll(loading)].some((e) => e.checkVisibility());
        const now = performance.now();
        const w = (window.__menuCrawlSettle ??= { n: -1, since: now });
        if (busy || n !== w.n) {
          w.n = busy ? -1 : n;
          w.since = now;
          return false;
        }
        return now - w.since >= 500;
      },
      LOADING,
      { polling: 100, timeout },
    )
    .then(
      () => true,
      () => false,
    );
  const busy = done
    ? false
    : await page
        .evaluate((loading) => [...document.querySelectorAll(loading)].some((e) => e.checkVisibility()), LOADING)
        .catch(() => false);
  await page.evaluate(() => delete window.__menuCrawlSettle).catch(() => {});
  return busy ? `still loading after ${timeout / 1000} s; read as it stood` : null;
}
