import { beforeEach, describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeFunctionData, keccak256, zeroAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import { keeperClient } from './look.js';
import { memorySendNotes } from './sends.testkit.js';
import { protectedAccountUse } from './use.js';
import { OPEN_NOW, whichWallet, type Lets } from './which-wallet.js';

/** Every way into the network that is ours: looked at, handed in, and asked by the wallet that signs and sends for the person. */
const { abi } = loadArtifact('AccountKeeper');
const [CHAIN, KEEPER, SAFE, COIN, SHOP]: [number, Address, Address, Address, Address] = [
  84_532,
  '0x00000000000000000000000000000000000A11cE',
  '0x00000000000000000000000000000000000000AA',
  '0x0000000000000000000000000000000000005dc0',
  '0x0000000000000000000000000000000000000077',
];
const [ANNA, BEN] = ['a', 'b'].map((one) => `${one.repeat(8)}-1111-4111-8111-111111111111`) as [string, string];
const key = (n: string) => privateKeyToAccount(`0x${n.repeat(64)}`);
/** Anna's main key, the wallet we made with her, one she brought, and the one we made with Ben. */
const [main, made, brought, bens] = [key('1'), key('2'), key('3'), key('4')];

let log: string[];
let open: readonly Lets[];
let away: 'nothing' | 'our wallets' | 'the network';
/** The network's time. A claim of the friends stands until 10000. */
let now: bigint;
let account: { owner: Address; next: Address; byGuardians: boolean; frozenUntil: number; heir: Address };
beforeEach(() => {
  [log, open, away, now] = [[], OPEN_NOW, 'nothing', 6_399n];
  account = { owner: key('9').address, next: zeroAddress, byGuardians: false, frozenUntil: 10_000, heir: zeroAddress };
});
const client = Object.assign(keeperClient('http://127.0.0.1:1'), {
  readContract: async () => {
    if (away === 'the network') throw new Error('the node is away');
    return account;
  },
  getBlock: async () => {
    if (away === 'the network') throw new Error('the node is away');
    return { timestamp: now };
  },
  call: async () => ({}),
  estimateGas: async () => 100n,
  estimateFeesPerGas: async () => ({ maxFeePerGas: 3n, maxPriorityFeePerGas: 1n }),
  getTransactionCount: async () => 0,
  getBlockNumber: async () => 9n,
  getBalance: async () => 9n,
  getTransaction: async () => {
    throw new Error('not found');
  },
  sendRawTransaction: async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
    log.push('to the network');
    return keccak256(serializedTransaction);
  },
});
const wallets = (of: Readonly<Record<string, readonly Address[]>>) => async (userId: string) => {
  if (away === 'our wallets') throw new Error('the database is away');
  return of[userId] ?? [];
};
const use = () =>
  protectedAccountUse({
    places: async () => [
      {
        state: 'ready',
        chainId: CHAIN,
        keeper: KEEPER,
        waits: { slow: 60, recovery: 90, appeal: 70, overrule: 150, silence: 120, notice: 100 },
        dollars: [],
      },
    ],
    open: () => client,
    since: async () => null,
    vouches: { add: async () => false, of: async () => [], asking: async () => [] },
    whileFrozen: {
      heldFor: async () => null,
      heldForTaker: async () => null,
      isHeld: async () => false,
      protects: async () => false,
      getsThrough: async () => false,
    },
    paysNobody: async () => false,
    whichWallet: whichWallet({
      open,
      made: wallets({ [ANNA]: [made.address], [BEN]: [bens.address] }),
      all: wallets({ [ANNA]: [made.address, brought.address], [BEN]: [bens.address] }),
    }),
    sends: memorySendNotes(),
  });

type Key = typeof main;
/** What each of the three doors says. All of them have to say the same. */
async function doors(data: Hex, by: Key, person = ANNA): Promise<string> {
  const here = { chainId: CHAIN, from: by.address, data };
  const looked = await use().check(person, here);
  const signed = await by.signTransaction({
    type: 'eip1559',
    chainId: CHAIN,
    to: KEEPER,
    data,
    nonce: 0,
    gas: 900_000n,
    maxFeePerGas: 2n,
  });
  const before = log.length;
  const sent = await use()
    .send(person, { chainId: CHAIN, signed })
    .then(
      () => 'goes',
      (err: Error) => err.message.split(':')[0]!.replace('protocol.protected_account_', '').replaceAll('_', ' ').replace(' later', ''),
    );
  const kept = (await use().keptBack(person, here)) ?? 'goes';
  const said = [
    looked.is === 'good' ? 'goes' : looked.why.replace('wallet unread', 'unread'),
    sent.replace('wallet unread', 'unread'),
    kept,
  ];
  expect(log.length - before, 'what reached the network').toBe(sent === 'goes' ? 1 : 0);
  expect(new Set(said).size, said.join(' | ')).toBe(1);
  return said[0]!;
}

const call = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args });
const start = (daily: Address) => ({
  daily,
  heir: zeroAddress,
  silence: 0,
  guardians: [],
  threshold: 0,
  overrule: 0,
  tokens: [],
  limits: [],
});
const allowance = (perDay: bigint) => ({ token: COIN, perDay, total: 9n, until: 1_900_000_000, payees: [] });
/** Everything that names a wallet for every day. */
const names = (daily: Address): readonly [string, Hex][] => [
  ['a new account', call('make', start(daily), 1n)],
  ['a new account whose everyday wallet has terms', call('makeWith', start(daily), 1n, allowance(1n))],
  ['the change of the everyday wallet, with terms', call('setDailyWith', SAFE, daily, allowance(1n))],
  ['the way back with a new main key', call('take', SAFE, start(daily))],
  ['the change of the everyday wallet', call('setDaily', SAFE, daily)],
];
/** Whatever else the contract lets anybody do. */
const REST: Readonly<Record<string, Hex>> = {
  'a stop': call('stop', SAFE, 0n, [], []),
  'the stop of everything': call('stopAll', SAFE),
  'an allowance for somebody else, or for their app': call('allow', SAFE, brought.address, allowance(1n)),
  'the end of an allowance': call('allow', SAFE, brought.address, allowance(0n)),
  'a sign of life': call('alive', SAFE),
  'switching the everyday wallet off': call('setDaily', SAFE, zeroAddress),
  'what friends signed': call('recover', SAFE, main.address, false, 0n, [], []),
  'the way back without an everyday wallet': call('take', SAFE, start(zeroAddress)),
  'a payment': call('pay', SAFE, COIN, SHOP, 1n),
  'a payment that waits': call('paySlowly', SAFE, COIN, SHOP, 1n),
  'a limit': call('setLimit', SAFE, COIN, { perDay: 1n, perPayee: 1n }),
  'a limit for one address': call('setCap', SAFE, COIN, SHOP, 1n),
  'other friends': call('setGuardians', SAFE, [], 0, 0),
  'an heir': call('setHeir', SAFE, brought.address, 120),
  'another main key': call('setOwner', SAFE, SHOP),
  'the end of it': call('leave', SAFE, SHOP),
  'a friend who agrees to what waits': call('agree', SAFE, `0x${'00'.repeat(32)}`, '0x', SHOP, 0n, '0x'),
};

describe('which wallet a protected account can go with', () => {
  it('knows every single thing the contract does', () => {
    const does = abi.flatMap((one) =>
      one.type === 'function' && one.stateMutability !== 'view' && one.stateMutability !== 'pure' ? [one.name] : [],
    );
    const said = [...names(made.address).map(([, data]) => data), ...Object.values(REST), call('inherit', SAFE), call('accept', SAFE)];
    expect([...new Set(said.map((data) => decodeFunctionData({ abi, data }).functionName))].toSorted()).toEqual(
      [...new Set(does)].toSorted(),
    );
  });

  // Catches: an account whose everyday wallet can pay twice, made past the page by whoever asks our service itself.
  it('takes the wallet we made with them for every day, and none that they brought, or that is somebody else’s', async () => {
    account = { ...account, next: main.address, byGuardians: true };
    for (const [what, data] of names(made.address)) expect([what, await doors(data, main)]).toEqual([what, 'goes']);
    for (const other of [brought.address, bens.address, SHOP])
      for (const [what, data] of names(other)) expect([what, await doors(data, main)]).toEqual([what, 'brought wallet']);
  });

  // Catches: a stop, a way back or a way out that waits for an answer about a wallet it has nothing to do with.
  it.each(Object.entries(REST))('never holds up %s, whoever signs it and whatever can’t be read', async (_, data) => {
    for (const now of ['nothing', 'our wallets'] as const) {
      away = now;
      account = { ...account, next: main.address, byGuardians: true };
      expect(await doors(data, main)).toBe('goes');
    }
    account = { ...account, owner: made.address, heir: SHOP };
    away = 'nothing';
    expect(await doors(data, made)).toBe('goes');
  });

  // Catches: an account that a wallet owns, whose stop lines up behind whatever hangs in that wallet.
  it('lets only the wallet we made become the owner, whichever way, and every new main key', async () => {
    const [takes, asks] = [call('take', SAFE, start(zeroAddress)), call('inherit', SAFE)];
    for (const [wallet, says] of [
      [made, 'goes'],
      [brought, 'brought wallet'],
      [bens, 'brought wallet'],
    ] as const) {
      account = { ...account, heir: wallet.address };
      for (const data of [asks, takes]) expect(await doors(data, wallet)).toBe(says);
    }
    for (const data of [call('accept', SAFE), call('make', start(zeroAddress), 1n)])
      expect([await doors(data, made), await doors(data, brought), await doors(data, main)]).toEqual(['goes', 'brought wallet', 'goes']);
  });

  it('lets no wallet become the owner as long as that isn’t open', async () => {
    open = [];
    account = { ...account, heir: made.address };
    const takes = call('take', SAFE, start(zeroAddress));
    for (const data of [call('inherit', SAFE), takes]) expect(await doors(data, made)).toBe('heir');
    for (const data of [call('accept', SAFE), call('make', start(zeroAddress), 1n)])
      for (const wallet of [made, brought]) expect(await doors(data, wallet)).toBe('heir');
    for (const data of [call('accept', SAFE), call('make', start(zeroAddress), 1n)]) expect(await doors(data, main)).toBe('goes');
    // The friends named the key of whoever is the heir too: that is the way back.
    account = { ...account, heir: main.address, next: main.address, byGuardians: true };
    expect(await doors(takes, main)).toBe('goes');
    account = { ...account, byGuardians: false };
    expect(await doors(takes, main)).toBe('heir');
  });

  // Catches: a wallet somebody brought that gets the account as its heir, because friends named it once and never finished that (1 Jan 2027).
  it('knows a claim that ran out: from then on whoever takes it takes it as the heir', async () => {
    const takes = call('take', SAFE, start(zeroAddress));
    const stranger = key('5');
    account = { ...account, heir: stranger.address, next: stranger.address, byGuardians: true };
    expect(await doors(takes, stranger)).toBe('goes');
    // Right before that it could land after it.
    now = 6_400n;
    expect(await doors(takes, stranger)).toBe('brought wallet');
    open = [];
    expect(await doors(takes, stranger)).toBe('heir');
  });

  // Catches: a wallet that can't send, or whose stop waits behind what hangs in it, and that becomes the owner because friends named it (1 Jan 2027).
  it('takes no wallet that they brought for a new main key, also where friends named it', async () => {
    const takes = call('take', SAFE, start(zeroAddress));
    for (const [wallet, says] of [
      [made, 'goes'],
      [brought, 'brought wallet'],
      [main, 'goes'],
    ] as const) {
      account = { ...account, next: wallet.address, byGuardians: true };
      // Up to the last second of that claim, and after it none of them is anything there: the contract itself turns them away.
      for (now of [6_399n, 6_400n, 9_999n]) expect(await doors(takes, wallet)).toBe(says);
      now = 10_000n;
      expect(await doors(takes, wallet)).toBe('goes');
    }
  });

  // Catches: an answer that is missing and counts as a yes.
  it('lets nothing go while nobody can say whose wallet it is', async () => {
    away = 'our wallets';
    for (const [, data] of names(made.address)) expect(await doors(data, main)).toBe('unread');
    for (const data of [call('accept', SAFE), call('make', start(zeroAddress), 1n)]) expect(await doors(data, main)).toBe('unread');
    away = 'the network';
    expect(await doors(call('take', SAFE, start(zeroAddress)), main)).toBe('unread');
  });

  it('opens each of the two by itself', async () => {
    account = { ...account, heir: made.address };
    const asks = call('inherit', SAFE);
    const [[, makes]] = names(brought.address) as [[string, Hex]];
    open = ['brought wallet'];
    expect([await doors(makes, main), await doors(asks, made)]).toEqual(['goes', 'heir']);
    open = ['heir'];
    expect([await doors(makes, main), await doors(asks, made)]).toEqual(['brought wallet', 'goes']);
    open = ['heir', 'brought wallet'];
    account = { ...account, heir: brought.address };
    expect([await doors(makes, main), await doors(asks, brought)]).toEqual(['goes', 'goes']);
  });
});
