// @vitest-environment happy-dom
/** A wallet on a network that answers for some coins and not for others. */
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { BankSpace } from '@intafaced/contracts/bank-spaces-list';
import { afterEach, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { api, userId } from '../services';
import { derive } from '../store';
import { headAhead, partnerMemory, spending, spendingKept, staysHome, withHead, withLast } from './reads';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Seen = Parameters<typeof withLast>[0];
const TOKENS = [{ symbol: 'ETH' }, { symbol: 'USDC' }];
const seen = (rows: Record<string, string>, unread: string[] = []): Seen => ({
  ok: true,
  chainId: 1,
  address: '0xann',
  block: '1',
  asOf: '2026-12-24T07:00:00.000Z',
  rows: Object.entries(rows).map(([symbol, amount]) => ({ symbol, token: symbol === 'ETH' ? null : '0xusdc', amount })),
  unread,
});
const amounts = (one: Seen) => Object.fromEntries(one.rows.map((row) => [row.symbol, row.amount]));

// Catches: the total falling by a coin's whole worth, and coming back ten seconds later, because the network missed one question about it.
it('keeps the last amount of a coin that doesn’t answer, says that it is an old one, and lets it go as soon as it answers', () => {
  const missed = withLast(seen({ ETH: '1' }, ['USDC']), seen({ ETH: '2', USDC: '50' }), TOKENS);
  expect(amounts(missed)).toEqual({ ETH: '1', USDC: '50' });
  expect(missed).toMatchObject({ unread: [], kept: true });

  const gone = withLast(seen({ ETH: '1' }), missed, TOKENS);
  expect(amounts(gone)).toEqual({ ETH: '1' });
  expect(gone.kept).toBeUndefined();
});

it('doesn’t make up a coin that was never read, nor choose between two of one name', () => {
  expect(withLast(seen({ ETH: '1' }, ['USDC']), null, TOKENS).unread).toEqual(['USDC']);
  expect(withLast(seen({ ETH: '1' }, ['USDC']), seen({ ETH: '1' }, ['USDC']), TOKENS).unread).toEqual(['USDC']);
  const twice = withLast(seen({}, ['USDC']), seen({ USDC: '50' }), [...TOKENS, { symbol: 'USDC' }]);
  expect(twice).toMatchObject({ rows: [], unread: ['USDC'] });
  // Catches: $9 in the wallet gone from the total for as long as the network was slow, because the exchange pays out one USDC and takes in another
  const known = { ...seen({ ETH: '1' }, ['USDC']), missed: ['0xusdc'] };
  const other = withLast(known, seen({ USDC: '50' }), [...TOKENS, { symbol: 'USDC' }]);
  expect(amounts(other)).toEqual({ ETH: '1', USDC: '50' });
  expect(other).toMatchObject({ unread: [], missed: [], kept: true });
});

// Catches: exactly $1,000 of Spending gone from "Everything you have" while the partner started again, and back a minute later.
it('never takes an account that held money a moment ago for none, and believes one that says zero', () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-24T10:50:00.000Z') });
  const kept = new Map<string, string>();
  const box = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  const space = (balance: string, held = true) =>
    ({ assetId: 'USDC', balance, heldAt: held ? { label: 'TEST partner', asOf: '2026-12-24T10:50:00.000Z' } : null }) as BankSpace;
  const says = (memory: ReturnType<typeof partnerMemory>, ...data: BankSpace[]) => memory({ ok: true, data }).ok;
  const page = partnerMemory('ann', box);
  // Nobody ever saw money there: none is none.
  expect(says(page, space('0', false))).toBe(true);
  expect(says(page, space('1000'))).toBe(true);
  expect(says(page, space('0', false))).toBe(false);
  // The account is there again and not filled yet, and a page loaded in that minute doesn't believe it either.
  expect(says(page, space('0'))).toBe(false);
  expect(says(partnerMemory('ann', box), space('0', false))).toBe(false);
  expect(says(partnerMemory('ben', box), space('0', false))).toBe(true);
  expect(says(page, space('1000'))).toBe(true);
  // Somebody spent it all: that is believed at once, and so is none after it.
  expect([says(page, space('0')), says(page, space('0', false))]).toEqual([true, true]);
  // What stays gone is gone.
  expect([says(page, space('5')), says(page)]).toEqual([true, false]);
  vi.advanceTimersByTime(11 * 60_000);
  expect(says(page)).toBe(true);
});

// Catches: opening another room or leaving Spending on screen asking for the same forbidden accounts every ten seconds.
it('remembers only a 403 for a minute, scoped to the user and session', async () => {
  vi.useFakeTimers();
  let answer = () => Response.json({ message: 'No access' }, { status: 403 });
  const call = vi.fn(async () => answer());
  // Only the accounts are counted here: what else Spending asks has its own test.
  const fetch: typeof globalThis.fetch = async (at) => (String(at).includes('spaces.list') ? call() : Response.json({}, { status: 503 }));
  const session = vi.spyOn(api, 'read').mockReturnValue(createApiClient({ fetch }));
  const user = vi.spyOn(userId, 'read').mockReturnValue('ann');
  const view = derive(spending);
  const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  let stop = view.watch(() => undefined);
  try {
    await pass(20_000);
    expect(view.read()).toMatchObject({ missing: 'unread', why: 'No access' });
    stop();
    stop = view.watch(() => undefined);
    await pass(39_999);
    expect(call).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(call).toHaveBeenCalledTimes(2);
    await pass(539_999);
    expect(call).toHaveBeenCalledTimes(10);

    stop();
    user.mockReturnValue('ben');
    stop = view.watch(() => undefined);
    await pass();
    expect(call).toHaveBeenCalledTimes(11);

    session.mockReturnValue(createApiClient({ fetch }));
    answer = () => Response.json({ code: 'tier.insufficient' }, { status: 403 });
    await pass(12_000);
    expect(call).toHaveBeenCalledTimes(12);
    expect(view.read()).toBeNull();

    answer = () => Response.json({ message: 'Offline' }, { status: 503 });
    await pass(60_000);
    expect(call).toHaveBeenCalledTimes(13);
    answer = () => Response.json({ result: { data: [] } });
    await pass(22_000);
    expect(call).toHaveBeenCalledTimes(15);
  } finally {
    stop();
  }
});

const payIn = { label: 'TEST', chainId: 1, token: '0xusdc', tokenDecimals: 6, address: '0xhers', asset: 'USDC', confirmations: 12 };
// Catches: somebody new who is never offered the way into Spending, because the account opens only with the first money that takes it.
it('has an empty Spending for somebody the bank names an address for, and none where it names none', async () => {
  vi.useFakeTimers();
  const seenBy = async (who: string, summary: () => Response) => {
    const fetch: typeof globalThis.fetch = async (at) =>
      String(at).includes('spaces.list')
        ? Response.json({ result: { data: [] } })
        : String(at).includes('payYourself.summary')
          ? summary()
          : Response.json({ result: { data: { held: false } } });
    vi.spyOn(api, 'read').mockReturnValue(createApiClient({ fetch }));
    vi.spyOn(userId, 'read').mockReturnValue(who);
    const view = derive(spending);
    const stop = view.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    const now = view.read();
    stop();
    return now;
  };
  const says = (to: object) => () =>
    Response.json({
      result: { data: { payIn: to, partnerFee: '0', realised: { unread: 'x' }, moves: [], credits: [], rule: null } },
    });
  expect(await seenBy('new', says(payIn))).toMatchObject({ value: { label: 'Partner bank', coins: [], leaves: [] } });
  expect(await seenBy('closed', says({ unset: 'bank.pay_in_unset' }))).toBeNull();
  expect(await seenBy('silent', () => Response.json({}, { status: 503 }))).toBeNull();
});

// Catches: somebody new, or whoever spent the last of it, meeting a balance at a partner where people's dollars lie in their own wallet; and money that
// still lies there, or is just arriving, going out of sight with it.
it('is no place any more once it is empty where dollars lie in the own wallet, and its lists stay readable', async () => {
  vi.useFakeTimers();
  const asOf = new Date().toISOString();
  const primary = (balance: string): BankSpace => ({
    id: 'primary',
    assetId: asAssetId('USDC'),
    kind: 'primary',
    name: 'Spending',
    balance,
    goalTarget: null,
    lockedUntil: null,
    unlocksAt: null,
    unlockRequestedAt: null,
    billsPot: null,
    ledgerAccount: null,
    heldAt: {
      label: 'TEST partner',
      asOf,
      figure: { state: 'known', source: 'partner', amount: balance, asOf, staleAfterMs: 120_000, reason: null },
    },
  });
  const seenBy = async (who: string, spaces: readonly object[], more: object) => {
    const fetch = async (at: RequestInfo | URL) =>
      String(at).includes('spaces.list')
        ? Response.json({ result: { data: spaces } })
        : String(at).includes('payYourself.summary')
          ? Response.json({
              result: { data: { payIn, partnerFee: '0', realised: { unread: 'x' }, moves: [], credits: [], rule: null, ...more } },
            })
          : Response.json({ result: { data: { held: false } } });
    vi.spyOn(api, 'read').mockReturnValue(createApiClient({ fetch }));
    vi.spyOn(userId, 'read').mockReturnValue(who);
    const view = derive((get) => [spending(get), spendingKept(get), staysHome(get)] as const);
    const stop = view.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    const now = view.read();
    stop();
    return now;
  };
  const home = { dollarsIn: 'wallet' };
  expect(await seenBy('home-new', [], home)).toMatchObject([null, { value: { coins: [] } }, true]);
  expect(await seenBy('home-empty', [primary('0')], home)).toMatchObject([null, { value: { coins: [] } }, true]);
  expect(await seenBy('home-some', [primary('0.01')], home)).toMatchObject([{ value: { coins: [{ amount: '0.01' }] } }, {}, true]);
  const pot = { ...primary('5'), id: 'bill:a', kind: 'named', setAside: { for: 'bill', name: 'Rent', dueAt: asOf } };
  expect(await seenBy('home-bill', [primary('0'), pot], home)).toMatchObject([{ value: { aside: [{ coin: { amount: '5' } }] } }, {}, true]);
  const credits = [
    {
      key: 'k',
      txHash: '0x1',
      amount: '9',
      from: '0x2',
      status: 'pending',
      held: false,
      confirmations: 1,
      required: 12,
      seenAt: asOf,
      availableAt: null,
    },
  ];
  expect((await seenBy('home-coming', [primary('0')], { ...home, credits }))[0]).not.toBeNull();
  expect(await seenBy('there', [primary('0')], {})).toMatchObject([{ value: { coins: [] } }, {}, false]);
});

// Catches: Spending staying hidden after verification finishes without a new sign-in.
it('shows Spending at sixty seconds when verification succeeds on the same client', async () => {
  vi.useFakeTimers();
  const asOf = new Date().toISOString();
  const space: BankSpace = {
    id: 'primary',
    assetId: asAssetId('USDC'),
    kind: 'primary',
    name: 'Spending',
    balance: '12',
    goalTarget: null,
    lockedUntil: null,
    unlocksAt: null,
    unlockRequestedAt: null,
    billsPot: null,
    ledgerAccount: null,
    heldAt: {
      label: 'TEST partner',
      asOf,
      figure: { state: 'known', source: 'partner', amount: '12', asOf, staleAfterMs: 120_000, reason: null },
    },
  };
  const dueAt = '2027-01-05T00:00:00.000Z';
  const pot = (id: string, more: Partial<BankSpace>): BankSpace => ({ ...space, id, kind: 'named', balance: '5', ...more });
  const all = [
    space,
    pot('bill:a', { setAside: { for: 'bill', name: 'Rent', dueAt } }),
    pot('card-holds:USDC', { setAside: { for: 'card' } }),
    pot('bank-pay:gone', { balance: '0', setAside: { for: 'bill', name: 'Paid', dueAt } }),
  ];
  let verified = false;
  const spaces = vi.fn(async () =>
    verified ? Response.json({ result: { data: all } }) : Response.json({ code: 'tier.insufficient' }, { status: 403 }),
  );
  const client = createApiClient({
    fetch: async (url) => (String(url).includes('spaces.list') ? spaces() : Response.json({ result: { data: { held: false } } })),
  });
  vi.spyOn(api, 'read').mockReturnValue(client);
  vi.spyOn(userId, 'read').mockReturnValue('pending');
  const view = derive(spending);
  const stop = view.watch(() => undefined);
  try {
    await vi.advanceTimersByTimeAsync(1_000);
    expect(view.read()).toBeNull();
    verified = true;
    await vi.advanceTimersByTimeAsync(58_999);
    expect(spaces).toHaveBeenCalledTimes(1);
    expect(view.read()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(spaces).toHaveBeenCalledTimes(2);
    expect(view.read()).toMatchObject({
      value: {
        coins: [{ asset: 'USDC', amount: '22' }],
        aside: [
          { id: 'bill:a', for: 'bills', bill: { name: 'Rent', due: Date.parse(dueAt) }, coin: { amount: '5' } },
          { id: 'card-holds:USDC', for: 'card', coin: { amount: '5' } },
        ],
      },
    });
  } finally {
    stop();
  }
});

// Catches: the coins of a wallet waiting for one question after another while the app opens, and a wallet read at a block of long ago.
it('has the newest block at hand once, for the first read, and asks for it itself where that one didn’t come or is old', async () => {
  vi.useFakeTimers();
  const asked: string[] = [];
  const node = async (method: string, params: unknown[]) => (asked.push(`${method} ${String(params[0])}`), { number: `0x${asked.length}` });
  headAhead('ann:1', node);
  headAhead('ann:1', node);
  const line = withHead('ann:1', node);
  expect(await line('eth_getBalance', ['0xann', '0x1'])).toEqual({ number: '0x2' });
  expect(await line('eth_getBlockByNumber', ['latest', false])).toEqual({ number: '0x1' });
  expect(await line('eth_getBlockByNumber', ['latest', false])).toEqual({ number: '0x3' });

  headAhead('ben:1', node);
  vi.advanceTimersByTime(3_001);
  expect(await withHead('ben:1', node)('eth_getBlockByNumber', ['latest', false])).toEqual({ number: '0x5' });

  headAhead('cat:1', () => Promise.reject(new Error('away')));
  expect(await withHead('cat:1', node)('eth_getBlockByNumber', ['latest', false])).toEqual({ number: '0x6' });
});
