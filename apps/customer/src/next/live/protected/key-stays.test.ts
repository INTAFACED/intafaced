// @vitest-environment happy-dom
/**
 * What leaves this page when somebody gives a protected account an order: once, and never the main key.
 *
 * The main key stands in this page for as long as one signature takes. This walks the whole way with it, from making it to a payment, a refusal and a
 * stop, and looks at everything that leaves the engine: each request, each thing that is kept, each word that is logged or shown. The key must be in none of it,
 * and neither may what the passkey answered, because the key can be worked out of that.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseTransaction, recoverTransactionAddress } from 'viem';
import type { ProtectedAccountCheck, ProtectedAccountView } from '@intafaced/contracts/protocol-protected-account-use-procedures';
import { passkeyDevice } from '../../../features/protocol/protected-account/passkeys.testkit';
import { keyFrom } from '../../../features/protocol/protected-account/main-key';
import { createApiClient, type ApiResult } from '../../../shared/api';
import type { Known } from '../../plug';
import type { Protected, ProtectedOrder, Settings } from '../../plug/protected';
import { cell } from '../cell';
import type { Reading } from '../services';
import type { Store } from '../store';
import { createProtected, type ProtectedDeps } from '.';

const [CHAIN, KEEPER, SAFE, WALLET, SHOP] = [84_532, '4', '5', '6', '7'].map((one) =>
  typeof one === 'number' ? one : `0x${one.repeat(40)}`,
) as [number, string, string, string, string];
const friends = ['a', 'b', 'c'].map((one) => ({ address: `0x${one.repeat(40)}`, name: `Friend ${one}` }));
const NOW = 1_800_000_000;
const settings: Settings = {
  everyday: WALLET,
  limits: [{ asset: 'ETH', aDay: '1', perPayee: '0.5' }],
  guardians: friends,
  need: 2,
  overrule: 3,
  heir: null,
  silence: 0,
};

/** All that a value says, bytes included, in one text. */
const textOf = (value: unknown): string =>
  JSON.stringify(value, (_, one: unknown) =>
    typeof one === 'bigint'
      ? `${one}`
      : ArrayBuffer.isView(one)
        ? Buffer.from(one.buffer, one.byteOffset, one.byteLength).toString('hex')
        : one instanceof Error
          ? `${one.message}${one.stack}`
          : one,
  ) ?? '';
/** Every way somebody would write these bytes down. */
const writings = (secret: Uint8Array): string[] => {
  const bytes = Buffer.from(secret);
  return [
    bytes.toString('hex'),
    bytes.toString('base64').replace(/=+$/, ''),
    bytes.toString('base64url'),
    BigInt(`0x${bytes.toString('hex')}`).toString(),
    [...bytes].join(),
  ];
};

let device: ReturnType<typeof passkeyDevice>;
let left: string[];
let sent: string[];
let state: ProtectedAccountView['state'];
let nextCheck: ProtectedAccountCheck | null;
/** What the network says of what was handed in, and what the everyday wallet has for its fee. */
let landed: 'unseen' | 'waiting' | 'done' | 'failed';
let gas: bigint;
/** The wallets of the person: the one that is open, and the one this device remembers. */
let wallets: { open: string | null; known: string | null };
let plug: Protected;

const good: ProtectedAccountCheck = {
  is: 'good',
  nonce: 0,
  gas: '900000',
  maxFeePerGas: '2000000',
  maxPriorityFeePerGas: '1000000',
  has: '0',
  costs: '1800000000000',
};
function service(path: string, input: Record<string, unknown> | undefined): unknown {
  switch (path) {
    case 'protectedAccount.where':
      return {
        places: [
          {
            state: 'ready',
            chainId: CHAIN,
            keeper: KEEPER,
            waits: { slow: 259_200, recovery: 172_800, appeal: 604_800, overrule: 864_000, silence: 7_776_000, notice: 1_209_600 },
            dollars: [],
          },
        ],
      };
    case 'protectedAccount.followed':
    case 'protectedAccount.follow':
      return { accounts: state ? [{ chainId: CHAIN, account: SAFE }] : [] };
    case 'protectedAccount.held':
      return { accounts: state && state.owner.toLowerCase() === String(input?.owner).toLowerCase() ? [SAFE] : [] };
    case 'protectedAccount.look':
      return {
        now: NOW,
        state,
        tokens: [
          {
            token: `0x${'0'.repeat(40)}`,
            symbol: 'ETH',
            decimals: 18,
            holds: '3000000000000000000',
            perDay: '1000000000000000000',
            perPayee: '500000000000000000',
            left: '1000000000000000000',
            caps: [],
          },
        ],
        waiting: [],
        changes: [],
        whole: true,
      } satisfies ProtectedAccountView;
    case 'protectedAccount.check':
      return nextCheck ?? good;
    case 'protectedAccount.send':
      sent.push(String(input?.signed));
      return { hash: `0x${'ab'.repeat(32)}` };
    case 'protectedAccount.landed':
      return { state: landed };
    default:
      throw new Error(`nobody asked for ${path}`);
  }
}

const record = (value: unknown): Record<string, unknown> => ({ ...(typeof value === 'object' ? value : {}) });

/** It is asked for when somebody looks, and again when it is told to. */
function reader() {
  const all = new Map<string, { at: ReturnType<typeof cell<unknown>>; load: () => void }>();
  const read = <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>): Store<Reading<T>> => {
    const one =
      all.get(key) ??
      (() => {
        const at = cell<unknown>();
        const go = () =>
          void load(new AbortController().signal).then((now) => {
            if (now.ok) at.set({ is: 'known', value: now.data, at: Date.now() });
          });
        all.set(key, { at, load: go });
        go();
        return { at, load: go };
      })();
    let last: { of: unknown; reading: Reading<T> } | null = null;
    return {
      watch: one.at.watch,
      read() {
        const now = one.at.read();
        if (last?.of !== now) last = { of: now, reading: { data: 'value' in now ? (now.value as T) : null, failure: null, at: 1 } };
        return last.reading;
      },
    };
  };
  return { read, again: (...keys: string[]) => keys.forEach((key) => all.get(key)?.load()) };
}
/** What this device keeps. Whatever is put in it is written down, as a browser's storage would. */
function keeps<T>(first: T) {
  const now = cell<T>({ is: 'known', value: first, at: 1 });
  return {
    read: now.read,
    watch: now.watch,
    set(next: T) {
      left.push(`kept ${textOf(next)}`);
      now.set({ is: 'known', value: next, at: Date.now() });
    },
  };
}
const still = <T>(value: T): Store<T> => ({ read: () => value, watch: () => () => undefined });

beforeEach(() => {
  device = passkeyDevice();
  device.use();
  wallets = { open: WALLET, known: WALLET };
  [left, sent, state, nextCheck, landed, gas] = [[], [], null, null, 'done', 10n ** 18n];
  const storage = {
    getItem: () => null,
    removeItem: () => undefined,
    setItem: (key: string, value: string) => void left.push(`stored ${key} ${value}`),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('fetch', (...of: unknown[]) => {
    left.push(`fetched ${textOf(of)}`);
    return Promise.reject(new Error('no network here'));
  });
  for (const how of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, how).mockImplementation((...of: unknown[]) => void left.push(`logged ${textOf(of)}`));
  const { read, again } = reader();
  /** The app's own client, so that an address, a header or a body with the key in it would be seen. */
  const client = createApiClient({
    async fetch(to, how) {
      const url = new URL(String(to), 'https://app.intafaced.test'),
        batch = url.searchParams.has('batch'),
        said: unknown = JSON.parse(how?.body ? String(how.body) : (url.searchParams.get('input') ?? 'null'));
      left.push(`asked ${decodeURIComponent(url.href)} ${textOf(how)} ${textOf(said)}`);
      const answers = decodeURIComponent(url.pathname.split('/trpc/')[1] ?? '')
        .split(',')
        .map((path, at) => ({ result: { data: service(path, batch ? record(record(said)[at]) : record(said)) } }));
      return Response.json(batch ? answers : answers[0]);
    },
  });
  const deps: ProtectedDeps = {
    api: () => client,
    userId: still('somebody'),
    everyday: { read: () => wallets.known, watch: () => () => undefined },
    wallet: { read: () => wallets.open, watch: () => () => undefined },
    sign: () => Promise.reject(new Error('the wallet signs nothing here')),
    pay: async (request, from, nonce) => {
      left.push(`paid ${textOf([request, from, nonce])}`);
      return { is: 'sent', hash: `0x${'cd'.repeat(32)}` };
    },
    reach: async () => async (method) => (method === 'eth_getTransactionCount' ? '0x0' : `0x${gas.toString(16)}`),
    alone: async (_, work) => ({ done: await work() }),
    read,
    again,
    tokens: still([{ chainId: CHAIN, coin: 'ETH', token: null, decimals: 18 }]),
    price: still(() => '3000'),
    key: keeps(null),
    names: still(new Map()),
    call: async (address, name) => void left.push(`called ${address} ${name}`),
    draft: keeps(null),
    theirs: keeps([]),
    request: keeps(null),
    flights: keeps([]),
    wait: () => new Promise((done) => setImmediate(done)),
  };
  plug = createProtected(deps);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const known = async <T>(one: Store<Known<T>>): Promise<T> => {
  const stop = one.watch(() => undefined);
  try {
    return await vi.waitFor(() => {
      const now = one.read();
      if (!('value' in now)) throw new Error('not yet');
      return now.value;
    });
  } finally {
    stop();
  }
};
async function press(order: ProtectedOrder) {
  const reviewed = await plug.review(order);
  left.push(`shown ${textOf(reviewed)}`);
  if ('refused' in reviewed) return reviewed;
  const out = await plug.send(reviewed, (words) => void left.push(`said ${words}`));
  left.push(`answered ${textOf(out)}`);
  return out;
}

const stateOf = (owner: string, daily: string, guardians: readonly string[]): ProtectedAccountView['state'] => ({
  owner,
  daily,
  guardians: [...guardians],
  threshold: 2,
  overrule: 3,
  stand: 1,
  heir: null,
  silence: 0,
  lastSeen: NOW,
  heirFrom: null,
  next: null,
  disputedUntil: null,
  claim: '1',
});
/** The account is there, and the main key on this device owns it. */
async function owns(owner: string): Promise<void> {
  state = stateOf(
    owner,
    WALLET,
    friends.map((one) => one.address),
  );
  expect(await plug.follow(SAFE)).toBe(true);
  await vi.waitFor(async () => expect((await known(plug.account))?.key).toBe('main'));
}

describe('the main key stays where it is worked out', () => {
  it('is in no request, nothing that is kept, and no word, from its making to a stop', async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    left.push(`shown ${textOf(key)}`);
    expect(await press({ do: 'protect', ...settings })).toMatchObject({ result: 'done' });
    await owns(key.address);
    expect(await press({ do: 'pay', asset: 'ETH', amount: '2', to: SHOP, slowly: true })).toMatchObject({ result: 'done' });
    expect(await press({ do: 'stop' })).toMatchObject({ result: 'done' });
    // Ways that end early: the passkey says no, and a passkey that gives another key than before.
    device.device.says = false;
    expect(await press({ do: 'alive' })).toMatchObject({ result: 'refused' });
    device.device.says = true;
    device.device.changes = true;
    expect(await press({ do: 'alive' })).toMatchObject({ result: 'refused' });
    device.device.changes = false;

    // It really was used: three transactions, each signed by the key whose address this device shows.
    expect(sent).toHaveLength(3);
    for (const one of sent) {
      const signed = one as `0x02${string}`;
      expect((await recoverTransactionAddress({ serializedTransaction: signed })).toLowerCase()).toBe(key.address.toLowerCase());
      expect(parseTransaction(signed)).toMatchObject({ chainId: CHAIN, to: KEEPER });
    }

    const secrets = (
      await Promise.all(device.answers.map(async (one) => [Uint8Array.from(one), await keyFrom(Uint8Array.from(one))]))
    ).flat();
    expect(secrets.length).toBeGreaterThanOrEqual(10);
    const all = left.join('\n').toLowerCase();
    for (const kind of ['asked ', 'kept ', 'paid ', 'shown ', 'said ', 'answered ']) expect(all).toContain(kind);
    for (const secret of secrets)
      for (const written of writings(secret)) {
        expect(written.length).toBeGreaterThan(40);
        expect(all.includes(written.toLowerCase()), 'the main key left the page').toBe(false);
      }
  });

  it('would be found here if it did leave', async () => {
    const key = await keyFrom(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
    for (const leak of [key, { key }, [`0x${Buffer.from(key).toString('hex')}`], BigInt(`0x${Buffer.from(key).toString('hex')}`), [...key]])
      expect(writings(key).some((one) => textOf({ in: leak }).includes(one))).toBe(true);
  });
});

describe('one press is one transaction', () => {
  const alone = async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    await owns(key.address);
  };
  const paid = () => left.filter((one) => one.startsWith('paid '));
  const slowly: ProtectedOrder = { do: 'pay', asset: 'ETH', amount: '2', to: SHOP, slowly: true };

  it('is handed in once, however often the same review is pressed', async () => {
    await alone();
    const reviewed = await plug.review(slowly);
    if ('refused' in reviewed) throw new Error(reviewed.words);
    const [one, two] = await Promise.all([plug.send(reviewed), plug.send(reviewed)]);
    expect(two).toBe(one);
    expect(one.result).toBe('done');
    expect([sent.length, paid().length]).toEqual([1, 1]);
  });

  // Catches: a payment without an answer, pressed again, that goes out a second time.
  it('sends nothing more while the last one has no answer', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 4n}` };
    await alone();
    landed = 'waiting';
    expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
    expect(await press(slowly)).toMatchObject({ result: 'refused' });
    expect(sent).toHaveLength(1);
    // Nobody has seen it: whatever goes out next takes its number, and the network takes a number once.
    landed = 'unseen';
    expect(await press({ ...slowly, amount: '3' })).toMatchObject({ result: 'unanswered' });
    const numbers = new Set(sent.map((one) => parseTransaction(one as `0x02${string}`).nonce ?? 0));
    expect(numbers.size).toBe(1);
    expect(new Set(sent).size).toBe(2);
  });

  // Catches: a stop that never goes out because the everyday wallet, which a thief has emptied, can't fill up a main key that had enough.
  it('stops with what the main key has, also when the everyday wallet is empty', async () => {
    nextCheck = { ...good, has: good.costs };
    await alone();
    gas = 0n;
    expect(await press({ do: 'stop' })).toMatchObject({ result: 'done' });
    expect([sent.length, paid().length]).toEqual([1, 0]);
    gas = 10n ** 18n;
    expect(await press({ do: 'stop' })).toMatchObject({ result: 'done' });
    expect([sent.length, paid().length]).toEqual([2, 1]);
  });

  it('says what is missing when the everyday wallet can’t pay the fee, and sends nothing', async () => {
    await alone();
    gas = 0n;
    expect(await press(slowly)).toMatchObject({ result: 'refused', code: 'protected.no_fee' });
    expect([sent.length, paid().length]).toEqual([0, 0]);
  });
});

// Catches: whoever signed for a friend and closed their wallet sees the friend's money as their own, and sends theirs to the friend's address.
describe('whose account it is', () => {
  const other = `0x${'e'.repeat(40)}`,
    shown = async () => {
      await known(plug.helps);
      return {
        own: (await known(plug.account))?.address ?? null,
        helps: (await known(plug.helps)).map((one) => (one.guardian ? 'guardian' : 'heir')),
      };
    };
  it.each([
    ['open', { open: WALLET, known: WALLET }, ['guardian']],
    ['closed', { open: null, known: WALLET }, ['guardian']],
    ['another one', { open: SHOP, known: WALLET }, ['guardian']],
    ['not known on this device', { open: null, known: null }, []],
  ] as const)('is never the friend’s that one signs for, with the wallet %s', async (_, now, helps) => {
    wallets = now;
    state = stateOf(other, other, [WALLET, ...friends.slice(1).map((one) => one.address)]);
    expect(await shown()).toEqual({ own: null, helps });
  });
  it('is one’s own with its everyday wallet, or once they said so', async () => {
    wallets = { open: null, known: WALLET };
    state = stateOf(
      other,
      WALLET,
      friends.map((one) => one.address),
    );
    expect(await shown()).toEqual({ own: SAFE, helps: [] });
    wallets = { open: null, known: null };
    expect(await plug.follow(SAFE)).toBe(true);
    expect(await shown()).toEqual({ own: SAFE, helps: [] });
  });

  // Catches: a friend whose address was typed wrong and who first hears of it on the bad day.
  it('keeps the account of a friend only when it names one’s wallet', async () => {
    await known(plug.offer);
    state = stateOf(
      other,
      other,
      friends.map((one) => one.address),
    );
    expect(await plug.help(SAFE, 'Nora')).toMatchObject({ refused: 'protected.not_named' });
    expect(left.filter((one) => one.startsWith('called '))).toEqual([]);
    state = stateOf(other, other, [WALLET, SHOP, other]);
    expect(await plug.help(SAFE, 'Nora')).toBe(true);
    expect(left).toContain(`called ${SAFE} Nora`);
  });
  // The heir comes with the wallet that is open, has no main key, and names no wallet for every day yet.
  it('goes to the heir by the wallet that is open, and no main key signs', async () => {
    const theirs = stateOf(other, other, [SHOP, friends[0]!.address, friends[1]!.address])!;
    state = { ...theirs, heir: WALLET, silence: 1, heirFrom: NOW - 1 };
    expect((await known(plug.helps)).map((one) => one.heir)).toEqual([true]);
    expect(await press({ do: 'take', account: SAFE, ...settings, everyday: null })).toMatchObject({ result: 'done' });
    expect(sent).toEqual([]);
    expect(left.filter((one) => one.startsWith('paid '))).toHaveLength(1);
    expect(await press({ do: 'take', ...settings, everyday: null })).toHaveProperty('refused');
  });
});
