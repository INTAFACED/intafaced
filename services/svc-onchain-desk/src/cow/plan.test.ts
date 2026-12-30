import { planSchema } from '@intafaced/onchain-desk-contract';
import { decodeAbiParameters, encodeAbiParameters, parseAbiParameters, toHex, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { TOKENS, type Token } from '../chain/network.js';
import { planView, type Plan } from '../store/views.js';
import {
  encodeRepeat,
  encodeStop,
  endOf,
  leastOf,
  makeRepeat,
  makeStop,
  planId,
  readTerms,
  STOP_ORDER,
  worthAt,
  type RepeatTerms,
  type StopTerms,
} from './plan.js';

const [USDC, WETH] = TOKENS as [Token, Token];
const OURS = { address: '0x00000000000000000000000000000000000e9ea7' as Address, maxOpenFor: 86_400, maxToleranceBps: 500 };
const ME: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const read = (handler: Address, staticInput: Hex) => readTerms({ handler, salt: toHex(1n, { size: 32 }), staticInput }, [OURS]);
const appData = toHex(7n, { size: 32 });
const whole = (low: number, high: number) => low + Math.floor(Math.random() * (high - low + 1));
const large = (digits: number) => BigInt(Array.from({ length: whole(1, digits) }, () => whole(0, 9)).join('')) + 1n;

const repeat = () => {
  const every = whole(300, 90_000);
  const c = {
    sell: USDC,
    buy: WETH,
    receiver: ME,
    sellPerPart: large(18),
    leastPerPart: large(20),
    parts: whole(1, 1_000),
    firstAt: whole(1_700_000_000, 1_900_000_000),
    every,
    openFor: whole(1, Math.min(every, 86_400)),
    toleranceBps: whole(0, 500),
    appData,
  };
  return makeRepeat(Math.random() < 0.5 ? c : { ...c, sell: WETH, buy: USDC }, OURS);
};
function stop(): StopTerms {
  for (;;) {
    const [sell, buy] = Math.random() < 0.5 ? [WETH, USDC] : [USDC, WETH];
    const c = { sell, buy, receiver: ME, sellAmount: large(24), trigger: large(24), validTo: whole(1_700_000_000, 4_294_967_295), appData };
    try {
      return makeStop({ ...c, leastAmount: leastOf(worthAt(c), whole(0, 9_999)) });
    } catch {
      // It would bring nothing.
    }
  }
}
/** As the wallet's page would show it. */
function shown(terms: ({ kind: 'repeat' } & RepeatTerms) | ({ kind: 'stop' } & StopTerms), sell: Token, buy: Token) {
  const params = { handler: OURS.address, salt: appData, staticInput: '0x' as Hex };
  const parts = Array.from({ length: terms.kind === 'stop' ? 1 : terms.parts }, (_, i) => ({
    number: i + 1,
    from: 0,
    to: endOf(terms),
    state: 'open' as const,
    funded: false,
    fill: null,
  }));
  const perPart = terms.kind === 'stop' ? terms.sellAmount : terms.sellPerPart;
  const plan: Plan = {
    id: planId(params),
    schedule: null,
    account: ME,
    wallet: ME,
    params,
    terms,
    sell,
    buy,
    perPart,
    parts,
    canTrade: true,
    agreed: true,
    settling: false,
    settled: false,
    holds: true,
    held: 0n,
    unsure: false,
    fetches: true,
    canSpend: true,
    block: 0n,
    tx: appData,
    document: null,
  };
  return planSchema.safeParse(planView(plan, null));
}

describe('reading an order back from the chain', () => {
  it('knows every order that this desk makes, and every one it knows can be shown', () => {
    for (let i = 0; i < 2_000; i++) {
      const [a, b] = [repeat(), stop()];
      const [gotA, gotB] = [read(OURS.address, encodeRepeat(a)), read(STOP_ORDER, encodeStop(b))];
      expect(gotA).toEqual({ kind: 'repeat', ...a });
      expect(gotB).toEqual({ kind: 'stop', ...b });
      const sides = (t: { sellToken: Address }) => (t.sellToken === USDC.address ? ([USDC, WETH] as const) : ([WETH, USDC] as const));
      expect(shown(gotA!, ...sides(a)).error).toBeUndefined();
      expect(shown(gotB!, ...sides(b)).error).toBeUndefined();
    }
  });

  it.each<[string, Partial<StopTerms>]>([
    ['that asks for more than its trigger is worth', { leastAmount: 1_800_000_001n }],
    ['that asks for nothing', { leastAmount: 0n }],
    ['with a trigger of zero', { trigger: 0n }],
    ['with a larger trigger than our contract takes', { trigger: 2n ** 128n }],
    ['that sells nothing', { sellAmount: 0n }],
    ['that sells more than our contract takes', { sellAmount: 2n ** 112n }],
    ['of one token into itself', { buyToken: WETH.address }],
    ['of a token that is not listed', { sellToken: ME }],
  ])('leaves out a stop %s', (_what, change) => {
    const mine = makeStop({
      sell: WETH,
      buy: USDC,
      receiver: ME,
      sellAmount: 10n ** 18n,
      leastAmount: 1_746_000_000n,
      trigger: 1_800n * 10n ** 18n,
      validTo: 1_900_000_000,
      appData,
    });
    expect(read(STOP_ORDER, encodeStop(mine))).not.toBeNull();
    expect(read(STOP_ORDER, encodeStop({ ...mine, ...change }))).toBeNull();
  });

  it.each<[string, Partial<RepeatTerms>]>([
    ['with a tolerance over a hundred percent', { toleranceBps: 20_000 }],
    ['with more tolerance than our contract allows', { toleranceBps: 501 }],
    ['with too many parts', { parts: 1_001 }],
    ['without parts', { parts: 0 }],
    ['that is open for longer than until the next part', { openFor: 3_601 }],
    ['that is never open', { openFor: 0 }],
    ['that sells nothing', { sellPerPart: 0n }],
    ['that ends after the last second there is', { firstAt: 4_294_967_000 }],
    ['of a token that is not listed', { buyToken: ME }],
  ])('leaves out a repeated order %s', (_what, change) => {
    const mine = makeRepeat(
      {
        sell: USDC,
        buy: WETH,
        receiver: ME,
        sellPerPart: 100n,
        leastPerPart: 1n,
        parts: 3,
        firstAt: 1_800_000_000,
        every: 3_600,
        openFor: 3_600,
        toleranceBps: 100,
        appData,
      },
      OURS,
    );
    expect(read(OURS.address, encodeRepeat(mine))).not.toBeNull();
    expect(read(OURS.address, encodeRepeat({ ...mine, ...change }))).toBeNull();
  });

  it('leaves out bytes in front of, behind or between the terms', () => {
    const given = encodeStop(stop());
    expect(read(STOP_ORDER, given)).not.toBeNull();
    for (const other of [`${given}00`, `${given}${'00'.repeat(32)}`, `0x${given.slice(4)}`, given.slice(0, -2), '0x'] as Hex[])
      expect(read(STOP_ORDER, other)).toBeNull();
    // The same terms by another contract, as other apps make them.
    expect(read(ME, given)).toBeNull();
    // An address of 20 bytes with something in the 12 before it.
    const words = parseAbiParameters('bytes32, bytes32, bytes32, uint256, uint256, uint256, bytes32, bytes32');
    const parts = [...decodeAbiParameters(words, given)] as [Hex, ...unknown[]];
    parts[0] = `0x01${parts[0].slice(4)}`;
    expect(read(STOP_ORDER, encodeAbiParameters(words, parts as never))).toBeNull();
  });
});
