import { decodeFunctionData, getAddress, maxUint256, toHex, zeroHash, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../examples.js';
import { NETWORK } from '../network.js';
import { madePlan } from '../sample.js';
import type { WalletView } from '../schemas.js';
import { ACCOUNTS_ABI, COMPOSABLE_ABI, TOKEN_ABI } from './abi.js';
import { hexOf } from './hex.js';
import { homeWithoutUs, wayHome, wayHomeOf } from './home.js';
import { throughAccount, transferCall } from './plans.js';

const { cow, tokens } = NETWORK;
const wallet: Address = '0x00000000000000000000000000000000000000a5';
const number = (i: number): Hex => toHex(i + 1, { size: 32 });

// Catches: for some wallets the gap for the amount one place too early, so that what a person sends without us is refused or goes to another address
// (#20418).
it('fits the amount into the way home of every wallet, however its address ends', () => {
  const endings = Array.from({ length: 256 }, (_, i) => toHex(i, { size: 1 }).slice(2));
  const wallets = [...endings, 'a5a5', 'a5'.repeat(20), '5a5a', '0a5a'].map((end): Address =>
    getAddress(`0x${end.padStart(40, '38f950e6f0d2bdc265b93600718f358d915541f4')}`),
  );
  const wrong = wallets.filter((of) =>
    tokens.some(({ address: token }) =>
      [1n, 1_746_000_000n, 2n ** 128n - 1n].some((units) => {
        const { before, after } = homeWithoutUs(token, of);
        return `${before}${toHex(units, { size: 32 }).slice(2)}${after}` !== throughAccount([transferCall(token, { to: of, units })]);
      }),
    ),
  );
  expect(wrong).toEqual([]);
});

/** Everything that these steps do, one line for each call. */
const does = (end: WalletView['withoutUs']['end']): string[] =>
  end.flatMap((step) => {
    expect([step.value, step.onlyIf]).toEqual(['0', null]);
    const open = (who: string, target: string, data: Hex): string => {
      if (target === cow.composable) {
        const { functionName, args } = decodeFunctionData({ abi: COMPOSABLE_ABI, data });
        return `${who} ${functionName} ${String(args[0])}`;
      }
      const token = tokens.find((t) => t.address === target);
      expect(token, `${target} is one of the coins`).toBeDefined();
      const { functionName, args } = decodeFunctionData({ abi: TOKEN_ABI, data });
      return `${who} ${functionName} ${token?.symbol} ${args.join(' ')}`;
    };
    if (step.to !== cow.accounts) return [open('wallet', step.to, hexOf(step.data))];
    const { functionName, args } = decodeFunctionData({ abi: ACCOUNTS_ABI, data: hexOf(step.data) });
    if (functionName !== 'executeOwnHooks') throw new Error(functionName);
    return args[0].map((c) => {
      expect([c.value, c.allowFailure, c.isDelegateCall]).toEqual([0n, false, false]);
      return open('account', c.target, c.callData);
    });
  });
const nothingLeft = [
  ...['account', 'wallet'].flatMap((who) => tokens.map((t) => `${who} approve ${t.symbol} ${cow.vaultRelayer} 0`)),
  ...tokens.map((t) => `wallet approve ${t.symbol} ${cow.poller} 0`),
  `account setRoot ${zeroHash}`,
];

describe('the way home without us', () => {
  // Catches: a permission that stays, so that an order which was signed or runs still trades after somebody ended everything. And of many orders some that
  // are left out, or a transaction with all of them that no block takes.
  it.each([0, 1, 40, 41, 80, 500])('of %i orders takes out each, in pieces that go through, and leaves no permission', (many) => {
    const ids = Array.from({ length: many }, (_, i) => number(i));
    const { end } = wayHome(wallet, [...ids, ...ids.slice(0, 3)]);
    expect(does(end).toSorted()).toEqual([...nothingLeft, ...ids.map((id) => `account remove ${id}`)].toSorted());
    expect(end).toHaveLength(4 + Math.max(1, Math.ceil(many / 40)));
    // What lets nothing trade any more comes with the very first.
    expect(does(end.slice(0, 1))).toEqual(expect.arrayContaining(nothingLeft.filter((x) => x.startsWith('account'))));
    for (const step of end) expect(step.data.length).toBeLessThan(40_000);
  });
});

describe('the way home that the app makes', () => {
  const plan = madePlan(EXAMPLES.plans.weekly);
  const [stranger, other] = [`0x${'ee'.repeat(20)}` as const, number(700)];
  const view: WalletView = { ...EXAMPLES.wallet.running, plans: [plan], elsewhere: [{ id: other, handler: stranger, transaction: null }] };
  const honest: WalletView = { ...view, withoutUs: wayHome(wallet, [hexOf(plan.id), other]) };

  it('is the one that an honest service names, and more orders of it are taken out as well', () => {
    expect(wayHomeOf(wallet, honest)).toEqual(honest.withoutUs);
    const more = wayHome(wallet, [hexOf(plan.id), other, number(9)]);
    expect(wayHomeOf(wallet, { ...view, withoutUs: more })).toEqual(more);
    // Over for good, and nothing left to take out.
    const over = { ...plan, state: 'finished' as const, settled: true, canStop: false };
    expect(wayHomeOf(wallet, { ...view, plans: [over], elsewhere: [], withoutUs: { end: [], home: [] } })).toEqual(wayHome(wallet, []));
  });

  // Catches: steps that somebody else wrote and that a person keeps for the day we are gone: another address in them, a permission, or a part that is missing.
  it('takes over nothing else that a service wrote', () => {
    const elsewhere = (text: string) => text.replaceAll(wallet.slice(2), stranger.slice(2));
    const calls = (...of: Parameters<typeof throughAccount>[0][number][]) => ({
      label: 'End',
      to: cow.accounts,
      data: throughAccount(of),
      value: '0' as const,
      onlyIf: null,
    });
    const named: WalletView['withoutUs'][] = [
      { end: [], home: [] },
      { end: honest.withoutUs.end, home: honest.withoutUs.home.map((h) => ({ ...h, before: hexOf(elsewhere(h.before)) })) },
      { end: honest.withoutUs.end.slice(1), home: honest.withoutUs.home.map((h) => ({ ...h, before: hexOf(h.before.slice(0, -2)) })) },
      { end: [calls(transferCall(tokens[0].address, { to: stranger, units: maxUint256 }))], home: [] },
      { end: [{ label: 'End', to: stranger, data: '0x1234', value: '0', onlyIf: null }], home: honest.withoutUs.home.slice(1) },
    ];
    for (const withoutUs of named) {
      const made = wayHomeOf(wallet, { ...view, withoutUs });
      expect(does(made.end).toSorted()).toEqual(does(honest.withoutUs.end).toSorted());
      expect(made.home).toEqual(honest.withoutUs.home);
    }
  });
});
