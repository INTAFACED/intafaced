import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeFunctionData, keccak256, zeroAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import { paysNobody } from '../embedded-wallet/what-leaves.js';
import { whilePaused } from '../embedded-wallet/while-paused.js';
import { keeperClient } from './look.js';
import { protectedAccountUse } from './use.js';
import type { SendNotes } from './sends.js';
import { memorySendNotes } from './sends.testkit.js';
import { freezeFromSetting, stopFromSetting, whileFrozen } from './while-frozen.js';

/** The real reader asks a small server that stands in for svc-identity, and a pretend network writes down whatever arrives there. */
const { abi } = loadArtifact('AccountKeeper');
const [CHAIN, KEEPER, SAFE, COIN, SHOP]: [number, Address, Address, Address, Address] = [
  84_532,
  '0x00000000000000000000000000000000000A11cE',
  '0x00000000000000000000000000000000000000AA',
  '0x0000000000000000000000000000000000005dc0',
  '0x0000000000000000000000000000000000000077',
];
const [ANNA, THIEF, HEIR] = ['a', 'b', 'c'].map((one) => `${one.repeat(8)}-1111-4111-8111-111111111111`) as [string, string, string];
const key = (n: string) => privateKeyToAccount(`0x${n.repeat(64)}`);
const [main, daily, thiefs] = [key('1'), key('2'), key('3')];

let frozen: Set<string>;
let how: 'answers' | 'fails' | 'hangs' | 'somebody else' | 'nonsense';
let log: string[];
/** Payments for everybody: they go, they are stopped, or nobody says. */
let everybody: 'go' | 'stopped' | 'no answer';
let sends: SendNotes;
let known: boolean;
/** Payments out of the everyday wallet: stopped by its person, or nobody can say it. */
let payments: 'go' | 'stopped' | 'unread';
let feesGiven: { who: string; key: Address; costs: bigint }[];
let limits: { perDay: bigint; perPayee: bigint; cap: bigint } | null;
let identity: Server;
let url: string;
beforeAll(async () => {
  identity = createServer((req, res) => {
    if (req.url === '/health') {
      if (everybody === 'no answer') return void req.socket.destroy();
      res.writeHead(200, { 'content-type': 'application/json' });
      return void res.end(JSON.stringify({ postingEnabled: everybody === 'go' }));
    }
    const userId = decodeURIComponent(String(req.url).split('/').at(-1) ?? '');
    log.push(`asked ${userId}`);
    if (how === 'hangs') return;
    const said = { userId: how === 'somebody else' ? HEIR : userId, frozen: frozen.has(userId), since: null };
    res.writeHead(how === 'fails' ? 503 : 200, { 'content-type': 'application/json' });
    res.end(how === 'nonsense' ? '{"frozen":"no"}' : JSON.stringify(said));
  });
  await new Promise<void>((done) => identity.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(identity.address() as AddressInfo).port}`;
});
afterAll(() => {
  identity.closeAllConnections();
  identity.close();
});
beforeEach(() => {
  sends = memorySendNotes();
  feesGiven = [];
  payments = 'go';
  everybody = 'go';
  [frozen, how, log, known, limits] = [new Set(), 'answers', [], false, { perDay: 100n, perPayee: 60n, cap: 60n }];
});

const client = Object.assign(keeperClient('http://127.0.0.1:1'), {
  readContract: async ({ functionName }: { functionName: string }) => {
    if (functionName === 'accountOf') return { owner: main.address, daily: daily.address };
    if (!limits) throw new Error('the node is away');
    return functionName === 'limitOf' ? [limits.perDay, limits.perPayee] : [limits.cap, false];
  },
  call: async () => ({}),
  estimateGas: async () => 100n,
  estimateFeesPerGas: async () => ({ maxFeePerGas: 3n, maxPriorityFeePerGas: 1n }),
  getTransactionCount: async () => 0,
  request: async ({ method, params: [asked] }: { method: string; params: [string] }) => {
    const height = asked === 'latest' ? 9 : Number(asked);
    const hashOf = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
    if (method === 'eth_chainId') return '0x14a34';
    if (method === 'eth_getBlockByNumber')
      return { number: `0x${height.toString(16)}`, hash: hashOf(height), parentHash: hashOf(height - 1) };
    if (method === 'eth_getTransactionCount') return '0x0';
    if (method === 'eth_getTransactionReceipt') return { transactionHash: asked, status: '0x1', blockNumber: '0x9' };
    throw new Error(`nobody asks ${method}`);
  },
  getBalance: async () => 9n,
  getTransaction: async () => {
    if (!known) throw new Error('not found');
    return {};
  },
  sendRawTransaction: async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
    log.push('to the network');
    return keccak256(serializedTransaction);
  },
});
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
    whileFrozen: whileFrozen({
      freeze: freezeFromSetting({ needed: true, s2s: undefined, url, secret: 'a-secret-of-this-test-and-of-nothing-else' }),
      stop: stopFromSetting({ needed: true, url }),
      // Anna's everyday wallet is one we made with her, and she showed her main key at her account. The thief has a wallet of their own.
      peopleOf: async ({ signer, account }) => [
        ...(signer === daily.address ? [ANNA] : []),
        ...(signer === thiefs.address ? [THIEF] : []),
        ...(account?.owner === main.address ? [ANNA] : []),
      ],
    }),
    whichWallet: { against: async () => null },
    sends,
    paysNobody: paysNobody({
      door: {
        ask: async ({ send }) => {
          expect(send).toBeNull();
          if (payments === 'unread') throw new Error('no answer');
          return { no: payments === 'stopped' ? 'off' : null, left: null, again: null };
        },
      },
    }),
    feeWhenStopped: async (who, { key, costs }) => {
      if (how === 'fails') throw new Error('the practice network is away');
      feesGiven.push({ who, key, costs });
      return 10n ** 16n;
    },
  });

const start = { daily: zeroAddress, heir: zeroAddress, silence: 0, guardians: [], threshold: 0, overrule: 0, tokens: [], limits: [] };
const call = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args });
const allowance = (perDay: bigint) => ({ token: COIN, perDay, total: 9n, until: 1_900_000_000, payees: [SHOP] });
/** What takes money out or loosens something, and what doesn't. Together they are everything the contract lets anybody do. */
const OUT: Readonly<Record<string, Hex>> = {
  'pays back': call('pay', SAFE, COIN, SHOP, 1n),
  'asks for a payment, and carries it out after the wait': call('paySlowly', SAFE, COIN, SHOP, 1n),
  'raises the limit a day': call('setLimit', SAFE, COIN, { perDay: 101n, perPayee: 60n }),
  'raises the limit for each address, and lowers the day': call('setLimit', SAFE, COIN, { perDay: 99n, perPayee: 61n }),
  'raises the limit for one address': call('setCap', SAFE, COIN, SHOP, 61n),
  'names an everyday wallet': call('setDaily', SAFE, SHOP),
  'names an everyday wallet with terms': call('setDailyWith', SAFE, SHOP, allowance(1n)),
  'gives an allowance': call('allow', SAFE, SHOP, allowance(1n)),
  'names other friends': call('setGuardians', SAFE, [], 0, 0),
  'names an heir': call('setHeir', SAFE, SHOP, 120),
  'names another main key': call('setOwner', SAFE, SHOP),
  'takes it over with that key': call('accept', SAFE),
  'ends the protection': call('leave', SAFE, SHOP),
  'agrees as a friend to what waits': call('agree', SAFE, `0x${'00'.repeat(32)}`, '0x', SHOP, 0n, '0x'),
};
const GOES: Readonly<Record<string, Hex>> = {
  'stops what waits': call('stop', SAFE, 0n, [], []),
  'stops everything': call('stopAll', SAFE),
  'ends an allowance': call('allow', SAFE, SHOP, allowance(0n)),
  'switches the everyday wallet off': call('setDaily', SAFE, zeroAddress),
  'lowers the limit': call('setLimit', SAFE, COIN, { perDay: 99n, perPayee: 60n }),
  'lowers the limit for one address': call('setCap', SAFE, COIN, SHOP, 59n),
  'hands in what friends signed': call('recover', SAFE, SHOP, false, 0n, [], []),
  'takes it with the new key, or as the heir': call('take', SAFE, start),
  'asks for it as the heir': call('inherit', SAFE),
  'shows that they are there': call('alive', SAFE),
  'makes one': call('make', start, 1n),
  'makes one whose everyday wallet has terms': call('makeWith', start, 1n, allowance(1n)),
};

/** All that takes nothing out and loosens nothing. What else goes at once can name friends, an heir and limits that count from then on. */
const TIGHTENS = [
  'stops what waits',
  'stops everything',
  'ends an allowance',
  'switches the everyday wallet off',
  'lowers the limit',
  'lowers the limit for one address',
  'shows that they are there',
];

const signed = (data: Hex, by = main) =>
  by.signTransaction({ type: 'eip1559', chainId: CHAIN, to: KEEPER, data, nonce: 0, gas: 900_000n, maxFeePerGas: 2n });
async function handIn(data: Hex, { by = main, person = ANNA } = {}): Promise<string> {
  return use()
    .send(person, { chainId: CHAIN, signed: await signed(data, by) })
    .then(
      () => 'went',
      (err: Error) => err.message.split(':')[0]!.replace('protocol.protected_account_', ''),
    );
}
const arrived = () => log.filter((one) => one === 'to the network').length;

describe('while somebody has frozen their account', () => {
  it('knows for every single thing the contract does whether it stays here', () => {
    const does = abi.flatMap((one) =>
      one.type === 'function' && one.stateMutability !== 'view' && one.stateMutability !== 'pure' ? [one.name] : [],
    );
    const names = new Set([...Object.values(OUT), ...Object.values(GOES)].map((data) => decodeFunctionData({ abi, data }).functionName));
    expect([...names].toSorted()).toEqual([...new Set(does)].toSorted());
  });

  // Catches: somebody who pressed "Freeze everything" and loses the day's limit all the same, or their protection.
  it.each(Object.entries(OUT))('stays here what %s', async (_, data) => {
    expect(await handIn(data)).toBe('went');
    frozen.add(ANNA);
    expect(await handIn(data)).toBe('frozen');
    expect(arrived()).toBe(1);
  });

  // Catches: somebody who froze everything because of a thief and can't stop the thief, or can't come back.
  it.each(Object.entries(GOES))('goes at once what %s, also while nobody can say', async (_, data) => {
    frozen.add(ANNA);
    expect(await handIn(data)).toBe('went');
    how = 'fails';
    expect(await handIn(data)).toBe('went');
    expect(arrived()).toBe(2);
  });

  // Catches: an account left to somebody whose wallet is frozen, taken over with that wallet by whoever has it open, who names their own friends there and
  // brings it back to themselves (1 Jan 2027).
  it('gets nothing from a wallet that we made but what tightens it, and gives the whole way back to every other key', async () => {
    const one = use();
    const signs = (now: boolean | null, data: Hex) =>
      whilePaused({
        pauses: { paused: async () => (now === null ? Promise.reject(new Error('no answer')) : { now, changedAt: null }) },
        signIns: { signInOf: async () => null },
        isCoin: () => false,
        keeperOn: () => KEEPER,
        tightens: one.tightens,
        keptBack: one.keptBack,
        pays: async () => null,
      })(ANNA, { is: 'transaction', chainId: CHAIN, from: daily.address, to: KEEPER, value: '0x0', data, nonce: 0 }, null);
    for (const [name, data] of Object.entries({ ...OUT, ...GOES })) {
      const tightens = TIGHTENS.includes(name);
      expect([name, await one.tightens({ chainId: CHAIN, data })]).toEqual([name, tightens]);
      expect([name, await signs(false, data)]).toEqual([name, null]);
      frozen.add(ANNA);
      expect([name, await signs(true, data)]).toEqual([name, tightens ? null : 'frozen']);
      how = 'fails';
      expect([name, await signs(null, data)]).toEqual([name, tightens ? null : 'unanswered']);
      [frozen, how] = [new Set(), 'answers'];
    }
  });

  // Catches: a stop, or the way back, that waits for a fee which the frozen everyday wallet doesn't give; and coins for whoever isn't frozen.
  it('finds the fee for what goes, and for nothing that stays', async () => {
    const check = (data: Hex) => use().check(ANNA, { chainId: CHAIN, from: main.address, data });
    expect(await check(GOES['stops what waits']!)).toMatchObject({ is: 'good', has: '9' });
    expect(feesGiven).toEqual([]);
    frozen.add(ANNA);
    for (const data of Object.values(GOES)) expect(await check(data)).toMatchObject({ is: 'good', has: String(10n ** 16n) });
    expect(feesGiven).toHaveLength(Object.keys(GOES).length);
    expect(feesGiven[0]).toMatchObject({ who: ANNA, key: main.address });
    for (const data of Object.values(OUT)) expect(await check(data)).toEqual({ is: 'refused', why: 'frozen' });
    expect(feesGiven).toHaveLength(Object.keys(GOES).length);
    // The answer about the stop stays what it was when nobody can give anything.
    how = 'fails';
    expect(await check(GOES['stops what waits']!)).toMatchObject({ is: 'good', has: '9' });
  });

  // Catches: a stop that waits for good, because the everyday wallet of whoever stopped payments doesn't even give the fee for their own main key.
  it('finds that fee too when payments are stopped, or nobody can say it, and for nothing that takes out or loosens', async () => {
    const check = (data: Hex) => use().check(ANNA, { chainId: CHAIN, from: main.address, data });
    for (payments of ['stopped', 'unread'] as const) {
      feesGiven = [];
      for (const data of Object.values(GOES)) expect(await check(data)).toMatchObject({ is: 'good', has: String(10n ** 16n) });
      expect(feesGiven).toHaveLength(Object.keys(GOES).length);
      for (const data of Object.values(OUT)) expect(await check(data)).toMatchObject({ is: 'good', has: '9' });
      expect(feesGiven).toHaveLength(Object.keys(GOES).length);
    }
  });

  it('keeps back a limit that nobody can compare, and a call this build doesn’t know', async () => {
    const lower = GOES['lowers the limit']!;
    limits = null;
    expect([await handIn(lower), await handIn('0xdeadbeef')]).toEqual(['went', 'went']);
    frozen.add(ANNA);
    expect([await handIn(lower), await handIn('0xdeadbeef')]).toEqual(['frozen', 'frozen']);
  });

  // Catches: the stolen everyday key, handed in from the thief's own account, that isn't frozen.
  it('asks whose wallet signed it, and not only who hands it in', async () => {
    const data = OUT['pays back']!;
    const steals = { by: daily, person: THIEF };
    expect(await handIn(data, steals)).toBe('went');
    frozen.add(ANNA);
    expect(await handIn(data, steals)).toBe('frozen');
    // A key we know from nowhere, at an account whose owner we know.
    expect(await handIn(data, { by: key('4'), person: THIEF })).toBe('frozen');
    expect(arrived()).toBe(1);
  });

  // Catches: a thief who freezes an account of their own, and with that holds up the owner.
  it('isn’t held up by a freeze of somebody whom the account doesn’t belong to', async () => {
    frozen.add(THIEF);
    expect(await handIn(OUT['pays back']!)).toBe('went');
    expect(await handIn(OUT['pays back']!, { by: thiefs, person: THIEF })).toBe('frozen');
  });
});

describe('when nobody can say whether an account is frozen', () => {
  // Catches: a payment that goes out because the answer was missing, late, or about another person.
  it.each(['fails', 'hangs', 'somebody else', 'nonsense'] as const)('hands nothing in while svc-identity %s', async (now) => {
    const data = OUT['pays back']!;
    expect(await handIn(data)).toBe('went');
    how = now;
    const began = Date.now();
    expect(await handIn(data)).toBe('freeze_unread');
    expect(Date.now() - began).toBeLessThan(4_000);
    expect(arrived()).toBe(1);
    how = 'answers';
    expect(await handIn(data)).toBe('went');
  });

  it('doesn’t start with protected accounts and nobody to ask, and starts without them', async () => {
    const without = { url: undefined, secret: undefined, s2s: undefined };
    expect(() => freezeFromSetting({ needed: true, ...without })).toThrow('protocol.identity_unset');
    await expect(freezeFromSetting({ needed: false, ...without }).frozen(ANNA)).rejects.toThrow();
  });
});

describe.each(['stopped', 'no answer'] as const)('while payments are stopped for everybody: %s', (now) => {
  const pays = ['pays back', 'asks for a payment, and carries it out after the wait'];

  // Catches: an allowance that is still taken, or a protected account that still pays, after payments were stopped for everybody.
  it('pays nobody, whoever asks, and everything else goes on', async () => {
    everybody = now;
    for (const [name, data] of Object.entries({ ...OUT, ...GOES }))
      expect([name, await handIn(data)]).toEqual([name, pays.includes(name) ? 'stopped' : 'went']);
    expect(await handIn(OUT['pays back']!, { by: key('4'), person: HEIR })).toBe('stopped');
    const check = (data: Hex, by = main) => use().check(ANNA, { chainId: CHAIN, from: by.address, data });
    expect(await check(OUT['pays back']!)).toEqual({ is: 'refused', why: 'stopped' });
    expect(await use().keptBack(ANNA, { chainId: CHAIN, from: daily.address, data: OUT['pays back']! })).toBe('stopped');
    everybody = 'go';
    expect(await handIn(OUT['pays back']!)).toBe('went');
  });

  // Catches: people who can't get at their own money, because nobody else can be paid.
  it('lets it back to their own wallet, and holds what somebody takes with an allowance', async () => {
    everybody = now;
    const to = (who: Address, by = main, person = ANNA) => handIn(call('pay', SAFE, COIN, who, 1n), { by, person });
    expect([await to(daily.address), await to(main.address), await to(daily.address, daily)]).toEqual(['went', 'went', 'went']);
    // With an allowance somebody takes another person's money, also where it goes to themselves.
    expect(await to(thiefs.address, thiefs, THIEF)).toBe('stopped');
  });
});

it('doesn’t start with protected accounts and nobody who says whether payments are stopped', async () => {
  expect(() => stopFromSetting({ needed: true, url: undefined })).toThrow('protocol.stop_unset');
  expect(await stopFromSetting({ needed: false, url: undefined }).stopped()).toBe(true);
});

describe('a freeze at any moment', () => {
  const data = OUT['pays back']!;
  const look = (person = ANNA, by = main) => use().check(person, { chainId: CHAIN, from: by.address, data });

  // Catches: an answer from the review that still counts when it is handed in.
  it('counts between the review and the hand-in, and after the thaw nothing goes by itself', async () => {
    expect(await look()).toMatchObject({ is: 'good' });
    const raw = await signed(data);
    frozen.add(ANNA);
    const again = use();
    await expect(again.send(ANNA, { chainId: CHAIN, signed: raw })).rejects.toThrow('protected_account_frozen');
    frozen.clear();
    // Whatever would begin by itself has had its turns by then.
    for (let n = 0; n < 100; n += 1) await new Promise((done) => setImmediate(done));
    expect(arrived()).toBe(0);
    // Only once they do it again themselves.
    await again.send(ANNA, { chainId: CHAIN, signed: raw });
    expect(arrived()).toBe(1);
  });

  // Catches: something that was never handed in, counted as one that can still go through, so that they can't do it after the thaw.
  it('leaves no trace of what it held back', async () => {
    frozen.add(ANNA);
    expect(await handIn(data)).toBe('frozen');
    expect(await sends.from({ chainId: CHAIN, signer: main.address }, 0)).toEqual([]);
    frozen.clear();
    expect(await handIn(data)).toBe('went');
    expect(await sends.from({ chainId: CHAIN, signer: main.address }, 0)).toHaveLength(1);
    // Once it went, a freeze takes nothing away from that.
    frozen.add(ANNA);
    expect(await handIn(data)).toBe('frozen');
    expect(await sends.from({ chainId: CHAIN, signer: main.address }, 0)).toHaveLength(1);
  });

  it('is asked right before it goes out, each time anew, and changes nothing about what is out already', async () => {
    await handIn(data);
    await handIn(data);
    expect(log).toEqual([`asked ${ANNA}`, 'to the network', `asked ${ANNA}`, 'to the network']);
    frozen.add(ANNA);
    known = true;
    expect(await handIn(data)).toBe('went');
    expect(arrived()).toBe(2);
  });

  it('is said at the look too, to the person themselves and to nobody else', async () => {
    frozen.add(ANNA);
    expect(await look()).toEqual({ is: 'refused', why: 'frozen' });
    how = 'fails';
    expect(await look()).toEqual({ is: 'refused', why: 'freeze unread' });
    how = 'answers';
    // Anybody can look with any address, so nobody learns here that Anna's account is frozen.
    expect(await look(THIEF, daily)).toMatchObject({ is: 'good' });
    expect(await use().check(ANNA, { chainId: CHAIN, from: main.address, data: GOES['stops what waits']! })).toMatchObject({ is: 'good' });
  });

  // Catches: a look that says something else than the hand-in.
  it('by the owner is said at the look to whoever is known to have the wallet with the allowance', async () => {
    expect(await look(THIEF, thiefs)).toMatchObject({ is: 'good' });
    frozen.add(ANNA);
    expect(await look(THIEF, thiefs)).toEqual({ is: 'refused', why: 'frozen' });
    how = 'fails';
    expect(await look(THIEF, thiefs)).toEqual({ is: 'refused', why: 'freeze unread' });
    [frozen, how] = [new Set([THIEF]), 'answers'];
    expect(await look(THIEF, thiefs)).toEqual({ is: 'refused', why: 'frozen' });
  });
  // Catches: a stranger who learns from that look whether somebody else froze their account.
  it('by the owner is told to nobody who only names the wallet with the allowance', async () => {
    const said = [await look(HEIR, thiefs)];
    frozen.add(ANNA);
    said.push(await look(HEIR, thiefs));
    expect(said).toEqual([
      { is: 'refused', why: 'wallet unread' },
      { is: 'refused', why: 'wallet unread' },
    ]);
    expect(log).not.toContain(`asked ${ANNA}`);
  });
});
