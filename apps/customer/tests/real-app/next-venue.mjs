import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { signUpViaApi } from './desk.mjs';
import { journeyState, restartService } from './stack.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { testDeposit, testVenue, venueForThisFile } from './venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';

const AS_HYPERLIQUID = { tradesSignedBy: 'session_key', exitsWithEntry: true, cancelsPerAction: 20 };
export const START = '1000';
export function nextVenue(name, { secondUser = false } = {}) {
  const run = journeyState(`next-${name}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

  test.describe.configure({ mode: 'default' });
  venueForThisFile(test);
  /** TEST setup: one person (plus a second when `secondUser` is requested), created through Edge's real identity API. */
  test.beforeAll(async () => {
    test.setTimeout(300_000);
    const saved = run.read();
    if (!(process.env.JOURNEY_RUN_ID && saved.listed && (!secondUser || saved.other))) {
      const listed = await signUpViaApi('nextyes');
      const other = secondUser ? await signUpViaApi('nextno') : undefined;
      run.reset(other ? { listed, other } : { listed });
    }
    expect((await testVenue('/test/switches', AS_HYPERLIQUID)).body).toMatchObject(AS_HYPERLIQUID);
    for (const symbol of ['BTC-PERP', 'ETH-PERP'])
      expect((await testVenue('/test/market-triggers', { symbol, sources: ['mark'] })).status).toBe(200);
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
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
