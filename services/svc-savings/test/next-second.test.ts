import { DEPLOYER, PRACTICE_PRICE_ABI, PRICE_PLACE } from '@intafaced/savings-pool';
import { createTestClient, encodeFunctionData, http } from 'viem';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { startChain, type Chain } from './support/chain.js';

let chain: Chain;
beforeAll(async () => {
  chain = await startChain();
});
afterAll(() => {
  vi.restoreAllMocks();
  chain?.stop();
});
const say = (price: bigint) =>
  chain.stranger(PRICE_PLACE.address, encodeFunctionData({ abi: PRACTICE_PRICE_ABI, functionName: 'say', args: [price] }));

// Catches: a story that fails by the clock (#22389). Writing the same second again costs less than writing the next one, and a second can begin after the network was asked what it costs.
it('what a stranger sends lands, also when a new second begins while it is on its way', async () => {
  await chain.stranger(DEPLOYER, PRICE_PLACE.deployment);
  await say(97_000_000n);
  const clock = createTestClient({ mode: 'anvil', transport: http(chain.url) });
  const real = globalThis.fetch;
  let asked = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (to, how) => {
    const answer = await real(to, how);
    if (typeof how?.body === 'string' && how.body.includes('"eth_estimateGas"')) {
      asked++;
      await clock.increaseTime({ seconds: 1 });
    }
    return answer;
  });
  await say(100_000_000n);
  expect(asked).toBe(1);
  const [, price] = await chain.read.readContract({
    address: PRICE_PLACE.address,
    abi: PRACTICE_PRICE_ABI,
    functionName: 'latestRoundData',
  });
  expect(price).toBe(100_000_000n);
});
