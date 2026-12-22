import { test as base, expect as baseExpect, chromium as playwrightChromium } from '@playwright/test';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { guardPostingFreeze, postingFromHealth } from '../../../../tooling/scripts/journey-freeze-guard.mjs';
import { FAIL_FAST, failFastSteps, failsFast } from '../../../../tooling/scripts/journey-fail-fast.mjs';
import { makeFileContexts, makeScreens, servesCustomer } from '../../../../tooling/scripts/journey-screens.mjs';
import { makeMoves } from '../../../../tooling/scripts/journey-moves.mjs';
import { LEDGER, ROOT, recordSignIn } from './stack.mjs';
import { enterFile } from './world-restore.mjs';
import { beforeRequest, noteResponse, partnerFile } from './partner-start.mjs';
import { fromTop, pageText, takePicture } from './step-picture.mjs';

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

// The journey file running now: a file's own beforeAll and afterAll hooks enter it first (below).
let currentFile = 'outside-any-file';
const noteFile = (file) => {
  partnerFile(file);
  currentFile = file;
  noted(() => screens.enter(file));
};
/** A file's first hook or test: the contexts an earlier file left open close first (journey-screens.mjs
 *  makeFileContexts), and then this file is the one running. */
const enterOwnFile = async (file) => {
  if (file !== currentFile) await fileContexts.enter(file, closeContextQuietly);
  noteFile(file);
};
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

// The customer app's screens each test showed, for the hosted beta's check (tooling/scripts/journey-screens.mjs). Each
// page belongs to the journey file whose test or hook opened its context, and records only that file's screens.
const screens = makeScreens(servesCustomer);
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

const watched = new WeakSet();
// The in-app moves each test made, for the hosted beta's reach check (tooling/scripts/journey-moves.mjs).
const moves = makeMoves(servesCustomer);
const watchMoves = (page) => noted(() => moves.watch(page));
function watchContext(context) {
  if (watched.has(context)) return context;
  watched.add(context);
  noted(() => fileContexts.opened(context, runningFile()));
  context.on('request', (req) => {
    recordSignIn(req.url(), req.postData() ?? undefined);
  });
  for (const page of context.pages()) {
    watchScreens(page);
    watchMoves(page);
  }
  context.on('page', (page) => {
    watchScreens(page);
    watchMoves(page);
  });
  return context;
}
const watchSignIns = watchContext;

/** Every context of a browser reports its sign-ins: its own newContext and newPage. */
function watchBrowser(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => watchContext(await newContext(...args));
  // browser.newPage(options) is a page in a context of its own, closed with the page: made here the same way.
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

/** The step picture's attachment name in a journey's report. */
const STEP_PICTURE = 'step-picture';

const extended = base.extend({
  // Every context a journey opens, through the `page` fixture or its own browser.newContext(), reports its sign-ins.
  browser: [
    async ({ browser }, use) => {
      await use(watchBrowser(browser));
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
  // The proof reader's picture of this step in the run's report: the whole page of this test's own page, taken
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

/** A file's afterAll hooks run after its last test, and what they open is still that file's. */
const afterAll = extended.afterAll;
extended.afterAll = (...args) => {
  const hook = args.pop();
  const after = (fixtures, testInfo) => {
    noteFile(testInfo.file);
    return hook(fixtures, testInfo);
  };
  after.toString = () => hook.toString();
  return afterAll(...args, after);
};

export const test = extended;
