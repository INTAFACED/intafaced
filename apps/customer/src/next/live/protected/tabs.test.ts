// @vitest-environment happy-dom
/** One person with the app open twice in one browser, over one network: what goes out of a protected account goes out once, and a stop always can. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keccak256, parseTransaction } from 'viem';
import type {
  ProtectedAccountChange,
  ProtectedAccountCheck,
  ProtectedAccountView,
} from '@intafaced/contracts/protocol-protected-account-use-procedures';
import { passkeyDevice } from '../../../features/protocol/protected-account/passkeys.testkit';
import { createApiClient, type ApiResult } from '../../../shared/api';
import type { ProtectedOrder, ProtectedOutcome } from '../../plug/protected';
import { cell } from '../cell';
import { keeper } from '../kept';
import { alone, type Locks } from '../moves/sending/alone';
import type { Reading } from '../services';
import type { Store } from '../store';
import { createProtected, type ProtectedDeps } from '.';
import { protectedLater } from './later';
import { later } from '../later';
import { NO_ANSWER, NOT_SAID, OTHER_CONTRACT, stillSends, SWITCHED_OFF } from './words';

const [CHAIN, CONTRACT, SAFE, WALLET, SHOP] = [
  84_532,
  `0x${'4'.repeat(40)}`,
  `0x${'5'.repeat(40)}`,
  `0x${'6'.repeat(40)}`,
  `0x${'7'.repeat(40)}`,
];
const still = <T>(value: T): Store<T> => ({ read: () => value, watch: () => () => undefined });

/** A browser's own locks: whoever asks waits in line, until they give up. */
function locksOf(): Locks {
  const lines = new Map<string, Promise<unknown>>();
  const request = async (name: string, how: LockOptions, work: (lock: Lock | null) => unknown) => {
    const before = lines.get(name) ?? Promise.resolve();
    let over: () => void = () => undefined;
    lines.set(name, Promise.all([before, new Promise<void>((done) => (over = done))]));
    try {
      await Promise.race([
        before,
        new Promise((_, no) => how.signal?.addEventListener('abort', () => no(new DOMException('gave up', 'AbortError')))),
      ]);
      return await work({ name, mode: 'exclusive' });
    } finally {
      over();
    }
  };
  return { request: request as Locks['request'] };
}

/** The network and our service before it. A transaction that is taken is in at once, and its number is used up. */
/** What our service says of the places instead. Null: the one place, and it is ready. */
let where: unknown[] | null = null;
let net: { nonce: number; wallet: number; owner: string; in: string[]; says: string | null; did: Did };
type Did =
  | Pick<Extract<ProtectedAccountChange, { what: 'asked' }>, 'what' | 'from' | 'asked'>
  | Pick<Extract<ProtectedAccountChange, { what: 'limit' }>, 'what' | 'token' | 'perDay' | 'perPayee'>;
let locks: Locks;

const service = (path: string, input: Record<string, unknown>): unknown => {
  const accounts = [{ chainId: CHAIN, account: SAFE, keys: [] }];
  switch (path) {
    case 'protectedAccount.where':
      return {
        places: where ?? [
          {
            state: 'ready',
            chainId: CHAIN,
            keeper: CONTRACT,
            waits: { slow: 9, recovery: 9, appeal: 9, overrule: 9, silence: 9, notice: 9 },
            dollars: [],
          },
        ],
      };
    case 'protectedAccount.followed':
    case 'protectedAccount.follow':
      return { accounts };
    case 'protectedAccount.held':
      return { accounts: input.owner === net.owner ? [SAFE] : [] };
    case 'protectedAccount.look':
      return {
        now: 1_800_000_000,
        state: {
          owner: net.owner,
          daily: WALLET,
          guardians: [],
          threshold: 0,
          overrule: 0,
          stand: 0,
          heir: null,
          silence: 0,
          lastSeen: 1,
          heirFrom: null,
          next: null,
          disputedUntil: null,
          claim: '1',
        },
        tokens: [
          {
            token: `0x${'0'.repeat(40)}`,
            symbol: 'ETH',
            decimals: 18,
            holds: `${9n * 10n ** 18n}`,
            perDay: `${10n ** 18n}`,
            perPayee: `${10n ** 18n}`,
            left: `${10n ** 18n}`,
            caps: [],
          },
        ],
        waiting: [],
        changes: net.in.map((tx) => ({ ...net.did, at: 1_800_000_000, tx })),
        whole: true,
      } satisfies ProtectedAccountView;
    case 'protectedAccount.check':
      return {
        is: 'good',
        nonce: input.from === net.owner ? net.nonce : net.wallet,
        ahead: 0,
        gas: '1',
        maxFeePerGas: '1',
        maxPriorityFeePerGas: '1',
        has: '100',
        costs: '1',
      } satisfies ProtectedAccountCheck;
    case 'protectedAccount.landed':
      return { state: net.in.includes(String(input.hash)) ? 'done' : 'unseen' };
    default:
      throw new Error(`nobody asked for ${path}`);
  }
};
/** The network takes each number once, in order. */
const take = (hash: string, nonce: number, now: number): boolean => nonce === now && net.in.push(hash) > 0;
const said = (path: string, input: Record<string, unknown>): object => {
  if (path !== 'protectedAccount.send') return { result: { data: service(path, input) } };
  if (net.says)
    return { error: { message: net.says, code: -32_000, data: { code: 'CONFLICT', httpStatus: 409, intafacedCode: net.says } } };
  const signed = input.signed as `0x02${string}`,
    hash = keccak256(signed);
  if (take(hash, parseTransaction(signed).nonce ?? 0, net.nonce)) net.nonce += 1;
  return { result: { data: { hash } } };
};
const client = createApiClient({
  async fetch(to, how) {
    const url = new URL(String(to), 'https://app.intafaced.test'),
      all: unknown = JSON.parse(how?.body ? String(how.body) : (url.searchParams.get('input') ?? '{}')),
      batch = url.searchParams.has('batch');
    const answers = decodeURIComponent(url.pathname.split('/trpc/')[1] ?? '')
      .split(',')
      .map((path, at) => said(path, ((batch ? (all as Record<number, unknown>)[at] : all) ?? {}) as Record<string, unknown>));
    return Response.json(batch ? answers : answers[0], { status: 'error' in answers[0]! ? 409 : 200 });
  },
});

/** One tab. What it keeps is in the browser both share. */
function tab(over: Partial<ProtectedDeps> = {}, unread = /^$/) {
  const readings = new Map<string, { at: ReturnType<typeof cell<Reading<unknown>>>; load: () => void }>(),
    kept = keeper(still<string | null>('ann'));
  const read = <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>): Store<Reading<T>> => {
    if (!readings.has(key)) {
      const at = cell<Reading<unknown>>({ is: 'known', value: { data: null, failure: null, at: 1 }, at: 1 }),
        go = () =>
          void (
            unread.test(key)
              ? Promise.resolve({ ok: false, reason: 'unreachable', message: 'away' } as const)
              : load(new AbortController().signal)
          ).then((now) => now.ok && at.set({ is: 'known', value: { data: now.data, failure: null, at: 1 }, at: Date.now() }));
      readings.set(key, { at, load: go });
      go();
    }
    const { at } = readings.get(key)!;
    return {
      watch: at.watch,
      read() {
        const now = at.read();
        return ('value' in now ? now.value : { data: null, failure: null, at: 1 }) as Reading<T>;
      },
    };
  };
  return createProtected({
    made: () => true,
    paysAhead: () => true,
    brought: { read: () => false, watch: () => () => undefined },
    on: { read: () => CHAIN, watch: () => () => undefined },
    node: () => null,
    api: () => client,
    userId: still('ann'),
    everyday: still(WALLET),
    wallet: still(WALLET),
    sends: still(true),
    sign: () => Promise.reject(new Error('not here')),
    pay: async (_, __, nonce) => {
      const hash = `0x${`${nonce}`.padStart(64, 'c')}`;
      if (take(hash, nonce, net.wallet)) net.wallet += 1;
      return { is: 'sent', hash };
    },
    next: async () => net.wallet,
    waits: async () => false,
    became: async (_, __, { hash }) => (hash && net.in.includes(hash) ? { is: 'done', hash, block: 1 } : { is: 'unseen' }),
    reach: async () => async (method) => (method === 'eth_getTransactionCount' ? `0x${net.wallet.toString(16)}` : '0xffffffff'),
    alone: (owner, work) => alone(locks, owner, work, true),
    read,
    again: (...keys) => keys.forEach((key) => readings.get(key)?.load()),
    tokens: still([{ chainId: CHAIN, coin: 'ETH', token: null, decimals: 18 }]),
    price: still(() => null),
    names: still(new Map()),
    call: async () => undefined,
    byName: still(false),
    key: kept('main-key', null),
    shown: kept('main-key-shown', null),
    draft: kept('protected-draft', null),
    theirs: kept('protected-theirs', []),
    requests: kept('protected-requests', []),
    flights: kept('protected-flights', []),
    wait: () => new Promise((done) => setImmediate(done)),
    ...over,
  });
}
const pay = { do: 'pay', account: SAFE, asset: 'ETH', amount: '1', to: SHOP } satisfies ProtectedOrder;
const slowly = { ...pay, slowly: true } satisfies ProtectedOrder;
async function looked(plug: ReturnType<typeof tab>, order: ProtectedOrder) {
  await vi.waitFor(() => expect(plug.accounts.read()).toHaveProperty('value.0.address', SAFE));
  const now = await plug.review(order);
  if ('refused' in now) throw new Error(now.words);
  return now;
}
const codeOf = (one: ProtectedOutcome): string => (one.result === 'refused' ? one.code : one.result);

let device: ReturnType<typeof passkeyDevice>;
beforeEach(async () => {
  where = null;
  localStorage.clear();
  device = passkeyDevice();
  device.use();
  locks = locksOf();
  net = { nonce: 0, wallet: 0, owner: '', in: [], says: null, did: { what: 'asked', from: 1_800_000_060, asked: { what: 'unknown' } } };
  const first = tab();
  first.offer.watch(() => undefined);
  await vi.waitFor(() => expect(first.offer.read()).toHaveProperty('value'));
  const key = await first.makeKey();
  if ('refused' in key) throw new Error(key.words);
  net.owner = key.address;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: the same payment confirmed in two tabs, that goes out twice.
it.each([
  ['the main key', slowly],
  ['the everyday wallet', pay],
])('pays once when two tabs hold the same payment, by %s', async (_, order) => {
  const [a, b] = [tab(), tab()],
    [one, two] = [await looked(a, order), await looked(b, order)],
    out = await Promise.all([a.send(one), b.send(two)]);
  expect(out.map((x) => x.result).toSorted()).toEqual(['done', 'refused']);
  expect(net.in).toHaveLength(1);
  // The other one looked before that, so it looks again and only then pays a second time.
  expect(codeOf(await b.send(await looked(b, order)))).toBe('done');
  expect(net.in).toHaveLength(2);
});

// Catches: a payment that was confirmed in one tab and closed there, while the other tab still shows its own review of it.
it.each([
  ['a payment', slowly],
  ['another everyday wallet', { do: 'everyday', account: SAFE, wallet: null } satisfies ProtectedOrder],
])('looks again after another tab sent %s, however long ago that was', async (_, order) => {
  const [a, b] = [tab(), tab()],
    [one, two] = [await looked(a, order), await looked(b, order)];
  expect(codeOf(await a.send(one))).toBe('done');
  expect(codeOf(await b.send(two))).toBe('next.moved_on');
  expect(net.in).toHaveLength(1);
});

// Catches: somebody whose wallet has something out that never gets there, who reads "wait" and not how to get free.
it('says what frees the everyday wallet when something else of it is still on its way', async () => {
  let stillOut = true;
  const a = tab({ waits: async () => stillOut });
  expect(await a.send(await looked(a, pay))).toEqual({
    result: 'refused',
    code: 'next.still_sending',
    words: expect.stringContaining('load this page again and send anything else from that wallet: that takes its place') as string,
  });
  // One that they brought lets them do it themselves.
  expect(stillSends(false).words).toContain('cancel it in your wallet');
  expect(net.in).toHaveLength(0);
  stillOut = false;
  expect(codeOf(await a.send(await looked(a, pay)))).toBe('done');
});

// Catches: the same payment twice, because the network forgot it together with the one before it, and the second one takes the number of that one.
it('goes in the place of one that the network forgot, and never beside it', async () => {
  const [numbers, now] = [[] as number[], { waits: false }],
    a = tab({
      pay: async (_, __, nonce) => (numbers.push(nonce), { is: 'lost' }),
      became: async () => ({ is: 'waits', hash: null, words: null }),
      waits: async () => now.waits,
    }),
    press = async (order: ProtectedOrder = pay) => codeOf(await a.send(await looked(a, order)));
  net.wallet = 1;
  expect(await press()).toBe('unanswered');
  // With the same number only one of the two goes in, but something else of that wallet still could beside it.
  now.waits = true;
  expect(await press()).toBe('next.still_sending');
  now.waits = false;
  expect(await press()).toBe('unanswered');
  // The one before it is forgotten too, so the next number is lower, and both could go in. Something else may.
  net.wallet = 0;
  expect(await press()).toBe('protocol.protected_account_still_out');
  expect(numbers).toEqual([1, 1]);
  expect(await press({ ...pay, amount: '2' })).toBe('unanswered');
  expect(numbers).toEqual([1, 1, 0]);
});

// Catches: "The limit is set." for one that only waits, or the other way round, because something changed between the review and the network.
it('says what the network did with it, whatever the review expected', async () => {
  const limit = { do: 'limit', account: SAFE, asset: 'ETH', aDay: '2', perPayee: '2' } satisfies ProtectedOrder,
    set = { what: 'limit', token: `0x${'0'.repeat(40)}`, perDay: '2', perPayee: '2' } as const,
    a = tab();
  expect(await a.send(await looked(a, limit))).toMatchObject({ words: expect.stringMatching(/^Requested\./) as string });
  net.did = set;
  expect(await a.send(await looked(a, limit))).toMatchObject({ words: expect.stringMatching(/^The limit is set\./) as string });
});

// Catches: a stop that has to be looked at a second time because something else went out, while somebody is taking the money.
it('stops at once, whatever went out since it was looked at', async () => {
  const [a, b] = [tab(), tab()],
    [one, stop] = [await looked(a, slowly), await looked(b, { do: 'stop', account: SAFE })];
  expect(codeOf(await a.send(one))).toBe('done');
  expect(codeOf(await b.send(stop))).toBe('done');
});

// Catches: a stop that isn't sent because a list couldn't be read, while everything it needs is known.
it('stops while the account can’t be read, and pays nothing out then', async () => {
  const b = tab({}, /followed|look/);
  b.offer.watch(() => undefined);
  await vi.waitFor(() => expect(b.offer.read()).toHaveProperty('value'));
  expect(await b.review(slowly)).toHaveProperty('refused', 'next.unread');
  const stop = await b.review({ do: 'stop', account: SAFE });
  if ('refused' in stop) throw new Error(stop.words);
  expect([stop.signs, codeOf(await b.send(stop))]).toEqual(['main key', 'done']);
  expect(net.in).toHaveLength(1);
});

// Catches: a face that one tab asks for and nobody shows, behind which every stop from another tab waits.
it('stops from one tab while another still asks for a face', async () => {
  const [a, b] = [tab(), tab()],
    [one, stop] = [await looked(a, slowly), await looked(b, { do: 'stop', account: SAFE })],
    ask = navigator.credentials.get.bind(navigator.credentials);
  let show: (() => void) | null = null;
  navigator.credentials.get = async (how) => {
    navigator.credentials.get = ask;
    await new Promise<void>((done) => (show = done));
    return ask(how);
  };
  const waiting = a.send(one);
  await vi.waitFor(() => expect(show).not.toBeNull());
  expect(codeOf(await b.send(stop))).toBe('done');
  show!();
  expect(codeOf(await waiting)).toBe('next.moved_on');
  expect(net.in).toHaveLength(1);
});

// Catches: a tab that waits for ever for another one, or that says no more than "try again".
it('says where it is held up, and sends nothing', async () => {
  const [a, b] = [tab({ alone: (owner, work) => alone(locks, owner, work, false) }), tab()],
    [one, two] = [await looked(a, slowly), await looked(b, slowly)];
  let free: () => void = () => undefined;
  void locks.request(`if.next.money.${net.owner.toLowerCase()}`, {}, () => new Promise<void>((done) => (free = done)));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const out = b.send(two);
  await vi.advanceTimersByTimeAsync(0);
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(7000);
    expect(await Promise.race([out, null])).not.toBeNull();
  });
  expect(await out).toMatchObject({ code: 'next.busy', words: expect.stringContaining('Another tab or window') as string });
  expect(net.in).toHaveLength(0);
  free();
  vi.useRealTimers();
  expect(codeOf(await a.send(one))).toBe('done');
});

// Catches: a no of our service that makes this device forget what it sent a moment before.
it.each(['protocol.protected_account_call_refused', 'protocol.protected_account_too_many'])(
  'still knows what it sent after our service said %s',
  async (code) => {
    const a = tab(),
      one = await looked(a, slowly);
    net.says = 'protocol.protected_account_unavailable';
    expect((await a.send(one)).result).toBe('unanswered');
    const before = localStorage.getItem('intafaced.next.ann.protected-flights');
    net.says = code;
    expect(codeOf(await a.send(await looked(a, slowly)))).toBe(code);
    expect(localStorage.getItem('intafaced.next.ann.protected-flights')).toBe(before);
    // It had arrived after all. The next press finds that out, and the same payment doesn't go twice.
    net.in.push(String((JSON.parse(before ?? '[]') as { hash: string }[])[0]?.hash));
    net.says = null;
    expect(codeOf(await a.send(await looked(a, slowly)))).toBe('done');
    expect(net.in).toHaveLength(1);
  },
);

// Catches: "it can still go through" about a payment that never left, so that nobody gets their money out any more.
it('forgets one that our service never handed in, and pays the next time', async () => {
  const a = tab();
  net.nonce = 1;
  const one = await looked(a, slowly);
  net.says = 'protocol.protected_account_frozen';
  expect(codeOf(await a.send(one))).toBe(net.says);
  expect(JSON.parse(localStorage.getItem('intafaced.next.ann.protected-flights') ?? '[]')).toEqual([]);
  // The network forgot what was ahead of it, so the next one gets a lower number.
  [net.nonce, net.says] = [0, null];
  expect(codeOf(await a.send(await looked(a, slowly)))).toBe('done');
  expect(net.in).toHaveLength(1);
});

// Catches: "The network can’t be read right now" to somebody on an app where protected money is only switched off, for whom no waiting helps (31 Dec 2026).
it.each([
  ['switched off', [], SWITCHED_OFF],
  ['a network that gives no answer', [{ state: 'unread', chainId: CHAIN }], NO_ANSWER],
  ['another contract', [{ state: 'other_code', chainId: CHAIN }], OTHER_CONTRACT],
  ['one place that is ready', null, null],
])('says the true reason why it is shut: %s', async (_, places, words) => {
  where = places;
  const engine = tab(),
    page = protectedLater(
      later(async () => engine),
      still(true),
    );
  page.shut!.watch(() => undefined);
  await vi.waitFor(() => expect(page.shut!.read()).toMatchObject({ is: 'known', value: words }));
  expect(page.here.read()).toMatchObject({ value: words === null });
  expect(SWITCHED_OFF).not.toMatch(/network/);
});
// Catches: "It can’t be read right now", from which nobody learns what, nor whether to stay (31 Dec 2026).
it('says that our own service gave no answer, and not that it is switched off', () => {
  const failure = { ok: false, reason: 'unreachable', message: 'Network down' } as const,
    lost = tab({ read: <T>() => still<Reading<T>>({ data: null, failure, at: 1 }) });
  for (const one of [lost.here, lost.shut!]) expect(one.read()).toEqual({ is: 'unknown', why: NOT_SAID });
});
