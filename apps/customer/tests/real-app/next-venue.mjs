import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { api, journeyState, restartService, restartWithSetting, signOutBrowser } from './stack.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { testDeposit, testVenue, venueForThisFile } from './venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';

export const FRONT = 'LOCAL_STACK_NEXT_FRONT';
const AS_HYPERLIQUID = { tradesSignedBy: 'session_key', exitsWithEntry: true, cancelsPerAction: 20 };
export const START = '1000';
export function nextVenue(name) {
  const run = journeyState(`next-${name}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

  test.describe.configure({ mode: 'default' });
  venueForThisFile(test);
  /** TEST setup: two people, and only the first one's account is on the server's list for the new front. */
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    if (!(process.env.JOURNEY_RUN_ID && run.read().listed)) {
      const page = await browser.newPage();
      try {
        const listed = await signUp(page, 'nextyes', { landing: '/verification' });
        await signOutBrowser(page.context());
        const other = await signUp(page, 'nextno', { landing: '/verification' });
        run.reset({ listed: { ...listed, userId: (await api(listed)).userId }, other });
      } finally {
        await page.close();
      }
    }
    expect((await testVenue('/test/switches', AS_HYPERLIQUID)).body).toMatchObject(AS_HYPERLIQUID);
    for (const symbol of ['BTC-PERP', 'ETH-PERP'])
      expect((await testVenue('/test/market-triggers', { symbol, sources: ['mark'] })).status).toBe(200);
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
    restartWithSetting('identity', FRONT, run.read().listed.userId);
  });
  test.afterAll(async () => {
    test.setTimeout(120_000);
    restartWithSetting('identity', FRONT, null);
  });

  return run;
}

/** TEST setup: a new wallet with TEST money at the exchange, and the leverage that exchange wants set before an order. */
export async function wallet(market) {
  const privateKey = testWalletKey();
  const key = privateKeyToAccount(privateKey);
  const owner = key.address.toLowerCase();
  const venue = await venueNow();
  expect(await testDeposit(owner, 'USDC', START, `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  await signedOnVenue(venue, key, { kind: 'update_leverage', symbol: market, leverageBps: 50_000, marginMode: 'isolated' });
  return { privateKey, owner };
}
