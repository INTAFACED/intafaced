import { test as base, expect as baseExpect, chromium as playwrightChromium } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { guardPostingFreeze, postingFromHealth } from '../../../../tooling/scripts/journey-freeze-guard.mjs';
import { FAIL_FAST, failFastSteps, failsFast } from '../../../../tooling/scripts/journey-fail-fast.mjs';
import {
  REACH_ATTACHMENT,
  loadScript,
  makeCodeReader,
  makeLogReader,
  makeRecorder,
  originalAt,
  settleCode,
} from '../../../../tooling/scripts/journey-reach.mjs';
import { codeReachDir, STACK_CODE_REACH_ENV } from '../../../../tooling/scripts/service-reach.mjs';
import { makeFileContexts, makeScreens } from '../../../../tooling/scripts/journey-screens.mjs';
import { localStackState } from '../../../../tooling/scripts/local-test-state.mjs';
import { makeMoves } from '../../../../tooling/scripts/journey-moves.mjs';
import { LEDGER, ROOT, recordSignIn } from './stack.mjs';
import { enterFile } from './world-restore.mjs';
import { beforeRequest, noteResponse, partnerFile } from './partner-start.mjs';
import { fromTop, pageText, takePicture } from './step-picture.mjs';
import { processSample, processesWhileStuck, ranWhileStuck, sidesAnswering, stacksWhileStuck, takeCoverage } from './coverage-read.mjs';

// Every journey imports `test` (and `expect`) from here, never from '@playwright/test' directly
// (tooling/scripts/journey-freeze-guard.test.mjs fails a file that does), and so does every helper that asserts, so a
// step that fails fast waits the same everywhere. Everything else is Playwright's own.
export * from '@playwright/test';

/** svc-ledger's posting switch: true (open), false (frozen) or null when the ledger does not answer. */
async function readPosting() {
  try {
    const res = await fetch(`${LEDGER}/health`, { signal: AbortSignal.timeout(2_000) });
    return postingFromHealth(await res.json());
  } catch {
    return null;
  }
}

/** Lift a LOCAL TEST freeze through the founders' freeze door, signing them in afresh (refuses any other freeze). */
async function lift() {
  // Asynchronous, so the worker keeps answering Playwright while two founders sign in.
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [path.join(ROOT, 'tooling/scripts/local-test-gates.mjs'), 'posting-freeze', 'lift-leaked'],
    { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
  );
  return stdout.trim().split('\n').at(-1) ?? 'lifted';
}

// The planner's fail-fast plan, on a full CI run only (tooling/scripts/journey-fail-fast.mjs); empty elsewhere.
const FAST_PLAN = failFastSteps();

/** True inside a step that fails fast. Outside a test (a helper at import time) it is false. */
function inFastStep() {
  if (FAST_PLAN.steps.size === 0) return false;
  try {
    return failsFast(FAST_PLAN, test.info().title);
  } catch {
    return false;
  }
}

const fastExpect = baseExpect.configure({ timeout: FAIL_FAST.waitMs });

/**
 * Playwright's `expect`, except that inside a step that fails fast an assertion with no timeout of its own waits
 * FAIL_FAST.waitMs. `expect.poll`, `expect.soft` and the rest are Playwright's own.
 */
export const expect = new Proxy(baseExpect, {
  apply: (target, self, args) => Reflect.apply(inFastStep() ? fastExpect : target, self, args),
});

// What each journey file reached (tooling/scripts/journey-reach.mjs): the stack's ports and paths its Node code and its
// pages called, and the customer app's functions its pages ran, attached to the report per test as `journey-reach`. The
// file running now owns what is recorded; a file's own beforeAll and afterAll hooks enter it first (below).
// The build on disk here, unless the stack serves the customer app from another folder (local-test-stack.mjs's
// customer-dist override): then no script can be placed, and each record says so (otherDist).
const servesOtherDist = !!process.env.LOCAL_STACK_CUSTOMER_DIST || existsSync(path.join(localStackState(), 'customer-dist.json'));
// Which of each Node service's own files ran (service-reach.mjs, a preload the stack starts every Node service with).
const stackCode = makeCodeReader(codeReachDir(localStackState()));
const reach = makeRecorder({
  root: ROOT,
  distDir: servesOtherDist ? null : path.join(ROOT, 'apps', 'customer', 'dist'),
  codeServices: () => stackCode.services(),
});
// Only main's runs feed the touched-journeys map, so a pull request's run turns the recording off (the stack's own switch).
const recordsReach = process.env[STACK_CODE_REACH_ENV] !== 'off';
let reachFile = 'outside-any-file';
// What the stack's services logged they served, read from their own logs at each read below (journey-reach.mjs).
const stackLogs = makeLogReader(path.join(localStackState(), 'logs'));
const enterReach = (file) => {
  partnerFile(file);
  reachFile = file;
  reach.enter(file);
  noted(() => screens.enter(file));
};
/** A file's first hook or test: the contexts an earlier file left open close first, read while that file still owns
 *  the records (journey-screens.mjs makeFileContexts), and then the records are this file's. */
const enterOwnFile = async (file) => {
  if (file !== reachFile) await fileContexts.enter(file, closeContextQuietly);
  enterReach(file);
};
const readLogs = () => noted(() => reach.served(stackLogs.read(), reachFile));
const noted = (fn) => {
  try {
    fn();
  } catch {
    /* recording never stops a request, a page or a test */
  }
};

// Every sign-in or sign-up a journey sends from Node, through any helper, names an account whose resting orders come down
// before the next file (stack.mjs recordSignIn). Browser pages are watched the same way (the `browser` fixture below).
const nodeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  try {
    recordSignIn(typeof input === 'string' ? input : input?.url, typeof init?.body === 'string' ? init.body : undefined);
  } catch {
    /* recording never stops a request */
  }
  noted(() => reach.request(reachFile, typeof input === 'string' ? input : (input?.url ?? String(input)), init?.method ?? input?.method));
  // The TEST partner bank's starts this file made, sent again first after a svc-bank restart, and each new one noted
  // (partner-start.mjs).
  const send = async () => {
    const res = await nodeFetch(input, init);
    await noteResponse(input, init, res);
    return res;
  };
  const due = beforeRequest(nodeFetch);
  return due ? due.then(send) : send();
};

/**
 * Each page's coverage of the customer app: Chromium's precise coverage with call counts, started before the page's
 * first navigation and read without a gap at every test's end and before the page or its context closes (CDP
 * Profiler.takePreciseCoverage reads and resets the counts). A page the app opened by itself (a popup) starts counting
 * only once it is seen, so one that asked the customer app for anything before then (its URL, or a request seen for it,
 * askedEarly) may have run customer code no count holds; it, and a page that closed or lost its session before it was
 * read, can't be read whole: each marks the record incomplete, which the map reads as reaching every source. A popup
 * that asked the customer app for nothing first ran none of its code before its count began (only the customer app's
 * scripts are placed), so it marks nothing. (Failure it prevents: J-merchant-02 and J-merchant-02-payouts open a
 * founder console file as a blob: tab, and every record of theirs was incomplete (popup) in all three main runs the
 * touched-journeys map was built from on 22 Nov 2026, 44964720047, 44960297816 and 44959368996, so every pull request ran
 * them.)
 */
const covered = new Map(); // page -> { cdp, gone, started }
const askedEarly = new WeakSet(); // pages that asked the customer app for something before their coverage started
async function startCoverage(page, { opened = false } = {}) {
  if (!recordsReach || covered.has(page)) return;
  const entry = { cdp: null, gone: false };
  covered.set(page, entry);
  page.on('close', () => {
    if (!entry.gone) reach.incomplete(reachFile, 'closed');
    covered.delete(page);
  });
  try {
    entry.cdp = await page.context().newCDPSession(page);
    await entry.cdp.send('Profiler.enable');
    await entry.cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
    entry.cdp.on('close', () => {
      if (!entry.gone) reach.incomplete(reachFile, 'detached');
    });
    entry.started = true;
    if (opened && (askedEarly.has(page) || reach.servesCustomer(page.url()))) reach.incomplete(reachFile, 'popup');
  } catch {
    reach.incomplete(reachFile, 'noStart');
  }
  page.on('websocket', (ws) => noted(() => reach.request(reachFile, ws.url(), 'WS')));
}
/** A built script's offset as its source file and line; its own address where the build has no map for it. */
function sourceOf(url, offset) {
  if (!URL.canParse(url)) return 'no address';
  const script = loadScript({ distDir: path.join(ROOT, 'apps', 'customer', 'dist'), scriptPath: new URL(url).pathname });
  const at = script.lines ? originalAt(script, offset) : null;
  return at ? `${at.source}:${at.line}` : `${new URL(url).pathname}:${offset}`;
}
async function readCoverage(page, { last = false } = {}) {
  const entry = covered.get(page);
  // A page that once gave no answer is frozen: it is not asked again, so each later close costs nothing.
  if (!entry?.cdp || entry.stuck) return;
  try {
    reach.coverage(reachFile, await takeCoverage(entry.cdp));
  } catch (error) {
    if (!entry.gone) reach.incomplete(reachFile, 'noRead');
    if (error?.stuck) {
      entry.stuck = true;
      // Its script is stopped to name what froze it, so the page closes: no later step may pass on a page it freed.
      // A page its script can't free is stuck in the browser's own work or blocked on a wait: its renderers say which,
      // over the time the script is given to stop, a new session says whether the browser or the page stopped answering,
      // and their stacks say what they wait on.
      const before = await processSampleOf(page);
      let ran = await ranWhileStuck(entry.cdp, error.asked, { where: sourceOf }).catch((e) => `not read: ${e.message}`);
      if (ran.startsWith('its script did not stop')) {
        ran += `; ${await processesOf(page, before)}`;
        ran += `; ${await sidesAnswering(() => page.context().newCDPSession(page)).catch((e) => `a new session not opened: ${e.message}`)}`;
        // Each process's stacks name what its kernel wait (futex_do_wait) waits on, in this Chromium's own offsets.
        if (before.list)
          ran += `; Chromium ${page.context().browser()?.version()}; ${await stacksWhileStuck(before.list).catch((e) => `stacks not read: ${e.message}`)}`;
      }
      console.error(`${path.basename(reachFile ?? '')}: a page froze; ${ran}`);
      if (!last) await page.close().catch(() => {});
    }
  }
  if (last) entry.gone = true;
}
/** The browser's processes while a page is frozen outside its script (coverage-read.mjs processesWhileStuck). */
const browserSessions = new WeakMap(); // browser -> its CDP session
function browserSessionOf(page) {
  const browser = page.context().browser();
  if (!browser) throw new Error('no browser');
  if (!browserSessions.has(browser)) browserSessions.set(browser, browser.newBrowserCDPSession());
  return browserSessions.get(browser);
}
async function processSampleOf(page) {
  try {
    return await processSample(await browserSessionOf(page));
  } catch (error) {
    return { error };
  }
}
async function processesOf(page, before) {
  try {
    if (before.error) throw before.error;
    return `processes ${await processesWhileStuck(await browserSessionOf(page), before)}`;
  } catch (error) {
    return `processes not read: ${error?.message ?? error}`;
  }
}
const readAll = (pages, opts) => Promise.all(pages.map((p) => readCoverage(p, opts)));

/**
 * Playwright's API requests (page.request and context.request, the `request` fixture, playwright.request.newContext)
 * fire no context `request` event and skip Node's fetch: get, post and the rest all go through the instance's `fetch`,
 * which records the URL it was given (when whole) and the URL the response came from.
 */
const watchedApi = new WeakSet();
function watchApi(api) {
  if (!api || typeof api.fetch !== 'function' || watchedApi.has(api)) return api;
  watchedApi.add(api);
  const fetchApi = api.fetch.bind(api);
  api.fetch = async (urlOrRequest, options = {}) => {
    const given = typeof urlOrRequest === 'string' ? urlOrRequest : urlOrRequest?.url?.();
    const m = options?.method ?? (typeof urlOrRequest === 'string' ? undefined : urlOrRequest?.method?.()) ?? 'GET';
    noted(() => reach.request(reachFile, given, m));
    const response = await fetchApi(urlOrRequest, options);
    noted(() => reach.request(reachFile, response.url(), m));
    return response;
  };
  return api;
}
function watchApiMaker(apiRequest) {
  if (!apiRequest || watchedApi.has(apiRequest)) return;
  watchedApi.add(apiRequest);
  const newContext = apiRequest.newContext.bind(apiRequest);
  apiRequest.newContext = async (...args) => watchApi(await newContext(...args));
}

// The customer app's screens each test showed, for the hosted beta's check (tooling/scripts/journey-screens.mjs). Each
// page belongs to the journey file whose test or hook opened its context, and records only that file's screens.
const screens = makeScreens((url) => reach.servesCustomer(url));
const fileContexts = makeFileContexts();
/** The journey file whose test or hook is running now, or null outside any (a worker fixture). */
const runningFile = () => {
  try {
    return base.info().file ?? null;
  } catch {
    return null;
  }
};
const watchScreens = (page) => noted(() => screens.watch(page, fileContexts.ownerOf(page.context())));

const creating = new WeakMap(); // context -> pages being made by our own newPage, not opened by the app
const watched = new WeakSet();
// The in-app moves each test made, for the hosted beta's reach check (tooling/scripts/journey-moves.mjs).
const moves = makeMoves((url) => reach.servesCustomer(url));
const watchMoves = (page) => noted(() => moves.watch(page));
function watchContext(context) {
  if (watched.has(context)) return context;
  watched.add(context);
  noted(() => fileContexts.opened(context, runningFile()));
  noted(() => watchApi(context.request));
  context.on('request', (req) => {
    recordSignIn(req.url(), req.postData() ?? undefined);
    noted(() => reach.request(reachFile, req.url(), req.method()));
    noted(() => {
      if (!reach.servesCustomer(req.url())) return;
      const page = req.frame().page(); // throws for a service worker's request, which no page made
      if (!covered.get(page)?.started) askedEarly.add(page);
    });
  });
  for (const page of context.pages()) {
    watchScreens(page);
    watchMoves(page);
  }
  context.on('page', (page) => {
    watchScreens(page);
    watchMoves(page);
    if (!(creating.get(context) > 0)) void startCoverage(page, { opened: true });
  });
  const newPage = context.newPage.bind(context);
  context.newPage = async (...args) => {
    creating.set(context, (creating.get(context) ?? 0) + 1);
    let page;
    try {
      page = await newPage(...args);
    } finally {
      creating.set(context, creating.get(context) - 1);
    }
    await startCoverage(page);
    const close = page.close.bind(page);
    page.close = async (...a) => {
      await readCoverage(page, { last: true });
      return close(...a);
    };
    return page;
  };
  const closeContext = context.close.bind(context);
  context.close = async (...a) => {
    await readAll(context.pages(), { last: true });
    return closeContext(...a);
  };
  return context;
}
const watchSignIns = watchContext;

/** Every context of a browser reports its sign-ins and its reach: its own newContext and newPage, and its close. */
function watchBrowser(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => watchContext(await newContext(...args));
  // browser.newPage(options) is a page in a context of its own, closed with the page: made here the same way, so counting
  // starts on about:blank, before its first navigation.
  browser.newPage = async (options) => {
    const context = watchContext(await newContext(options));
    const page = await context.newPage();
    const close = page.close.bind(page);
    page.close = async (...a) => {
      await close(...a);
      await closeContextQuietly(context);
    };
    return page;
  };
  const closeBrowser = browser.close.bind(browser);
  browser.close = async (...a) => {
    await readAll(
      browser.contexts().flatMap((c) => c.pages()),
      { last: true },
    );
    return closeBrowser(...a);
  };
  return browser;
}
const closeContextQuietly = async (context) => {
  try {
    await context.close();
  } catch {
    /* already closed */
  }
};

/** Playwright's chromium, whose launched browsers report like the fixture's (J-identity-08 launches its own). */
export const chromium = new Proxy(playwrightChromium, {
  get(target, prop, receiver) {
    if (prop === 'launch') return async (...args) => watchBrowser(await target.launch(...args));
    const v = Reflect.get(target, prop, receiver);
    return typeof v === 'function' ? v.bind(target) : v;
  },
});

/** Closes the founders' console contexts a journey file kept, and forgets its approver sessions. */
async function closeFounders(kept) {
  const consoles = [...kept.consoles.values()];
  kept.consoles.clear();
  kept.ops.clear();
  for (const held of consoles) await held.then(({ page }) => page.context().close()).catch(() => {});
}

/** The step picture's attachment name, as tooling/ci/step-pictures.mjs STEP_PICTURE reads it (a shard imports no judge file). */
const STEP_PICTURE = 'step-picture';

const extended = base.extend({
  // Every context a journey opens, through the `page` fixture or its own browser.newContext(), reports its sign-ins.
  browser: [
    async ({ browser }, use) => {
      await use(watchBrowser(browser));
    },
    { scope: 'worker' },
  ],
  // The worker's API request maker (the `request` fixture and playwright.request.newContext) reports its requests too.
  playwright: [
    async ({ playwright }, use) => {
      noted(() => watchApiMaker(playwright.request));
      await use(playwright);
    },
    { scope: 'worker' },
  ],
  context: async ({ context }, use) => {
    watchSignIns(context);
    await use(context);
  },
  // The founders' sessions, signed in once per journey file in this worker and kept for the file's steps
  // (garden/no-sign-in-in-step refuses a sign-in inside a step). Each founder sign-in sends an authenticator step no earlier
  // sign-in spent, so a sign-in per step could wait out a whole 30 s window inside the step's own time limit.
  //   founders.console(key)  founder `key` ('a' or 'b') signed in to the console, in a browser context of its own (its
  //                          cookies never meet the customer's): { page, founder: { userId, handle } }
  //   founders.ops()         the two founders' approver sessions on one gates context: { gates, ctx, sessions }
  // A sign-in that fails is not kept, so the next step signs in afresh and a refusal fails the step that met it.
  founderSessions: [
    async ({ browser }, use) => {
      const kept = { browser, file: null, consoles: new Map(), ops: new Map() };
      await use(kept);
      await closeFounders(kept);
    },
    { scope: 'worker' },
  ],
  founders: async ({ founderSessions: kept }, use, testInfo) => {
    if (kept.file !== testInfo.file) {
      await closeFounders(kept);
      kept.file = testInfo.file;
    }
    // One sign-in per key: a sign-in that failed is forgotten, so the next step signs in afresh.
    const once = (map, key, make) => {
      if (!map.has(key)) {
        const held = make();
        held.catch(() => map.delete(key));
        map.set(key, held);
      }
      return map.get(key);
    };
    await use({
      console: (key = 'a') =>
        once(kept.consoles, key, async () => {
          const context = await kept.browser.newContext();
          try {
            const page = await context.newPage();
            const { founderSignIn } = await import('./admin.mjs');
            return { page, founder: await founderSignIn(page, key, { fresh: true }) };
          } catch (error) {
            await context.close().catch(() => {});
            throw error;
          }
        }),
      ops: () =>
        once(kept.ops, 'pair', async () => {
          const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
          const ctx = await gates.makeContext({ log: () => {}, shareSessions: true });
          return { gates, ctx, sessions: await gates.approverSessions(ctx) };
        }),
    });
  },
  // No journey file leaves the shared world changed for the file after it: its resting orders, algos and bots come down,
  // and its TEST price moves are cleared, before the next file's first step (world-restore.mjs, journey-world.mjs).
  worldBetweenFiles: [
    async ({}, use, testInfo) => {
      await enterOwnFile(testInfo.file);
      await enterFile(testInfo.file);
      await use();
    },
    { auto: true, timeout: 150_000 },
  ],
  // What this test's file reached, read from every open page and attached (tooling/scripts/journey-reach.mjs). Records of
  // other files still waiting (a file's afterAll hooks, run after its last test) are attached here too, each naming its
  // own file. Never fails the test.
  // It takes `context`, so it ends before the test's own context closes and reads its pages while they are open.
  journeyReach: [
    async ({ context }, use, testInfo) => {
      void context;
      await use();
      if (!recordsReach) return;
      try {
        await readAll([...covered.keys()]);
        readLogs();
        await settleCode(stackCode, reach);
        for (const file of reach.files()) {
          const record = reach.take(file);
          if (record) await testInfo.attach(REACH_ATTACHMENT, { body: JSON.stringify(record), contentType: 'application/json' });
        }
      } catch {
        /* recording never fails a test */
      }
    },
    { auto: true },
  ],
  // The customer app's screens this test showed (journey-screens.mjs), on the test as its `beta screens` annotation, which
  // the verdict reads to name the steps on a screen the hosted beta hides. Never fails the test.
  betaScreens: [
    async ({ context }, use, testInfo) => {
      void context;
      const seen = screens.begin();
      try {
        await use();
      } finally {
        const note = screens.end(seen);
        if (note) testInfo.annotations.push(note);
      }
    },
    { auto: true },
  ],
  // The in-app moves this test made (journey-moves.mjs), on the test as its `beta moves` annotation, which the reach
  // check reads from passing steps to reach a room only a record the step made leads to. Never fails the test.
  betaMoves: [
    async ({ context }, use, testInfo) => {
      void context;
      const seen = moves.begin();
      try {
        await use();
      } finally {
        const note = moves.end(seen);
        if (note) testInfo.annotations.push(note);
      }
    },
    { auto: true },
  ],
  // The proof reader's picture of this step (tooling/ci/step-pictures.mjs): the whole page of this test's own page, taken
  // when the test calls `await stepPicture()` (or `stepPicture(otherPage)`) at the moment the step's state is on screen,
  // else as the test ended. A test that checks the step's state and then leaves it (clicks the link the step names, closes
  // the menu, goes on to another room) calls it before it leaves, or the end picture shows the page it went on to and the
  // reader answers NOT SHOWN (garden/step-picture-before-leaving). The first picture taken is the step's: a later call
  // takes none, and one that could not be taken leaves the end picture to try. A full page, since `screenshot: 'on'` alone
  // left the reader the 900-pixel window, taken from the top with no link focused (step-picture.mjs fromTop: a picture of a
  // scrolled page drew the bar that stays at the top over the content), unless that would close what the step shows open.
  // A test with no page of its own and no call (an API-only step, or one on its own
  // browser.newContext() pages) attaches none and keeps the end pictures. A picture never fails a test.
  // It takes `context`, so it ends before the test's own context closes; its own time, apart from the test's.
  stepPicture: [
    async ({ context }, use, testInfo) => {
      let taken = false;
      const take = async (page) => {
        if (taken || !page || page.isClosed()) return;
        const began = Date.now();
        try {
          // What readying did, kept on the test, so a picture read BROKEN says whether the page was left scrolled and why.
          testInfo.annotations.push({ type: 'step picture', description: await fromTop(page) });
          const file = testInfo.outputPath('step-picture.png');
          await takePicture(page, { path: file, timeout: 15_000 });
          await testInfo.attach(STEP_PICTURE, { path: file, contentType: 'image/png' });
          taken = true;
        } catch {
          /* a picture never fails a test; one that could not be taken leaves the end picture to try */
        }
        // The same page as text, beside its picture, for a reviewer that reads no pictures (step-picture.mjs pageText). By
        // path, so the report the judges read doesn't grow; none after a slow picture, so this fixture's 30 s never runs out.
        if (!taken || Date.now() - began > 20_000) return;
        try {
          const file = testInfo.outputPath('step-text.txt');
          await writeFile(file, await pageText(page));
          await testInfo.attach('step-text', { path: file, contentType: 'text/plain' });
        } catch {
          /* nor does its text */
        }
      };
      const ownPage = () =>
        context
          .pages()
          .filter((p) => !p.isClosed())
          .at(-1);
      await use((page = ownPage()) => take(page));
      await take(ownPage());
    },
    { auto: true, timeout: 30_000 },
  ],
  // No journey leaves the platform posting freeze on for the journeys after it (journey-freeze-guard.mjs).
  postingFreezeGuard: [
    async ({}, use, testInfo) => {
      await guardPostingFreeze({ title: testInfo.titlePath.slice(1).join(' › '), readPosting, lift, body: () => use() });
    },
    // Its own time, apart from the test's: a test that timed out inside its freeze is exactly the one to lift.
    { auto: true, timeout: 150_000 },
  ],
  // A test that fails fast ends after FAIL_FAST.testMs, unless it has a limit other than the project's: one set before this
  // runs (describe.configure, test.use, test.slow) is kept, and one set inside the test (test.setTimeout) comes after it.
  failFastStep: [
    async ({}, use, testInfo) => {
      const ordinary = testInfo.timeout === testInfo.project.timeout && testInfo.timeout > 0;
      if (ordinary && failsFast(FAST_PLAN, testInfo.title)) testInfo.setTimeout(FAIL_FAST.testMs);
      await use();
    },
    { auto: true },
  ],
  // ...and every page it opens, through the `page` fixture or its own browser.newContext(), waits FAIL_FAST.waitMs for an
  // action and FAIL_FAST.testMs for a navigation, unless the call names its own timeout (Playwright applies these two
  // options to each context the test creates).
  actionTimeout: async ({ actionTimeout }, use, testInfo) => use(failsFast(FAST_PLAN, testInfo.title) ? FAIL_FAST.waitMs : actionTimeout),
  navigationTimeout: async ({ navigationTimeout }, use, testInfo) =>
    use(failsFast(FAST_PLAN, testInfo.title) ? FAIL_FAST.testMs : navigationTimeout),
});

/**
 * A file's own `test.beforeAll` runs before any test-scoped fixture, so `worldBetweenFiles` alone would put back the last
 * file's world after this file's first hook had already acted (its account then counted as the last file's and its
 * orders taken down). Each beforeAll therefore enters its file first. Playwright reads a hook's fixtures from its source
 * text, so the wrapper answers with the hook's own; the hook's location in a report reads as this file.
 */
const beforeAll = extended.beforeAll;
extended.beforeAll = (...args) => {
  const hook = args.pop();
  const entered = async (fixtures, testInfo) => {
    // The restore gets its own time on top of the hook's, as the worldBetweenFiles fixture does.
    if (testInfo.timeout > 0) testInfo.setTimeout(testInfo.timeout + 150_000);
    await enterOwnFile(testInfo.file);
    await enterFile(testInfo.file);
    return hook(fixtures, testInfo);
  };
  entered.toString = () => hook.toString();
  return beforeAll(...args, entered);
};

/** A file's afterAll hooks run after its last test: what they reach is its own, read once they end and attached from the
 *  hook itself, which Playwright reports on the file's last test. (Failure it prevents: the record waited for the next
 *  test, and a shard's last file has none, so in main's run 44964720047 all 19 files whose afterAll record never came
 *  were the last in their shard; the touched-journeys map then reads each as reaching everything, every pull request ran
 *  them, and the longest of them, J-campaigns-18 and J-cex-spot-17, each held a shard of their own and ended the run.) */
/** The journey file (`*.pw.mjs`) whose loading registers a hook, from the call stack, or null. */
const registeringFile = () => {
  for (const line of String(new Error().stack).split('\n')) {
    const m = line.match(/(file:\/\/[^\s()]+?\.pw\.mjs|\/[^\s()]+?\.pw\.mjs)/);
    if (m) return m[1].startsWith('file:') ? fileURLToPath(m[1]) : m[1];
  }
  return null;
};
const afterAll = extended.afterAll;
extended.afterAll = (...args) => {
  // Its records say a file's afterAll record is due, so the map can tell when it never came (journey-reach.mjs).
  const from = registeringFile();
  if (from) noted(() => reach.declaresAfterAll(from));
  const hook = args.pop();
  const after = async (fixtures, testInfo) => {
    enterReach(testInfo.file);
    try {
      return await hook(fixtures, testInfo);
    } finally {
      if (recordsReach) {
        await readAll([...covered.keys()]).catch(() => {});
        readLogs();
        await settleCode(stackCode, reach);
        reach.afterAll(testInfo.file);
      }
      try {
        for (const file of reach.files()) {
          const record = reach.take(file);
          if (record) await testInfo.attach(REACH_ATTACHMENT, { body: JSON.stringify(record), contentType: 'application/json' });
        }
      } catch {
        /* recording never fails a hook */
      }
    }
  };
  after.toString = () => hook.toString();
  return afterAll(...args, after);
};

export const test = extended;
