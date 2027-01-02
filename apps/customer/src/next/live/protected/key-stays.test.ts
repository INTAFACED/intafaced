// @vitest-environment happy-dom
/**
 * What leaves this page when somebody gives a protected account an order: once, and never the main key.
 *
 * The main key stands in this page for as long as one signature takes. This walks the whole way with it, from making it to a payment, a refusal and a
 * stop, and looks at everything that leaves the engine: each request, each thing that is kept, each word that is logged or shown. The key must be in none of it,
 * and neither may what the passkey answered, because the key can be worked out of that.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, parseTransaction, recoverTransactionAddress, toFunctionSelector } from 'viem';
import type { ProtectedAccountCheck, ProtectedAccountView } from '@intafaced/contracts/protocol-protected-account-use-procedures';
import { passkeyDevice } from '../../../features/protocol/protected-account/passkeys.testkit';
import { keyFrom } from '../../../features/protocol/protected-account/main-key';
import type { KeyShown } from '../../../features/protocol/protected-account/protected-account-api';
import { callData, warnTyped, type KeeperCall } from '../../../features/protocol/protected-account/keeper-viem';
import { createApiClient, type ApiResult } from '../../../shared/api';
import type { Known } from '../../plug';
import type { Asked, Protected, ProtectedOrder, Request, Settings } from '../../plug/protected';
import { cell } from '../cell';
import type { Paid } from '../moves/sending/send';
import type { Reading } from '../services';
import type { Store } from '../store';
import { createProtected, SLOW_WAIT, type ProtectedDeps } from '.';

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
/** Other accounts this person follows, by address, and what happened to each. */
let more: Record<string, { state: ProtectedAccountView['state']; changes?: ProtectedAccountView['changes'] }>;
let changes: ProtectedAccountView['changes'];
let nextCheck: ProtectedAccountCheck | 'away' | null;
/** What the network says of what was handed in, and what the everyday wallet has for its fee. */
let landed: 'unseen' | 'waiting' | 'done' | 'failed';
let gas: bigint;
/** What our service answers in place of handing it in, from which time on. */
let holds: { from: number; code: string } | null;
const turnedAway = new Set<string>();
/** The wallets of the person: the one that is open, and the one this device remembers. */
/** `elsewhere`: it asks another network of that name and number, where nothing stands at our address, or something else. Null: its node doesn't say. */
let wallets: { open: string | null; known: string | null; sends?: false; elsewhere?: boolean | 'something else' | null };
let plug: Protected;
let engine: ReturnType<typeof createProtected>;
let user: string;
/** What our service has: the keys shown for each account, what friends signed for, and what it was told to follow. */
let keys: Record<string, string[]>;
/** A key by which our service still has every account as theirs, although another one may own it by now. Null: its last round saw that. */
let stale: string | null = null;
let asking: { account: string; overrules: boolean; deadline: number }[];
/** How often it was asked what a key asked for while it couldn't say. Null: it can. */
let askedInVain: number | null;
let claim: string;
let follows: Record<string, unknown>[];
/** What the friend's wallet was given to sign, and what happens just before it answers. */
let signs: { primaryType: string; message: Record<string, unknown> }[];
/** What a wallet that isn't open says in place of signing. */
let shut: string | null;
let whileSigning: () => void;
let watches: boolean;
let waits: ProtectedAccountView['waiting'];
/** What our service names: the network and the contract there. `written`: what this app itself says about networks where money has value. */
let named: { chainId: number; keeper: string };
/** Whose wallets our service was asked to fill, and whether it still does today. */
const asksFill: Record<string, unknown>[] = [];
let fillsToday = 5;
/** What the everyday wallet was asked to send, and what it says instead of that it went. */
const walletSent: { data: string; nonce: number; urgent: boolean }[] = [];
let walletSays: Paid | null;
/** How many of the everyday wallet the network has, with and without what waits. */
let counts: { latest: number; pending: number };
/** Whether the everyday wallet can take the place of what hangs in it. */
let paysAhead = true;
/** Another tab is at something with the same wallet or key. */
let isBusy: boolean;
/** Up to how much one press fills a wallet. Undefined: the network isn't ours, and whoever is outside can send there. */
let fillsTo: string | undefined;
/** What our service lets an account go with besides the wallet we made. The stories here are about all of it, as it comes. */
let lets: ('brought wallet' | 'heir')[];
let brought: boolean | null;
const filled = vi.fn();
const written: Record<number, string> = {};
/** Our service knows no wallet of theirs that this very signature doesn't show. */
let stranger: boolean;
/** Of an allowance our service says something only to whoever showed that wallet. */
let unshown: boolean;
/** What the contract wrote down of the payments that are asked about, and how far our service has read. */
let paidBy: { block: number; whole: boolean; txs: string[] };
/** What it answers before that, one after the other. */
let paidFirst: (typeof paidBy)[];

const good: ProtectedAccountCheck = {
  is: 'good',
  nonce: 0,
  ahead: 0,
  gas: '900000',
  maxFeePerGas: '2000000',
  maxPriorityFeePerGas: '1000000',
  has: '0',
  costs: '1800000000000',
};
class Refusal {
  constructor(readonly code: string) {}
}
/** So long after the main key the everyday wallet counts. Empty: a contract from before that. */
let keyWait: { key?: number } = {};
function service(path: string, input: Record<string, unknown> | undefined): unknown {
  switch (path) {
    case 'protectedAccount.where':
      return {
        places: [
          {
            state: 'ready',
            ...named,
            waits: {
              slow: 259_200,
              recovery: 172_800,
              appeal: 604_800,
              overrule: 864_000,
              silence: 7_776_000,
              notice: 1_209_600,
              ...keyWait,
            },
            dollars: [],
            ...(fillsTo ? { fills: fillsTo } : {}),
            ...(lets.length ? { lets } : {}),
          },
        ],
      };
    case 'protectedAccount.followed':
    case 'protectedAccount.follow':
    case 'protectedAccount.unfollow':
      if (path.endsWith('unfollow')) {
        if (!watches) throw new Error('our service is away');
        delete more[String(input?.account)];
      } else if (path.endsWith('follow')) {
        if (!watches) throw new Error('our service is away');
        if (stranger && !input?.shown) return new Refusal('protocol.protected_account_not_in_it');
        follows.push({ ...input, by: user });
        const [at, key] = [String(input?.account), record(input?.shown).key];
        if (typeof key === 'string') keys[at] = [...(keys[at] ?? []).filter((one) => one !== key), key];
      }
      return {
        accounts: [...(state && watches ? [SAFE] : []), ...Object.keys(more)].map((account) => ({
          chainId: CHAIN,
          account,
          keys: keys[account] ?? [],
          own:
            stale ??
            (keys[account] ?? []).find(
              (one) => one.toLowerCase() === (account === SAFE ? state : more[account]?.state)?.owner?.toLowerCase(),
            ) ??
            null,
        })),
      };
    case 'protectedAccount.fill':
      if (fillsToday === 0) return new Refusal('protocol.protected_account_filled_today');
      asksFill.push(input ?? {});
      return { holds: '3000' };
    case 'protectedAccount.asking':
      if (askedInVain !== null) {
        askedInVain += 1;
        throw new Error('our service is away');
      }
      return { requests: asking };
    case 'protectedAccount.vouched':
      return { claim, threshold: 2, signatures: [] };
    case 'protectedAccount.vouch':
      whileSigning();
      return { claim, threshold: 2, signatures: [] };
    case 'protectedAccount.held':
      return {
        accounts: [[SAFE, state] as const, ...Object.entries(more).map(([at, one]) => [at, one.state] as const)].flatMap(([at, one]) =>
          one?.owner.toLowerCase() === String(input?.owner).toLowerCase() ? [at] : [],
        ),
      };
    case 'protectedAccount.look':
      return {
        now: NOW,
        state: input?.account === SAFE ? state : (more[String(input?.account)]?.state ?? null),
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
        waiting: input?.account === SAFE ? waits : [],
        changes: input?.account === SAFE ? changes : (more[String(input?.account)]?.changes ?? []),
        whole: true,
      } satisfies ProtectedAccountView;
    case 'protectedAccount.check':
      if (nextCheck === 'away') throw new Error('our service is away');
      if (unshown && follows.at(-1)?.shown === undefined) return { is: 'refused', why: 'wallet unread' };
      return nextCheck ?? good;
    case 'protectedAccount.send':
      sent.push(String(input?.signed));
      if (holds && sent.length >= holds.from) {
        turnedAway.add(keccak256(String(input?.signed) as `0x${string}`));
        return new Refusal(holds.code);
      }
      turnedAway.clear();
      return { hash: `0x${'ab'.repeat(32)}` };
    case 'protectedAccount.paid':
      return paidFirst.shift() ?? paidBy;
    case 'protectedAccount.landed':
      return { state: landed === 'done' && turnedAway.has(String(input?.hash)) ? 'unseen' : landed };
    default:
      throw new Error(`nobody asked for ${path}`);
  }
}

const walletBy = (name: string): Response => {
  const no = (code: string) => Response.json({ code, error: 'as the service says it' }, { status: 409 }),
    is = (handle: string, changed: unknown = null) => Response.json({ handle, address: SHOP, changed });
  if (name === 'nora') return is('nora');
  if (name === 'bob') return is('mallory');
  if (name === 'NORA') return is('nora');
  if (name === 'lee') return is('lee_two', { what: 'renamed', typed: 'lee', sawChange: 'x' });
  if (name === 'tom') return is('tom', { what: 'other_person', typed: 'tom', sawChange: 'x' });
  return no(name === 'joe' ? 'personal_pay.they_have_no_wallet' : 'personal_pay.nobody');
};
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
  [asksFill.length, fillsToday, askedInVain, fillsTo] = [0, 5, null, '3000'];
  [lets, brought] = [['brought wallet', 'heir'], true];
  [walletSent.length, walletSays, counts, isBusy] = [0, null, { latest: 0, pending: 0 }, false];
  turnedAway.clear();
  filled.mockClear();
  [more, changes, waits, named] = [{}, [], [], { chainId: CHAIN, keeper: KEEPER }];
  for (const one of Object.keys(written)) delete written[Number(one)];
  [user, keys, asking, claim, follows, signs, whileSigning, watches, stranger] = [
    'somebody',
    {},
    [],
    '1',
    [],
    [],
    () => undefined,
    true,
    false,
  ];
  shut = null;
  unshown = false;
  paidBy = { block: 99, whole: true, txs: [] };
  paidFirst = [];
  [left, sent, state, nextCheck, landed, gas, holds] = [[], [], null, null, 'done', 10n ** 18n, null];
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
      const url = new URL(String(to), 'https://app.intafaced.test');
      const person = /people-pay.*\/people\/(\w+)\/wallet$/.exec(url.pathname)?.[1];
      if (person) return walletBy(person);
      const batch = url.searchParams.has('batch'),
        said: unknown = JSON.parse(how?.body ? String(how.body) : (url.searchParams.get('input') ?? 'null'));
      left.push(`asked ${decodeURIComponent(url.href)} ${textOf(how)} ${textOf(said)}`);
      const answers = decodeURIComponent(url.pathname.split('/trpc/')[1] ?? '')
        .split(',')
        .map((path, at) => {
          const data = service(path, batch ? record(record(said)[at]) : record(said));
          return data instanceof Refusal
            ? {
                error: {
                  message: 'as the service says it',
                  code: -32_003,
                  data: { code: 'FORBIDDEN', httpStatus: 403, intafacedCode: data.code },
                },
              }
            : { result: { data } };
        });
      return Response.json(batch ? answers : answers[0], { status: answers.some((one) => 'error' in one) ? 403 : 200 });
    },
  });
  const node = async (method: string, params: unknown[]): Promise<unknown> => {
    if (method === 'eth_call' && wallets.elsewhere === null) throw new Error('its node is away');
    if (method === 'eth_call')
      return wallets.elsewhere === true ? '0x' : `0x${(wallets.elsewhere ? 1 : 259_200).toString(16).padStart(64, '0')}`;
    if (method === 'eth_blockNumber') return '0x9';
    return method === 'eth_getTransactionCount'
      ? `0x${counts[params[1] === 'latest' ? 'latest' : 'pending'].toString(16)}`
      : `0x${gas.toString(16)}`;
  };
  const deps: ProtectedDeps = {
    api: () => client,
    userId: { read: () => user, watch: () => () => undefined },
    byName: still(true),
    everyday: { read: () => wallets.known, watch: () => () => undefined },
    wallet: { read: () => wallets.open, watch: () => () => undefined },
    sends: { read: () => wallets.sends !== false, watch: () => () => undefined },
    made: () => false,
    brought: { read: () => brought, watch: () => () => undefined },
    on: { read: () => CHAIN, watch: () => () => undefined },
    node: () => node,
    sign: async (request) => {
      if (request.kind !== 'typedData') throw new Error('only a friend signs here');
      const { primaryType, message } = request.typedData;
      if (shut) return { status: 'failed', reason: 'not_connected', message: shut };
      signs.push({ primaryType, message: { ...message } });
      return { status: 'signed', signature: `0x${'1'.repeat(130)}` };
    },
    pay: async (request, from, nonce, how) => {
      left.push(`paid ${textOf([request, from, nonce])}`);
      walletSent.push({ data: request.data, nonce, urgent: how?.urgent === true });
      return walletSays ?? { is: 'sent', hash: `0x${'cd'.repeat(32)}` };
    },
    next: async (_, __, how) => (how?.urgent ? counts.latest : counts.pending),
    waits: async () => counts.pending > counts.latest,
    // Without a hash its number tells: it is free, a block has it, or nobody can say.
    became: async (_, __, { hash = null, nonce, there }) => {
      if (there && hash === null && nonce! < counts.latest) {
        const is = await there();
        return is === null ? { is: 'waits', hash, words: null } : is ? { is: 'done', hash, block: null } : { is: 'replaced' };
      }
      return hash === null && nonce === counts.pending
        ? { is: 'unseen' }
        : landed === 'waiting' || (hash === null && nonce! >= counts.latest)
          ? { is: 'waits', hash, words: null }
          : landed === 'done'
            ? { is: 'done', hash, block: 1 }
            : landed === 'failed'
              ? { is: 'turned down', hash: hash ?? '' }
              : { is: 'unseen' };
    },
    reach: async () => node,
    paysAhead: () => paysAhead,
    alone: async (_, work) => (isBusy ? null : { done: await work() }),
    read,
    again,
    filled,
    tokens: still([{ chainId: CHAIN, coin: 'ETH', token: null, decimals: 18 }]),
    price: still(() => '3000'),
    contracts: written,
    key: keeps(null),
    shown: keeps(null),
    names: still(new Map()),
    call: async (address, name) => void left.push(`called ${address} ${name}`),
    draft: keeps(null),
    theirs: keeps([]),
    requests: keeps([]),
    flights: keeps([]),
    wait: () => new Promise((done) => setImmediate(done)),
  };
  engine = createProtected(deps);
  plug = engine;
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

const stateOf = (owner: string, daily: string | null, guardians: readonly string[]): ProtectedAccountView['state'] => ({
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
  await vi.waitFor(async () => expect((await known(plug.accounts))[0]?.key).toBe('main'));
}

describe('the main key stays where it is worked out', () => {
  it('is in no request, nothing that is kept, and no word, from its making to a stop', async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    left.push(`shown ${textOf(key)}`);
    expect(await press({ do: 'protect', ...settings })).toMatchObject({ result: 'done' });
    await owns(key.address);
    expect(await press({ do: 'pay', account: SAFE, asset: 'ETH', amount: '2', to: SHOP, slowly: true })).toMatchObject({ result: 'done' });
    expect(await press({ do: 'stop', account: SAFE })).toMatchObject({ result: 'done' });
    // Ways that end early: the passkey says no, and a passkey that gives another key than before.
    device.device.says = false;
    expect(await press({ do: 'alive', account: SAFE })).toMatchObject({ result: 'refused' });
    device.device.says = true;
    device.device.changes = true;
    expect(await press({ do: 'alive', account: SAFE })).toMatchObject({ result: 'refused' });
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

/** An owner signs what they read. Whoever stands between them and the network, our own service too, can say something else. */
describe('what is signed is what the page said', () => {
  const mine = async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    await owns(key.address);
  };
  const limit = { what: 'limit' as const, token: `0x${'0'.repeat(40)}`, perDay: '1000', perPayee: '1000' },
    asks = {
      pay: { what: 'pay' as const, token: limit.token, to: SHOP, amount: '7' },
      limit,
      cap: { what: 'cap' as const, token: limit.token, payee: SHOP, perDay: '9' },
      guardians: { what: 'guardians' as const, guardians: friends.map((one) => one.address), threshold: 2, overrule: 3 },
      heir: { what: 'heir' as const, heir: SHOP, silence: 7_776_000 },
      'no heir': { what: 'heir' as const, heir: null, silence: 0 },
      owner: { what: 'owner' as const, owner: SHOP },
      leave: { what: 'leave' as const, to: SHOP },
    },
    calls = {
      pay: { do: 'pay slowly', safe: SAFE, token: limit.token, to: SHOP, amount: 7n },
      limit: { do: 'limit', safe: SAFE, token: limit.token, perDay: 1000n, perPayee: 1000n },
      cap: { do: 'cap', safe: SAFE, token: limit.token, payee: SHOP, perDay: 9n },
      guardians: { do: 'guardians', safe: SAFE, guardians: friends.map((one) => one.address), threshold: 2, overrule: 3 },
      heir: { do: 'heir', safe: SAFE, heir: SHOP, silence: 7_776_000 },
      'no heir': { do: 'heir', safe: SAFE, heir: null, silence: 0 },
      owner: { do: 'owner', safe: SAFE, owner: SHOP },
      leave: { do: 'leave', safe: SAFE, to: SHOP },
    } satisfies Record<keyof typeof asks, KeeperCall>;
  const id = `0x${'1'.repeat(64)}`,
    waiting = (asked: ProtectedAccountView['waiting'][number]['asked'], call: string) =>
      (waits = [{ id, from: NOW - 5, until: NOW + 9_999, call, asked }]),
    finish = { do: 'finish', account: SAFE, id } satisfies ProtectedOrder;

  it.each(Object.keys(asks) as (keyof typeof asks)[])('finishes %s, byte for byte as it was asked for', async (what) => {
    waiting(asks[what], callData(calls[what]));
    await mine();
    expect(await press(finish)).toMatchObject({ result: 'done' });
    expect(sent.map((one) => parseTransaction(one as `0x02${string}`).data)).toEqual([callData(calls[what])]);
  });

  // Catches: a second press that ends the friends' say over a stolen key, with no word of that beside it (31 Dec 2026).
  it('says at the second press too what the friends it sets can and can’t do', async () => {
    waiting({ ...asks.guardians, overrule: 0 }, callData({ ...calls.guardians, overrule: 0 }));
    await mine();
    expect(await plug.review(finish)).toMatchObject({
      means: expect.stringContaining('Main key stolen: the thief can take everything') as string,
    });
    waiting(limit, callData(calls.limit));
    await mine();
    expect(await plug.review(finish)).toMatchObject({ means: null });
  });

  // Catches: "1,000 a day can leave" on the page, and a wallet of somebody else for every day in what the main key signs.
  it.each([
    ['another call', () => callData({ do: 'daily', safe: SAFE, daily: SHOP })],
    ['another amount', () => callData({ ...calls.limit, perDay: 1001n })],
    ['another account', () => callData({ ...calls.limit, safe: SHOP })],
    ['something behind it', () => `${callData(calls.limit)}00`],
  ])('signs nothing when %s stands behind the words', async (_, call) => {
    waiting(limit, call());
    await mine();
    expect(await press(finish)).toMatchObject({ refused: 'protected.unlike' });
    expect(sent).toEqual([]);
  });
  it('signs nothing that this app can’t name', async () => {
    waiting({ what: 'unknown' }, callData(calls.limit));
    await mine();
    expect(await press(finish)).toMatchObject({ refused: 'protected.unlike' });
  });
  it('signs nothing when the page names something else by the time of the press', async () => {
    waiting(limit, callData(calls.limit));
    await mine();
    const reviewed = await plug.review(finish);
    if ('refused' in reviewed) throw new Error(reviewed.words);
    waiting(asks.cap, callData(calls.cap));
    engine.again();
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]?.waiting[0]?.deed.what).toBe('cap'));
    expect(await plug.send(reviewed)).toMatchObject({ result: 'refused', code: 'next.moved_on' });
    expect(sent).toEqual([]);
  });

  // Catches: a review of 0.0000018 ETH after which the everyday wallet gives 20 ETH and the main key signs for 5.
  describe('and costs no more', () => {
    const rich = { ...good, has: `${BigInt(good.costs) * 5n}` },
      times = (n: bigint, by: bigint, of = rich) => ({ ...of, maxFeePerGas: String((2_000_000n * n) / by) }),
      slowly: ProtectedOrder = { do: 'pay', account: SAFE, asset: 'ETH', amount: '2', to: SHOP, slowly: true },
      then = async (
        later: ProtectedAccountCheck,
        first: ProtectedAccountCheck = rich,
        order: ProtectedOrder = { do: 'stop', account: SAFE },
      ) => {
        nextCheck = first;
        await mine();
        const reviewed = await plug.review(order);
        if ('refused' in reviewed) throw new Error(reviewed.words);
        nextCheck = later;
        const out = await plug.send(reviewed);
        const signed = sent.map((one) => parseTransaction(one as `0x02${string}`));
        return {
          reviewed,
          out,
          costs: signed.map((one) => (one.gas ?? 0n) * (one.maxFeePerGas ?? 0n)),
          gifts: left.filter((one) => one.startsWith('paid ')),
        };
      };
    it('takes no more than was shown when the network got a little busier', async () => {
      const { out, costs } = await then(times(11n, 10n), rich, slowly);
      expect(out.result).toBe('done');
      expect(costs).toHaveLength(1);
      expect(costs[0]).toBeLessThanOrEqual(BigInt(good.costs));
      expect(costs[0]).toBeGreaterThan((BigInt(good.costs) * 99n) / 100n);
    });
    it.each([
      ['a fifth more', times(12n, 10n)],
      ['far more, and says it costs the same', { ...times(5_000n, 1n), costs: good.costs }],
      ['far more by the gas alone', { ...rich, gas: '90000000', costs: good.costs }],
    ])('sends nothing for %s', async (_, later) => {
      const { out, costs, gifts } = await then(later, rich, slowly);
      expect(out).toMatchObject({ result: 'refused', code: 'protected.dearer' });
      expect([costs, gifts]).toEqual([[], []]);
    });
    // Catches: a stop signed with less than it takes to get into the place of what hangs, or for more than its review said.
    it('says more for a stop, and signs only what it takes, up to that', async () => {
      const { reviewed, out, costs } = await then(times(12n, 10n));
      expect([reviewed.fee.amount, out.result]).toEqual(['0.0000045', 'done']);
      expect(costs).toEqual([(BigInt(good.costs) * 12n) / 10n]);
    });
    it.each([times(26n, 10n), { ...times(5_000n, 1n), costs: good.costs }])('sends no stop for more than that', async (later) => {
      const { out, costs, gifts } = await then(later);
      expect(out).toMatchObject({ result: 'refused', code: 'protected.dearer' });
      expect([costs, gifts]).toEqual([[], []]);
    });
    it('gives the main key nothing where nothing was said, and no more than was said', async () => {
      const poor = await then({ ...rich, has: '0' });
      expect(poor.reviewed.gift).toBeNull();
      expect(poor.out).toMatchObject({ result: 'refused', code: 'protected.dearer' });
      expect(poor.gifts).toEqual([]);
    });
    it('gives what was said at the most', async () => {
      const { reviewed, out, gifts } = await then(times(11n, 10n, { ...good, has: '0' }), good);
      expect(reviewed.gift).toMatchObject({ amount: '0.000009', first: true });
      expect(out.result).toBe('done');
      expect(gifts).toHaveLength(1);
      expect(BigInt(/"value":\s*"?(0x[0-9a-f]+)/i.exec(gifts[0]!)?.[1] ?? '0x0')).toBe(9_000_000_000_000n);
    });
    // Catches: "the next thing it signs fills that up", and after it the main key has too little again.
    it('leaves the main key enough for a stop once this one is paid', async () => {
      const costs = BigInt(good.costs),
        has = costs * 3n,
        { gifts } = await then({ ...good, has: `${has}` }, { ...good, has: `${has}` }),
        gift = BigInt(/"value":\s*"?(0x[0-9a-f]+)/i.exec(gifts[0] ?? '')?.[1] ?? '0x0');
      expect(has + gift - costs).toBeGreaterThanOrEqual(costs * 4n);
    });
  });

  // Catches: another contract under the same name, on a network where money has value.
  it('knows the contract of a network where money has value by itself, or does nothing there', async () => {
    const offer = async (chainId: number, keeper = KEEPER) => {
      named = { chainId, keeper };
      user = `somebody ${chainId} ${keeper}`;
      return known(plug.here);
    };
    expect(await offer(CHAIN)).toBe(true);
    expect(await offer(8453)).toBe(false);
    written[8453] = KEEPER;
    expect(await offer(8453, SHOP)).toBe(false);
    user = 'somebody else';
    named = { chainId: 8453, keeper: KEEPER.toUpperCase().replace('0X', '0x') };
    expect(await known(plug.here)).toBe(true);
  });

  // Catches: @mallory added as a friend by whoever typed @bob.
  it('adds nobody else than the name that was typed', async () => {
    expect(await plug.find('@bob')).toMatchObject({ refused: 'protected.other_name' });
    expect(await plug.find('@nora')).toMatchObject({ who: { name: '@nora' }, odd: null });
    expect(await plug.find('@NORA')).toMatchObject({ who: { name: '@nora' }, odd: null });
    expect(await plug.find('@lee')).toMatchObject({ odd: '@lee is called @lee_two now.' });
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
  const slowly = { do: 'pay', account: SAFE, asset: 'ETH', amount: '2', to: SHOP, slowly: true } satisfies ProtectedOrder;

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

  describe('and none while everything is frozen', () => {
    const [frozen, unread] = ['protocol.protected_account_frozen', 'protocol.protected_account_freeze_unread'];
    beforeEach(() => {
      nextCheck = { ...good, has: `${BigInt(good.costs) * 5n}` };
    });

    // Catches: somebody who froze everything and signs for nothing, or reads that the network is away.
    it('says so before anybody signs, and that it couldn’t be read where it couldn’t', async () => {
      await alone();
      nextCheck = { is: 'refused', why: 'frozen' };
      const said = await press(slowly);
      expect(said).toMatchObject({ refused: frozen, words: expect.stringMatching(/^Your account is frozen\..*Nothing was sent\./) });
      nextCheck = { is: 'refused', why: 'freeze unread' };
      expect(await press(slowly)).toMatchObject({ refused: unread, words: expect.stringContaining('couldn’t check') });
      expect([sent.length, paid().length]).toEqual([0, 0]);
    });

    it('asks again when it is pressed, and nothing leaves the wallet for the fee either', async () => {
      nextCheck = good;
      await alone();
      const reviewed = await plug.review(slowly);
      if ('refused' in reviewed) throw new Error(reviewed.words);
      nextCheck = { is: 'refused', why: 'frozen' };
      expect(await plug.send(reviewed)).toMatchObject({ result: 'refused', code: frozen });
      expect([sent.length, paid().length]).toEqual([0, 0]);
    });

    it.each([frozen, unread])('counts as not sent when our service holds it back in the last moment: %s', async (code) => {
      await alone();
      [holds, landed] = [{ from: 1, code }, 'unseen'];
      expect(await press(slowly)).toMatchObject({ result: 'refused', code });
      expect(sent).toHaveLength(1);
      // Opened again: only a press of theirs sends it, and then it goes.
      holds = null;
      // Whatever would begin by itself has had its turns by then.
      for (let n = 0; n < 100; n += 1) await new Promise((done) => setImmediate(done));
      expect(sent).toHaveLength(1);
      await press(slowly);
      expect(sent.length).toBeGreaterThan(1);
      expect(new Set(sent.map((one) => parseTransaction(one as `0x02${string}`).nonce ?? 0)).size).toBe(1);
    });

    // Catches: a payment that nobody saw yet, handed in again by itself once they opened everything.
    it('hands nothing in again by itself after our service held it back once', async () => {
      await alone();
      landed = 'unseen';
      expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
      const usual = sent.length;
      expect(usual).toBeGreaterThan(5);
      [sent.length, holds] = [0, { from: 2, code: frozen }];
      expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
      expect(sent).toHaveLength(2);
    });
  });

  // Catches: a payment that goes twice after a sign-out, which takes with it what this browser knew of the first one.
  it('sends nothing beside what the network still has of this key, but a stop', async () => {
    nextCheck = { ...good, nonce: 1, ahead: 1, has: `${BigInt(good.costs) * 4n}` };
    await alone();
    expect(await press(slowly)).toMatchObject({ result: 'refused', code: 'next.still_sending' });
    expect(sent).toHaveLength(0);
    expect(await press({ do: 'stop', account: SAFE })).toMatchObject({ result: 'done' });
    expect(sent).toHaveLength(1);
  });

  /** What our service says for a stop while something else has the first free number: that number, and a fee that takes its place. */
  const ahead = (by: bigint): ProtectedAccountCheck => ({
    ...good,
    ahead: 1,
    maxFeePerGas: String(2_000_000n * by),
    has: `${BigInt(good.costs) * 40n}`,
  });
  const STOP = { do: 'stop', account: SAFE } satisfies ProtectedOrder;
  const looks = async (order: ProtectedOrder) => {
    const reviewed = await plug.review(order);
    if ('refused' in reviewed) throw new Error(reviewed.words);
    return reviewed;
  };
  const signed = () => sent.map((one) => parseTransaction(one as `0x02${string}`));

  // Catches: a stop that lines up behind a payment that hangs, while somebody takes the money.
  it('stops in the place of a payment that hangs, and the review says so', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 40n}` };
    await alone();
    landed = 'waiting';
    expect((await looks(slowly)).instead).toBeUndefined();
    expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
    nextCheck = ahead(2n);
    const stop = await looks(STOP);
    expect(stop.instead).toBe(true);
    isBusy = true;
    expect(await plug.send(stop)).toMatchObject({ result: 'unanswered' });
    expect(signed().map((one) => [one.nonce ?? 0, one.maxFeePerGas])).toEqual([
      [0, 2_000_000n],
      [0, 4_000_000n],
    ]);
  });
  // Catches: "Something you confirmed is still on its way" for a stop that hangs itself, however often it is pressed.
  it('sends a stop again when it hangs itself, by the same review and by a new one', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 40n}` };
    await alone();
    const stop = await looks(STOP);
    for (const state of ['waiting', 'unseen'] as const) {
      landed = state;
      expect(await plug.send(stop)).toMatchObject({ result: 'unanswered' });
      expect(await press(STOP)).toMatchObject({ result: 'unanswered' });
    }
    // Each hands itself in again while nobody has seen it: that is the same one.
    expect(new Set(signed().map((one) => one.nonce ?? 0))).toEqual(new Set([0]));
    landed = 'done';
    const usual = sent.length;
    expect(await plug.send(stop)).toMatchObject({ result: 'done' });
    expect(sent).toHaveLength(usual + 1);
  });
  // Catches: "Press again: it goes with a higher fee", and then a second review while somebody takes the money.
  it('goes with the higher fee when it is pressed again, by the same review', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 40n}` };
    await alone();
    const stop = await looks(STOP);
    holds = { from: 1, code: 'protocol.protected_account_fee_too_low' };
    expect(await plug.send(stop)).toMatchObject({ result: 'refused' });
    [holds, nextCheck] = [null, ahead(2n)];
    expect(await plug.send(stop)).toMatchObject({ result: 'done' });
    // Never more than the review said.
    nextCheck = ahead(3n);
    const dearer = await looks(STOP);
    nextCheck = ahead(9n);
    expect(await plug.send(dearer)).toMatchObject({ result: 'refused', code: 'protected.dearer' });
  });
  // Catches: a no that is kept for its review for good, so that pressing again never sends.
  it.each([
    ['a stop', STOP],
    ['a payment', slowly],
  ])('sends %s that was refused when it is pressed again', async (_, order) => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 40n}` };
    await alone();
    const reviewed = await looks(order);
    holds = { from: 1, code: 'protocol.protected_account_fee_too_low' };
    expect(await plug.send(reviewed)).toMatchObject({ result: 'refused', words: expect.stringContaining('Press again') as string });
    holds = null;
    expect(await plug.send(reviewed)).toMatchObject({ result: 'done' });
    expect(sent).toHaveLength(2);
    // What went stays what it was.
    expect(await plug.send(reviewed)).toMatchObject({ result: 'done' });
    expect(sent).toHaveLength(2);
  });
  // Catches: a stop that isn't sent because our service can't say a second time what it takes.
  it('stops with what it read for the review when it can’t be read again, and a payment waits', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 40n}` };
    await alone();
    const [stop, pays] = [await looks(STOP), await looks(slowly)];
    nextCheck = 'away';
    expect(await plug.send(pays)).toMatchObject({ result: 'refused' });
    expect(sent).toHaveLength(0);
    expect(await plug.send(stop)).toMatchObject({ result: 'done' });
    expect(sent).toHaveLength(1);
  });
  it('says why the same thing isn’t sent beside an old one, before anybody signs and after', async () => {
    const twin = 'protocol.protected_account_still_out';
    nextCheck = { is: 'refused', why: 'still out' };
    await alone();
    expect(await press(slowly)).toMatchObject({ refused: twin, words: expect.stringContaining('can still go through') as string });
    nextCheck = { ...good, has: `${BigInt(good.costs) * 40n}` };
    holds = { from: 1, code: twin };
    expect(await press(slowly)).toMatchObject({ result: 'refused', code: twin });
    expect(sent).toHaveLength(1);
  });
  // Catches: a payment that is handed in again for minutes after a stop took its place.
  it('hands nothing in again that gave way to a stop', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 40n}` };
    await alone();
    [landed, holds] = ['unseen', { from: 2, code: 'protocol.protected_account_gave_way' }];
    expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
    expect(sent).toHaveLength(2);
  });

  // Catches: a payment out of the everyday wallet that gives way to a gift nobody needs yet, or a stop that waits for one because its fee does.
  it('lets the everyday wallet’s gift go ahead only when the stop needs it', async () => {
    await alone();
    nextCheck = { ...good, has: '0' };
    expect(await press(STOP)).toMatchObject({ result: 'done' });
    nextCheck = { ...good, has: good.costs };
    expect(await press(STOP)).toMatchObject({ result: 'done' });
    expect([walletSent.map(({ urgent }) => urgent), sent.length]).toEqual([[true, false], 2]);
  });

  describe('out of an everyday wallet that owns the account', () => {
    const owned = async () => {
      await known(plug.offer);
      state = stateOf(WALLET, null, []);
      expect(await plug.follow(SAFE)).toBe(true);
      await vi.waitFor(async () => expect((await known(plug.accounts))[0]?.key).toBe('wallet'));
    };
    // Catches: a stop behind a payment that hangs, behind another tab, or after a no that never becomes a yes.
    it.each([
      ['a stop', STOP],
      ['a sign of life', { do: 'alive', account: SAFE } satisfies ProtectedOrder],
    ])('sends %s with the first free number and at once, whatever hangs', async (_, order) => {
      await owned();
      walletSays = { is: 'lost' };
      expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
      [counts, isBusy, landed] = [{ latest: 1, pending: 3 }, true, 'waiting'];
      expect(await press(slowly)).toMatchObject({ result: 'refused' });
      const reviewed = await looks(order);
      walletSays = { is: 'no', refused: 'wallet.in_doubt', words: 'An earlier payment from your wallet has no answer yet.' };
      expect(await plug.send(reviewed)).toMatchObject({ result: 'refused', code: 'wallet.in_doubt' });
      [walletSays, landed] = [null, 'done'];
      expect(await plug.send(reviewed)).toMatchObject({ result: 'done' });
      expect(walletSent.map(({ nonce, urgent }) => [nonce, urgent])).toEqual([
        [0, false],
        [1, true],
        [1, true],
      ]);
    });
    describe('that can’t take the place of what hangs yet', () => {
      beforeAll(() => void (paysAhead = false));
      afterAll(() => void (paysAhead = true));
      // Catches: a stop under a number that is taken, with a fee for which the network never lets it in.
      it('sends a stop right behind it, and promises nothing else', async () => {
        await owned();
        [counts, isBusy, nextCheck] = [{ latest: 1, pending: 3 }, true, { ...good, nonce: 1, ahead: 2 }];
        const reviewed = await looks(STOP);
        expect(reviewed.instead).toBeUndefined();
        expect(await plug.send(reviewed)).toMatchObject({ result: 'done' });
        expect(walletSent).toMatchObject([{ nonce: 3, urgent: false }]);
      });
    });
    // Catches: the same payment twice, once the network forgot it together with what was before it.
    it('sends the same payment in its old place or not at all, also after something else went first', async () => {
      await owned();
      walletSays = { is: 'lost' };
      counts = { latest: 1, pending: 1 };
      expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
      expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
      counts = { latest: 0, pending: 0 };
      const twin = 'protocol.protected_account_still_out';
      expect(await press(slowly)).toMatchObject({ code: twin });
      expect(await press({ do: 'alive', account: SAFE })).toMatchObject({ result: 'unanswered' });
      expect(await press(slowly)).toMatchObject({ code: twin });
      expect(walletSent.map(({ nonce }) => nonce)).toEqual([1, 1, 0]);
      counts = { latest: 1, pending: 1 };
      walletSays = null;
      // The sign of life has the number before it by now.
      landed = 'done';
      expect(await press(slowly)).toMatchObject({ result: 'done' });
      expect(walletSent.at(-1)).toMatchObject({ nonce: 1 });
    });
    // Catches: one that nobody knows any more because another one was turned down under its number, or because one before it went through.
    it.each([
      ['the wallet turned another one down', { latest: 2, pending: 2 }, { is: 'no', refused: 'wallet.refused', words: 'No.' }],
      ['one before it went through', { latest: 0, pending: 0 }, null],
    ] as const)('remembers it after %s', async (_, then, says) => {
      await owned();
      [walletSays, counts] = [{ is: 'lost' }, { latest: 2, pending: 2 }];
      expect(await press(slowly)).toMatchObject({ result: 'unanswered' });
      [walletSays, counts] = [says, then];
      await press({ ...slowly, amount: '3' });
      expect(walletSent).toHaveLength(2);
      counts = { latest: 1, pending: 1 };
      expect(await press(slowly)).toMatchObject({ code: 'protocol.protected_account_still_out' });
      expect(walletSent).toHaveLength(2);
    });
  });

  // Catches: a stop that never goes out because the everyday wallet, which a thief has emptied, can't fill up a main key that had enough.
  it('stops with what the main key has, also when the everyday wallet is empty', async () => {
    nextCheck = { ...good, has: good.costs };
    await alone();
    gas = 0n;
    expect(await press({ do: 'stop', account: SAFE })).toMatchObject({ result: 'done' });
    expect([sent.length, paid().length]).toEqual([1, 0]);
    gas = 10n ** 18n;
    expect(await press({ do: 'stop', account: SAFE })).toMatchObject({ result: 'done' });
    expect([sent.length, paid().length]).toEqual([2, 1]);
  });

  // Catches: everything stopped on the page, while the stolen everyday wallet or an allowance pays on through the network.
  it('ends everything on the network with the main key, and with the everyday wallet where that key isn’t', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 5n}` };
    await alone();
    const order = { do: 'stop all', account: SAFE } satisfies ProtectedOrder,
      data = callData({ do: 'stop all', safe: SAFE });
    const reviewed = await plug.review(order);
    if ('refused' in reviewed) throw new Error(reviewed.words);
    expect(reviewed).toMatchObject({ signs: 'main key', waits: null });
    const sending = plug.send(reviewed);
    expect(await plug.out(reviewed)).toBe(true);
    expect(await sending).toMatchObject({ result: 'done' });
    expect(parseTransaction(sent[0] as `0x02${string}`).data).toBe(data);
    await owns(friends[0]!.address);
    expect(await press(order)).toMatchObject({ result: 'done' });
    expect(walletSent.at(-1)).toMatchObject({ data, urgent: true });
    // One that the network turned away never counts as out.
    walletSays = { is: 'no', refused: 'x', words: 'TEST' };
    const again = await plug.review(order);
    if ('refused' in again) throw new Error(again.words);
    void plug.send(again);
    expect(await plug.out(again)).toBe(false);
  });
  // Catches: somebody who lives on the everyday wallet, whose heir has asked, and who is sent to look for the main key.
  it('says with the everyday wallet that they are there, where the main key isn’t', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 5n}` };
    await alone();
    await owns(friends[0]!.address);
    const reviewed = await plug.review({ do: 'alive', account: SAFE });
    expect(reviewed).toMatchObject({ signs: 'everyday wallet', waits: null });
    expect(await press({ do: 'alive', account: SAFE })).toMatchObject({ result: 'done' });
    expect(walletSent.at(-1)).toMatchObject({ data: callData({ do: 'alive', safe: SAFE }), urgent: true });
    expect(sent).toHaveLength(0);
  });
  // Catches: "You are still active", sent with the everyday wallet when the contract takes that no more, and the heir gets the account all the same.
  it('sends no sign of life with an everyday wallet that no longer counts as one', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 5n}` };
    keyWait = { key: 31_536_000 };
    const seen = async () => [...(await known(plug.accounts)), ...(await known(plug.looked))][0];
    try {
      await alone();
      await owns(friends[0]!.address);
      const named = { ...state!, heir: friends[1]!.address, silence: 7_776_000 };
      state = { ...named, keySeen: NOW - 31_536_000 };
      engine.again();
      await vi.waitFor(async () => expect((await seen())?.heir?.everydayShows).toBe(NOW * 1000));
      expect(await plug.review({ do: 'alive', account: SAFE })).toMatchObject({ refused: 'protected.main_key_only' });
      state = { ...named, keySeen: NOW - 31_535_999 };
      engine.again();
      await vi.waitFor(async () => expect((await seen())?.heir?.everydayShows).toBe((NOW + 1) * 1000));
      expect(await plug.review({ do: 'alive', account: SAFE })).toMatchObject({ signs: 'everyday wallet' });
    } finally {
      keyWait = {};
    }
  });
  // Catches: "the network has the stop" when our service never answered, and the freeze behind it signs this device out.
  it('says that a stop is out only once our service took it', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 5n}` };
    await alone();
    landed = 'unseen';
    const outOf = async (): Promise<boolean> => {
      const reviewed = await plug.review({ do: 'stop all', account: SAFE });
      if ('refused' in reviewed) throw new Error(reviewed.words);
      void plug.send(reviewed);
      return plug.out(reviewed);
    };
    holds = { from: 1, code: 'protocol.test_no_answer' };
    expect(await outOf()).toBe(false);
    holds = null;
    expect(await outOf()).toBe(true);
  });

  // Catches: an allowance signed with other terms than the page showed, one for the account's own wallet, and one without an end.
  it('gives an allowance with the very terms that were shown, and ends it at once', async () => {
    nextCheck = { ...good, has: `${BigInt(good.costs) * 5n}` };
    await alone();
    const [now] = await known(plug.accounts),
      until = now!.now + 86_400_000,
      order = {
        do: 'allow',
        account: SAFE,
        who: { address: SHOP, name: 'Nora' },
        asset: 'ETH',
        aDay: '0.1',
        total: '0.3',
        until,
        only: [friends[1]!],
      } satisfies ProtectedOrder,
      token = `0x${'0'.repeat(40)}`,
      terms = { token, perDay: 10n ** 17n, total: 3n * 10n ** 17n, until: until / 1000, payees: [friends[1]!.address] };
    expect(await press(order)).toMatchObject({ result: 'done' });
    expect(parseTransaction(sent[0] as `0x02${string}`).data).toBe(callData({ do: 'allow', safe: SAFE, who: SHOP, terms }));
    expect(left).toContain(`called ${SHOP} Nora`);
    for (const [wrong, why] of [
      [{ who: { address: WALLET, name: null } }, 'protected.own_allowance'],
      [{ until: now!.now }, 'protected.allowance_end'],
      [{ until: now!.now + 400 * 86_400_000 }, 'protected.allowance_end'],
      [{ aDay: '0' }, 'protected.amount'],
      [{ only: [{ address: '0x12', name: null }] }, 'protected.address'],
    ] as const)
      expect(await plug.review({ ...order, ...wrong })).toMatchObject({ refused: why });
    expect(await press({ do: 'end allowance', account: SAFE, who: order.who, asset: 'ETH' })).toMatchObject({ result: 'done' });
    const none = { token, perDay: 0n, total: 0n, until: 0, payees: [] };
    expect(parseTransaction(sent.at(-1) as `0x02${string}`).data).toBe(callData({ do: 'allow', safe: SAFE, who: SHOP, terms: none }));
    // An everyday wallet with an end: the day's limit still holds it, so its own terms only say until when.
    expect(await press({ do: 'everyday', account: SAFE, wallet: WALLET, ends: { asset: 'ETH', until } })).toMatchObject({ result: 'done' });
    const all = { token, perDay: 2n ** 128n - 1n, total: 2n ** 128n - 1n, until: until / 1000, payees: [] };
    expect(parseTransaction(sent.at(-1) as `0x02${string}`).data).toBe(
      callData({ do: 'daily with', safe: SAFE, daily: WALLET, terms: all }),
    );
  });

  // Catches: "confirm it with your face" and then "the wallet can't send this", for whoever has a wallet that only signs (31 Dec 2026).
  it('says before anybody signs that the wallet only signs, and asks nothing of it', async () => {
    fillsTo = undefined;
    wallets = { ...wallets, sends: false };
    await alone();
    expect(await known(plug.offer)).toMatchObject({ onlySigns: true });
    const lacks = {
      refused: 'protected.no_fee',
      words: expect.stringMatching(/Your wallet can’t send yet\. Send 0\.\d{1,4} \w+ to 0x/) as string,
    };
    expect(await plug.review({ do: 'stop', account: SAFE })).toMatchObject(lacks);
    // With enough for this one the main key does it all, and nothing is promised to it. What the everyday wallet pays waits for that one: a payment that
    // either of them could send would go out twice after an answer that got lost.
    nextCheck = { ...good, has: good.costs };
    expect(await plug.review({ do: 'stop', account: SAFE })).toMatchObject({ signs: 'main key', gift: null });
    const quick = { do: 'pay', account: SAFE, asset: 'ETH', amount: '0.1', to: WALLET } satisfies ProtectedOrder;
    expect(await press(quick)).toMatchObject({ refused: 'protected.only_signs' });
    expect(await press({ ...quick, slowly: true })).toMatchObject({ result: 'done' });
    expect([sent.length, paid().length]).toEqual([1, 0]);
    for (const open of [SHOP, null]) {
      wallets = { open, known: WALLET };
      expect(await press(quick)).toMatchObject({ refused: 'protected.not_everyday_here' });
    }
    expect([sent.length, paid().length]).toEqual([1, 0]);
    // Another wallet took its place between the look and the press.
    wallets = { open: WALLET, known: WALLET };
    nextCheck = null;
    const [byKey, byWallet] = [
      await plug.review(slowly),
      await plug.review({ ...slowly, amount: '0.1', slowly: undefined } as ProtectedOrder),
    ];
    if ('refused' in byKey || 'refused' in byWallet) throw new Error('nothing to press');
    expect([byKey.signs, byWallet.signs]).toEqual(['main key', 'everyday wallet']);
    wallets = { ...wallets, sends: false };
    for (const one of [byKey, byWallet]) expect(await plug.send(one)).toMatchObject({ result: 'refused', code: 'protected.only_signs' });
    expect([sent.length, paid().length]).toEqual([1, 0]);
  });

  // Catches: a stop that never goes out because the wallet can't fill the main key up for five of them, though it has enough for this one (31 Dec 2026).
  it('gives what this stop needs when the everyday wallet has too little to fill the main key up', async () => {
    const costs = BigInt(good.costs),
      gifts = () => paid().map((one) => BigInt(/"value":\s*"?(0x[0-9a-f]+)/i.exec(one)?.[1] ?? '0x0'));
    nextCheck = { ...good, has: '100' };
    await alone();
    // Exactly enough to fill it up, and nothing left for the fee of giving it.
    for (const holds of [costs * 2n, costs * 5n - 100n]) {
      gas = holds;
      expect(await press({ do: 'stop', account: SAFE })).toMatchObject({ result: 'done' });
      expect(gifts().at(-1)).toBe(costs - 100n);
    }
    gas = costs * 6n;
    expect(await press({ do: 'stop', account: SAFE })).toMatchObject({ result: 'done' });
    expect(gifts().at(-1)).toBe(costs * 5n - 100n);
    gas = costs - 100n;
    const said = await press({ do: 'stop', account: SAFE });
    expect(said).toMatchObject({ result: 'refused', code: 'protected.no_fee' });
    expect([sent.length, gifts().length]).toEqual([3, 3]);
  });

  it('says what is missing when the everyday wallet can’t pay the fee, and sends nothing', async () => {
    await alone();
    gas = 0n;
    expect(await press(slowly)).toMatchObject({ result: 'refused', code: 'protected.no_fee' });
    expect([sent.length, paid().length]).toEqual([0, 0]);
  });
});

// Catches: money that goes to an account whose owner can do nothing there: an address to pay into, a way back that ends after the last signature, a wallet
// that is named and never pays. A wallet that isn't open can be such a one, and nobody knows it (31 Dec 2026).
describe('what begins, only begins with a wallet that can send', () => {
  const as = (order: object) => ({ account: SAFE, ...order }) as ProtectedOrder,
    begins = [
      { do: 'protect', ...settings },
      { do: 'take', as: 'new key', ...settings },
      { do: 'take', as: 'heir', ...settings, everyday: null },
      { do: 'inherit' },
      { do: 'everyday', wallet: WALLET },
    ].map(as),
    cases = [
      ['only signs', { open: WALLET, known: WALLET, sends: false as const }, 'protected.not_yet'],
      ['isn’t open', { open: null, known: WALLET }, 'protected.not_open'],
      ['isn’t the one that is open', { open: SHOP, known: WALLET }, 'protected.not_open'],
      ['asks another network of the same name', { open: WALLET, known: WALLET, elsewhere: true }, 'protected.elsewhere'],
      [
        'finds something else at our address there',
        { open: WALLET, known: WALLET, elsewhere: 'something else' as const },
        'protected.elsewhere',
      ],
    ] as const;
  const mine = async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    await owns(key.address);
    return key;
  };
  it.each(cases)('at every door alike when the everyday wallet %s', async (_, now, refused) => {
    await mine();
    const reviewed = await plug.review(as({ do: 'everyday', wallet: SHOP }));
    if ('refused' in reviewed) throw new Error(reviewed.words);
    wallets = now;
    for (const order of begins) expect([order.do, await plug.review(order)]).toEqual([order.do, expect.objectContaining({ refused })]);
    expect(await plug.takesIn(SAFE)).toMatchObject({ refused });
    // Another wallet took its place after the look.
    expect(await plug.send(reviewed)).toMatchObject({ result: 'refused', code: refused });
    engine.again();
    await vi.waitFor(async () => expect((await known(plug.offer)).notYet).toMatchObject({ refused }));
    // What stands keeps its way out: the main key goes on with what it has, and a wallet that is taken off needs none.
    nextCheck = { ...good, has: good.costs };
    for (const order of [
      as({ do: 'stop' }),
      as({ do: 'everyday', wallet: null }),
      as({ do: 'leave', to: SHOP }),
      as({ do: 'move key', to: SHOP }),
    ])
      expect(await plug.review(order)).toMatchObject({ signs: 'main key' });
    expect([sent.length, left.filter((one) => one.startsWith('paid ')).length]).toEqual([0, 0]);
  });
  it.each(cases)('and nobody becomes an heir with one that %s, while a friend only signs', async (_, now, refused) => {
    await known(plug.offer);
    wallets = now;
    state = { ...stateOf(SHOP, null, [])!, heir: WALLET, silence: 1 };
    expect(await plug.help(SAFE, '')).toMatchObject({ refused });
    expect(follows).toEqual([]);
    state = { ...state, guardians: [WALLET, friends[0]!.address, friends[1]!.address] };
    expect(await plug.help(SAFE, '')).toBe(true);
  });
  // Catches: an owner whose main key is stolen and whose wallet can't send, shut out of the way back while the thief empties the account (31 Dec 2026).
  it.each(cases)('while the way back into an account that stands goes on, though the everyday wallet %s', async (_, now, refused) => {
    fillsTo = undefined;
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    wallets = now;
    const thief = `0x${'e'.repeat(40)}`,
      claimed = {
        ...stateOf(
          thief,
          SHOP,
          friends.map((one) => one.address),
        )!,
        next: { owner: key.address, from: NOW - 1, until: NOW + 99, byGuardians: true, overrules: true },
      };
    state = claimed;
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () => expect((await known(plug.looked)).concat(await known(plug.accounts))[0]?.key).toBe('next'));
    const take = as({ do: 'take', as: 'new key', ...settings, everyday: null }),
      from = { refused: 'protected.no_fee', words: expect.stringContaining(key.address) as string };
    // Without a fee it says before anybody signs where that has to go. A wallet that is open and sends gives it, whichever it is, and the review says so.
    if (now.open === SHOP) expect(await plug.review(take)).toMatchObject({ gift: { first: true } });
    else expect(await plug.review(take)).toMatchObject(from);
    nextCheck = { ...good, has: good.costs };
    expect(await plug.review(as({ do: 'take', as: 'new key', ...settings }))).toMatchObject({ refused });
    expect(await press(take)).toMatchObject({ result: 'done' });
    state = { ...claimed, next: { ...claimed.next, byGuardians: false, overrules: false } };
    engine.again();
    await vi.waitFor(async () => expect((await known(plug.looked)).concat(await known(plug.accounts))[0]?.next?.by).toBe('main key'));
    expect(await press(as({ do: 'accept' }))).toMatchObject({ result: 'done' });
    expect(sent).toHaveLength(2);
    if (now.open !== SHOP) expect(left.filter((one) => one.startsWith('paid '))).toEqual([]);
  });
  // Catches: a wallet that asks the public network of that name, gives the main key its fee there, and leaves the person waiting for ever (31 Dec 2026).
  it('gives the main key nothing from another network of the same name, also when it went there after the look', async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    const reviewed = await plug.review(as({ do: 'protect', ...settings }));
    if ('refused' in reviewed) throw new Error(reviewed.words);
    expect(reviewed.gift).toMatchObject({ first: true });
    // Nobody who only didn't hear from its node is told so, and nothing begins on a guess.
    wallets = { ...wallets, elsewhere: null };
    expect(await plug.review(as({ do: 'protect', ...settings }))).toMatchObject({ refused: 'next.unread' });
    wallets = { ...wallets, elsewhere: true };
    expect(await plug.send(reviewed)).toMatchObject({ result: 'refused', code: 'protected.elsewhere' });
    await vi.waitFor(async () => expect(await known(plug.offer)).toMatchObject({ onlySigns: true }));
    expect([sent.length, left.filter((one) => one.startsWith('paid ')).length]).toEqual([0, 0]);
  });
  // Catches: a stop that waits for the node of a wallet that isn't even needed, and an address on our own network that nobody outside can send to.
  it('keeps nobody from a stop, and names no address where nothing from outside arrives', async () => {
    await mine();
    wallets = { ...wallets, elsewhere: null };
    expect(await press(as({ do: 'stop' }))).toMatchObject({ result: 'done' });
    wallets = { ...wallets, elsewhere: true };
    nextCheck = { ...good, has: good.costs };
    expect(await press(as({ do: 'stop' }))).toMatchObject({ result: 'done' });
    nextCheck = good;
    expect(SLOW_WAIT).toBe(toFunctionSelector('slowWait()'));
    for (const now of [{ elsewhere: true }, { open: null }]) {
      wallets = { ...wallets, ...now };
      const poor = await plug.review(as({ do: 'stop' }));
      expect(poor).toMatchObject({ refused: 'protected.no_fee' });
      expect('words' in poor && poor.words).not.toMatch(/0x/);
    }
    expect(sent).toHaveLength(2);
  });
  it('and says nothing of it where it can', async () => {
    await mine();
    expect(await known(plug.offer)).not.toHaveProperty('notYet');
    expect(await plug.takesIn(SAFE)).toBe(true);
  });
});

// Catches: an account that begins with a wallet that can pay twice, and an heir whose stop waits behind what hangs in theirs (31 Dec 2026).
describe('while our service lets an account go only with the wallet we made', () => {
  const as = (order: object) => ({ account: SAFE, ...order }) as ProtectedOrder,
    starts = [
      { do: 'protect', ...settings },
      { do: 'take', as: 'new key', ...settings },
      { do: 'everyday', wallet: WALLET },
    ].map(as),
    heirs = [{ do: 'inherit' }, { do: 'take', as: 'heir', ...settings, everyday: null }].map(as);
  const mine = async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    await owns(key.address);
    engine.again();
  };
  beforeEach(() => void (lets = []));
  it.each([
    ['is one they brought', true, 'protocol.protected_account_brought_wallet'],
    ['can’t be told from one we made', null, 'protocol.protected_account_wallet_unread'],
  ] as const)('begins nothing with a wallet that %s, and keeps nobody from a stop or a way out', async (_, whose, refused) => {
    await mine();
    brought = whose;
    for (const order of starts) expect([order.do, await plug.review(order)]).toEqual([order.do, expect.objectContaining({ refused })]);
    expect(await plug.takesIn(SAFE)).toMatchObject({ refused });
    engine.again();
    await vi.waitFor(async () => expect((await known(plug.offer)).notYet).toMatchObject({ refused }));
    nextCheck = { ...good, has: good.costs };
    for (const order of [{ do: 'stop' }, { do: 'alive' }, { do: 'everyday', wallet: null }, { do: 'leave', to: SHOP }].map(as))
      expect(await plug.review(order)).toMatchObject({ signs: 'main key' });
    expect([sent.length, left.filter((one) => one.startsWith('paid ')).length]).toEqual([0, 0]);
  });
  it('begins with the one we made, and nobody asks or takes as an heir with any', async () => {
    brought = false;
    await mine();
    expect(await known(plug.offer)).not.toHaveProperty('notYet');
    expect((await known(plug.offer)).heirLater).toMatchObject({ refused: 'protocol.protected_account_heir_later' });
    expect(await plug.review(as({ do: 'everyday', wallet: SHOP }))).toMatchObject({ signs: 'main key' });
    for (const whose of [false, true]) {
      brought = whose;
      for (const order of heirs) expect(await plug.review(order)).toMatchObject({ refused: 'protocol.protected_account_heir_later' });
    }
  });
  it('and lets an heir ask as soon as our service does', async () => {
    [lets, brought] = [['heir'], false];
    await mine();
    state = { ...state!, heir: WALLET };
    expect(await known(plug.offer)).not.toHaveProperty('heirLater');
    expect(await plug.review(heirs[0]!)).toMatchObject({ signs: 'everyday wallet' });
  });
  it('says what our service refused, word for word as the page does, and keeps nothing of it as on its way', async () => {
    brought = false;
    await mine();
    for (const [why, refused] of [
      ['brought wallet', 'protocol.protected_account_brought_wallet'],
      ['heir', 'protocol.protected_account_heir_later'],
      ['wallet unread', 'protocol.protected_account_wallet_unread'],
    ] as const) {
      nextCheck = { is: 'refused', why };
      expect(await plug.review(as({ do: 'everyday', wallet: SHOP }))).toMatchObject({ refused });
      nextCheck = { ...good, has: good.costs };
      holds = { from: sent.length + 1, code: refused };
      expect(await press(as({ do: 'everyday', wallet: SHOP }))).toMatchObject({ result: 'refused', code: refused });
      holds = null;
      expect(await press(as({ do: 'everyday', wallet: null }))).toMatchObject({ result: 'done' });
    }
  });
});

// Catches: whoever signed for a friend and closed their wallet sees the friend's money as their own, and sends theirs to the friend's address.
describe('whose account it is', () => {
  const other = `0x${'e'.repeat(40)}`,
    shown = async () => {
      await known(plug.helps);
      return {
        own: (await known(plug.accounts))[0]?.address ?? null,
        helps: (await known(plug.helps)).map((one) => (one.guardian ? 'guardian' : one.heir ? 'heir' : 'on the list')),
      };
    };
  it.each([
    ['open', { open: WALLET, known: WALLET }, ['guardian']],
    ['closed', { open: null, known: WALLET }, ['guardian']],
    ['another one', { open: SHOP, known: WALLET }, ['guardian']],
    ['not known on this device', { open: null, known: null }, ['on the list']],
  ] as const)('is never the friend’s that one signs for, with the wallet %s', async (_, now, helps) => {
    wallets = now;
    state = stateOf(other, other, [WALLET, ...friends.slice(1).map((one) => one.address)]);
    expect(await shown()).toEqual({ own: null, helps });
  });
  // Catches: an account that somebody made to name this person's wallet or key, and that stands among theirs so that they send money there (1 Jan 2027).
  it('is one’s own by the key they showed for it that owns it, and by nothing that it names', async () => {
    wallets = { open: null, known: WALLET };
    const names = stateOf(
        other,
        WALLET,
        friends.map((one) => one.address),
      ),
      next = (owner: string) => ({ ...names!, next: { owner, byGuardians: true, overrules: false, from: NOW, until: NOW + 9 } });
    for (const [now, has] of [
      [names, []],
      [next(WALLET), []],
      [next(SHOP), [SHOP]],
      [{ ...names!, daily: SHOP }, [SHOP]],
      [{ ...names!, owner: SHOP }, [other]],
    ] as const) {
      [state, keys] = [now, { [SAFE]: [...has] }];
      engine.again();
      await vi.waitFor(async () => expect(await shown()).toEqual({ own: null, helps: ['on the list'] }));
    }
    [state, keys] = [names, { [SAFE]: [other] }];
    engine.again();
    await vi.waitFor(async () => expect(await shown()).toEqual({ own: SAFE, helps: [] }));
    // Another key owns it since, and our service hasn't seen that yet.
    [state, stale] = [{ ...names!, owner: SHOP }, other];
    engine.again();
    await vi.waitFor(async () => expect(await shown()).toEqual({ own: null, helps: ['on the list'] }));
    [state, stale, keys] = [names, null, {}];
    wallets = { open: null, known: null };
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () => expect(await shown()).toEqual({ own: null, helps: ['on the list'] }));
    // The pages that bring somebody back know it all the same, also when our service has it on no list.
    expect((await known(plug.looked)).map((one) => one.address)).toEqual([SAFE]);
    watches = false;
    engine.again();
    await vi.waitFor(async () => expect(await shown()).toEqual({ own: null, helps: [] }));
  });
  // Catches: an account that somebody put onto their list and that no page shows, so that nobody takes it off (1 Jan 2027).
  it('stands on a page whatever it names, as long as it is on their list, and can be taken off there', async () => {
    const thief = `0x${'d'.repeat(40)}`,
      theirs = '0x00000000000000000000000000000000000000dd';
    for (const names of [
      stateOf(other, thief, []),
      stateOf(other, null, [thief, SHOP, other]),
      { ...stateOf(other, null, [])!, heir: thief },
      { ...stateOf(other, null, [])!, next: { owner: thief, byGuardians: false, overrules: false, from: NOW, until: NOW + 9 } },
      stateOf(other, null, []),
    ]) {
      more = { [theirs]: { state: names } };
      keys = { [theirs]: [thief] };
      engine.again();
      await known(plug.accounts);
      await vi.waitFor(async () => {
        const seen = [
          ...(await known(plug.accounts)).map((one) => one.address),
          ...(await known(plug.helps)).map((one) => one.who.address),
        ];
        expect(seen).toEqual([theirs]);
      });
      expect(await plug.drop(theirs)).toBe(true);
      expect(more).toEqual({});
    }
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
  // Catches: somebody with an allowance who finds it nowhere, sees it as money of their own, or is asked to take with a wallet that has none.
  it('shows an allowance to whoever has it, and takes it with the wallet it names and no other', async () => {
    await known(plug.offer);
    const allowed = (who: string) => ({
      ...stateOf(
        other,
        other,
        friends.map((one) => one.address),
      )!,
      allowances: [{ who, token: `0x${'0'.repeat(40)}`, perDay: '2', total: '3', until: NOW + 60, payees: [], left: '1' }],
    });
    state = allowed(SHOP);
    expect(await plug.help(SAFE, 'Nora')).toMatchObject({ refused: 'protected.not_named' });
    state = allowed(WALLET);
    expect(await plug.help(SAFE, 'Nora')).toBe(true);
    await vi.waitFor(async () => expect((await known(plug.helps))[0]?.may).toHaveLength(1));
    expect(await known(plug.accounts)).toEqual([]);
    const order = { do: 'draw', account: SAFE, asset: 'ETH', amount: '0.000000000000000001', to: WALLET } satisfies ProtectedOrder;
    expect(await press(order)).toMatchObject({ result: 'done' });
    expect(walletSent.at(-1)?.data).toBe(callData({ do: 'pay', safe: SAFE, token: `0x${'0'.repeat(40)}`, to: WALLET, amount: 1n }));
    expect(sent).toEqual([]);
    expect(await plug.review({ ...order, asset: 'USDC' })).toMatchObject({ refused: 'protected.no_allowance' });
    nextCheck = { is: 'refused', why: 'over limit', left: '1' };
    expect(await plug.review(order)).toMatchObject({ words: expect.stringContaining('0.000000000000000001 ETH can still go') });
    // Catches: "You froze everything" to somebody who froze nothing, and with it what the owner did, or is at odds about.
    const refusals: readonly Extract<ProtectedAccountCheck, { is: 'refused' }>[] = [
      { is: 'refused', why: 'frozen' },
      { is: 'refused', why: 'freeze unread' },
      { is: 'refused', why: 'disputed', until: NOW + 60 },
    ];
    for (nextCheck of refusals) {
      const { why } = nextCheck;
      const said = await plug.review(order);
      expect(said, why).toMatchObject({ refused: 'protected.not_now', words: expect.stringMatching(/ask whoever gave you the allowance/) });
      expect('words' in said && said.words, why).not.toMatch(/You froze everything|claim|main key/);
    }
  });
  // Catches: a friend who agrees to something else than they read, a yes that goes out twice, one from the heir or a stranger, and "you froze everything"
  // about what the owner did.
  it('lets a friend agree to exactly what waits, with their own wallet', async () => {
    await known(plug.offer);
    const all = [WALLET, ...friends.slice(1).map((one) => one.address)],
      call = callData({ do: 'pay slowly', safe: SAFE, token: `0x${'0'.repeat(40)}`, to: SHOP, amount: 3n }),
      asked = { what: 'pay', token: `0x${'0'.repeat(40)}`, to: SHOP, amount: '3' } as const,
      one = { id: `0x${'c'.repeat(64)}`, from: NOW + 600_000, until: NOW + 900_000, call, asked, since: NOW - 5 },
      order = { do: 'agree', account: SAFE, id: one.id } satisfies ProtectedOrder;
    [state, waits] = [stateOf(other, other, all), [one]];
    expect(await plug.help(SAFE, 'Nora')).toBe(true);
    await vi.waitFor(async () => expect((await known(plug.helps))[0]?.account.waiting[0]?.since).toBe((NOW - 5) * 1000));
    expect(await plug.review(order)).toMatchObject({ signs: 'everyday wallet', waits: null, gift: null });
    expect(await press(order)).toMatchObject({ result: 'done' });
    const agreed: KeeperCall = { do: 'agree', safe: SAFE, id: one.id, call, guardian: WALLET, deadline: NOW + 3_600 };
    expect(walletSent.map(({ data }) => data)).toEqual([callData(agreed)]);
    expect(sent).toEqual([]);

    nextCheck = { is: 'refused', why: 'frozen' };
    expect(await plug.review(order)).toMatchObject({ refused: 'protected.not_now', words: expect.stringContaining('ask your friend') });
    nextCheck = { is: 'refused', why: 'not allowed' };
    expect(await plug.review(order)).toMatchObject({ words: expect.stringContaining('already agreed to') });
    nextCheck = null;
    expect(await plug.review({ ...order, id: `0x${'d'.repeat(64)}` })).toMatchObject({ refused: 'protected.over' });
    const now = async (change: () => void, refused: unknown) => {
      change();
      engine.again();
      await vi.waitFor(async () => expect(await plug.review(order)).toMatchObject({ refused }));
    };
    // What is shown isn't the call that waits.
    await now(() => (waits = [{ ...one, asked: { ...asked, amount: '2' } }]), expect.any(String));
    await now(() => ([waits, state] = [[one], { ...state!, heir: WALLET }]), 'protected.heir_agrees_not');
    await now(() => (state = { ...stateOf(other, other, all.slice(1)), heir: WALLET } as typeof state), 'protected.no_friend');
    expect(walletSent).toHaveLength(1);
  });
  // Catches: somebody who can never take their allowance, because our service doesn't know the wallet that they brought, and who is asked each time.
  it('lets a wallet that somebody brought say once whose it is before it takes an allowance, and tells them of an open request', async () => {
    await known(plug.offer);
    state = {
      ...stateOf(
        other,
        other,
        friends.map((one) => one.address),
      )!,
      allowances: [{ who: WALLET, token: `0x${'0'.repeat(40)}`, perDay: '2', total: '3', until: NOW + 60, payees: [], left: '1' }],
    };
    expect(await plug.help(SAFE, 'Nora')).toBe(true);
    await vi.waitFor(async () => expect((await known(plug.helps))[0]?.may).toHaveLength(1));
    const order = { do: 'draw', account: SAFE, asset: 'ETH', amount: '0.000000000000000001', to: WALLET } satisfies ProtectedOrder;
    unshown = true;
    const one = await plug.review(order);
    expect(one).toMatchObject({ order });
    expect(one).not.toHaveProperty('open');
    expect(signs).toEqual([{ primaryType: 'Warn', message: { person: 'somebody' } }]);
    expect(follows.at(-1)).toMatchObject({ account: SAFE, shown: { key: WALLET } });
    await plug.review(order);
    expect(signs).toHaveLength(1);
    walletSays = { is: 'lost' };
    expect(await press(order)).toMatchObject({ result: 'unanswered' });
    // The wallet can still hold that request, and nobody here can close it there.
    expect(await plug.review(order)).toMatchObject({ open: true });
    expect(await plug.review({ ...order, amount: '0.000000000000000002' })).not.toHaveProperty('open');
  });
  // Catches: a wallet that can never take its allowance again in this browser after one lost answer, and one that takes it twice because of that.
  it('finds out by the contract what became of one whose answer was lost, and goes on once that is sure', async () => {
    await known(plug.offer);
    const allowances = [{ who: WALLET, token: `0x${'0'.repeat(40)}`, perDay: '2', total: '3', until: NOW + 60, payees: [], left: '1' }];
    state = {
      ...stateOf(
        other,
        other,
        friends.map((one) => one.address),
      )!,
      allowances,
    };
    expect(await plug.help(SAFE, 'Nora')).toBe(true);
    await vi.waitFor(async () => expect((await known(plug.helps))[0]?.may).toHaveLength(1));
    const order = { do: 'draw', account: SAFE, asset: 'ETH', amount: '0.000000000000000001', to: WALLET } satisfies ProtectedOrder,
      [old, mine] = [`0x${'a1'.repeat(32)}`, `0x${'b2'.repeat(32)}`];
    paidBy.txs = [old];
    walletSays = { is: 'lost' };
    expect(await press(order)).toMatchObject({ result: 'unanswered' });
    // Something else took its number. The same payment of another day isn't this one, and nobody takes an answer for a no that doesn't reach as far.
    [walletSays, counts] = [null, { latest: 1, pending: 1 }];
    for (const now of [
      { block: 99, whole: false, txs: [old] },
      { block: 0, whole: true, txs: [old] },
    ]) {
      paidBy = now;
      expect(await press(order)).toMatchObject({ result: 'refused', code: 'protected.not_found_out' });
    }
    expect(walletSent).toHaveLength(1);
    paidBy = { block: 99, whole: true, txs: [mine, old] };
    expect(await press(order)).toMatchObject({ result: 'done', words: expect.stringMatching(/already went through/) });
    expect(walletSent).toHaveLength(1);
    walletSays = { is: 'lost' };
    expect(await press(order)).toMatchObject({ result: 'unanswered' });
    [walletSays, counts] = [null, { latest: 2, pending: 2 }];
    expect(await press(order)).toMatchObject({ result: 'done', words: 'Sent.' });
    expect(walletSent).toHaveLength(3);
    // Before that one goes our service has read only a part, so what it finds later on can be from long ago.
    walletSays = { is: 'lost' };
    paidFirst = [
      { block: 99, whole: false, txs: [] },
      { block: 8, whole: true, txs: [] },
    ];
    expect(await press(order)).toMatchObject({ result: 'unanswered' });
    expect(paidFirst).toEqual([]);
    [walletSays, counts] = [null, { latest: 3, pending: 3 }];
    expect(await press(order)).toMatchObject({ result: 'done', words: 'Sent.' });
    expect(walletSent).toHaveLength(5);
  });
  // Catches: a friend with a wallet of their own in this browser, whom our service has never seen it with and turns away from an account that names them.
  it('lets a wallet that our service doesn’t know say whose it is, and asks nobody else for that', async () => {
    await known(plug.offer);
    state = stateOf(other, other, [WALLET, SHOP, other]);
    expect(await plug.help(SAFE, '')).toBe(true);
    expect(signs).toEqual([]);
    stranger = true;
    expect(await plug.help(SAFE, '')).toBe(true);
    expect(signs).toEqual([{ primaryType: 'Warn', message: { person: 'somebody' } }]);
    expect(follows.at(-1)).toMatchObject({ account: SAFE, shown: { key: WALLET } });
    // One that isn't open can't sign, and then the answer says what is missing.
    wallets = { open: null, known: WALLET };
    expect(await plug.help(SAFE, '')).toMatchObject({ refused: 'protected.not_shown' });
  });
  // Catches: dollars that go in on the word of a page that is a few seconds old, or while nobody can say how it stands.
  it('says right before dollars go in whether they would stay with their owner', async () => {
    await known(plug.offer);
    const quiet = stateOf(other, WALLET, [SHOP, friends[0]!.address, friends[1]!.address])!;
    state = quiet;
    expect(await plug.takesIn(SAFE)).toBe(true);
    const claims = { owner: other, from: NOW + 5, until: NOW + 9, byGuardians: true, overrules: false };
    for (const now of [{ next: claims }, { heir: SHOP, silence: 1, heirFrom: NOW + 9 }, { disputedUntil: NOW + 9 }]) {
      state = { ...quiet, ...now };
      expect(await plug.takesIn(SAFE)).toMatchObject({ refused: 'protected.closed' });
    }
    state = null;
    expect(await plug.takesIn(SAFE)).toMatchObject({ refused: 'protected.none' });
  });
  // The heir comes with the wallet that is open, has no main key, and names no wallet for every day yet.
  it('goes to the heir by the wallet that is open, and no main key signs', async () => {
    const theirs = stateOf(other, other, [SHOP, friends[0]!.address, friends[1]!.address])!;
    state = { ...theirs, heir: WALLET, silence: 1, heirFrom: NOW - 1 };
    expect((await known(plug.helps)).map((one) => one.heir)).toEqual([true]);
    expect(await press({ do: 'take', as: 'heir', account: SAFE, ...settings, everyday: null })).toMatchObject({ result: 'done' });
    expect(sent).toEqual([]);
    expect(left.filter((one) => one.startsWith('paid '))).toHaveLength(1);
    expect(await press({ do: 'take', as: 'new key', account: SAFE, ...settings, everyday: null })).toHaveProperty('refused');
  });
});

describe('several accounts of one person', () => {
  const [HERS, NORA] = [`0x${'8'.repeat(40)}`, `0x${'9'.repeat(40)}`],
    all = friends.map((one) => one.address),
    hashOf = (one: string) => `0x${one.repeat(64)}`,
    list = async () => (await known(plug.accounts)).map((one) => [one.address, one.key]),
    /** They have one of their own, held by the main key on this device, and inherited Nora's with the wallet. */
    both = async () => {
      await known(plug.offer);
      const key = await plug.makeKey();
      if ('refused' in key) throw new Error(key.words);
      more = {
        [HERS]: {
          state: { ...stateOf(WALLET, SHOP, all)!, daily: null },
          changes: [
            { what: 'taken', before: NORA, owner: WALLET, at: 2, tx: hashOf('2') },
            { what: 'heir', heir: WALLET, silence: 1, at: 1, tx: hashOf('1') },
          ],
        },
      };
      await owns(key.address);
      return key.address;
    },
    calls = () => [
      ...sent.map((one) => parseTransaction(one as `0x02${string}`).data ?? ''),
      ...left.filter((one) => one.startsWith('paid ')),
    ];

  // Catches: an heir with an account of their own who never sees the one they inherited.
  it('shows the inherited one beside the one they made', async () => {
    await both();
    await vi.waitFor(async () =>
      expect(await list()).toEqual([
        [SAFE, 'main'],
        [HERS, 'wallet'],
      ]),
    );
  });
  // Catches: the wallet that owns an account is closed or was never followed on, and the account is gone from the page.
  it('still knows the inherited one while its wallet is closed', async () => {
    await both();
    wallets = { open: null, known: WALLET };
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () => expect(await list()).toContainEqual([HERS, 'wallet, closed']));
  });
  // Catches: an order that was looked at for one account and goes to the other.
  it('gives each order to the account it names, signed by whoever owns that one', async () => {
    const key = await both();
    await vi.waitFor(async () => expect(await list()).toHaveLength(2));
    expect(await press({ do: 'move key', account: HERS, to: key })).toMatchObject({ result: 'done' });
    expect(sent).toEqual([]);
    expect(await press({ do: 'stop', account: SAFE })).toMatchObject({ result: 'done' });
    const [stop = '', move = ''] = calls();
    expect([stop.includes(SAFE.slice(2)), stop.includes(HERS.slice(2))]).toEqual([true, false]);
    expect([move.includes(SAFE.slice(2)), move.includes(HERS.slice(2))]).toEqual([false, true]);
    // One that is nobody's here gets no order at all.
    expect(await press({ do: 'stop', account: NORA })).toHaveProperty('refused', 'protected.none');
  });
  // Catches: the friends of one account asked for the other, or one request that takes the place of the other's.
  it('asks the friends of each account on its own', async () => {
    await both();
    const other = `0x${'e'.repeat(40)}`;
    [state, more] = [stateOf(other, WALLET, all), { [HERS]: { state: stateOf(NORA, WALLET, all) } }];
    keys = { [SAFE]: [other], [HERS]: [NORA] };
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () =>
      expect(await list()).toEqual([
        [SAFE, 'other'],
        [HERS, 'other'],
      ]),
    );
    const [one, two] = [await plug.ask(SAFE, 'lost'), await plug.ask(HERS, 'taken')];
    expect([one, two]).toMatchObject([
      { account: SAFE, overrules: false },
      { account: HERS, overrules: true },
    ]);
    expect(await known(plug.mine)).toEqual(expect.arrayContaining([one, two]));
    expect(await plug.ask(SAFE, 'lost')).toEqual(one);
  });
  // Catches: somebody who came as a friend, and whose wallet the owner then names for every day: the owner's account would stand among theirs.
  it('never counts one they only came to help as theirs, whatever its owner names', async () => {
    await known(plug.offer);
    state = stateOf(NORA, WALLET, all);
    changes = [
      { what: 'daily', daily: WALLET, at: 3, tx: hashOf('3') },
      { what: 'guardians', guardians: all, threshold: 2, overrule: 3, at: 2, tx: hashOf('2') },
      { what: 'guardians', guardians: [WALLET, SHOP, NORA], threshold: 2, overrule: 3, at: 1, tx: hashOf('1') },
    ];
    await known(plug.helps);
    expect(await list()).toEqual([]);
  });
});

// Catches: "It is yours again" over a claim that friends were fooled into, and an account that is lost from the page because this browser forgot its key.
describe('whose key and whose claim it is', () => {
  const thief = `0x${'e'.repeat(40)}`,
    old = `0x${'a1'.repeat(20)}`,
    next = (owner: string, overrules = false) => ({ owner, byGuardians: true, overrules, from: NOW + 9, until: NOW + 99 }),
    lost = async (after?: ProtectedAccountView['state']) => {
      await known(plug.offer);
      const key = await plug.makeKey();
      if ('refused' in key) throw new Error(key.words);
      state =
        after ??
        stateOf(
          thief,
          WALLET,
          friends.map((one) => one.address),
        );
      return key.address;
    },
    yours = async () => (await known(plug.accounts))[0]?.next?.yours;

  it('is theirs only with a key they made, here or on a device that has shown it', async () => {
    const key = await lost(stateOf(old, WALLET, []));
    keys = { [SAFE]: [old] };
    state = { ...state!, next: next(thief) };
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () => expect(await yours()).toBe(false));
    keys = { [SAFE]: [old, thief] };
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () => expect(await yours()).toBe(true));
    [keys, state] = [{ [SAFE]: [old] }, { ...state, next: next(key) }];
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]).toMatchObject({ key: 'next', next: { yours: true } }));
  });
  // Catches: an account that friends bring back, seen on the new phone as somebody else's because no key of theirs was ever shown for it.
  it('is theirs once friends name the key that they asked them for, and by nobody else’s', async () => {
    const key = await lost(stateOf(old, WALLET, []));
    expect(await plug.follow(SAFE)).toBe(true);
    const asks = await plug.ask(SAFE, 'lost');
    expect(asks).toMatchObject({ account: SAFE, newKey: key });
    for (const [named, here] of [
      [key, [[SAFE, 'next']]],
      [thief, []],
    ] as const) {
      state = { ...state!, next: next(named) };
      engine.again();
      await vi.waitFor(async () => expect((await known(plug.accounts)).map((one) => [one.address, one.key])).toEqual(here));
    }
  });
  it('asks only enough friends while somebody else’s claim stands', async () => {
    await lost(stateOf(old, WALLET, []));
    [keys, state] = [{ [SAFE]: [old] }, { ...state!, next: next(thief) }];
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () => expect(await yours()).toBe(false));
    expect(await plug.ask(SAFE, 'lost')).toHaveProperty('refused', 'protected.claimed');
    const asks = await plug.ask(SAFE, 'taken');
    expect(asks).toMatchObject({ overrules: true });
    // It ends with a day, so the same question later that day is the same link, also in a browser that forgot the first one.
    const { until } = asks as Request;
    expect([until % 86_400, until - NOW > 5 * 86_400, until - NOW <= 6 * 86_400]).toEqual([0, true, true]);
  });
  it('is known again by the key that was shown, with another phone and the wallet switched off', async () => {
    state = { ...stateOf(thief, WALLET, [])!, daily: null };
    keys = { [SAFE]: [thief] };
    expect((await known(plug.accounts)).map((one) => [one.address, one.key])).toEqual([[SAFE, null]]);
  });
  it('finds again what its key asked, though this browser forgot it', async () => {
    wallets = { open: null, known: null };
    state = stateOf(thief, SHOP, []);
    asking = [{ account: SAFE, overrules: true, deadline: NOW + 500 }];
    const key = await lost(state);
    expect(await known(plug.looked)).toMatchObject([{ address: SAFE }]);
    expect(await known(plug.mine)).toEqual([{ chainId: CHAIN, account: SAFE, newKey: key, overrules: true, until: NOW + 500 }]);
    expect(await known(plug.accounts)).toEqual([]);
  });
  // Catches: a list that couldn't be read and says that their key asked for nothing (31 Dec 2026).
  it('never says that a key asked for nothing while that can’t be read', async () => {
    expect((await known(plug.offer)) && plug.mine.read()).toMatchObject({ is: 'known', value: [] });
    askedInVain = 0;
    wallets = { open: null, known: null };
    state = stateOf(thief, SHOP, []);
    asking = [{ account: SAFE, overrules: true, deadline: NOW + 500 }];
    const key = await lost(state),
      stop = plug.mine.watch(() => undefined);
    await vi.waitFor(() => expect(askedInVain).toBeGreaterThan(0));
    expect(plug.mine.read()).toMatchObject({ is: 'old', value: [] });
    askedInVain = null;
    engine.again();
    await vi.waitFor(() => expect(plug.mine.read()).toMatchObject({ is: 'known', value: [{ account: SAFE, newKey: key }] }));
    stop();
  });
  // Catches: somebody who believes that we watch their new account while our service never took it.
  it('says so when nobody watches a new account yet', async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    const reviewed = await plug.review({ do: 'protect', ...settings });
    if ('refused' in reviewed) throw new Error(reviewed.words);
    state = stateOf(key.address, WALLET, []);
    watches = false;
    expect(await plug.send(reviewed)).toMatchObject({
      result: 'done',
      words: expect.stringContaining('warnings for it aren’t on yet') as string,
    });
    // The page of the account takes the place of whatever said that (#20759), so the account says it too, until it is watched.
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]).toMatchObject({ key: 'main', unwarned: true }));
    watches = true;
    expect(await press({ do: 'alive', account: SAFE })).toMatchObject({ result: 'done' });
    expect(follows.at(-1)).toMatchObject({ account: SAFE, shown: { key: key.address } });
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]).not.toHaveProperty('unwarned'));
  });
  // Catches: somebody else's account that stays on a person's list although they took it off, or that goes from the page and not from our service.
  it('takes an account that isn’t theirs off their list, and says so when that didn’t work', async () => {
    const other = '0x00000000000000000000000000000000000000dd';
    more = { [other]: { state: stateOf(SHOP, null, []) } };
    keys = { [other]: [SHOP] };
    engine.again();
    await vi.waitFor(async () => expect((await known(plug.accounts)).map((one) => one.address)).toEqual([other]));
    watches = false;
    expect(await plug.drop(other)).toHaveProperty('refused');
    expect(Object.keys(more)).toEqual([other]);
    watches = true;
    expect(await plug.drop(other)).toBe(true);
    expect(more).toEqual({});
    await vi.waitFor(async () => expect(await known(plug.accounts)).toEqual([]));
    expect(await plug.drop(other)).toMatchObject({ refused: 'protected.none' });
  });
  // Catches: "nobody watches it" that is never said again once a new account was watched for a moment, and a try to switch it on that fails unheard.
  it('says it again when the warnings are off, and one press switches them on or says why not', async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    const reviewed = await plug.review({ do: 'protect', ...settings });
    if ('refused' in reviewed) throw new Error(reviewed.words);
    state = stateOf(key.address, WALLET, []);
    expect(await plug.send(reviewed)).toEqual({ result: 'done', words: 'Protected account created.' });
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]).toMatchObject({ key: 'main' }));
    expect((await known(plug.accounts))[0]).not.toHaveProperty('unwarned');
    watches = false;
    engine.again();
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]).toMatchObject({ unwarned: true }));
    expect(await plug.warn(SAFE)).toHaveProperty('refused');
    expect(await press({ do: 'alive', account: SAFE })).toMatchObject({ words: expect.stringContaining('aren’t on yet') as string });
    watches = true;
    expect(await plug.warn(SAFE)).toBe(true);
    expect(follows.at(-1)).toMatchObject({ account: SAFE, shown: { key: key.address } });
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]).not.toHaveProperty('unwarned'));
  });
  // Catches: an owner on a new main key whom our service still knows by the old one: it is in our list for a few minutes more, and then nobody warns them
  // of anything, while the page says nothing (31 Dec 2026).
  it('says so while our service knows the account by an older key only, and one press shows it the new one', async () => {
    await known(plug.offer);
    const key = await plug.makeKey();
    if ('refused' in key) throw new Error(key.words);
    await owns(key.address);
    keys = { [SAFE]: [SHOP] };
    engine.again();
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]).toMatchObject({ key: 'main', unwarned: true }));
    expect(await plug.warn(SAFE)).toBe(true);
    expect(keys[SAFE]).toEqual([SHOP, key.address]);
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]).not.toHaveProperty('unwarned'));
  });
  // Catches: an owner who hears nothing any more, because the account names no wallet of theirs and nobody told our service about their key.
  it('is shown to our service by whoever has the key, for the one who is signed in', async () => {
    const key = await lost();
    state = stateOf(
      key,
      WALLET,
      friends.map((one) => one.address),
    );
    expect(await plug.follow(SAFE)).toBe(true);
    const { shown } = follows.at(-1) as { shown: KeyShown };
    const { recoverTypedDataAddress } = await import('viem');
    const signature = shown.signature as `0x${string}`;
    expect(await recoverTypedDataAddress({ ...warnTyped({ chainId: CHAIN, keeper: KEEPER, person: 'somebody' }), signature })).toBe(key);
    // Once our service has it, an order doesn't say it a second time.
    keys = { [SAFE]: [key] };
    expect(await plug.follow(SAFE)).toBe(true);
    await vi.waitFor(async () => expect((await known(plug.accounts))[0]?.key).toBe('main'));
    const before = follows.length;
    expect(await press({ do: 'stop', account: SAFE })).toMatchObject({ result: 'done' });
    expect(follows).toHaveLength(before);
  });
});
// Catches: a friend who reads "stand with your friend" and signs that the account goes to that key, because its owner changed in between.
describe('the word of a friend', () => {
  const [hers, thief] = [`0x${'8'.repeat(40)}`, `0x${'e'.repeat(40)}`],
    request: Request = { chainId: CHAIN, account: SAFE, newKey: hers, overrules: true, until: NOW + 500 },
    named = [WALLET, SHOP, thief],
    /** Friends named another key, and she asks the others to stand with hers. */
    claimed = (by: Partial<NonNullable<NonNullable<ProtectedAccountView['state']>['next']>> = {}): ProtectedAccountView['state'] => ({
      ...stateOf(hers, null, named)!,
      next: { owner: thief, from: NOW + 50, until: NOW + 100, byGuardians: true, overrules: true, ...by },
    }),
    looksAt = async () => {
      await known(plug.offer);
      return known(plug.asked(request));
    };
  it('is given for what they were shown', async () => {
    state = claimed();
    const seen = await looksAt();
    expect(seen).toMatchObject({ for: 'stand with', owner: hers, claim: '1' });
    expect(await plug.vouch(seen)).toMatchObject({ result: 'done' });
    state = stateOf(thief, null, named);
    expect(await plug.vouch({ ...seen, for: 'bring back', owner: thief })).toMatchObject({ result: 'done' });
    expect(signs.map((one) => one.primaryType)).toEqual(['StandWithOwner', 'Recover']);
    expect(signs[1]?.message.newOwner).toBe(hers);
  });
  // Catches: a friend who signed for the new key and then reads "stand with the key they have", which nobody asked for (1 Jan 2027).
  it.each<[string, () => ProtectedAccountView['state'], Asked['over']]>([
    ['it was handed in', () => ({ ...claimed({ owner: hers })!, owner: thief }), 'settled'],
    ['that key has the account', () => stateOf(hers, null, named), 'settled'],
    // Her key could still be stopped by the one the thief has, so more of them are asked.
    ['a claim is in that the old key can stop', () => ({ ...claimed({ owner: hers, overrules: false })!, owner: thief }), null],
    ['nothing was handed in yet', () => stateOf(thief, null, named), null],
    ['somebody else claims it', () => claimed(), null],
  ])('is asked of them only while it is needed: %s', async (_, now, over) => {
    state = now();
    const seen = await looksAt();
    expect(seen).toMatchObject({ over });
    if (over === null) return;
    expect(await plug.vouch(seen)).toMatchObject({ result: 'refused', code: 'protected.answered' });
    expect(signs).toEqual([]);
  });
  it.each<[string, () => void]>([
    ['the owner', () => void (state = stateOf(thief, null, named))],
    ['the claim', () => void (claim = '2')],
  ])('is given for nothing once %s has changed', async (_, change) => {
    state = claimed();
    const seen = await looksAt();
    change();
    expect(await plug.vouch(seen)).toMatchObject({ result: 'refused', code: 'protected.asked_anew' });
    expect(signs).toEqual([]);
  });
  // Catches: "Your wallet didn’t sign it. Try again." again and again, to a friend whose wallet has to be opened first.
  it('says what the wallet says when it isn’t open', async () => {
    state = claimed();
    const seen = await looksAt();
    shut = 'Open your wallet first.';
    expect(await plug.vouch(seen)).toMatchObject({ result: 'refused', words: shut });
    expect(signs).toEqual([]);
  });
  // Catches: a friend's account in the list of whoever signs in on the same browser next.
  it('leaves nothing with whoever signs in meanwhile', async () => {
    state = claimed();
    const seen = await looksAt();
    whileSigning = () => void (user = 'somebody else');
    expect(await plug.vouch(seen)).toMatchObject({ result: 'done' });
    expect(follows).toEqual([]);
  });
});

// Catches: dollars put into another wallet than the one that is open, a page that says they came when none did, and one that goes on showing the old amount.
describe('dollars where the money isn’t real', () => {
  it('fills the wallet that is open here, and says so only when it did', async () => {
    await vi.waitFor(() => expect(plug.offer.read()).toMatchObject({ value: { walletFill: '3000' } }));
    expect(await plug.fill()).toBe(true);
    expect(asksFill).toEqual([{ chainId: CHAIN, wallet: WALLET }]);
    expect(filled).toHaveBeenCalledTimes(1);
    fillsToday = 0;
    expect(await plug.fill()).toMatchObject({ refused: 'protocol.protected_account_filled_today' });
    wallets = { open: null, known: WALLET };
    expect(await plug.fill()).toHaveProperty('refused', 'next.no_wallet');
    expect([asksFill.length, filled.mock.calls.length]).toEqual([1, 1]);
  });
});

// Catches: a friend who is kept by a name that somebody else can have tomorrow, or an address nobody said was missing.
describe('whom a name is', () => {
  it('is the address of their wallet, with the name beside it', async () => {
    expect(await plug.find('@nora')).toEqual({ who: { address: SHOP, name: '@nora' }, odd: null });
    expect(await plug.find(` ${SHOP} `)).toEqual({ who: { address: SHOP, name: null }, odd: null });
    expect(await plug.find('0x7777')).toHaveProperty('refused', 'protected.address');
  });
  it('says it first when the name isn’t what it was', async () => {
    expect(await plug.find('lee')).toMatchObject({ who: { name: '@lee_two' }, odd: '@lee is called @lee_two now.' });
    expect(await plug.find('tom')).toMatchObject({ odd: expect.stringContaining('someone else') as string });
  });
  it('says why there is no wallet', async () => {
    expect(await plug.find('joe')).toMatchObject({ words: expect.stringContaining('has no wallet here yet') as string });
    expect(await plug.find('zoe')).toMatchObject({ words: expect.stringContaining('No one found as @zoe') as string });
    expect(await plug.find('no way')).toHaveProperty('refused', 'protected.name');
  });
});
