// The TEST content the tester profile's seed service makes, on the journeys stack: made once per file, and read back.
// Shared by J-home-ia-11.pw.mjs and J-home-ia-11-refused.pw.mjs.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from './journey.mjs';
import { FOUNDER_VAULT_NAME } from '../../../../tooling/scripts/local-test-founders.mjs';
import { localStackState } from '../../../../tooling/scripts/local-test-state.mjs';
import { NOTICE_DRAIN_MINUTES } from './notices.mjs';
import { restartService } from './stack.mjs';
import { composeSteps, run, seedService } from './tester-compose.mjs';
import { venueForThisFile } from './venue.mjs';

// The stack's own rule for its state folder (LOCAL_STACK_STATE, else per user, else /var/lib as root).
export const STATE = localStackState();
export const SEED_ENTRY = 'tooling/scripts/local-tester-seed.mjs';
const NOTICE_MINUTES = String(NOTICE_DRAIN_MINUTES - 2);

/** Home's bell, pressed: the inbox's rows, one tap from Home's one-row card. */
export async function openBell(page) {
  await page.getByTestId('tb-bell').click();
  const inbox = page.getByTestId('nf-pop');
  await expect(inbox.getByTestId('nf-row').first()).toBeVisible();
  return inbox;
}

/** The founder vault on this stack (founders.json): the founders' sign-in details, which no page may show. */
export function vault() {
  return JSON.parse(readFileSync(path.join(STATE, FOUNDER_VAULT_NAME), 'utf8'));
}

/** The TEST content steps the seed service's command names, each `<script> <command>`: the ones of the script it ends with. */
function contentSteps() {
  const steps = composeSteps(seedService()?.block ?? '');
  return steps.filter((step) => step.split(' ')[0] === steps.at(-1).split(' ')[0]);
}
export const seedStatus = () =>
  run(`tooling/scripts/${contentSteps().at(-1).split(' ')[0]}`, ['status', '--state', STATE], { LOCAL_TEST: '1' });
export const withoutClock = (out) => out.replace(/^as of .*$/m, '');

/** What the seed made, read back by `status` (which must exit 0 with its header), without its clock line. */
export function seedContent() {
  const read = seedStatus();
  expect(read.status, read.out).toBe(0);
  expect(read.out).toMatch(/^LOCAL TEST content$/m);
  return withoutClock(read.out);
}

// The seed service's own entrypoint (local-tester-seed.mjs), run with the TEST content steps its compose command names
// (apply, home, status), on a test build, with its compose environment's LOCAL_STACK_STATE and NODE_ENV. Its founder
// steps (init, enrol) are not run here: the journeys stack enrols its
// founder pair itself (local-test-stack.mjs, through the founder seed's own enrolment), and `init` refuses a machine that
// already has founder files, so #1 reads the pair back instead. The journeys stack loads the TEST content with `apply`
// alone, which makes no Home content, so every other journey starts from an empty notice board (J-home-ia-06). Here the
// notice is open for NOTICE_MINUTES rather than the tester's 30 days, inside the NOTICE_DRAIN_MINUTES that J-home-ia-06
// waits for leftover notices, so in either order in a shard it waits this one out. The seed publishes it last, after the
// TEST money and its inbox row. The run may take as long as `home`'s own wait (150 s for the row).
export function runSeed() {
  // As the service runs it: the state folder from LOCAL_STACK_STATE and NODE_ENV development (its compose environment).
  return run(
    SEED_ENTRY,
    [...contentSteps(), '--notice-minutes', NOTICE_MINUTES],
    { APP_ENV: 'test', NODE_ENV: 'development', LOCAL_STACK_STATE: STATE },
    { timeout: 7 * 60_000 },
  );
}

/** Runs the seed before the file's first test. Answers a function that gives that run: { status, out }. */
export function seedForThisFile(test) {
  let seedRun;
  // The tester's TEST adapters, on for this file and put back after it (the journeys stack starts with them off): svc-trade's
  // user-venue door and its TEST venue, where founder a's TEST wallet has its venue funds, and svc-ops' TEST price list
  // (USDC and USDT at 1), which Home's total values them at. Both before the seed runs, so `home` reaches the venue.
  venueForThisFile(test);
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    await restartService('ops', { LOCAL_STACK_VALUATION_PRICES: 'test' });
  });
  test.afterAll(async () => {
    test.setTimeout(240_000);
    await restartService('ops', { LOCAL_STACK_VALUATION_PRICES: null });
  });
  test.beforeAll(() => {
    test.setTimeout(8 * 60_000);
    seedRun = runSeed();
  });
  return () => seedRun;
}
