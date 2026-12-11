import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crawlFrom, pageLinks, settled } from './menu-crawl.mjs';

/**
 * A fake Playwright page over a fake document: the top bar's links from the start, and a room that shows its loading
 * skeleton (`role="status" aria-busy="true"`) for `busyMs`, then its own links. `waitForFunction` and `evaluate` run the
 * crawl's own in-page functions against that document, as the browser would, on the page's own clock: each poll moves it on
 * by the poll's interval, so no test waits on the real one.
 */
function fakeRoom({ busyMs, bar = ['/home', '/money', '/trade'], own = ['/charts/BTC-USDT'] }) {
  let clock = 0;
  const performance = { now: () => clock };
  const loading = () => clock < busyMs;
  const el = (attrs) => ({ getAttribute: (k) => attrs[k] ?? null, checkVisibility: () => true });
  const document = {
    querySelectorAll(selector) {
      if (selector === 'a[href]') return [...bar, ...(loading() ? [] : own)].map((href) => el({ href }));
      // The loading markers: the crawl must ask for aria-busy regions or the room skeleton.
      if (/aria-busy="true"/.test(selector) || /\.room-loading/.test(selector))
        return loading() ? [el({ role: 'status', 'aria-busy': 'true' })] : [];
      return [];
    },
  };
  const window = {};
  const inPage = (fn, arg) => {
    const saved = { document: globalThis.document, window: globalThis.window, performance: globalThis.performance };
    Object.assign(globalThis, { document, window, performance });
    try {
      return fn(arg);
    } finally {
      Object.assign(globalThis, saved);
    }
  };
  return {
    now: () => clock,
    async waitForFunction(fn, arg, { polling = 100, timeout = 30_000 } = {}) {
      const until = clock + timeout;
      for (;;) {
        if (inPage(fn, arg)) return true;
        if (clock >= until) throw new Error(`Timeout ${timeout}ms exceeded.`);
        clock += polling;
      }
    },
    async evaluate(fn, arg) {
      return inPage(fn, arg);
    },
    async $$eval(selector, fn) {
      return inPage(() => fn([...document.querySelectorAll(selector)]));
    },
  };
}

test('known-good: a room whose links render after its skeleton (busy 1.5 s, past the old half second) is read with them', async () => {
  const page = fakeRoom({ busyMs: 1_500 });
  const problem = await settled(page);
  assert.ok((await pageLinks(page)).includes('/charts/BTC-USDT'), 'the room’s own link is read, not only the top bar’s');
  assert.equal(problem, null);
});

test('a room that never stops loading is read at the bound, as it stands, and says so; it never hangs', async () => {
  const page = fakeRoom({ busyMs: Infinity });
  const problem = await settled(page, 1_200);
  assert.equal(page.now(), 1_200, 'settled returns at its bound');
  assert.match(problem, /still loading after 1\.2 s/);
  assert.deepEqual(await pageLinks(page), ['/home', '/money', '/trade']);
});

test('a loaded room with steady links settles with no problem', async () => {
  assert.equal(await settled(fakeRoom({ busyMs: 0 })), null);
});

test('crawlFrom: a room opened with a problem is an error on that room, and its links are still followed', async () => {
  const pages = { '/home': ['/trade/spot/BTC-USDT'], '/trade/spot/BTC-USDT': ['/charts/BTC-USDT'], '/charts/BTC-USDT': [] };
  let at;
  const crawl = await crawlFrom(['/home'], {
    origin: 'https://beta.test',
    roomOf: (p) => p,
    open: async (p) => {
      at = p;
      return p === '/trade/spot/BTC-USDT' ? { at: p, problem: 'still loading after 8 s; read as it stood' } : p;
    },
    links: async () => pages[at],
  });
  assert.deepEqual(crawl.errors, [{ path: '/trade/spot/BTC-USDT', error: 'still loading after 8 s; read as it stood' }]);
  assert.deepEqual(
    crawl.opened.map(([p]) => p),
    ['/home', '/trade/spot/BTC-USDT', '/charts/BTC-USDT'],
  );
  assert.ok(crawl.edges.some(([a, b]) => a === '/trade/spot/BTC-USDT' && b === '/charts/BTC-USDT'));
});
