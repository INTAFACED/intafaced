import { test as base, chromium as playwrightChromium } from '@playwright/test';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { guardPostingFreeze, postingFromHealth } from '../../../../tooling/scripts/journey-freeze-guard.mjs';
import { makeFileContexts } from '../../../../tooling/scripts/journey-file-contexts.mjs';
import { LEDGER, ROOT, recordSignIn } from './stack.mjs';
import { enterFile } from './world-restore.mjs';
import { beforeRequest, noteResponse, partnerFile } from './partner-start.mjs';
import { fromTop, pageText, takePicture } from './step-picture.mjs';
import { workerApproverSessions } from './worker-approvers.mjs';
import { opens } from './opens.mjs';
import { pageLog } from './page-log.mjs';

// Every journey imports `test` (and `expect`) from here, never from '@playwright/test' directly
// (tooling/scripts/journey-freeze-guard.test.mjs fails a file that does). Everything else is Playwright's own.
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

// The journey file running now: a file's own beforeAll and afterAll hooks enter it first (below).
let currentFile = 'outside-any-file';
const noteFile = (file) => {
  partnerFile(file);
  currentFile = file;
};
/** A file's first hook or test: the contexts an earlier file left open close first
 *  (journey-file-contexts.mjs), and then this file is the one running. */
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

// Each context belongs to the journey file whose test or hook opened it (tooling/scripts/journey-file-contexts.mjs).
const fileContexts = makeFileContexts();
/** The journey file whose test or hook is running now, or null outside any (a worker fixture). */
const runningFile = () => {
  try {
    return base.info().file ?? null;
  } catch {
    return null;
  }
};

const pages = pageLog();
const watched = new WeakSet();
async function watchContext(context) {
  if (watched.has(context)) return context;
  watched.add(context);
  noted(() => fileContexts.opened(context, runningFile()));
  context.on('request', (req) => {
    recordSignIn(req.url(), req.postData() ?? undefined);
  });
  if (context.browser()?.browserType().name() === 'webkit') provesNewTabs(context);
  await pages.hears(context);
  return context;
}

/** Each new tab of this WebKit context has opened a page before a walk gets it (opens.mjs). What it took is kept with the test. */
function provesNewTabs(context) {
  const newPage = context.newPage.bind(context);
  const say = (what) =>
    noted(() => {
      console.log(what);
      base.info().annotations.push({ type: 'a new tab that did not open', description: what });
    });
  context.newPage = async () => opens(await newPage(), say);
}
const watchSignIns = watchContext;

/** Every context of a browser reports its sign-ins: its own newContext and newPage. */
function watchBrowser(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => watchContext(await newContext(...args));
  // browser.newPage(options) is a page in a context of its own, closed with the page: made here the same way.
  browser.newPage = async (options) => {
    const context = await watchContext(await newContext(options));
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

/** Renew a kept console session once fewer than 6 minutes remain before its 15-minute access token expires. */
const CONSOLE_RENEW_BUFFER_MS = 6 * 60_000;

async function readConsoleExpiry(context, base) {
  try {
    const res = await context.request.get(`${base}/api/session`, { maxRedirects: 0 });
    if (!res.ok()) return NaN;
    const session = await res.json();
    return typeof session?.expiresAt === 'string' ? Date.parse(session.expiresAt) : NaN;
  } catch {
    return NaN;
  }
}

/** Closes the founders' console contexts a journey file kept, and clears the file's ops handle (worker approvers stay cached). */
async function closeFounders(kept) {
  const consoles = [...kept.consoles.values()];
  kept.consoles.clear();
  kept.ops.clear();
  for (const held of consoles) await held.then(({ page }) => page.context().close()).catch(() => {});
}

/** The step picture's attachment name. */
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
    await watchSignIns(context);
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
    const openConsole = async (key) => {
      const context = await kept.browser.newContext();
      try {
        const page = await context.newPage();
        const { ADMIN, founderSignIn } = await import('./admin.mjs');
        const founder = await founderSignIn(page, key, { fresh: true });
        return { page, founder, expiresAtMs: await readConsoleExpiry(context, ADMIN) };
      } catch (error) {
        await context.close().catch(() => {});
        throw error;
      }
    };
    const renewConsole = async (entry, key) => {
      if (entry.page.isClosed()) return openConsole(key);
      try {
        const { ADMIN, founderSignIn } = await import('./admin.mjs');
        const founder = await founderSignIn(entry.page, key, { fresh: true });
        return { page: entry.page, founder, expiresAtMs: await readConsoleExpiry(entry.page.context(), ADMIN) };
      } catch (error) {
        await entry.page
          .context()
          .close()
          .catch(() => {});
        throw error;
      }
    };
    await use({
      console: async (key = 'a') => {
        const held = once(kept.consoles, key, () => openConsole(key));
        let entry = await held;
        if (entry.page.isClosed() || !Number.isFinite(entry.expiresAtMs) || entry.expiresAtMs - Date.now() <= CONSOLE_RENEW_BUFFER_MS) {
          if (kept.consoles.get(key) === held) {
            const renewed = renewConsole(entry, key);
            renewed.catch(() => {
              if (kept.consoles.get(key) === renewed) kept.consoles.delete(key);
            });
            kept.consoles.set(key, renewed);
          }
          entry = await kept.consoles.get(key);
        }
        return { page: entry.page, founder: entry.founder };
      },
      ops: () => once(kept.ops, 'pair', () => workerApproverSessions()),
    });
  },
  // No journey file leaves the shared world changed for the file after it: its resting orders, algos and bots come down
  // before the next file's first step (world-restore.mjs, journey-world.mjs).
  worldBetweenFiles: [
    async ({}, use, testInfo) => {
      await enterOwnFile(testInfo.file);
      await enterFile(testInfo.file);
      await use();
      // This fixture ends among the last, so it knows how the walk ended. One that failed says what its pages went through (page-log.mjs).
      const told = pages.told();
      if (testInfo.status !== testInfo.expectedStatus && told.length) console.log(`What the pages went through:\n${told.join('\n')}`);
    },
    { auto: true, timeout: 150_000 },
  ],
  // This step's picture, kept with the run: the whole page of this test's own page, taken
  // when the test calls `await stepPicture()` (or `stepPicture(otherPage)`) at the moment the step's state is on screen,
  // else as the test ended. A test that checks the step's state and then leaves it (clicks the link the step names, closes
  // the menu, goes on to another room) calls it before it leaves, or the end picture shows the page it went on to
  // (garden/step-picture-before-leaving). The first picture taken is the step's: a later call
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
