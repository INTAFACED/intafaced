// World: restart, stack
import { appendFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { signUpViaApi } from './desk.mjs';
import { answer, closeAll, fillTicket, openToTrade, positionsShown, review, send, theTrade, windowsAway } from './next-front.mjs';
import { ROOT, toolAwaited } from './stack.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { venueForThisFile } from './venue.mjs';

const VENUE = 'practice-test';
venueForThisFile(test, VENUE);

// On this stack the TEST chain lives in the process that was replaced (on the beta it has its own). The next file may need one.
test.afterAll(async () => {
  test.setTimeout(240_000);
  await toolAwaited('local-test-stack.mjs', 'start', '--no-admin');
});

const market = 'BTC-PERP';
const SOON = { timeout: 45_000 };
const door = path.join(ROOT, 'node_modules', '.cache', 'update-door');

/** The beta's own move to a new version, on this stack, with the settings its services were started with. */
async function moveToNewBuild() {
  process.env.LOCAL_STACK_USER_VENUE = VENUE;
  try {
    return await toolAwaited('local-test-stack.mjs', 'switch', '--pause', door);
  } finally {
    delete process.env.LOCAL_STACK_USER_VENUE;
  }
}

// Catches: an update that leaves a tester waiting. On 26 December the beta loaded its new version only once the old one was gone, 21
// seconds behind a shut door.
test('a new build of everything takes over in seconds, and an open trade is still there and closes once (money)', async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1920, height: 945 });
  const who = await signUpViaApi('nextupdate');
  await openToTrade(page, who, testWalletKey());
  await fillTicket(page, { market, side: 'long', size: '0.01', stop: '55000' });
  const buy = theTrade(page);
  expect(await review(buy)).toMatchObject({ sends: true });
  await send(buy);
  expect(await answer(buy)).toMatchObject({ result: 'accepted' });
  await windowsAway(page);
  // The list hears of the trade a moment after the order's own answer.
  await expect.poll(() => positionsShown(page), SOON).toMatchObject([{ market, side: 'long' }]);
  const held = await positionsShown(page);
  expect(held).toMatchObject([{ market, side: 'long' }]);

  // Every service stands on this package, so all of them have to move.
  appendFileSync(path.join(ROOT, 'packages', 'telemetry', 'dist', 'index.js'), '\n// another build\n');
  const said = await moveToNewBuild();
  rmSync(door, { force: true });
  const shut = Number(/the door was shut for ([\d.]+) s/.exec(said)?.[1]);
  console.log(`door shut for ${shut} s`);
  expect(said).toMatch(/switch: .*identity.*trade.*edge/);
  // An order waits 8 seconds at the door and then says it wasn't sent.
  expect(shut, said).toBeLessThan(8);

  // The same open page, which nobody reloaded.
  await expect.poll(() => positionsShown(page), SOON).toEqual(held);
  const close = closeAll(page, market);
  expect(await review(close)).toMatchObject({ sends: true });
  await send(close);
  await expect.poll(() => positionsShown(page), SOON).toBe('none');
});
