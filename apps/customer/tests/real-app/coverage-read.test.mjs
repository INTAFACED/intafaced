import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  processSample,
  processesWhileStuck,
  ranWhileStuck,
  sidesAnswering,
  stacksWhileStuck,
  takeCoverage,
  threadsInWords,
} from './coverage-read.mjs';
import { BROWSER_HOOK_TIMEOUT, BROWSER_TEST_TIMEOUT, launchTestBrowser } from './test-browser.mjs';

// The coverage read (journey.mjs readCoverage) on planted pages in a real Chromium: a page whose script never yields gets
// no answer, and the read gives up within its bound instead of holding the shard to its time limit; a live page still
// answers with its scripts. It needs a Chromium: Playwright's own, or the machine's Chrome; with neither it says
// so and skips.
let browser = null;
let why = '';
beforeAll(async () => {
  ({ browser, why } = await launchTestBrowser());
}, BROWSER_HOOK_TIMEOUT);
afterAll(() => browser?.close());

/** A server whose `/never` is never answered, so a page's synchronous request to it blocks the page outside its script. */
async function silentServer() {
  const server = http.createServer((req, res) => {
    if (req.url !== '/never') res.end('<!doctype html><html lang="en"><title>TEST</title><body></body></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.closeAllConnections() || server.close() };
}

async function coveredPage() {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
  await page.setContent('<!doctype html><html lang="en"><body><script>function planted() { return 1; } planted();</script></body></html>');
  return { page, cdp, close: () => context.close() };
}

describe('the coverage read', { timeout: BROWSER_TEST_TIMEOUT }, () => {
  it('a frozen page: the read gives up within its bound, and the page still closes', async (ctx) => {
    if (!browser) return ctx.skip(why);
    const { page, cdp, close } = await coveredPage();
    // The page says it is about to spin, then never yields: the read starts only once it has.
    const spinning = page.waitForEvent('console', (msg) => msg.text() === 'spinning');
    void page
      .evaluate(() => {
        console.log('spinning');
        for (;;);
      })
      .catch(() => {});
    await spinning;
    const started = Date.now();
    const error = await takeCoverage(cdp, { within: 2_000 }).then(
      () => null,
      (e) => e,
    );
    expect(error?.stuck).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
    await close();
  });

  it('a frozen page: the function its script loops in is named, with its calls', async (ctx) => {
    if (!browser) return ctx.skip(why);
    const { page, cdp, close } = await coveredPage();
    const spinning = page.waitForEvent('console', (msg) => msg.text() === 'spinning');
    await page.addScriptTag({
      content:
        'function looped() { return Math.random(); } function spin() { console.log("spinning"); for (;;) looped(); }\n//# sourceURL=http://app.test/looping.js',
    });
    void page.evaluate(() => window.spin()).catch(() => {});
    await spinning;
    const error = await takeCoverage(cdp, { within: 1_000 }).then(
      () => null,
      (e) => e,
    );
    expect(error?.stuck).toBe(true);
    const ran = await ranWhileStuck(cdp, error.asked, { where: (url) => new URL(url).pathname });
    expect(ran).toMatch(/called most: looped \d{4,}x \(\/looping\.js\)/);
    await close();
  });

  it('a live page: the read answers with its scripts', async (ctx) => {
    if (!browser) return ctx.skip(why);
    const { cdp, close } = await coveredPage();
    const result = await takeCoverage(cdp, { within: 10_000 });
    expect(result.some((script) => script.functions.some((f) => f.functionName === 'planted'))).toBe(true);
    await close();
  });

  it('a page blocked outside its script: its script does not stop, and no renderer is named busy', async (ctx) => {
    if (!browser) return ctx.skip(why);
    if (process.platform !== 'linux') return ctx.skip('reads Linux proc files');
    const server = await silentServer();
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(server.origin);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
    const blocking = page.waitForEvent('console', (msg) => msg.text() === 'blocking');
    void page
      .evaluate(() => {
        console.log('blocking');
        const request = new XMLHttpRequest();
        request.open('GET', '/never', false);
        request.send();
      })
      .catch(() => {});
    await blocking;
    const error = await takeCoverage(cdp, { within: 1_000 }).then(
      () => null,
      (e) => e,
    );
    expect(error?.stuck).toBe(true);
    const browserCdp = await browser.newBrowserCDPSession();
    const before = await processSample(browserCdp);
    expect(await ranWhileStuck(cdp, error.asked, { within: 2_000 })).toBe(
      'its script did not stop: frozen outside its own script, or closed',
    );
    const words = await processesWhileStuck(browserCdp, before);
    expect(words).toMatch(/^over [1-9]\.\d s: .*renderer \d+, cpu 0\.0\d s\/s, main S/);
    expect(words).not.toMatch(/renderer \d+, cpu (0\.[5-9]|1\.)/);
    expect(words).toMatch(/(: |; )browser \d+, cpu /);
    // The browser still answers a new session; the page, held in its wait, does not.
    expect(await sidesAnswering(() => context.newCDPSession(page), { within: 1_500 })).toMatch(
      /^a new session: the browser answered in \d+ ms, the page no answer in 1500 ms$/,
    );
    // Its renderers' main threads, read with gdb where the machine lets one attach (CI installs it), wait in libc. The
    // find is bounded inside the case's own limit: an install slower than that reads as not read, not a timeout.
    const stacks = await stacksWhileStuck(
      before.list.filter((p) => p.type === 'renderer'),
      { findWithin: 15_000, within: 5_000 },
    );
    if (!stacks.startsWith('stacks not read')) {
      expect(stacks).toMatch(/^stacks: renderer \d+ main: \S/);
      // The blocked main thread's callers, through Chromium to the process's start: `bt` alone read one Chromium frame.
      const blocked = stacks.split(/; (?=renderer )/).map((words) => words.split(' | ')[0]);
      expect(
        blocked.some((main) => /pthread_cond_wait[^<]*( < chrome[\w-]*\+0x[0-9a-f]+| < 0x[0-9a-f]+){12,} < libc\.so\.6\+/.test(main)),
      ).toBe(true);
      // The threads that could wake it are read too.
      expect(stacks).toMatch(/ \| [^;]*Compositor[^:]*: [^;|]*chrome/);
      expect(stacks).toMatch(/ \| [^;]*Chrome_ChildIOT[^:]*: [^;|]*chrome/);
    } else console.warn(stacks);
    await context.close();
    server.close();
  });

  it('a renderer spinning: named busy, its main thread running, its main thread the one that spins', async (ctx) => {
    if (!browser) return ctx.skip(why);
    if (process.platform !== 'linux') return ctx.skip('reads Linux proc files');
    const { page, cdp, close } = await coveredPage();
    const spinning = page.waitForEvent('console', (msg) => msg.text() === 'spinning');
    void page
      .evaluate(() => {
        console.log('spinning');
        for (;;);
      })
      .catch(() => {});
    await spinning;
    const browserCdp = await browser.newBrowserCDPSession();
    const before = await processSample(browserCdp);
    // The unanswered coverage read gives the renderers a second to be measured over.
    expect((await takeCoverage(cdp, { within: 1_000 }).catch((e) => e))?.stuck).toBe(true);
    const words = await processesWhileStuck(browserCdp, before);
    expect(words).toMatch(/renderer \d+, cpu (0\.[5-9]|1\.)\d+ s\/s, main R, busiest main (0\.[5-9]|1\.)\d+/);
    await close();
  });

  it('a live page: a new session is answered by both the browser and the page', async (ctx) => {
    if (!browser) return ctx.skip(why);
    const context = await browser.newContext();
    const page = await context.newPage();
    expect(await sidesAnswering(() => context.newCDPSession(page), { within: 5_000 })).toMatch(
      /^a new session: the browser answered in \d+ ms, the page answered in \d+ ms$/,
    );
    await context.close();
  });

  it('a session that never opens, or a browser that never answers: each ask gives up within its bound', async () => {
    const started = Date.now();
    expect(await sidesAnswering(() => new Promise(() => {}), { within: 300 })).toBe('a new session: no answer in 300 ms');
    const silent = { send: () => new Promise(() => {}) };
    expect(await sidesAnswering(async () => silent, { within: 300 })).toBe(
      'a new session: the browser no answer in 300 ms, the page no answer in 300 ms',
    );
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('a process list that never answers: the read gives up within its bound', async () => {
    const silent = { send: () => new Promise(() => {}) };
    const started = Date.now();
    await expect(processSample(silent, { within: 500 })).rejects.toThrow('no process list in 500 ms');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  // Catches: a freeze line that drops the threads beside the main one, or prints twenty idle pool threads one by one;
  // only the printed line shows it, which no type, lint or other test reads.
  it('a frozen process: its main thread first, and threads that share a stack named once', () => {
    const line = (main, name, frames) => JSON.stringify({ main, name, frames });
    const printed = [
      '[Thread debugging using libthread_db enabled]',
      line(false, 'ThreadPoolForeg', ['futex libc.so.6+0x1', 'chrome+0x2']),
      line(true, 'chrome', ['pthread_cond_wait libc.so.6+0x3', 'chrome+0x4', '0x5']),
      line(false, 'Compositor', ['epoll_wait libc.so.6+0x6', 'chrome+0x7']),
      line(false, 'ThreadPoolForeg', ['futex libc.so.6+0x1', 'chrome+0x2']),
    ]
      .join('\n')
      .replaceAll('{"main":', '{"main": ');
    expect(threadsInWords(printed)).toBe(
      'main: pthread_cond_wait libc.so.6+0x3 < chrome+0x4 < 0x5 | ThreadPoolForeg x2: futex libc.so.6+0x1 < chrome+0x2 | Compositor: epoll_wait libc.so.6+0x6 < chrome+0x7',
    );
    expect(threadsInWords('gdb: no such process')).toBe('');
  });

  // Catches: gdb attached without root (Yama refuses a renderer that is not the test's child) or to the wrong pid, so
  // every freeze prints an empty stack; only the commands the read runs show it, which no type or lint sees.
  it('stacks: each process through gdb as root, and why not where no debugger attaches', async () => {
    const asked = [];
    const run = async (cmd, args) => {
      asked.push([cmd, ...args].join(' '));
      if (args.includes('41')) return { code: 0, out: '{"main": true, "name": "chrome", "frames": ["chrome+0x10", "chrome+0x20"]}\n' };
      if (args.includes('42')) return { code: 1, out: 'ptrace: No such process.' };
      return { code: 0, out: '' };
    };
    const words = await stacksWhileStuck(
      [
        { id: 41, type: 'renderer' },
        { id: 42, type: 'GPU' },
      ],
      { run },
    );
    expect(words).toBe(
      process.platform === 'linux'
        ? 'stacks: renderer 41 main: chrome+0x10 < chrome+0x20; gpu 42 not read (gdb exit 1)'
        : 'stacks not read: reads Linux processes',
    );
    if (process.platform === 'linux') expect(asked.some((a) => /gdb -p 41 -batch .*frozen-stacks\.py$/.test(a))).toBe(true);
    const refused = async (cmd) => ({ code: cmd === 'sudo' ? 1 : 127, out: '' });
    if (process.platform === 'linux' && process.getuid() !== 0) {
      expect(await stacksWhileStuck([{ id: 41, type: 'renderer' }], { run: refused })).toBe(
        'stacks not read: no root: sudo asks for a password',
      );
    }
  });

  // Catches: a hung gdb or apt install holding a frozen page's close, and its shard, to the shard's time limit;
  // only a debugger that never answers shows it, which no healthy run, type or lint sees.
  it('a debugger that never answers: the stack read gives up within its bound', async () => {
    const words = await stacksWhileStuck([{ id: 41, type: 'renderer' }], { run: () => new Promise(() => {}), findWithin: 300 });
    expect(words).toBe(process.platform === 'linux' ? 'stacks not read: no debugger in 300 ms' : 'stacks not read: reads Linux processes');
  });
});
