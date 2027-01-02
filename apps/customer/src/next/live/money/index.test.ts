import { overviews } from '@intafaced/savings-contract/examples';
import { planTypedData, savingsPlace } from '@intafaced/savings-pool';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { nearest } from '../../base/cents';
import { percent } from '../../base/format';
import { buysWith } from '../../base/free-in';
import { boughtGain, dayGainOf, gainOf, madeBy } from '../../base/made';
import { dec, str, sumOf } from '../../../data/decimal';
import { sidesOf } from '../moves/coin-figures';
import { sweep } from '../left-behind';
import { UNCONNECTED } from '../../../shared/account-stands';
import { clockTime } from '../../../shared/time';
import { moneyPages, type Page } from './pages.testkit';

/** A browser that keeps what it is given, and that a sign-out goes through as through the real one. */
function browserKeeps(): Record<string, string> {
  const all: Record<string, string> = {};
  const hidden = (value: unknown) => ({ value, enumerable: false });
  Object.defineProperties(all, {
    getItem: hidden((key: string) => (Object.hasOwn(all, key) ? all[key] : null)),
    setItem: hidden((key: string, text: string) => void (all[key] = text)),
    removeItem: hidden((key: string) => void delete all[key]),
  });
  vi.stubGlobal('localStorage', all);
  onTestFinished(() => void vi.unstubAllGlobals());
  return all;
}

/** The services as two people see them. Each answer is under the key it was asked with, as in the real one. */
const w = (() => {
  const watchers = new Set<() => void>();
  const store = <T>(value: T) => {
    let now = value;
    return {
      read: () => now,
      watch: (tell: () => void) => (watchers.add(tell), () => void watchers.delete(tell)),
      set(next: T) {
        now = next;
        for (const tell of watchers) tell();
      },
    };
  };
  const answers = new Map<string, unknown>();
  return {
    store,
    answers,
    api: store<unknown>({}),
    readings: new Map<string, ReturnType<typeof store<unknown>>>(),
    userId: store<string | null>('ann'),
    listing: store<unknown>(null),
    venueStatus: store<{ up: unknown; closed: string | null }>({ up: null, closed: null }),
    venueSays: store<unknown>({ missing: 'loading' }),
    owner: store<{ address: string | null; unknown: boolean }>({ address: '0xann', unknown: false }),
    walletNow: store<unknown>(null),
    made: store<unknown>(null),
    tickers: {} as Record<string, unknown>,
    askedAgain: [] as string[],
  };
})();
const services = () => {
  const nothing = { data: null, failure: null, at: 0 };
  /** Nearly nobody lends or borrows there, and that stands for as long as a test runs. */
  const neverLent = { data: { value: null }, failure: null, at: Number.MAX_SAFE_INTEGER };
  /** What one of several wallets is told, where a test says it for each: "wallet 0xann". */
  const ofOne = (key: string) => {
    const [, what, address] = /^next-(passage|wallet):.*?(0x[a-z]+)/.exec(key) ?? [];
    return w.answers.get(`${what} ${address}`);
  };
  const read = (key: string) => {
    if (!w.readings.has(key))
      w.readings.set(
        key,
        w.store(
          ofOne(key) ??
            w.answers.get(/^next-(passage|wallet|months):/.exec(key)?.[1] ?? key) ??
            (key.startsWith('next-lending:') ? neverLent : nothing),
        ),
      );
    return w.readings.get(key);
  };
  return {
    api: w.api,
    userId: w.userId,
    owner: w.owner,
    probably: w.store(null),
    signIn: w.store({ session: null, restoring: false, restoreFailed: false }),
    firstStep: w.store(null),
    me: w.store(null),
    walletNow: w.walletNow,
    venue: w.store({}),
    listing: w.listing,
    venueStatus: w.venueStatus,
    venueSays: w.venueSays,
    madeWallet: () => w.made,
    polled: () => w.store({ value: { value: { ...w.tickers, markets: [] } }, at: 1 }),
    read,
    answered: (one: { data: { value: unknown } | null; failure: { message: string; code?: string } | null; at: number }) =>
      one.data
        ? { value: one.data.value, at: one.at, ...(one.failure ? { late: true } : {}) }
        : one.failure
          ? { missing: 'unread', why: one.failure.message, ...(one.failure.code === UNCONNECTED ? { unconnected: true } : {}) }
          : { missing: 'loading' },
  };
};
const reads = { reloadVenueReads: (...keys: string[]) => void w.askedAgain.push(...keys) };

let opens: () => Page;
/** What the page that is open now is asked for. */
let load: Page;
/** Opens it anew, with nothing left of what the one before knew. */
const reload = () => void (load = opens());
/** With the file here, each read below tests what the account knows, even when it is still loading. */
async function openStatements() {
  const rooms = await load('./rooms');
  await rooms.monthly.get();
  return rooms;
}

beforeAll(async () => {
  opens = await moneyPages({ '../services': services() }, { '../../../features/trade/venue/shared-read': reads });
});

const ok = (value: unknown) => ({ data: { value }, failure: null, at: 1_000 });
const no = { data: null, failure: { message: 'No answer.' }, at: 0 };
const sum = (amounts: readonly (string | null)[]) => str(sumOf(amounts.map((one) => dec(one) ?? 0n)));
function account(owner: string, user: string, equity: string) {
  const all: Record<string, unknown> = {
    [`perps-account-summary:${owner}`]: ok({ asset: 'USDC', equity, free: equity, usedMargin: '0', withdrawable: equity }),
    [`b:${owner}`]: ok([{ asset: 'USDC', free: equity, locked: '0', total: equity }]),
    [`p:${owner}:true`]: ok([]),
    [`o:${owner}`]: ok([]),
    [`next-deposits:${owner}`]: ok([]),
    [`next-withdrawals:${owner}`]: ok([]),
    [`next-vaults:${owner}`]: ok([]),
    [`next-money-spaces:${user}`]: ok(null),
    [`next-money-pools:${user}`]: ok(null),
    [`next-money-venue:${user}`]: ok({ enabled: false }),
  };
  for (const [key, answer] of Object.entries(all)) w.answers.set(key, answer);
}

/** 1,000 came in five days ago, and trading made 20.50 of it since. */
function history(owner: string) {
  // Both lines of the exchange's record have the same moments, however long it takes to write them down here.
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const line = (...of: [number, string][]) => ({ known: true, value: of.map(([days, value]) => ({ at: ago(days), value })) });
  const record = ok({ pnl: line([6.9, '0'], [2, '0'], [0, '20.5']), accountValue: line([6.9, '0'], [2, '1000'], [0, '1020.5']) });
  for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:${owner}:${range}`, record);
  // the lists were read just now, so they know of everything that lies there
  const readNow = (value: unknown) => ({ ...ok(value), at: now });
  for (const list of ['fills-all', 'funding-all', 'departures', 'own-moves']) w.answers.set(`next-${list}:${owner}`, readNow([]));
  const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: ago(5) };
  w.answers.set(`next-arrivals:${owner}`, readNow([came]));
  const passage = { network: 'Test', chainId: 1, from: 0, coins: null, rows: [], costs: [] };
  w.answers.set('passage', ok(passage));
}

/** What a coin cost all year. */
function alwaysAt(market: string, price: string) {
  for (const [step, minutes] of [
    ['30m', 30],
    ['1d', 1440],
  ] as const) {
    const last = Math.floor(Date.now() / (minutes * 60_000)) * minutes * 60_000;
    const candles = Array.from({ length: 372 }, (_, i) => ({
      openAt: new Date(last - (371 - i) * minutes * 60_000).toISOString(),
      openPrice: price,
      closePrice: price,
      highPrice: price,
      lowPrice: price,
    }));
    w.answers.set(`next-past:${market} ${step}`, { ...ok(candles), at: Date.now() });
  }
}

beforeEach(() => {
  reload();
  w.answers.clear();
  w.answers.set('months', ok({ opening: null, months: [] }));
  w.readings.clear();
  w.tickers = {};
  w.askedAgain.length = 0;
  w.userId.set('ann');
  w.listing.set({ data: null, failure: null, at: 0 });
  w.owner.set({ address: '0xann', unknown: false });
  w.walletNow.set({ connected: null, address: null, chainId: null });
  w.made.set({ data: { value: { wallet: null, provider: null } }, failure: null, at: 1 });
  // one wallet, and our service says so: a browser that never heard it waits for that
  w.answers.set('next-money-wallets:ann', ok({ connections: [], made: null }));
  const up = { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit: null };
  w.venueStatus.set({ up, closed: null });
  w.venueSays.set({ value: up, at: 1 });
});

describe('whose money it is', () => {
  // Catches: the balance of the last person who used this browser standing on the screen of the next one.
  it('shows the next person nothing of the one before', async () => {
    account('0xann', 'ann', '5120.25');
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({ is: 'known', value: { equity: '5120.25', everything: '5120.25' } });
    expect(money.holdings.read()).toMatchObject({ value: [{ asset: 'USDC', amount: '5120.25', where: 'trading' }] });

    // somebody else signs in, and nothing of theirs was read yet
    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    for (const one of [money.ownAccount, money.holdings, money.places, money.gaps, money.mayLeave]) expect(one.read().is).toBe('loading');

    w.userId.set(null);
    w.owner.set({ address: null, unknown: false });
    for (const one of [money.ownAccount, money.holdings, money.places, money.mayLeave]) expect(one.read()).toMatchObject({ is: 'unknown' });
  });

  // Catches: dollars in MetaMask that nobody can read, or that are read on another network than the one they lie on, and a real network read any other way.
  it('reads a wallet they brought where its money lies: through us behind the practice exchange, and else through itself', async () => {
    const practice = { venue: { id: 'v', displayName: 'Practice', practice: true }, chainId: 84532, deposit: null };
    const payRuns = ok([{ name: 'people-pay' }]);
    const dollars = { chainId: 84532, token: '0xdollar' };
    const through = async (
      up: unknown,
      { rooms = payRuns, hands = ok(dollars), made = '0xmade' as string | null }: Record<string, unknown> = {},
    ) => {
      account('0xann', 'ann', '1000');
      w.answers.set('next-next-door', rooms);
      w.answers.set('next-hands-in:ann', hands);
      w.readings.clear();
      w.made.set({ data: { value: { wallet: made && { address: made }, provider: null } }, failure: null, at: 1 });
      w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
      w.venueSays.set({ value: up, at: 1 });
      reload();
      (await load('./index')).holdings.read();
      return [...w.readings.keys()].flatMap((key) => /^next-wallet:ann:0xann:84532:(\w+)/.exec(key)?.[1] ?? []);
    };
    expect(await through(practice)).toEqual(['brought']);
    const real = { ...practice, venue: { id: 'v', displayName: 'Hyperliquid' } };
    expect(await through(real)).toEqual(['connected']);
    expect(await through({ ...practice, chainId: 421614 })).toEqual(['connected']);
    expect(await through(practice, { rooms: ok([]) })).toEqual(['connected']);
    expect(await through(practice, { hands: ok(null) })).toEqual(['connected']);
    expect(await through(practice, { made: null })).toEqual(['connected']);
    // As long as nobody knows, no other network's answer stands there.
    const loads = { data: null, failure: null, at: 0 };
    expect(await through(practice, { rooms: loads })).toEqual([]);
    expect(await through(practice, { hands: loads })).toEqual([]);
  });

  describe('with several wallets of theirs', () => {
    const token = '0xdollar';
    const deposit = { chainId: 84532, token, asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    const lately = (value: unknown) => ({ ...ok(value), at: Date.now() });
    const rows = (amount: string, block?: number) => lately({ rows: [{ symbol: 'USDC', token, amount }], unread: [], block });
    const list = (moves: readonly unknown[] = []) =>
      lately({ network: 'Test', chainId: 84532, from: 0, whole: 500, coins: null, rows: moves, costs: [] });
    const open = (address: string) => {
      w.owner.set({ address, unknown: false });
      w.walletNow.set({ connected: { provider: {} }, address, chainId: 84532 });
    };
    /** MetaMask is open, and beside it the one we made and an old one that holds nothing. */
    const theirs = async () => {
      w.answers.set('next-money-venue:ann', ok({ enabled: true, available: true, deposit }));
      const connections = ['0xANN', '0xOLD'].map((address) => ({ address, status: 'live' }));
      w.answers.set('next-money-wallets:ann', ok({ connections, made: null }));
      w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
      const keeper = { wallet: { address: '0xMADE', provider: 'turnkey' }, provider: { id: 'turnkey' } };
      w.made.set({ data: { value: keeper }, failure: null, at: 1 });
      for (const address of ['0xann', '0xmade', '0xold']) history(address);
      w.answers.set('passage', list());
      account('0xold', 'ann', '0');
      w.answers.set('next-arrivals:0xold', lately([]));
      w.answers.set('wallet 0xold', rows('0'));
      open('0xann');
    };
    /** As a page that stands open: what adds them up comes once somebody looks. */
    const opened = async () => {
      const all = await load('./together');
      onTestFinished(all.ownAccount.watch(() => undefined));
      await load('./together-sums');
      await vi.waitFor(() => expect(all.total.read()).toMatchObject({ value: { others: expect.any(Array) } }));
      return all;
    };
    const reading = (of: string) => [...w.readings].find(([key]) => key.startsWith(of))![1];

    // Catches: $9,999 for "Everything you have" with MetaMask open and $10,050 with the other, where both are theirs at the same time (the beta, 2 Jan
    // 2027). Until then each wallet was a total of its own and the others were only named beside it.
    it('has one total whichever is open, says where each part lies, and what can be traded with stays that of the open one', async () => {
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      const all = await opened();
      const money = await load('./index');
      const has = (here: string) => ({ value: { everything: '20049', here } });
      expect(all.ownAccount.read()).toMatchObject({ is: 'known', ...has('9999') });
      expect(all.drawnAccount.read()).toMatchObject({ is: 'known', ...has('9999') });
      expect(all.missing.read()).toMatchObject({ value: [] });
      // one with nothing in it is nobody's concern
      expect(all.elsewhere.read()).toMatchObject({ value: [{ address: '0xmade', ours: true, wallet: '50', trading: '10000' }] });
      expect(money.ownAccount.read()).toMatchObject({ value: { everything: '9999', free: '9850' } });
      open('0xmade');
      expect(all.ownAccount.read()).toMatchObject({ is: 'known', ...has('10050') });
      expect(all.elsewhere.read()).toMatchObject({ value: [{ address: '0xann', ours: false, wallet: '149', trading: '9850' }] });
      expect(money.ownAccount.read()).toMatchObject({ value: { everything: '10050', free: '10000' } });
    });

    // Catches: the total of two wallets told as what they had, where the one that isn't open never said what lies in it (#23435).
    it('says that an older total is a part where another wallet was missing in it, and not where all of them were in it', async () => {
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', no);
      await theirs();
      const all = await opened();
      const shown = () => {
        const now = all.drawnAccount.read();
        return 'value' in now && [now.is, now.value.everything, now.value.part];
      };
      expect(shown()).toEqual(['known', '19999', true]);
      reading('b:0xann').set(no);
      expect(shown()).toEqual(['old', '19999', true]);
      reading('b:0xann').set(ok([{ asset: 'USDC', free: '9850', locked: '0', total: '9850' }]));
      const other = [...w.readings].find(([key, one]) => key.startsWith('next-wallet:') && one.read() === no)![1];
      other.set(rows('50'));
      expect(shown()).toEqual(['known', '20049', undefined]);
      reading('b:0xann').set(no);
      expect(shown()).toEqual(['old', '20049', undefined]);
    });

    // Catches: $10,050 for $20,049 on a page just opened, where nobody could tell for ten seconds where a transfer of the other wallet lay: that one has no
    // sum then, and it was counted as nothing.
    it('says no total while a wallet of theirs has no sum, also one that isn’t open, and the whole one as soon as it has', async () => {
      const began = Date.now();
      vi.useFakeTimers({ now: began, toFake: ['Date'] });
      onTestFinished(() => void vi.useRealTimers());
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      const payment = { txHash: '0xABC', amount: '36', asset: 'USDC', depositRef: '1', seenAt: new Date(began).toISOString() };
      w.answers.set('next-deposits:0xann', lately([{ ...payment, status: 'confirming' }]));
      open('0xmade');
      const all = await load('./together');
      onTestFinished(all.ownAccount.watch(() => undefined));
      await load('./together-sums');
      await vi.waitFor(() => expect(reading('next-deposits:0xann').read()).toMatchObject({ data: { value: [{}] } }));
      const shown = () => {
        const [own, drawn] = [all.ownAccount.read(), all.drawnAccount.read()];
        return [own, drawn].map((now) => ('value' in now ? now.value.everything : now.is));
      };
      expect(shown()).toEqual([undefined, undefined]);
      vi.setSystemTime(began + 11_000);
      reading('b:0xmade').set(ok([{ asset: 'USDC', free: '10000', locked: '0', total: '10000' }]));
      await vi.waitFor(() => expect(all.total.read()).toMatchObject({ value: { everything: null } }));
      expect(shown()).toEqual([undefined, undefined]);
      // the transfer never left: with nothing under way all of it is there again
      reading('next-deposits:0xann').set(lately([]));
      expect(shown()).toEqual(['20049', '20049']);
      expect(all.drawnAccount.read()).toMatchObject({ is: 'known' });

      // on a page that stood open the last whole one stays, with its time: trading has the deposit, and the wallet was read a block before it left
      const ofAnn = (kind: string) => [...w.readings].find(([key]) => key.startsWith(kind) && key.includes('0xann'))![1];
      ofAnn('next-wallet:').set(rows('149', 99));
      expect(shown()).toEqual(['20049', '20049']);
      const left = { hash: '0xabc', id: 'wallet:0xabc:0', token, asset: 'USDC', amount: '36', at: Date.now(), network: 'Test', block: 100 };
      ofAnn('next-passage:').set(list([{ ...left, failed: false, link: null, way: 'out', with: '0xdoor', sure: true }]));
      ofAnn('next-deposits:').set(lately([{ ...payment, status: 'confirming' }]));
      ofAnn('b:').set(ok([{ asset: 'USDC', free: '9886', locked: '0', total: '9886' }]));
      ofAnn('perps-account-summary:').set(ok({ asset: 'USDC', equity: '9886', free: '9886', usedMargin: '0', withdrawable: '9886' }));
      expect(shown()).toEqual(['20049', '20049']);
      vi.setSystemTime(Date.now() + 11_000);
      for (const address of ['0xmade', '0xann']) {
        open(address);
        expect(shown(), address).toEqual([undefined, '20049']);
        expect(all.drawnAccount.read(), address).toMatchObject({ is: 'old' });
      }
      // it is read over another line once it is the open one
      for (const [key, one] of w.readings) if (key.startsWith('next-wallet:ann:0xann')) one.set(rows('113', 100));
      expect(shown()).toEqual(['20049', '20049']);
      expect(all.drawnAccount.read()).toMatchObject({ is: 'known' });
    });

    // Catches: $300 behind the orders of one wallet counted with whichever wallet is open, or with none, and its fills gone from Activity.
    it('counts what a wallet holds for its orders, and what they traded, with that wallet and once', async () => {
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      const { derive } = await load('../store');
      const at = Date.now();
      const holds = (USDC: string, more: Record<string, unknown> = {}) => ({
        value: { wallet: 'ready', chainId: 9, network: 'our own network', have: { USDC }, fuel: '0', ...more },
        at,
      });
      const fill = (id: string) => ({
        ...{ id, at: at - 3_600_000, side: 'buy', coin: 'ETH', transaction: id, proof: null },
        ...{ gives: { asset: 'USDC', amount: '14' }, got: { asset: 'ETH', amount: '0.008' } },
      });
      const made = w.store<unknown>(holds('20'));
      const wallets: Record<string, { now: unknown; list: unknown[] }> = {
        '0xann': { now: holds('300'), list: [fill('0xf1')] },
        '0xold': { now: holds('0', { wallet: 'unproven' }), list: [] },
      };
      const looked = (get: (one: never) => unknown) => (get(w.owner as never) as { address: string }).address;
      (await load('./orders-wallet')).asksOrdersWallet({
        now: derive((get) => (looked(get as never) === '0xmade' ? get(made) : wallets[looked(get as never)]!.now)),
        aside: w.store({ value: [], at }),
        runs: w.store({ value: true, at }),
        fuel: () => w.store({ value: '0', at }),
        trades: derive((get) => ({
          value: { list: looked(get as never) === '0xmade' ? [fill('0xf2')] : wallets[looked(get as never)]!.list, more: false },
          at,
        })),
      } as never);
      const all = await opened();
      const activity = (await load('./rooms')).moneyWith().activity({ what: 'trades' });
      onTestFinished(activity.watch(() => undefined));
      const fills = async (...ids: string[]) =>
        vi.waitFor(() => {
          const now = activity.read();
          expect('value' in now && now.value.lines.map(({ id }) => id.replace(/@.*/, '')).sort()).toEqual(ids);
        });
      expect(all.ownAccount.read()).toMatchObject({ value: { everything: '20369', here: '10299' } });
      expect(all.elsewhere.read()).toMatchObject({ value: [{ address: '0xmade', wallet: '70', coins: [{ amount: '70' }, {}] }] });
      await fills('ordered:0xf1', 'ordered:0xf2');
      open('0xmade');
      expect(all.ownAccount.read()).toMatchObject({ value: { everything: '20369', here: '10070' } });
      expect(all.elsewhere.read()).toMatchObject({ value: [{ address: '0xann', wallet: '449' }] });
      await fills('ordered:0xf1', 'ordered:0xf2');
      open('0xann');
      made.set({ missing: 'unread', why: '' });
      const gaps = all.missing.read();
      expect('value' in gaps && gaps.value.map((one) => one.words)).toEqual(['Your INTAFACED wallet for orders couldn’t be read']);
    });

    // Catches: a wallet that nobody could read counted as an empty one, in a total that calls itself whole.
    it('names a wallet that can’t be read, and then no total calls itself whole', async () => {
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      w.answers.set('wallet 0xold', no);
      const all = await opened();
      const gaps = all.missing.read();
      expect('value' in gaps && gaps.value.map((one) => one.words)).toEqual(['Your wallet 0xold on Base Sepolia couldn’t be read']);
      expect(all.elsewhere.read()).toMatchObject({
        value: [
          { address: '0xmade', wallet: '50' },
          { address: '0xold', wallet: null },
        ],
      });
      // who trades or pays from the open one misses nothing
      const own = (await load('./index')).gaps.read();
      expect('value' in own && own.value).toEqual([]);
    });

    /** The practice exchange, where a wallet they bring is connected first. `never`: these aren't. `made`: what our service says of the one we made. */
    const practising = async (never: readonly string[], listed: readonly string[], made: { address: string; status: string } | null) => {
      const refused = { data: null, failure: { message: 'This wallet is not connected to your account.', code: UNCONNECTED }, at: 0 };
      for (const one of never) {
        for (const key of w.answers.keys()) if (key.includes(one) && key !== `wallet ${one}`) w.answers.set(key, refused);
        for (const key of [`f:${one}:origins`, `funding:${one}`]) w.answers.set(key, refused);
      }
      const up = { venue: { id: 'v', displayName: 'Test', practice: true }, chainId: 84532, deposit };
      w.venueStatus.set({ up, closed: null });
      w.venueSays.set({ value: up, at: 2 });
      const connections = listed.map((address) => ({ address, status: 'live' }));
      w.answers.set('next-money-wallets:ann', ok({ connections, made }));
      w.answers.set('next-hands-in:ann', ok(null));
      w.answers.set('next-next-door', ok([]));
      for (const address of ['0xann', '0xmade', '0xold'])
        w.answers.set(`next-money-copy-of:${address}:ann`, lately({ account: address, stands: address, copy: null }));
      const { derive } = await load('../store');
      const standing = derive((get) => {
        const { address } = get(w.owner as never) as { address: string };
        return { is: 'known', at: 1, value: never.includes(address) ? null : { account: address, copy: false, paidElsewhere: null } };
      });
      (await load('./copied')).asksWhich(standing as never);
    };
    // Catches: a dash for "Everything you have" on Home from the moment they connect MetaMask until they allow trading with it, while $10,050 lies in their
    // other wallet (the beta, 2 Jan 2027).
    it('draws the same total while the open one isn’t connected for trading, and gives it nothing to trade with', async () => {
      account('0xann', 'ann', '0');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      await practising(['0xann'], ['0xMADE', '0xOLD'], null);
      const all = await opened();
      const gaps = all.missing.read();
      expect('value' in gaps && gaps.value).toMatchObject([{ id: 'trading', unconnected: true }]);
      expect(all.drawnAccount.read()).toMatchObject({
        is: 'known',
        value: { everything: '10199', here: '149', equity: null, inTrading: null, free: null },
      });
      expect(all.ownAccount.read()).toMatchObject({ is: 'unknown' });
    });

    // Catches: $10,000 in the trading account of the wallet we made missing in "Everything you have" with MetaMask open, and nothing that says so. That
    // wallet trades without a connection, so it is on no list of connected ones (a new person on the beta, 2 Jan 2027).
    it('counts the trading account of the wallet we made, which needs no connection, and names it where it may not be asked', async () => {
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      await practising([], ['0xANN', '0xOLD'], { address: '0xMADE', status: 'live' });
      const all = await opened();
      const shown = () => {
        const [now, gaps] = [all.drawnAccount.read(), all.missing.read()];
        return ['value' in now && now.value.everything, 'value' in gaps && gaps.value.map((one) => one.words)];
      };
      expect(shown()).toEqual(['20049', []]);
      expect(all.elsewhere.read()).toMatchObject({ value: [{ address: '0xmade', wallet: '50', trading: '10000' }] });
      open('0xmade');
      expect(shown()).toEqual(['20049', []]);
      open('0xann');

      // taken off again: the exchange tells nothing of it any more, and what lies there is still theirs
      const refused = { data: null, failure: { message: '', code: UNCONNECTED }, at: 0 };
      for (const [key, one] of w.readings) if (key.includes('0xmade') && !key.startsWith('next-')) one.set(refused);
      reading('next-money-wallets:ann').set(
        ok({ connections: [{ address: '0xANN', status: 'live' }], made: { address: '0xMADE', status: 'disconnected' } }),
      );
      const notCounted = 'The trading account of your INTAFACED wallet isn’t connected, so it isn’t counted';
      expect(shown()).toEqual(['20049', [notCounted]]);
      expect(all.drawnAccount.read().is).toBe('old');
    });
    it('opens with the trading account of the wallet we made named, where it was taken off before', async () => {
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      await practising(['0xmade'], ['0xANN', '0xOLD'], { address: '0xMADE', status: 'disconnected' });
      const all = await opened();
      const gaps = all.missing.read();
      expect('value' in gaps && gaps.value.map((one) => one.words)).toEqual([
        'The trading account of your INTAFACED wallet isn’t connected, so it isn’t counted',
      ]);
      expect(all.drawnAccount.read()).toMatchObject({ value: { everything: '10049', part: true } });
    });

    // Catches: the next cause that nobody thought of. Whatever of the other wallet doesn't answer, the total is either all of it or calls itself a part and
    // names what is missing.
    const refused = { data: null, failure: { message: '', code: UNCONNECTED }, at: 0 };
    const ofMade = [
      'perps-account-summary:',
      'b:',
      'p:',
      'o:',
      'next-withdrawals:',
      'next-deposits:',
      'next-money-copy-of:',
      'next-own-moves:',
    ];
    it.each(
      ['0xann', '0xmade'].flatMap((here) =>
        [...ofMade, 'wallet ', 'list'].flatMap((what) =>
          [no, refused].map((says) => [here, what, says === no ? 'silent' : 'refused', says] as const),
        ),
      ),
    )('with %s open never shows a smaller sum as all they have: %s of the other is %s', async (here, what, _how, says) => {
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149'));
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      await practising([], ['0xANN', '0xOLD'], { address: '0xMADE', status: 'live' });
      const other = here === '0xann' ? '0xmade' : '0xann';
      const key = [...w.answers.keys()].filter((one) => one.startsWith(what === 'list' ? 'next-money-wallets:' : `${what}${other}`));
      expect(key.length).toBeGreaterThan(0);
      for (const one of key) w.answers.set(one, says);
      open(here);
      const all = await load('./together');
      onTestFinished(all.drawnAccount.watch(() => undefined));
      await load('./together-sums');
      await vi.waitFor(() => expect(all.total.read().is).not.toBe('loading'));
      const [now, gaps] = [all.drawnAccount.read(), all.missing.read()];
      const everything = 'value' in now ? now.value.everything : null;
      const words = 'value' in gaps ? gaps.value.map((one) => one.words) : [];
      const isWhole = everything === '20049';
      const isSaid = everything === null || ('value' in now && now.value.part === true && words.length > 0);
      expect({ everything, words, isHonest: isWhole || isSaid }).toMatchObject({ isHonest: true });
    });
    it('names a wallet that our service blocked, and waits on a new browser until it is known whether there are more', async () => {
      const kept = browserKeeps();
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xmade', rows('50'));
      await theirs();
      const blocked = ok({ connections: [{ address: '0xBAD', status: 'blocked' }], made: null });
      w.answers.set('next-money-wallets:ann', { data: null, failure: null, at: 0 });
      open('0xmade');
      const all = await load('./together');
      onTestFinished(all.drawnAccount.watch(() => undefined));
      expect(all.total.read().is).toBe('loading');
      reading('next-money-wallets:ann').set(blocked);
      await load('./together-sums');
      const words = () => {
        const gaps = all.missing.read();
        return 'value' in gaps && gaps.value.map((one) => one.words);
      };
      await vi.waitFor(() => expect(words()).toEqual(['Your wallet 0xbad is blocked, so it isn’t counted']));
      expect(all.drawnAccount.read()).toMatchObject({ value: { everything: '10050', part: true } });
      expect(JSON.parse(kept['if.next.wallets-at.ann']!)).toEqual(['0xmade']);
    });

    // Catches: a total that jumps by what is under way when they switch, and $499 that read as come in with one wallet open and as gone with the other.
    it('says one total, one day and one month before and after a switch, with a trade open in each and a transfer on its way', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
      try {
        const line = (...of: [string, string][]) => ({
          known: true,
          value: of.map(([day, value]) => ({ at: `2026-12-${day}:00.000Z`, value })),
        });
        const trade = (profit: string) => ({
          symbol: 'ETH-PERP',
          side: 'long',
          size: '1',
          entryPrice: '2000',
          markPrice: '2010',
          unrealisedPnl: profit,
          margin: '100',
          leverage: '10',
        });
        account('0xann', 'ann', '9860.25');
        account('0xmade', 'ann', '9993.5');
        await theirs();
        for (const [address, began, made] of [
          ['0xann', '9850', '10.25'],
          ['0xmade', '10000', '-6.5'],
        ] as const) {
          w.answers.set(`p:${address}:true`, lately([trade(made)]));
          w.answers.set(`b:${address}`, lately([{ asset: 'USDC', free: began, locked: '0', total: began }]));
          const now = str(sumOf([dec(began)!, dec(made)!]));
          const record = lately({
            pnl: line(['02T00:00', '0'], ['23T11:00', '0'], ['24T12:00', made]),
            accountValue: line(['02T00:00', began], ['23T11:00', began], ['24T12:00', now]),
          });
          for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:${address}:${range}`, record);
          const came = { arrivalId: `1:${address}`, kind: 'deposit', asset: 'USDC', amount: began, arrivedAt: '2026-12-01T00:00:00.000Z' };
          w.answers.set(`next-arrivals:${address}`, lately([came]));
        }
        const row = { network: 'Test', failed: false, link: null, sure: true, asset: 'USDC' };
        const paidIn = (to: string, amount: string) => ({
          ...row,
          hash: `0xin${to}`,
          id: `wallet:0xin${to}:0`,
          way: 'in',
          with: '0xfriend',
          amount,
          at: Date.parse('2026-12-10T00:00:00Z'),
          block: 10,
        });
        const moved = { ...row, hash: '0xgo', amount: '499', at: Date.now() - 20_000, block: 400 };
        const [left, arrived] = [
          { ...moved, id: 'wallet:0xgo:0', way: 'out', with: '0xmade' },
          { ...moved, id: 'wallet:0xgo:0', way: 'in', with: '0xann' },
        ];
        w.answers.set('wallet 0xann', rows('101', 420));
        w.answers.set('wallet 0xmade', rows('50', 390));
        w.answers.set('passage 0xann', list([left, paidIn('0xann', '600')]));
        w.answers.set('passage 0xmade', list([paidIn('0xmade', '50')]));
        const rooms = await openStatements();
        const all = await opened();
        const { statements } = rooms.moneyWith();
        const figures = () => {
          const [account, day, months] = [all.ownAccount.read(), all.change('1D', 'everything').read(), statements.read()];
          return {
            total: 'value' in account ? account.value.everything : account,
            day: 'value' in day ? { made: madeBy(day.value), in: day.value.deposits, out: day.value.withdrawals } : day,
            months:
              'value' in months
                ? months.value.map(({ id, start, in: came, out, trading, end }) => ({ id, start, came, out, trading, end }))
                : months,
          };
        };
        const right = {
          // 9,860.25 and 9,993.50 in trading, 101 and 50 in the wallets, and 499 between them
          total: '20503.75',
          day: { made: '3.75', in: '0', out: '0' },
          months: [{ id: '2026-12', start: '19850', came: '650', out: '0', trading: '3.75', end: '20503.75' }],
        };
        expect(figures()).toEqual(right);
        open('0xmade');
        expect(figures()).toEqual(right);
        expect(all.elsewhere.read()).toMatchObject({ value: [{ address: '0xann', wallet: '101', trading: '9860.25', onItsWay: '499' }] });
        // it arrives: first in the wallet, then in its list
        reading('next-wallet:ann:0xmade').set(rows('549', 430));
        expect(figures().total).toBe('20503.75');
        reading('next-passage:84532 0xmade').set(list([arrived, paidIn('0xmade', '50')]));
        expect(figures()).toEqual(right);
        open('0xann');
        expect(figures()).toEqual(right);
        expect(all.elsewhere.read()).toMatchObject({ value: [{ address: '0xmade', wallet: '549', trading: '9993.5' }] });

        // Catches: "You have now $10,000.00" and "No transfers yet" beside a total that said that their other wallets couldn't be read, with $11,001.52 and
        // two transfers in one of them (the beta, 2 Jan 2027).
        const activity = rooms.moneyWith().activity({ what: 'money' });
        onTestFinished(activity.watch(() => undefined));
        const told = () => {
          const [moves, months] = [activity.read(), statements.read()];
          return {
            sums: 'value' in moves && moves.value.sums !== null,
            coming: 'value' in moves && (moves.value.coming ?? []),
            note: 'value' in months && (months.value[0]?.note ?? null),
          };
        };
        expect(told()).toEqual({ sums: true, coming: [], note: null });
        reading('next-money-wallets:ann').set(no);
        const words = 'Your other wallets couldn’t be read';
        expect(told()).toMatchObject({ sums: false, coming: [words], note: expect.stringContaining(`${words}.`) });
      } finally {
        vi.useRealTimers();
      }
    });

    // Catches: $21,151.37 for $21,002.37 where $149 had just been signed for in MetaMask and they opened the other wallet: it had the dollars already, the
    // first one was last read before they left, and no list and no number told of them yet (a walk, 2 Jan 2027).
    it.each([
      ['lands before the wallet it left is read again', ['in', 'switch', 'out']],
      ['has left before the other wallet is read again', ['out', 'switch', 'in']],
      ['is read after they opened the other wallet', ['switch', 'in', 'out']],
    ] as const)('counts what this browser just sent between two of them once: it %s', async (_, steps) => {
      const box = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        get length() {
          return box.size;
        },
        key: (i: number) => [...box.keys()][i] ?? null,
        getItem: (key: string) => box.get(key) ?? null,
        setItem: (key: string, text: string) => void box.set(key, text),
        removeItem: (key: string) => void box.delete(key),
      });
      onTestFinished(() => void vi.unstubAllGlobals());
      account('0xann', 'ann', '9850');
      account('0xmade', 'ann', '10000');
      w.answers.set('wallet 0xann', rows('149', 420));
      w.answers.set('wallet 0xmade', rows('50', 420));
      await theirs();
      const all = await opened();
      const { books } = await load('../moves/sending/own');
      const book = (state: object) => books('0xann').put({ ...sent, ...state } as never);
      const sent = {
        ...{ id: 'm', kind: 'send', to: '0xMADE', owner: '0xann', asset: 'USDC', coin: 'USDC', amount: '149', fee: '0', signed: '149' },
        ...{ takes: 10, network: 'Test', way: null, gas: null, key: 'k', at: Date.now(), code: false, approval: null, confirmedAt: null },
        door: { chainId: 84532, token, decimals: 6, address: '0xMADE' },
        ...{ endedAt: null, nonce: null, count: null, tx: null, why: null, back: false, doubt: false },
      };
      // the open one is asked under another name than one beside it
      const lies = (address: string, amount: string, block: number) => {
        w.answers.set(`wallet ${address}`, rows(amount, block));
        for (const [key, one] of w.readings) if (key.startsWith(`next-wallet:ann:${address}`)) one.set(rows(amount, block));
      };
      const total = () => {
        const now = all.ownAccount.read();
        return 'value' in now ? now.value.everything : now.is;
      };
      book({ is: 'sign', sentAt: null });
      expect(total()).toBe('20049');
      book({ is: 'going', sentAt: Date.now() });
      expect(total()).toBe('20049');
      for (const step of steps) {
        if (step === 'switch') open('0xmade');
        else lies(step === 'in' ? '0xmade' : '0xann', step === 'in' ? '199' : '0', 430);
        expect(total(), step).toBe('20049');
      }
      // and what comes in from somebody else afterwards counts at once
      lies('0xmade', '209', 440);
      expect(total()).toBe('20059');
    });
  });

  // Catches: the dollars in a wallet told as a coin without a price, and gone from the total, while the exchange hasn't said which coin it takes.
  it.each([
    ['is still asked', { missing: 'loading' }, []],
    ['didn’t answer', { missing: 'unread', why: 'Closed.' }, ['Your wallet on Base Sepolia couldn’t be read']],
  ])('calls no coin in the wallet a stranger while the exchange %s', async (_what, says, gaps) => {
    account('0xann', 'ann', '1000');
    w.answers.set('wallet', ok({ rows: [{ symbol: 'TESTUSD', token: '0xdollar', amount: '14178' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    w.venueSays.set(says);
    const money = await load('./index');
    expect(JSON.stringify([money.holdings.read(), money.gaps.read()])).not.toContain('TESTUSD');
    const now = money.gaps.read();
    expect('value' in now ? now.value.map((one) => one.words) : []).toEqual(gaps);
  });

  // Catches: the dollar in a wallet under a name of its own, so that none of it can go to the exchange that takes it, and another coin
  // that only calls itself like it passing for it.
  it('gives a coin the exchange’s name only by its contract', async () => {
    const { passedOf } = await load('./lists');
    const [taken, other] = ['0x11', '0x22'].map((n) => `${n}${'0'.repeat(38)}`) as [string, string];
    const transfer = (address: string, symbol: string) => ({
      direction: 'in' as const,
      token: { address, symbol, decimals: 6 },
      amount: '5000000',
      from: '0xsomebody',
      to: '0xann',
    });
    const row = { hash: '0x1', timestamp: 1, status: 'success', transfers: [transfer(taken, 'USD2'), transfer(other, 'USDC')], native: [] };
    const seen = passedOf(row as never, 'Test', null, { has: new Set([taken]), name: 'USDC' });
    expect(seen.map(({ asset, sure }) => [asset, sure])).toEqual([
      ['USDC', true],
      ['USDC', false],
    ]);
  });

  // Catches: a fee nobody could read, or one that somebody else paid, told as a cost of theirs, and one rounded on its way here.
  it('takes over what a transaction cost to the last digit, and only where the list says it', async () => {
    const { costOf } = await load('./lists');
    const of = (fee: string | undefined, status = 'success', from?: string) =>
      costOf(
        { from, hash: '0xAB', timestamp: 2, status, transfers: [], native: [], ...(fee ? { fee } : {}) } as never,
        'Test',
        {
          symbol: 'ETH',
          decimals: 18,
        },
        '0xann',
      );
    expect(of('51830000000123')).toEqual([
      { hash: '0xab', at: 2000, network: 'Test', asset: 'ETH', amount: '0.000051830000000123', failed: false },
    ]);
    expect(of('1', 'failed')).toMatchObject([{ amount: '0.000000000000000001', failed: true }]);
    expect([of('0'), of(undefined)]).toEqual([[], []]);
    expect(of(undefined, 'success', '0xANN')).toMatchObject([{ amount: null }]);
    expect(of(undefined, 'success', '0xbob')).toEqual([]);
    expect(of('1', 'success', '0xbob')).toEqual([]);
    expect(of('0', 'success', '0xann')).toEqual([]);
  });

  // Catches: "$0.00" beside a purchase that cost two cents: its fee of 0.00028 SOL read as dollars (seen on the beta, 25 Dec 2026).
  it('says in dollars what a fill cost, also where the exchange took it in the coin', async () => {
    account('0xann', 'ann', '1000');
    const at = new Date(Date.now() - 60_000).toISOString();
    const one = { side: 'buy', price: '61.308', amount: '0.4', role: 'taker', builderFee: '0', realisedPnl: null, filledAt: at };
    w.answers.set(
      'f:0xann:origins',
      ok([
        { ...one, fillId: 'coin', symbol: 'SOL-USDC', venueFee: '0.00028', feeAsset: 'SOL' },
        { ...one, fillId: 'futures', symbol: 'SOL-PERP', venueFee: '0.011', builderFee: '0.002', feeAsset: 'USDC' },
        { ...one, fillId: 'other', symbol: 'SOL-USDC', venueFee: '0.1', feeAsset: 'AAA' },
      ]),
    );
    const { fills } = await load('../account');
    expect(fills.read()).toMatchObject({
      value: [
        { id: 'coin', fee: '0.01716624' },
        { id: 'futures', fee: '0.013' },
        { id: 'other', fee: null },
      ],
    });
  });

  // Catches: $298,739 on Home for $313,002, as long as the page was open: the network answered before the exchange did, so the dollars in the wallet
  // went by their contract's own name, which has no price.
  it('counts the dollars in the wallet whichever of the exchange and the network answers first', async () => {
    account('0xann', 'ann', '1000');
    const token = `0x${'33'.repeat(20)}`;
    w.answers.set(
      'next-money-pools:ann',
      ok({ tokens: [{ address: token, name: 'Test dollar', symbol: 'TESTUSD', decimals: 6 }], pairs: [] }),
    );
    const lies = (symbol: string) => ok({ rows: [{ symbol, token, amount: '200' }], unread: [] });
    w.answers.set('wallet', lies('TESTUSD'));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const wallets = () => [...w.readings.keys()].filter((key) => key.startsWith('next-wallet:'));

    w.venueSays.set({ missing: 'loading' });
    const money = await load('./index');
    expect(money.have.read().is).toBe('loading');
    expect(wallets()).toEqual([]);

    // the exchange said that it takes nothing now, and then that it does: what was read in between isn't the answer
    w.venueSays.set({ value: null, at: 1 });
    money.ownAccount.read();
    w.answers.set('wallet', lies('USDC'));
    const deposit = { chainId: 84532, token, asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1200' } });
    expect(wallets()).toHaveLength(2);
  });

  // Catches: a deposit already debited when the page opens, or still inside a delayed wallet reading. And one that is in no sum for the ten seconds before
  // the exchange lists it, on every page but the one that sent it (1 Jan 2027): the wallet's own list tells it first. `first`: the total until then.
  it.each([
    ['99', '60', '9998', '9998', {}],
    ['100', '24', '9998', '9998', {}],
    ['101', '24', '9998', '9998', {}],
    ['102', '60', '9998', '9998', { failed: true }],
    ['103', '60', '9998', '9998', { sure: false }],
    ['104', '60', '9998', '9998', { way: 'in' }],
    ['105', '60', '10001.6', '9998', { amount: '3.6' }],
    ['106', '60', '10034', '10034', { hash: '0xother' }],
    ['107', '60', '9998', '9998', { asset: 'ETH' }],
    ['108', '60', '9998', '9998', { block: 0 }],
    ['109', '60', '9998', '9998', { with: '0xwrong' }],
    ['110', '60', '9998', '9998', { token: '0xother' }],
  ] as const)('counts the transfer from block 100 once with a wallet at block %s', async (block, balance, first, total, row) => {
    account('0xann', 'ann', '9938');
    const token = '0xdollar';
    const deposit = { chainId: 84532, token, asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    w.answers.set('next-money-venue:ann', ok({ enabled: true, available: true, deposit }));
    w.answers.set('wallet', ok({ block, rows: [{ symbol: 'USDC', token, amount: balance }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const transfer = {
      hash: '0xabc',
      id: 'wallet:0xabc:0',
      token,
      asset: 'USDC',
      amount: '36',
      at: Date.now(),
      network: 'Test',
      block: 100,
      failed: false,
      link: null,
      way: 'out',
      with: '0xdoor',
      sure: true,
      ...row,
    };
    w.answers.set('passage', ok({ network: 'Test', chainId: 84532, from: 0, coins: null, rows: [transfer], costs: [] }));
    const money = await load('./index');
    money.have.read();
    const deposits = w.readings.get('next-deposits:0xann')!;
    // read after the account was, and it still doesn't know of any
    deposits.set({ ...ok([]), at: 3_000 });
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: first } });
    const payment = { txHash: '0xABC', amount: '36', asset: 'USDC', depositRef: '1', seenAt: new Date().toISOString() };
    deposits.set(ok([{ ...payment, status: 'confirming' }]));
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: total } });
    if (block === '99') {
      deposits.set(ok([{ ...payment, status: 'credited' }]));
      w.readings.get('b:0xann')!.set(ok([{ asset: 'USDC', free: '9974', locked: '0', total: '9974' }]));
      w.readings
        .get('perps-account-summary:0xann')!
        .set(ok({ asset: 'USDC', equity: '9974', free: '9974', usedMargin: '0', withdrawable: '9974' }));
      expect(money.ownAccount.read()).toMatchObject({ value: { equity: '9974', everything: '9998' } });
      const wallet = [...w.readings].find(([key]) => key.startsWith('next-wallet:'))![1];
      wallet.set(ok({ block: '100', rows: [{ symbol: 'USDC', token, amount: '24' }], unread: [] }));
      expect(money.ownAccount.read()).toMatchObject({ value: { equity: '9974', everything: '9998' } });
      expect(money.holdings.read()).toMatchObject({
        value: expect.arrayContaining([expect.objectContaining({ where: 'wallet', amount: '24' })]),
      });
    }
  });

  // Catches: "Checking your account…" without an end, and $1,000.00 in the wallet for 16 s after $401.50 of it had left: while two
  // answers didn't agree about one transfer, every figure of the page waited with the sum.
  it('lets every place go on after ten seconds in which nobody could tell where a transfer lies, and says no sum of now', async () => {
    account('0xann', 'ann', '9938');
    const token = '0xdollar';
    const deposit = { chainId: 84532, token, asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    w.answers.set('next-money-venue:ann', ok({ enabled: true, available: true, deposit }));
    w.answers.set('wallet', ok({ block: '99', rows: [{ symbol: 'USDC', token, amount: '60' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const row = { hash: '0xabc', id: 'wallet:0xabc:0', token, asset: 'USDC', amount: '36', at: Date.now(), network: 'Test', block: 100 };
    const transfer = { ...row, failed: false, link: null, way: 'out', with: '0xdoor', sure: true };
    const passage = { network: 'Test', chainId: 84532, from: 0, coins: null, costs: [] };
    const payment = { txHash: '0xABC', amount: '36', asset: 'USDC', depositRef: '1', seenAt: new Date().toISOString() };
    const isThere = () => {
      w.answers.set('passage', ok({ ...passage, rows: [transfer] }));
      w.answers.set('next-deposits:0xann', ok([{ ...payment, status: 'confirming' }]));
      w.answers.set('b:0xann', ok([{ asset: 'USDC', free: '9974', locked: '0', total: '9974' }]));
      const worth = { asset: 'USDC', equity: '9974', free: '9974', usedMargin: '0', withdrawable: '9974' };
      w.answers.set('perps-account-summary:0xann', ok(worth));
      for (const [key, one] of w.readings) {
        const now = w.answers.get(key.startsWith('next-passage:') ? 'passage' : key);
        if (now) one.set(now);
      }
    };
    const inWallet = (money: Awaited<ReturnType<typeof open>>) => {
      const now = money.places.read();
      return 'value' in now ? now.value.find((one) => one.where === 'wallet')?.value : now.is;
    };
    const open = () => load('./index');
    const began = Date.now();
    vi.useFakeTimers({ now: began, toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());

    w.answers.set('passage', ok({ ...passage, rows: [] }));
    const money = await open();
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '9998' } });
    isThere();
    // trading has it, and the wallet is of the block before: for a moment the picture of before stands
    expect(money.drawnAccount.read()).toMatchObject({ value: { everything: '9998' } });
    vi.setSystemTime(began + 11_000);
    const wallet = [...w.readings].find(([key]) => key.startsWith('next-wallet:'))![1];
    wallet.set(ok({ block: '99', rows: [{ symbol: 'USDC', token, amount: '59' }], unread: [] }));
    expect(inWallet(money)).toBe('59');
    expect(money.drawnAccount.read()).toMatchObject({ is: 'old', at: expect.any(Number), value: { everything: '9998' } });
    const own = money.ownAccount.read();
    expect('value' in own && 'everything' in own.value).toBe(false);
    expect(money.gaps.read()).toMatchObject({ value: [{ id: 'between' }] });
    // the 36 lie in both places, so no sum of them is told as one of now
    expect(money.mayLeave.read()).toMatchObject({ is: 'unknown' });
    expect([money.places.read().is, money.holdings.read().is]).toEqual(['old', 'old']);
    wallet.set(ok({ block: '100', rows: [{ symbol: 'USDC', token, amount: '24' }], unread: [] }));
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '9998' } });

    // a page just opened has no sum from before: it says none, and what each place holds all the same
    reload();
    w.readings.clear();
    w.answers.set('passage', ok({ ...passage, rows: [] }));
    w.answers.set('next-deposits:0xann', ok([{ ...payment, seenAt: new Date().toISOString(), status: 'confirming' }]));
    const fresh = await open();
    expect(fresh.holdings.read().is).toBe('loading');
    vi.setSystemTime(began + 22_000);
    w.listing.set({ data: null, failure: null, at: 1 });
    [...w.readings]
      .find(([key]) => key.startsWith('next-wallet:'))![1]
      .set(ok({ block: '99', rows: [{ symbol: 'USDC', token, amount: '60' }], unread: [] }));
    expect(fresh.holdings.read().is).toBe('old');
    expect(fresh.mayLeave.read()).toMatchObject({ is: 'unknown' });
    expect(fresh.have.read()).toMatchObject({ value: { everything: null, gaps: [{ id: 'between' }] } });
    expect(inWallet(fresh)).toBe('60');
  });

  // Catches: $11,235.72 for $10,002.16: a page opened just after a withdrawal had arrived counted it in the wallet and once more "on its way",
  // for as long as the exchange hadn't said that it was paid.
  it.each([
    ['its fee is known', { known: true, value: '1' }],
    ['the exchange hasn’t told its fee yet', { known: false }],
  ])('counts a withdrawal that lies in the wallet already once, also when %s', async (_what, networkFee) => {
    account('0xann', 'ann', '900');
    const ago = (seconds: number) => Date.now() - seconds * 1000;
    const readNow = (value: unknown) => ({ ...ok(value), at: Date.now() });
    w.answers.set('b:0xann', readNow([{ asset: 'USDC', free: '900', locked: '0', total: '900' }]));
    const asked = { nonce: '7', asset: 'USDC', amount: '100', destination: '0xann', askedAt: new Date(ago(40)).toISOString() };
    w.answers.set('next-withdrawals:0xann', readNow([{ ...asked, status: 'pending', fee: { known: false }, networkFee }]));
    w.answers.set('wallet', readNow({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '99' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    const money = await load('./index');
    // the wallet's list is still being read: nobody says a sum that may have it twice
    expect(money.have.read().is).toBe('loading');
    const row = { hash: '0xa', id: 'wallet:0xa:0', network: 'Test', failed: false, link: null, way: 'in', with: '0xbridge', sure: true };
    const passage = [...w.readings].find(([key]) => key.startsWith('next-passage:'))![1];
    const list = (at: number) =>
      ok({ network: 'Test', chainId: 84532, from: 0, coins: null, rows: [{ ...row, asset: 'USDC', amount: '99', at }], costs: [] });
    passage.set(list(ago(20)));
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '999' } });
    expect(money.holdings.read()).toMatchObject({ value: [{ where: 'trading' }, { where: 'wallet', amount: '99' }] });
  });

  // Catches: "Everything you have $10,263.98" for $9,764.98, and "Correction +$499.00" in the month, on a page opened while $500 went to the wallet: the
  // wallet was read with the $499 in it, and the wallet's own list, which alone can tell, a few blocks before they came (the beta, 1 Jan 2027).
  it('counts a withdrawal once on a page opened while it arrives, whichever of the wallet and its list is ahead', async () => {
    const now = Date.now();
    const readNow = (value: unknown) => ({ ...ok(value), at: now });
    const row = { hash: '0xa', id: 'wallet:0xa:0', network: 'Test', failed: false, link: null, way: 'in', with: '0xbridge', sure: true };
    const came = { ...row, asset: 'USDC', amount: '499', at: now - 2_000, block: 118 };
    const list = (whole: number) =>
      readNow({ network: 'Test', chainId: 84532, from: 0, whole, coins: null, rows: whole < 118 ? [] : [came], costs: [] });
    const lies = (block: number) =>
      readNow({ rows: block < 118 ? [] : [{ symbol: 'USDC', token: '0xdollar', amount: '499' }], unread: [], block });
    const asked = { nonce: '7', asset: 'USDC', amount: '500', destination: '0xann', askedAt: new Date(now - 12_000).toISOString() };
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    const reading = (of: string) => [...w.readings].find(([key]) => key.startsWith(of))![1];
    const opensWith = async (wallet: number, whole: number) => {
      reload();
      w.readings.clear();
      w.askedAgain.length = 0;
      account('0xann', 'ann', '9265.98');
      w.answers.set('b:0xann', readNow([{ asset: 'USDC', free: '9265.98', locked: '0', total: '9265.98' }]));
      const fees = { fee: { known: true, value: '0' }, networkFee: { known: true, value: '1' } };
      w.answers.set('next-withdrawals:0xann', readNow([{ ...asked, status: 'pending', ...fees }]));
      w.answers.set('wallet', lies(wallet));
      w.answers.set('passage', list(whole));
      w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
      w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
      return load('./index');
    };
    const right = { value: { everything: '9764.98' } };

    const behind = await opensWith(120, 115);
    expect(behind.have.read().is).toBe('loading');
    await Promise.resolve();
    expect(w.askedAgain.some((key) => key.startsWith('next-passage:'))).toBe(true);
    reading('next-passage:').set(list(121));
    expect(behind.ownAccount.read()).toMatchObject(right);
    expect(behind.have.read()).toMatchObject({ value: { flying: [], gaps: [] } });

    // the list is ahead: the money isn't in the wallet yet, and isn't missing either
    const ahead = await opensWith(115, 121);
    expect(ahead.ownAccount.read()).toMatchObject(right);
    expect(ahead.have.read()).toMatchObject({ value: { flying: ['7'] } });
    reading('next-wallet:').set(lies(121));
    expect(ahead.ownAccount.read()).toMatchObject(right);
    expect(ahead.have.read()).toMatchObject({ value: { flying: [] } });

    // both are of a moment before it came
    const early = await opensWith(115, 116);
    expect(early.ownAccount.read()).toMatchObject(right);
    reading('next-wallet:').set(lies(121));
    expect(early.ownAccount.read()).toMatchObject(right);
    reading('next-passage:').set(list(121));
    expect(early.ownAccount.read()).toMatchObject(right);

    // nobody can read that network's list, so nobody knows: then it is named, and in no sum
    const dark = await opensWith(120, 115);
    expect(dark.have.read().is).toBe('loading');
    reading('next-passage:').set(readNow({ network: 'Test', chainId: 84532, from: null, coins: null, rows: [], costs: [] }));
    expect(dark.ownAccount.read()).toMatchObject(right);
    expect(dark.have.read()).toMatchObject({ value: { gaps: [{ id: 'between', amount: '499' }] } });
  });

  // Catches: "$665,958.43 can leave now" on a borrowed account of which $665,880.08 could, right above "Your own wallet, $78.35, isn't counted here".
  it('says of a borrowed account only what can leave that account, whatever lies in their own wallet', async () => {
    account('0xann', 'ann', '900');
    // It pays the network's fee itself, so its dollars may leave.
    const gas = [{ symbol: 'ETH', token: null, amount: '1' }];
    w.answers.set('wallet', ok({ rows: [...gas, { symbol: 'USDC', token: '0xdollar', amount: '99' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    const up = { venue: { id: 'v', displayName: 'Hyperliquid', practice: true }, chainId: 84532, deposit };
    w.venueStatus.set({ up, closed: null });
    w.venueSays.set({ value: up, at: 2 });
    const which = w.store({ is: 'known', value: { account: '1', copy: false, paidElsewhere: [] }, at: 1 });
    (await load('./copied')).asksWhich(which as never);
    const money = await load('./index');
    expect(money.mayLeave.read()).toMatchObject({ value: '999' });
    which.set({ is: 'known', value: { account: '2', copy: true, paidElsewhere: [] }, at: 2 });
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '900' } });
    expect(money.mayLeave.read()).toMatchObject({ value: '900' });
  });

  // Catches: "You can use $0.00" and "Withdrawable $5.62" for somebody whose coins stand behind their futures too, taken from the futures alone,
  // and what lies free as dollars there told as what may leave.
  it('says that it isn’t known what may be used and what may leave where the exchange doesn’t name it', async () => {
    account('0xann', 'ann', '100');
    w.answers.set(
      'perps-account-summary:0xann',
      ok({ asset: 'USDC', equity: '100', free: null, usedMargin: '20', whole: { known: false } }),
    );
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({ value: { equity: null, free: null, marginUsed: '20', unread: ['withdrawable'] } });
    expect(money.mayLeave.read()).toEqual({ is: 'unknown', why: 'The withdrawable amount is unknown right now.' });
  });

  // Catches: "Your trades need $100 set aside, $100 more than you have" for somebody whose 25 HYPE, worth $1,000, stand behind them: the exchange gives no
  // worth for such an account, and the part it does give was taken for all of it.
  it('says nothing is missing while the exchange doesn’t say what the account is worth', async () => {
    account('0xann', 'ann', '0');
    w.answers.set(
      'perps-account-summary:0xann',
      ok({ asset: 'USDC', equity: '0', free: null, usedMargin: '100', whole: { known: false } }),
    );
    w.answers.set('perps-balances:0xann', ok([{ asset: 'HYPE', free: '25', locked: '0', total: '25' }]));
    w.answers.set('quote:HYPE-USDC', ok({ mark: '40' }));
    const [money, { wholeMissingSays, wholeOf }] = [await load('./index'), await load('../../base/aside')];
    const read = money.ownAccount.read();
    if (!('value' in read)) throw new Error(read.is);
    expect([wholeOf(read.value).equity, wholeOf(read.value).marginUsed, wholeMissingSays(read.value, String)]).toEqual([null, '100', null]);
  });

  // Catches: 268 told as behind open orders where the exchange holds 180, the larger side, for both of them.
  it('tells the orders that money is really held for: only the larger side of a market where both wait', async () => {
    account('0xann', 'ann', '1000');
    w.answers.set('perps-account-summary:0xann', ok({ asset: 'USDC', equity: '1000', free: '700', usedMargin: '0', withdrawable: '700' }));
    const order = (venueOrderId: string, side: string, remaining: string, price: string, locked: string) => ({
      venueOrderId,
      venueClientOrderId: null,
      symbol: 'SOL-PERP',
      side,
      type: 'limit',
      status: 'open',
      amount: remaining,
      remaining,
      price,
      locked,
      lockedAsset: 'USDC',
      reduceOnly: false,
      trigger: null,
    });
    w.answers.set('o:0xann', ok([order('1', 'buy', '10', '90', '180'), order('2', 'sell', '4', '110', '88')]));
    const money = await load('./index');
    const places = money.places.read();
    const trading = 'value' in places ? places.value.find((one) => one.where === 'trading') : null;
    expect(trading!.stuck.map(({ words, amount }) => [words, amount])).toEqual([
      ['Behind your open orders', '180'],
      ['Held back by the exchange', '120'],
    ]);
    expect(trading!.stuck[0]!.parts).toMatchObject([{ words: 'Buy 10 SOL at 90', amount: '180' }]);
  });

  // Catches: $98.87 behind gold where $99.27 lay (the beta, 28 Dec 2026): the rows left out what an isolated trade made, so a loss came off the smallest
  // row and a gain was told as money the exchange keeps back. By hand: 117.852226 + 0.046 = 117.898226 and 99.083622 − 0.4 = 98.683622, so
  // 500 − 117.898226 − 98.683622 = 283.418152 may leave. Where SOL shares the account, its 0.046 may leave too: 283.464152.
  it.each([
    ['isolated', '283.418152', ['216.59', '117.9', '98.69'], undefined],
    ['cross', '283.464152', ['216.54', '117.85', '98.69'], { 'SOL-PERP': '117.85' }],
  ])('says what lies behind each trade, SOL being %s: of an isolated one what it made since too', async (mode, leaves, says, margins) => {
    account('0xann', 'ann', '500');
    const trade = (symbol: string, margin: string, unrealisedPnl: string, marginMode: string) => ({
      symbol,
      side: 'long',
      size: '1',
      entryPrice: '100',
      markPrice: '100',
      unrealisedPnl,
      margin,
      marginMode,
      leverageBps: 10_000,
      liquidationPrice: { known: false },
    });
    w.answers.set(
      'perps-account-summary:0xann',
      ok({ asset: 'USDC', equity: '500', free: leaves, usedMargin: '216.935848', withdrawable: leaves }),
    );
    w.answers.set('p:0xann:true', ok([trade('SOL-PERP', '117.852226', '0.046', mode), trade('xyz:GOLD', '99.083622', '-0.4', 'isolated')]));
    const money = await load('./index');
    const held = () => {
      const places = money.places.read();
      const stuck = 'value' in places ? places.value.find((one) => one.where === 'trading')!.stuck : [];
      return stuck.map(({ words, amount, parts }) => [words, amount, ...(parts ?? []).map((one) => one.amount)]);
    };
    expect(held()).toEqual([['Behind your open positions', ...says]]);
    // the desk's column says margin: there what each made since isn't in it
    const now = money.ownAccount.read();
    expect('value' in now ? now.value.behind : now).toEqual(margins);
  });

  // Catches: one screen that counts only the side for futures beside another that counts both, under one word; and money that lies on the side for
  // coins told as something the exchange keeps back.
  it('counts both sides of a standard account as one sum, and says which part buys coins', async () => {
    account('0xann', 'ann', '11.13');
    w.answers.set(
      'perps-account-summary:0xann',
      ok({ asset: 'USDC-PERP', equity: '11.13', free: '9.13', usedMargin: '2', withdrawable: '9.13' }),
    );
    const [futures, coins] = [
      { asset: 'USDC-PERP', free: '9.13', locked: '2', total: '11.13' },
      { asset: 'USDC', free: '10.5', locked: '0.5', total: '11' },
    ];
    w.answers.set('b:0xann', ok([futures, coins]));
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({
      value: { equity: '11.13', inTrading: '22.13', forCoins: { all: '11', free: '10.5' } },
    });
    const places = money.places.read();
    const trading = 'value' in places ? places.value.find((one) => one.where === 'trading') : null;
    expect(trading).toMatchObject({ value: '22.13', mayLeave: '9.13' });
    expect(trading!.stuck.map(({ words, amount }) => [words, amount])).toEqual([
      ['Balance for buying coins. Can’t be withdrawn from there', '11'],
      ['Held back by the exchange', '2'],
    ]);

    // the side for coins can be empty, and then the exchange doesn't list it
    w.answers.set('b:0xben', ok([futures]));
    w.answers.set(
      'perps-account-summary:0xben',
      ok({ asset: 'USDC-PERP', equity: '11.13', free: '9.13', usedMargin: '2', withdrawable: '9.13' }),
    );
    w.owner.set({ address: '0xben', unknown: false });
    w.answers.set('p:0xben:true', ok([]));
    expect(money.ownAccount.read()).toMatchObject({ value: { inTrading: '11.13', forCoins: { all: '0', free: '0' } } });
  });

  // Catches: "You can use $1,857.24" for a coin where the purchase is judged by a balance that has nothing free.
  it('on one balance, what buys a coin is what a purchase is judged by and not what a new trade may use', async () => {
    account('0xann', 'ann', '10000');
    const row = { asset: 'USDC', free: '0', locked: '10000', total: '10000' };
    w.answers.set('b:0xann', ok([row]));
    w.answers.set('perps-account-summary:0xann', ok({ asset: 'USDC', equity: '10000', free: '1857.24', usedMargin: '8142.76' }));
    const money = await load('./index');
    const now = money.ownAccount.read();
    if (!('value' in now)) throw new Error('not read');
    expect(now.value.free).toBe('1857.24');
    const judged = sidesOf([row] as never, { mode: 'unified', spot: null, perps: null }, { base: 'BTC', quote: 'USDC' });
    expect([buysWith(now.value), dec(buysWith(now.value))]).toEqual(['0', judged.dollars]);
    expect(judged.held).toBe(dec('10000'));
  });

  // Catches: replacing each DEX with main equity, or counting collateral twice or as withdrawable. All three produce valid amounts.
  it('counts each separate futures balance once at its own price and keeps the main withdrawal limit even with debt', async () => {
    const owner = w.owner.read().address!;
    account(owner, 'ann', '10');
    const key = `perps-account-summary:${owner}`;
    const main = { asset: 'USDC-PERP', equity: '10', free: '7', usedMargin: '3', withdrawable: '6' };
    const rows = [
      { dex: 'one', asset: 'USDC', equity: '3.000000000000000001' },
      { dex: 'two', asset: 'USDC', equity: '-18' },
      { dex: 'three', asset: 'PURR', equity: '2' },
    ];
    w.answers.set(key, ok({ ...main, dexEquity: { known: true, value: rows } }));
    w.answers.set(
      `b:${owner}`,
      ok([
        { asset: 'USDC-PERP', free: '7', locked: '3', total: '10' },
        { asset: 'USDC', free: '5', locked: '0', total: '5' },
      ]),
    );
    w.tickers = { 'PURR-USDC': { mark: '4', last: '4', changePct: '0' } };
    const money = await load('./index');
    const total = '8.000000000000000001';
    expect(money.ownAccount.read()).toMatchObject({
      value: {
        equity: '10',
        free: '7',
        withdrawable: '6',
        marginUsed: '3',
        inTrading: total,
        separateDollars: '-14.999999999999999999',
        everything: total,
        forCoins: { all: '5', free: '5' },
      },
    });
    expect(money.holdings.read()).toMatchObject({
      value: [
        { asset: 'USDC', amount: '0.000000000000000001' },
        { asset: 'PURR', amount: '2', value: '8' },
      ],
    });
    expect(money.have.read()).toMatchObject({
      value: { places: expect.arrayContaining([expect.objectContaining({ where: 'trading', value: total, mayLeave: '6' })]) },
    });
    // on a screen a place stands in whole cents
    expect(money.places.read()).toMatchObject({
      value: expect.arrayContaining([expect.objectContaining({ where: 'trading', value: '8', mayLeave: '6' })]),
    });
    expect(money.mayLeave.read()).toMatchObject({ value: '6' });

    // Catches: the last successful read turning into an apparently complete main-only total on a missing DEX or spot price.
    const { totalOf } = await load('../../base/total');
    for (const dexEquity of [{ known: false }, { known: true, value: [{ dex: 'three', asset: 'UNPRICED', equity: '2' }] }]) {
      w.readings.get(key)!.set(ok({ ...main, dexEquity }));
      const now = money.ownAccount.read();
      expect(now).toMatchObject({ value: { inTrading: null, free: '7', withdrawable: '6' } });
      expect('value' in now && totalOf(now.value)).toBeNull();
      expect(money.have.read()).toMatchObject({
        value: { everything: null, gaps: expect.arrayContaining([expect.objectContaining({ where: 'trading' })]) },
      });
      expect(money.mayLeave.read()).toMatchObject({ value: '6' });
    }
  });

  // Catches: "Set aside $0" where the exchange holds $4,377.52 for trades in another list (#19585). What it answered for a public account, 27 December 2026.
  it('counts worth, free and margin of every list of markets, and says nothing where one of them isn’t known', async () => {
    const owner = w.owner.read().address!;
    account(owner, 'ann', '10');
    const key = `perps-account-summary:${owner}`;
    const main = { asset: 'USDC-PERP', equity: '0.00717', free: '0.00717', usedMargin: '0', withdrawable: '0.00717' };
    const stocks = { dex: 'xyz', asset: 'USDC', equity: '5975.571126', usedMargin: '4377.522593' };
    const gold = { dex: 'flx', asset: 'PURR', equity: '2', usedMargin: '1' };
    const says = (rows: readonly object[]) =>
      ok({
        ...main,
        dexEquity: { known: true, value: rows },
        freeOn: [
          { dex: 'xyz', free: '1120.669252' },
          { dex: 'flx', free: '1' },
        ],
      });
    w.answers.set(key, says([stocks]));
    w.tickers = { 'PURR-USDC': { mark: '4', last: '4', changePct: '0' } };
    const money = await load('./index');
    const together = () => {
      const now = money.ownAccount.read();
      return 'value' in now ? now.value.together : null;
    };
    const all = { equity: '5975.578296', free: '1120.676422', marginUsed: '4377.522593' };
    expect(together()).toMatchObject({
      ...all,
      lists: [
        { list: '', equity: '0.00717', rate: '1' },
        { list: 'xyz', equity: '5975.571126', rate: '1' },
      ],
    });
    // One that lies in another dollar coin counts at its price here, and at no price it isn't known.
    w.readings.get(key)!.set(says([stocks, gold]));
    expect(together()).toMatchObject({ equity: '5983.578296', free: '1124.676422', marginUsed: '4381.522593' });
    const nothing = { equity: null, free: null, marginUsed: null };
    w.readings.get(key)!.set(says([stocks, { ...gold, asset: 'UNPRICED' }]));
    expect(together()).toMatchObject(nothing);
    w.readings.get(key)!.set(ok({ ...main, dexEquity: { known: false } }));
    expect(together()).toMatchObject(nothing);
    // An empty one still names its rate, or the review of the first order there would have no dollar figure. Without a price it takes nothing from the sum.
    const empty = (asset: string) =>
      ok({
        ...main,
        dexEquity: { known: true, value: [{ dex: 'flx', asset, equity: '0', usedMargin: '0' }] },
        freeOn: [{ dex: 'flx', free: '0' }],
      });
    for (const [asset, rate] of [
      ['PURR', '4'],
      ['UNPRICED', null],
    ] as const) {
      w.readings.get(key)!.set(empty(asset));
      expect(together()).toMatchObject({ equity: '0.00717', lists: [{ list: '' }, { list: 'flx', equity: '0', rate }] });
    }
    // A service from before it named the margin of each list.
    w.readings.get(key)!.set(says([{ ...stocks, usedMargin: undefined }]));
    expect(together()).toMatchObject({ ...all, marginUsed: null });
    // One balance behind everything, and the practice exchange, have nothing to add up.
    w.readings.get(key)!.set(ok({ ...main, whole: { known: true, value: '5975.578296' }, dexEquity: { known: true, value: [stocks] } }));
    expect(together()).toBeUndefined();
  });

  // Catches: 898 USDH taken off $995 as if they were $898, so that $97 was left where $101.49 is.
  it.each([
    // 1,000 USDH, and 898 of them behind the isolated trade: 995 − 893.51, and 1,005 − 902.49. 10% of 1,010 USDH is less than both: $100.495 and
    // $101.505, which a sentence rounds up to the whole dollar.
    ['0.995', '101.49', '101'],
    ['1.005', '102.51', '102'],
  ])('takes the isolated money off in the same dollars as the worth: a coin at %s leaves %s', async (mark, left, loss) => {
    const owner = w.owner.read().address!;
    account(owner, 'ann', '10');
    const main = { asset: 'USDC-PERP', equity: '50', free: '50', usedMargin: '0', withdrawable: '50' };
    const says = (asset: string) =>
      ok({
        ...main,
        dexEquity: { known: true, value: [{ dex: 'flx', asset, equity: '1000', usedMargin: '1000' }] },
        freeOn: [{ dex: 'flx', free: '0' }],
      });
    const key = `perps-account-summary:${owner}`;
    w.answers.set(key, says('USDH'));
    w.tickers = { 'USDH-USDC': { mark, last: mark, changePct: '0' } };
    const [money, { behindEach, ratesEach }, { bareTradesLine, bareTradesOf }] = await Promise.all([
      load('./index'),
      load('../../base/aside'),
      load('../../base/bare-trades'),
    ]);
    const trade = (market: string, size: string, more: object) =>
      ({
        market,
        side: 'long',
        size,
        mark: '100',
        profit: '0',
        margin: '102',
        stop: null,
        guardsRead: 'known',
        dollar: 'USDH',
        ...more,
      }) as never;
    const stop = { orderId: 's', trigger: '95', result: null, open: null };
    const apart = trade('flx:OIL-PERP', '90', { marginMode: 'isolated', margin: '900', profit: '-2', stop });
    const said = (size: string) => {
      const now = money.ownAccount.read();
      const open = [trade('flx:GOLD-PERP', size, { marginMode: 'cross' }), apart];
      const a = 'value' in now ? now.value : null;
      const [backingEquity, rates] = [behindEach(a, open), ratesEach(a, open)];
      return [backingEquity['flx:GOLD-PERP'], bareTradesLine(bareTradesOf(open, { backingEquity, rates, apart: true }))?.cost];
    };
    expect(said('10.1')).toEqual([left, loss]);
    expect(said('20')).toEqual([left, left]);
    // at no known price there is no sum, never one at 1
    w.readings.get(key)!.set(says('UNPRICED'));
    expect(said('10.1')).toEqual([null, null]);
  });

  // 100 USDC and 100 USDH that open trades make are $199.50 at 0.995 and $200.50 at 1.005. Catches: both counted as dollars, $200 at either (#21925).
  it.each(['each list with money of its own', 'one balance for everything'])(
    'adds up what open trades make in dollars: %s',
    async (kind) => {
      const owner = w.owner.read().address!;
      account(owner, 'ann', '10');
      const main = { asset: 'USDC-PERP', equity: '50', free: '50', usedMargin: '0', withdrawable: '50' };
      const list = { dex: 'flx', asset: 'USDH', equity: '1000', usedMargin: '100' };
      const dexEquity = { known: true, value: [list] };
      w.answers.set(
        `perps-account-summary:${owner}`,
        ok(
          kind.startsWith('one')
            ? { ...main, whole: { known: true, value: '1050' }, dexEquity, heldAt: [] }
            : { ...main, dexEquity, freeOn: [{ dex: 'flx', free: '900' }] },
        ),
      );
      const held = (symbol: string, unrealisedPnl: string) => ({
        symbol,
        side: 'long',
        size: '1',
        entryPrice: '100',
        markPrice: '100',
        unrealisedPnl,
      });
      w.answers.set(`p:${owner}:true`, ok([held('BTC-PERP', '100'), held('flx:OIL-PERP', '100')]));
      const usdh = { known: true, value: { name: 'flx', collateralAsset: 'USDH', marginMode: 'cross' } };
      w.listing.set(ok([{ symbol: 'flx:OIL-PERP', kind: 'perpetual', marginAccount: usdh, mark: { known: false } }]));
      const at = (mark: string) => ({ 'USDH-USDC': { mark, last: mark, changePct: '0' } });
      const makes = async (tickers: Record<string, unknown>) => {
        reload();
        w.tickers = tickers;
        const now = (await load('./index')).ownAccount.read();
        return 'value' in now ? now.value.openProfit : now;
      };
      expect([await makes(at('0.995')), await makes(at('1.005')), await makes({})]).toEqual(['199.5', '200.5', null]);
      // an order that waits there names its coin, so that what it can cost is counted in dollars too
      const waits = (symbol: string) => ({
        venueOrderId: symbol,
        venueClientOrderId: null,
        symbol,
        side: 'buy',
        type: 'limit',
        status: 'open',
        amount: '40',
        remaining: '40',
        price: '100',
        trigger: null,
        reduceOnly: false,
        locked: '0',
        lockedAsset: 'USDC',
      });
      w.readings.set(`o:${owner}`, w.store(ok([waits('BTC-PERP'), waits('flx:OIL-PERP')])));
      reload();
      const { orders } = await load('../account');
      const resting = orders.read();
      expect('value' in resting ? resting.value.map((one) => [one.market, one.dollar]) : resting).toEqual([
        ['BTC-PERP', undefined],
        ['flx:OIL-PERP', 'USDH'],
      ]);
      // one that makes nothing makes nothing at any rate
      w.readings.get(`p:${owner}:true`)!.set(ok([held('BTC-PERP', '100'), held('flx:OIL-PERP', '0')]));
      expect(await makes({})).toBe('100');
    },
  );

  // Catches: an exchange that doesn't answer shown as an account with nothing in it.
  it('says that it doesn’t know when the exchange is silent', async () => {
    account('0xann', 'ann', '1');
    for (const key of ['perps-account-summary:0xann', 'b:0xann']) w.answers.set(key, no);
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({ is: 'unknown' });
    expect(money.mayLeave.read()).toMatchObject({ is: 'unknown', why: 'The withdrawable amount is unknown right now.' });
    expect(money.gaps.read()).toMatchObject({ is: 'known' });
  });

  // Catches: $84,070 on Home that becomes $7,628 half a minute after the exchange stopped answering, and grows back when it does again.
  it('keeps the last whole total, with its time, while a place that had answered is silent', async () => {
    account('0xann', 'ann', '1000');
    w.answers.set('wallet', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '200' }], unread: [] }));
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const money = await load('./index');
    const at = Date.now() - 30_000;
    const reading = (start: string) => [...w.readings].find(([key]) => key.startsWith(start))![1];
    const fresh = (of: unknown) => ({ ...(of as object), at });
    const amounts = () => {
      const now = money.holdings.read();
      return 'value' in now ? now.value.map((one) => [one.where, one.amount]) : now;
    };
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '1200' } });
    const [balances, inWallet] = [reading('b:0xann'), reading('next-wallet:')];
    for (const one of [balances, inWallet]) one.set(fresh(one.read()));

    // the network of the wallet is silent, and trading goes on: what lies there is of now, and the total isn't told as if it were
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '1200' } });
    inWallet.set(no);
    reading('perps-account-summary:0xann').set(ok({ asset: 'USDC', equity: '1010', free: '1010', usedMargin: '0', withdrawable: '1010' }));
    expect(money.drawnAccount.read()).toMatchObject({ is: 'old', value: { everything: '1200' } });
    const own = money.ownAccount.read();
    expect(own).toMatchObject({ is: 'known', value: { equity: '1010', inTrading: '1010' } });
    // an earlier sum never stands there as one of now
    expect('value' in own && 'everything' in own.value).toBe(false);
    // what the change of a day is counted from agrees with the rows: else what moved since would be told as a gain of the coins
    expect(money.have.read()).toMatchObject({ is: 'known', value: { everything: '1210', stands: { everything: '1200' } } });
    expect(money.holdings.read().is).toBe('known');
    expect(amounts()).toEqual([
      ['trading', '1010'],
      ['wallet', '200'],
    ]);
    const gaps = money.gaps.read();
    expect('value' in gaps && gaps.value.map((one) => one.words)).toEqual(['Your wallet on Base Sepolia couldn’t be read']);

    // the exchange as well, however long
    balances.set(no);
    vi.useFakeTimers({ now: Date.now() + 3_600_000, toFake: ['Date'] });
    try {
      w.tickers = { ...w.tickers };
      expect(money.drawnAccount.read()).toMatchObject({ is: 'old', value: { everything: '1200' } });
      expect(money.holdings.read().is).toBe('old');
      expect(amounts()).toContainEqual(['trading', '1010']);
    } finally {
      vi.useRealTimers();
    }

    // both answer again
    inWallet.set(ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '200' }], unread: [] }));
    balances.set(ok([{ asset: 'USDC', free: '1010', locked: '0', total: '1010' }]));
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '1210' } });

    // and the next person has nothing of it
    w.answers.set('b:0xben', no);
    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    expect(JSON.stringify([money.drawnAccount.read(), money.holdings.read()])).not.toMatch(/1210|1010|200/);
  });

  // Catches: "What you had at 05:35: $10,000.00" on a page whose wallet never answered, while they had $11,001.52 at that time (#23435).
  it('says of a total that lacked a place from the start that it is a part, also once trading is silent as well', async () => {
    account('0xann', 'ann', '1000');
    w.answers.set('wallet', no);
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const money = await load('./index');
    const reading = (start: string) => [...w.readings].find(([key]) => key.startsWith(start))![1];
    const part = () => {
      const now = money.drawnAccount.read();
      return 'value' in now && [now.is, now.value.everything, now.value.part];
    };
    expect(part()).toEqual(['known', '1000', true]);
    const [balances, inWallet] = [reading('b:0xann'), reading('next-wallet:')];
    // the account's own answer alone grows old, and nothing stands in for a place: as on the beta
    const summary = reading('perps-account-summary:0xann');
    const answered = summary.read();
    summary.set(no);
    expect(part()).toEqual(['old', '1000', true]);
    summary.set(answered);
    balances.set(no);
    expect(part()).toEqual(['old', '1000', true]);

    // both answer: that one is whole, and so is what stands of it later
    balances.set(ok([{ asset: 'USDC', free: '1000', locked: '0', total: '1000' }]));
    inWallet.set(ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '200' }], unread: [] }));
    expect(part()).toEqual(['known', '1200', undefined]);
    balances.set(no);
    expect(part()).toEqual(['old', '1200', undefined]);
  });

  // Catches: a partner that stays away freezing the total for good.
  it('counts without a place beside the trading account once it was silent for ten minutes, and names it', async () => {
    const { createStands } = await load('./stands');
    const say = createStands();
    const at = Date.now();
    const place = (asset: string, amount: string) => [{ asset, amount, sure: true }];
    const lies = (amount: string) => ({
      value: { coins: place('USDC', amount), leaves: '1000', stays: false, apart: [], positions: [], orders: [] },
      at,
    });
    let exchange: string | null = 'Hyperliquid';
    const seen = (spending: unknown, between: unknown = { value: [], at }, trading: unknown = lies('1000')) =>
      ({
        value: {
          address: '0xann',
          exchange,
          yours: exchange !== null,
          trading,
          wallet: [],
          spending,
          between,
          price: () => '1',
          change: () => '0',
          name: () => null,
        },
        at,
      }) as Parameters<typeof say>[1];
    const [bank, silent] = [
      { value: { label: 'Partner', coins: place('USDC', '50'), leaves: null }, at },
      { missing: 'unread', why: 'No.' },
    ];
    expect(say('ann', seen(bank))).toMatchObject({ value: { everything: '1050' } });
    const stands = say('ann', seen(silent));
    expect(stands).toMatchObject({ value: { everything: '1050', stands: { since: at, everything: '1050', without: ['spending'] } } });
    expect('late' in stands).toBe(false);
    // who keeps the money is one name: never a stand-in first, and never gone again while the exchange doesn't say it (the beta, 25 Dec 2026)
    const keeper = (one: ReturnType<typeof say>) => 'value' in one && one.value.places.find((p) => p.where === 'trading')!.keptBy;
    const yours = (one: ReturnType<typeof say>) => 'value' in one && one.value.places.find((p) => p.where === 'trading')!.yours;
    exchange = null;
    expect(keeper(say('ann', seen(silent)))).toBe('Hyperliquid');
    expect(yours(say('ann', seen(silent)))).toBe(true);
    expect(keeper(createStands()('ann', seen(silent)))).toBe('');
    exchange = 'Hyperliquid';

    // 500 on its way: while nobody says whether it arrived it isn't in the rows, and the total doesn't fall by it. Nor does it stand there twice
    // when it did arrive and trading goes silent as well
    const other = createStands();
    const way = { value: [{ id: 'd', to: 'trading', asset: 'USDC', amount: '500' }], at };
    expect(other('ann', seen(bank, way))).toMatchObject({ value: { everything: '1550' } });
    for (const [trading, rows] of [
      [lies('1000'), '1050'],
      [lies('1500'), '1550'],
      [silent, '1550'],
    ])
      expect(other('ann', seen(bank, silent, trading))).toMatchObject({
        value: {
          everything: rows,
          gaps: expect.arrayContaining([expect.objectContaining({ id: 'between' })]),
          stands: { everything: '1550' },
        },
      });
    const arrived = other('ann', seen(bank, undefined, lies('1500')));
    expect(arrived).toMatchObject({ value: { everything: '1550' } });
    expect('value' in arrived && arrived.value.stands).toBeUndefined();
    vi.useFakeTimers({ now: at + 10 * 60_000, toFake: ['Date'] });
    try {
      const now = say('ann', seen(silent));
      expect(now).toMatchObject({ value: { everything: '1000', gaps: [{ id: 'spending' }] } });
      expect('value' in now && now.value.stands).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a split of last week with a list missing, which would tell a deposit as a gain, and one person's week on the next one's screen.
  it('tells what changed only while every list answers, and only to the person it belongs to', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { change, changeUntil, worth } = await load('./then');
    expect(change('1W', 'everything').read()).toMatchObject({
      is: 'known',
      value: { from: '0', to: '1020.5', deposits: '1000', withdrawals: '0', trading: '20.5', coins: '0', funding: '0', fees: '0' },
    });
    expect(worth('1W', 'everything').read()).toMatchObject({ value: [{ v: 0 }, { v: 1000 }, { v: 1020.5 }] });
    expect(changeUntil('1W', Date.now() - 2 * 86_400_000, 'everything')).toMatchObject({ to: '1000', deposits: '1000', trading: '0' });

    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    expect(change('1W', 'everything').read().is).toBe('loading');
    expect(changeUntil('1W', Date.now(), 'everything')).toBeNull();
  });
  // Catches: Home waiting on a month of detail just to place the first deposit, before anyone asks for a chart.
  it('dates the first move from the full record alone and still reads the finer record for a three-month chart', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { began, worth } = await load('./then');
    const stop = began.watch(() => undefined);
    const first = began.read();
    stop();
    if (first.is !== 'known' || first.value === null) throw new Error('missing first deposit');
    expect(Math.round((Date.now() - first.value) / 86_400_000)).toBe(5);
    const ranges = () => [...w.readings.keys()].filter((key) => key.startsWith('perps-account-history:'));
    expect(ranges()).toEqual(['perps-account-history:0xann:all']);
    worth('3M', 'everything').read();
    expect(ranges()).toContain('perps-account-history:0xann:month');
  });
  // Catches: Month disappearing for an eight-day account when the full record starts only six days ago.
  it.each([
    [6, 9, 8, true],
    [6, 7, 7, true],
    [6, 5, 6, true],
    [8, 9, 8, false],
    [9, 6, 8, false],
  ])('dates an eight-day deposit with records starting %i and %i days ago', async (all, month, start, needsMonth) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const now = Date.now();
    const ago = (days: number) => now - days * 86_400_000;
    const at = (days: number) => new Date(ago(days)).toISOString();
    const record = (days: number) =>
      ok({
        pnl: {
          known: true,
          value: [
            { at: at(days), value: '0' },
            { at: at(0), value: '20.5' },
          ],
        },
        accountValue: {
          known: true,
          value: [
            { at: at(days), value: days < 8 ? '1000' : '0' },
            { at: at(0), value: '1020.5' },
          ],
        },
      });
    w.answers.set('perps-account-history:0xann:all', record(all));
    w.answers.set('perps-account-history:0xann:month', record(month));
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: at(8) }]));
    const { began } = await load('./then');
    expect(began.read()).toMatchObject({ is: 'known', value: ago(start) });
    expect(w.readings.has('perps-account-history:0xann:month')).toBe(needsMonth);
  });
  // Catches: "since you began" over a line that only starts where the exchange's record does, long after their first deposit.
  it.each([
    ['nothing was there before it', [5, 6], false],
    ['something was there before it', [5, 200], true],
  ])('says of a line that starts late whether %s', async (_what, days, before) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const came = days.map((ago, i) => ({
      arrivalId: `1:${ago}`,
      kind: 'deposit',
      asset: 'USDC',
      amount: i === 0 ? '999.6' : '0.4',
      arrivedAt: new Date(Date.now() - ago * 86_400_000).toISOString(),
    }));
    w.answers.set('next-arrivals:0xann', ok(came));
    const { began, worth } = await load('./then');
    const [line, first] = [worth('1Y', 'everything').read(), began.read()];
    if (!('value' in line) || !('value' in first)) throw new Error('nothing is known');
    expect(line.value[0]?.gap ?? false).toBe(before);
    expect(Math.round((Date.now() - first.value!) / 86_400_000)).toBe(before ? 7 : 6);
  });
  // Catches: months of trades worked out again at every answer that says nothing new, which kept an open page busy with nothing.
  it('works out a trade once, and again only when the exchange says something else about it', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const looked = { trades: 0, deposits: 0 };
    const count = <T extends object>(what: keyof typeof looked, amount: string, row: T) =>
      Object.defineProperty(row, 'amount', { enumerable: true, get: () => ((looked[what] += 1), amount) });
    const day = new Date(Date.now() - 86_400_000).toISOString();
    const rest = { venueClientOrderId: null, symbol: 'ETH-USDC', side: 'buy', price: '2000', role: 'taker', realisedPnl: null };
    const trade = (fillId: string, amount: string) =>
      count('trades', amount, { ...rest, fillId, venueFee: '1', builderFee: '0', feeAsset: 'USDC', filledAt: day });
    const deposit = (arrivalId: string, amount: string) =>
      count('deposits', amount, { arrivalId, kind: 'deposit', asset: 'USDC', arrivedAt: new Date().toISOString() });
    const [first, second, came] = [trade('x', '0.1'), trade('y', '0.2'), deposit('1:0x1', '1000')];
    w.answers.set('next-fills-all:0xann', ok([first, second]));
    w.answers.set('next-arrivals:0xann', ok([came]));
    const { listed } = await load('./lists');
    const reading = (key: string) => w.readings.get(`${key}:0xann`)!;
    const moved = () => {
      const now = listed.read();
      return 'value' in now ? now.value.moved : [];
    };
    const [before, once] = [moved(), { ...looked }];
    expect(before).toHaveLength(3);

    // the same deposits, read again a moment later
    reading('next-arrivals').set({ ...(reading('next-arrivals').read() as object), at: 2_000 });
    expect(moved()).toBe(before);
    expect(looked).toEqual(once);

    // one more of them, and the trades are still the same two
    reading('next-arrivals').set(ok([came, deposit('1:0x2', '7')]));
    expect(moved().map((one) => one.amount)).toContain('7');
    expect(looked.trades).toBe(once.trades);

    // the exchange corrects one trade
    reading('next-fills-all').set(ok([trade('x', '0.3'), second]));
    expect(moved().map((one) => one.more)).toEqual(expect.arrayContaining(['0.3 at 2000', '0.2 at 2000']));
    expect(moved()).toHaveLength(4);
  });
  // Catches: "Reading what changed…" as the last thing on a returning Home, because the candles it needs were asked for only after the slowest list (#20025).
  it.each([
    ['on their first day', [0.2, 0.1, 0], ['HYPE-USDC 15m', 'ETH-PERP 15m', 'SOL-PERP 15m']],
    ['with a record as old as the day, whose ends tell it', [1.01, 0.5, 0], []],
  ])('asks for the candles of the day beside the lists, %s', async (_who, moments, asked) => {
    account('0xann', 'ann', '500');
    history('0xann');
    w.tickers = { 'HYPE-USDC': { mark: '50', change24h: '0.1' }, 'ETH-PERP': { mark: '2000', change24h: '0' } };
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const record = ok({
      pnl: { known: true, value: moments.map((days) => ({ at: at(days), value: '0' })) },
      accountValue: { known: false },
    });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '500'), lies('HYPE', '10'), lies('SOL', '0')]));
    w.answers.set('p:0xann:true', ok([{ symbol: 'ETH-PERP', side: 'long', size: '0.1', markPrice: '2000', unrealisedPnl: '0' }]));
    const fill = {
      side: 'buy',
      price: '1',
      amount: '1',
      role: 'taker',
      venueFee: '0',
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: null,
    };
    w.answers.set('f:0xann:origins', ok([{ ...fill, fillId: 'a', symbol: 'SOL-PERP', filledAt: at(0.1) }]));
    // what moved in the wallet is still being read
    w.answers.delete('passage');
    const { change } = await load('./then');
    expect(change('1D', 'everything').read()).toEqual({ is: 'loading' });
    const past = [...w.readings.keys()].flatMap((key) => (key.startsWith('next-past:') ? [key.slice('next-past:'.length)] : []));
    expect(past.sort()).toEqual([...asked].sort());
  });
  // Catches: a coin's own day that is another figure than its line under the sum of the day, where nothing of it was sold.
  it('gives a coin that was only bought the same day, to the cent, as the sum does', async () => {
    account('0xann', 'ann', '8828.74');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.1, 1.01, 0.5, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) }]));
    const rest = { venueClientOrderId: null, symbol: 'BTC-USDC', role: 'taker', builderFee: '0', feeAsset: 'USDC', realisedPnl: null };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '90000', amount: '0.013', venueFee: '1.26', filledAt: at(0.8) };
    w.answers.set('next-fills-all:0xann', ok([bought]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '8828.74'), lies('BTC', '0.013')]));
    w.tickers = { 'BTC-USDC': { mark: '90555.55', last: '90555.55', changePct: '0.01' } };
    const then = await load('./then');
    const [day, own] = [then.change('1D', 'everything').read(), then.holdings.read()];
    expect('value' in day && day.value.by).toMatchObject([{ asset: 'BTC', made: '5.96', exact: '5.96215' }]);
    expect('value' in own && own.value.map((one) => [one.asset, one.day, one.sold])).toEqual([
      ['USDC', '0', undefined],
      ['BTC', '5.96', undefined],
    ]);
  });
  // Catches: a coin's own page a cent beside its line at Home. Of 0.4 cents that futures made, the coin's line takes the cent that the sum of the day needs.
  it.each([
    ['144', '-49.98', '-49.986344'],
    ['150', '-0.94', '-0.9407'],
    ['156.4', '51.38', '51.3746536'],
  ])('gives a coin bought today one gain in every room, at a price of %s', async (mark, cents, gain) => {
    const dollars = '8772.9222';
    account('0xann', 'ann', dollars);
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.1, 1.01, 0.5, 0].map((days) => ({ at: at(days), value: days === 0 ? '0.004' : '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) }]));
    const rest = { venueClientOrderId: null, symbol: 'SOL-USDC', role: 'taker', builderFee: '0', feeAsset: 'SOL', realisedPnl: null };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '150.01', amount: '8.18', venueFee: '0.005726', filledAt: at(0.01) };
    w.answers.set('next-fills-all:0xann', ok([bought]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', dollars), lies('SOL', '8.174274')]));
    w.tickers = { 'SOL-USDC': { mark, last: mark, changePct: '0.01' } };
    const then = await load('./then');
    const [day, own] = [then.change('1D', 'everything').read(), then.holdings.read()];
    const sol = ('value' in own && own.value.find((one) => one.asset === 'SOL')) || expect.fail('no SOL');
    expect(sol).toMatchObject({ day: cents, dayExact: gain, bought: { cost: '1227.0818', gain } });
    expect(boughtGain(sol)).toBe(cents);
    // the coin is the only line that isn't $0.00, so it is the sum
    expect(Number('value' in day && madeBy(day.value))).toBe(Number(cents));
  });
  // Catches: "−2.04% in 24h" beside 48 cents of a coin that fell 1.21%: a cent that was rounded, divided by those few cents (#19893).
  it.each([
    ['-0.0121', '-0.01', '-1.21%'],
    ['-0.0065', '0', '-0.65%'],
  ])('gives a holding of 48 cents the move of its coin, %s, though its day in cents is %s', async (changePct, cents, share) => {
    account('0xann', 'ann', '9999.5');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const record = ok({
      pnl: { known: true, value: [5.1, 1.01, 0.5, 0].map((days) => ({ at: at(days), value: '0' })) },
      accountValue: { known: false },
    });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) }]));
    const rest = { venueClientOrderId: null, symbol: 'HYPE-USDC', role: 'taker', builderFee: '0', feeAsset: 'USDC', realisedPnl: null };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '71.6743', amount: '0.006976', venueFee: '0', filledAt: at(3) };
    w.answers.set('next-fills-all:0xann', ok([bought]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '9999.5'), lies('HYPE', '0.006976')]));
    w.tickers = { 'HYPE-USDC': { mark: '68.9', last: '68.9', changePct } };
    const own = (await load('./then')).holdings.read();
    const hype = ('value' in own && own.value.find((one) => one.asset === 'HYPE')) || expect.fail('no HYPE');
    expect(Number(hype.day)).toBe(Number(cents));
    expect(percent(gainOf(hype.value, dayGainOf(hype))!).replace('−', '-')).toBe(share);
  });
  /** A new account that lost $59.23 with its first trade, and how far back each list of the exchange reaches, in seconds. */
  function firstLoss() {
    account('0xann', 'ann', '9940.77');
    history('0xann');
    const now = Date.now();
    const at = (seconds: number) => new Date(now - seconds * 1_000).toISOString();
    const line = (...of: [number, string][]) => ({ known: true, value: of.map(([seconds, value]) => ({ at: at(seconds), value })) });
    const recordOf = (pnl: [number, string][], worth: [number, string][]) => {
      for (const range of ['day', 'week', 'month', 'all'])
        w.answers.set(`perps-account-history:0xann:${range}`, ok({ pnl: line(...pnl), accountValue: line(...worth) }));
    };
    const arrives = (seconds: number) =>
      w.answers.set(
        'next-arrivals:0xann',
        ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(seconds) }]),
      );
    const fill = (fillId: string, side: string, price: string, realisedPnl: string | null, venueFee: string, seconds: number) => ({
      fillId,
      side,
      price,
      realisedPnl,
      venueFee,
      venueClientOrderId: null,
      symbol: 'ETH-PERP',
      amount: '1',
      role: 'taker',
      builderFee: '0',
      feeAsset: 'USDC',
      filledAt: at(seconds),
    });
    const trades = (seconds: number) =>
      w.answers.set(
        'next-fills-all:0xann',
        ok([fill('b', 'buy', '3056', '-56', '1.63', seconds - 1), fill('a', 'sell', '3000', null, '1.6', seconds)]),
      );
    const look = async () => {
      reload();
      w.readings.clear();
      const then = await load('./then');
      return {
        days: (['everything', 'place'] as const).map((of) => then.change('1D', of).read()),
        week: then.change('1W', 'everything').read(),
        fees: then.fees('1D').read(),
      };
    };
    /** The record begins so long ago, after the trade. */
    const lateRecord = (seconds: number) =>
      recordOf(
        [
          [seconds, '-59.23'],
          [0, '-59.23'],
        ],
        [
          [seconds, '9940.77'],
          [0, '9940.77'],
        ],
      );
    return { now, arrives, trades, fill, recordOf, lateRecord, look };
  }
  // Catches: "$0.00 in 24h" beside $9,940.77 in the minute after a new account's first trade had lost $59.23 (#19828). Every sum of it is right by itself, from
  // now until now, so no type and no other test can tell.
  it.each([
    ['the exchange’s record is younger than half a minute', 25, 20, 10],
    ['its record begins after the trade', 95, 90, 70],
  ])('says that a new account’s first trade isn’t in the day yet while %s', async (_, came, traded, recorded) => {
    const { arrives, trades, recordOf, lateRecord, look } = firstLoss();
    arrives(came);
    trades(traded);
    lateRecord(recorded);
    const early = await look();
    for (const one of [...early.days, early.week])
      expect(one).toMatchObject({ value: { from: '9940.77', to: '9940.77', trading: '0', fees: '0', misses: true } });

    // a minute later the record reaches back to before the trade
    arrives(130);
    trades(100);
    recordOf(
      [
        [120, '0'],
        [0, '-59.23'],
      ],
      [
        [120, '10000'],
        [0, '9940.77'],
      ],
    );
    const later = await look();
    for (const one of [...later.days, later.week]) {
      expect(one).toMatchObject({ is: 'known', value: { from: '10000', to: '9940.77', trading: '-56', fees: '-3.23' } });
      expect(one).not.toHaveProperty('value.misses');
    }
    expect(later.fees).toMatchObject({ value: '-3.23' });
  });
  // Catches: "Checking…" beside the total for almost a day, where the record of a new account begins only after its first trade (#19837).
  it('says from when it is counted once the record can no longer catch up with a new account’s first trade', async () => {
    const { now, arrives, trades, fill, recordOf, lateRecord, look } = firstLoss();
    arrives(160);
    trades(150);
    lateRecord(90);
    const late = await look();
    for (const one of [...late.days, late.week])
      expect(one).toMatchObject({ value: { to: '9940.77', trading: '0', misses: { from: now - 90_000, trade: now - 150_000 } } });
    expect(late.fees).toMatchObject({ is: 'unknown', why: expect.stringMatching(/^Your first trade at .* isn’t in this sum\.$/) });

    // of the record only this very moment is there: nobody knows from when it is counted
    lateRecord(5);
    for (const one of (await look()).days) expect(one).toMatchObject({ value: { misses: { from: null, trade: now - 150_000 } } });

    // two trades came before it, or one that went on after it: no sentence may speak of the first alone, or as if all of it were missing
    lateRecord(90);
    w.answers.set(
      'next-fills-all:0xann',
      ok([
        fill('d', 'buy', '3056', '-28', '1', 129),
        fill('c', 'sell', '3028', null, '1', 130),
        fill('b', 'buy', '3028', '-28', '1', 149),
        fill('a', 'sell', '3000', null, '1', 150),
      ]),
    );
    for (const one of (await look()).days) expect(one).toMatchObject({ value: { misses: { from: now - 90_000, trade: null } } });
    w.answers.set('next-fills-all:0xann', ok([fill('b', 'buy', '3056', '-56', '1.63', 60), fill('a', 'sell', '3000', null, '1.6', 150)]));
    for (const one of (await look()).days) expect(one).toMatchObject({ value: { misses: { from: now - 90_000, trade: null } } });

    // the record came to hold it after all
    trades(150);
    recordOf(
      [
        [155, '0'],
        [0, '-59.23'],
      ],
      [
        [155, '10000'],
        [0, '9940.77'],
      ],
    );
    const whole = await look();
    for (const one of [...whole.days, whole.week]) {
      expect(one).toMatchObject({ is: 'known', value: { from: '10000', trading: '-56', fees: '-3.23' } });
      expect(one).not.toHaveProperty('value.misses');
    }
  });
  // Catches: "Checking…" that ends only with the next price, on a page where none comes.
  it('stops checking by itself when the two minutes are over', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    const { arrives, trades, lateRecord } = firstLoss();
    arrives(125);
    trades(119);
    lateRecord(70);
    const day = (await load('./then')).change('1D', 'everything');
    expect(day.read()).toMatchObject({ value: { misses: true } });
    const heard = vi.fn();
    onTestFinished(day.watch(heard));
    vi.advanceTimersByTime(900);
    expect(heard).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3_100);
    expect(heard).toHaveBeenCalled();
    expect(day.read()).toMatchObject({ value: { misses: { trade: expect.any(Number) } } });
  });
  // Catches: "Checking…" for good beside a new account that has done nothing, or whose trades ended at exactly nothing.
  it.each([
    ['never traded', []],
    ['made exactly nothing', [100, 90]],
  ])('knows that nothing changed for somebody who %s', async (_, seconds) => {
    account('0xann', 'ann', '10000');
    history('0xann');
    const now = Date.now();
    const at = (ago: number) => new Date(now - ago * 1_000).toISOString();
    const first = seconds.length ? 120 : 10;
    const line = (value: string) => ({ known: true, value: [first, 0].map((ago) => ({ at: at(ago), value })) });
    for (const range of ['day', 'week', 'month', 'all'])
      w.answers.set(`perps-account-history:0xann:${range}`, ok({ pnl: line('0'), accountValue: line('10000') }));
    w.answers.set(
      'next-arrivals:0xann',
      ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(first + 5) }]),
    );
    const flat = {
      venueClientOrderId: null,
      symbol: 'ETH-PERP',
      role: 'maker',
      price: '3000',
      amount: '1',
      venueFee: '0',
      builderFee: '0',
    };
    const fills = seconds.map((ago, i) => ({
      ...flat,
      fillId: `${i}`,
      side: i ? 'buy' : 'sell',
      feeAsset: 'USDC',
      realisedPnl: i ? '0' : null,
      filledAt: at(ago),
    }));
    w.answers.set('next-fills-all:0xann', ok(fills.reverse()));
    const then = await load('./then');
    for (const of of ['everything', 'place'] as const) {
      const day = then.change('1D', of).read();
      expect(day).toMatchObject({ is: 'known', value: { from: '10000', to: '10000', trading: '0', fees: '0' } });
      expect(day).not.toHaveProperty('value.misses');
    }
  });
  // Catches: "Solana −$0.61" for what is left of a coin bought and partly sold that day while its price is missing, as if it were worth nothing: the
  // future has a price, so the past was counted with it (#18673). Under a dollar it passed for a fee that no list shows.
  it('doesn’t know what a time brought in which a coin was bought that has no price now', async () => {
    account('0xann', 'ann', '9999.37808896');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [34, 31.01, 7.01, 1.01, 0.3, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const one of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${one}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(35) }]));
    const rest = { venueClientOrderId: null, symbol: 'SOL-USDC', role: 'taker', venueFee: '0', builderFee: '0', feeAsset: 'USDC' };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '63.4', amount: '0.24', realisedPnl: null, filledAt: at(0.8) };
    const sold = { ...rest, fillId: 'b', side: 'sell', price: '63.36', amount: '0.230336', realisedPnl: null, filledAt: at(0.4) };
    w.answers.set('next-fills-all:0xann', ok([sold, bought]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '9999.37808896'), lies('SOL', '0.009664')]));
    const candles = (minutes: number) => {
      const last = Math.floor(Date.now() / (minutes * 60_000)) * minutes * 60_000;
      return Array.from({ length: 372 }, (_, i) => ({
        openAt: new Date(last - (371 - i) * minutes * 60_000).toISOString(),
        openPrice: '63.4',
        closePrice: '63.4',
        highPrice: '63.4',
        lowPrice: '63.4',
      }));
    };
    for (const [step, minutes] of [
      ['15m', 15],
      ['30m', 30],
      ['2h', 120],
      ['1d', 1440],
    ] as const)
      for (const market of ['SOL-USDC', 'SOL-PERP'])
        w.answers.set(`next-past:${market} ${step}`, { ...ok(candles(minutes)), at: Date.now() });
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const quote = { mark: '63.4', last: '63.4', changePct: '0' };
    const ranges = ['1D', '1W', '1M'] as const;

    w.tickers = { 'SOL-PERP': quote };
    const blind = await load('./then');
    const why = 'The price of SOL is unknown right now.';
    expect(ranges.map((range) => blind.change(range, 'everything').read())).toEqual(ranges.map(() => ({ is: 'unknown', why })));
    // a month that begins where the price went missing would be kept so for good
    expect(blind.pastFor('ALL recorded').read()).toMatchObject({ is: 'known', value: { stopped: why, partial: true } });

    // with its price the same coin did what the sale lost
    reload();
    w.readings.clear();
    w.tickers = { 'SOL-USDC': quote, 'SOL-PERP': quote };
    const { change } = await load('./then');
    for (const range of ranges)
      expect(change(range, 'everything').read()).toMatchObject({ value: { by: [{ asset: 'SOL', exact: '-0.00921344' }] } });
  });
  // Catches: "Since you left $0.00" right over the stop that filled seconds after they left and cost $35.66 (#22003).
  it.each([
    ['at the prices they saw', { 'SOL-PERP': '150.2' }, 12, { trading: '-37', fees: '-0.66' }, null],
    ['from the last moment before they left, where those are missing', {}, 12, { trading: '-35', fees: '-0.66' }, null],
    ['or says from when it counts, where no moment before is known', {}, null, { trading: '0', fees: '0' }, 40],
  ])('counts a stop that filled seconds after they left, %s', async (_, prices, minutes, parts, since) => {
    account('0xann', 'ann', '963.665');
    history('0xann');
    const now = Date.now();
    const left = now - 9 * 3_600_000;
    const iso = (at: number) => new Date(at).toISOString();
    const pnl = [
      [now - 1.01 * 86_400_000, '0'],
      ...(minutes === null ? [] : [[left - minutes * 60_000, '-0.675']]),
      [left + 40_000, '-36.335'],
      [now, '-36.335'],
    ].map(([at, value]) => ({ at: iso(at as number), value: value as string }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    const fill = (fillId: string, side: string, price: string, realisedPnl: string, venueFee: string, at: number) => ({
      fillId,
      venueClientOrderId: null,
      symbol: 'SOL-PERP',
      side,
      price,
      amount: '10',
      role: 'taker',
      venueFee,
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl,
      filledAt: iso(at),
    });
    const fills = [fill('b', 'sell', '146.5', '-35', '0.66', left + 10_000), fill('a', 'buy', '150', '0', '0.675', left - 1_800_000)];
    w.answers.set('next-fills-all:0xann', { ...ok(fills), at: now });
    const last = Math.floor(now / 900_000) * 900_000;
    const candles = Array.from({ length: 372 }, (_, i) => last - (371 - i) * 900_000).map((at) => {
      const [openPrice, closePrice] = [at, at + 900_000].map((one) => (one > left ? '146.5' : '150'));
      return { openAt: iso(at), openPrice, closePrice, highPrice: '150', lowPrice: '146.5' };
    });
    w.answers.set('next-past:SOL-PERP 15m', { ...ok('SOL-PERP' in prices ? candles : []), at: now });
    w.tickers = { 'SOL-PERP': { mark: '146.5', last: '146.5', changePct: '0' } };

    const { lastVisit } = await load('../markets/visit');
    lastVisit.set({ is: 'known', value: { user: 'ann', seen: { at: left, prices } }, at: now });
    const then = await load('./then');
    const change = then.changeSince(left).read();
    expect(change).toMatchObject({ is: 'known', value: parts });
    expect('value' in change && change.value.misses).toEqual(since === null ? undefined : { from: left + since * 1_000, trade: null });
  });
  // Catches: "In the last 24 hours" standing empty until the price history of every coin was read, and a coin's own day that is another figure than
  // its line under that sum.
  it('knows the last 24 hours without any price history, and each coin says the same as the sum', async () => {
    account('0xann', 'ann', '8836.9342');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.1, 1.01, 0.5, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) };
    w.answers.set('next-arrivals:0xann', ok([came]));
    const fill = (fillId: string, side: string, amount: string, price: string, venueFee: string, days: number) => ({
      fillId,
      venueClientOrderId: null,
      symbol: 'BTC-USDC',
      side,
      price,
      amount,
      role: 'taker',
      venueFee,
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: null,
      filledAt: at(days),
    });
    w.answers.set(
      'next-fills-all:0xann',
      ok([fill('b', 'sell', '0.007', '91234.5', '0.4473', 0.4), fill('a', 'buy', '0.02', '90000', '1.26', 0.8)]),
    );
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '8836.9342'), lies('BTC', '0.013')]));
    w.tickers = { 'BTC-USDC': { mark: '90555.55', last: '90555.55', changePct: '0.01' } };

    const then = await load('./then');
    expect(then.worth('1D', 'everything').read().is).toBe('loading');
    expect(then.began.read()).toMatchObject({ is: 'known', value: Date.parse(came.arrivedAt) });
    // Catches: "what did I pay in fees this month?" waiting a minute for prices that no fee needs.
    expect(then.change('1M', 'everything').read().is).toBe('loading');
    for (const range of ['1D', '1W', '1M']) expect(then.fees(range).read()).toMatchObject({ is: 'known', value: '-1.7073' });
    expect(then.change('1D', 'everything').read()).toMatchObject({
      is: 'known',
      value: {
        from: '10000',
        to: '10014.15635',
        coins: '15.86365',
        fees: '-1.7073',
        by: [{ asset: 'BTC', where: 'trading', made: '14.16', exact: '14.15635', had: '1800' }],
      },
    });
    // the trading account with its coins says the same, where its dollars alone fell by what the coin cost (#17483)
    expect(then.change('1D', 'place').read()).toMatchObject({
      value: { from: '10000', to: '10014.15635', deposits: '0', withdrawals: '0', trading: '0', coins: '15.86365', fees: '-1.7073' },
    });
    // Catches: "+$0.08" beside 48 cents of a coin, made by what had been sold of it: 0.013 of the 0.02 are left, and their part of 1,801.26 was 1,170.819.
    const own = then.holdings.read();
    expect('value' in own && own.value.map(({ asset, day, sold }) => [asset, day, sold])).toEqual([
      ['USDC', '0', undefined],
      ['BTC', '6.40315', true],
    ]);

    // Catches: "+$4 in 24h" where it was +$303, for the minute in which the past of a copied account is still being read.
    const { isHere, pastComes, standsAnew } = await load('./settled');
    const { ALL_HERE, NONE_YET } = await load('../copy/words');
    const day = () => then.change('1D', 'everything').read().is;
    const coins = () => {
      const now = then.holdings.read();
      return 'value' in now ? now.value.map((one) => one.day) : null;
    };
    pastComes(NONE_YET);
    expect([day(), then.changeSince(Date.now() - 86_400_000).read().is, coins()]).toEqual(['loading', 'loading', [null, null]]);
    pastComes(ALL_HERE);
    standsAnew();
    // it is there, and these lists were still read before that
    expect(day()).toBe('loading');
    for (const [key, one] of w.readings) {
      const now = one.read() as { data?: unknown };
      // the exchange's clock, seconds behind this one
      if (/0xann/.test(key) && now.data) one.set({ ...now, at: Date.now() - 5_000 });
    }
    expect([day(), coins()]).toEqual(['known', ['0', '6.40315']]);

    // Catches: a day that waits for funding of months ago, a month told without it, or either thrown away when it comes.
    const month = () => isHere((one) => one.read(), then.beganBy('1M'));
    expect(month()).toBe(true);
    pastComes(Date.now() - 8 * 86_400_000);
    expect([day(), coins(), month()]).toEqual(['known', ['0', '6.40315'], false]);
    expect(then.change('1M', 'everything').read().is).toBe('loading');
    pastComes(ALL_HERE);
    // it is with our service, and this page has the funding of before
    expect([day(), month()]).toEqual(['known', false]);
    const paid = w.readings.get('next-funding-all:0xann')!;
    const was = paid.read() as { data?: unknown };
    paid.set({ ...was, at: Date.now() + 1 } as never);
    expect([day(), month()]).toEqual(['known', true]);

    // Catches: the week that has just become whole going back to dots while the funding of the month before it is read.
    const week = () => isHere((one) => one.read(), then.beganBy('1W'));
    const readAgain = (after: number) => paid.set({ ...was, at: Date.now() + after } as never);
    pastComes(Date.now() - 2 * 86_400_000);
    // after everything was here less of it can't be: that is another copy, and nothing of it is known before its lists are read
    expect([day(), week()]).toEqual(['known', false]);
    pastComes(Date.now() - 9 * 86_400_000);
    expect([day(), week()]).toEqual(['known', false]);
    readAgain(2);
    expect([week(), month()]).toEqual([true, false]);
    pastComes(Date.now() - 40 * 86_400_000);
    expect([week(), month()]).toEqual([true, false]);
    readAgain(3);
    expect([week(), month()]).toEqual([true, true]);

    // somebody else, or another wallet, waits for nobody's past
    pastComes(NONE_YET);
    expect(day()).toBe('loading');
    w.owner.set({ address: '0xben', unknown: false });
    const { settled } = await load('./settled');
    expect(settled.read()).toBe(true);
  });
  // Catches: "Opening balance" $258,779, $258,905 and $258,848 within a minute, with nothing moved (the beta, 25 Dec 2026). The exchange's records are
  // read up to a minute apart, and what the open trade made in between was taken off, or added to, every day of last month.
  it('says one and the same of a day that is over, whenever each record and the balance were read', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      const at = (text: string) => new Date(`2026-${text}:00.000Z`).toISOString();
      const line = (...of: [string, string][]) => of.map(([when, value]) => ({ at: at(when), value }));
      const known = (value: unknown) => ({ known: true, value });
      /** Every record ends with the moment it was read, and with what the trade had made by then. */
      const read = (all: [string, string], month: [string, string], now: string, balanceAt: number) => {
        const worth = (made: string) => String(1000 + Number(made));
        const answers: Record<string, unknown> = {
          'perps-account-history:0xann:all': {
            pnl: known(line(['11-14T00:00', '0'], ['11-30T10:00', '50'], ['12-20T00:00', '80'], all)),
            accountValue: known(line(['11-14T00:00', '1000'], [all[0], worth(all[1])])),
          },
          // it counts from the day on which it begins, when 40 had been made
          'perps-account-history:0xann:month': {
            pnl: known(
              line(
                ['11-24T12:00', '0'],
                ['11-30T10:00', '10'],
                ['11-30T22:00', '12'],
                ['12-20T00:00', '40'],
                [month[0], String(Number(month[1]) - 40)],
              ),
            ),
            accountValue: known(line(['11-24T12:00', '1040'], [month[0], worth(month[1])])),
          },
          // the last day shares no moment with any other record
          'perps-account-history:0xann:day': {
            pnl: known(line(['12-23T11:55', '0'], ['12-24T06:00', '7'], [month[0], String(Number(month[1]) - 90)])),
            accountValue: known(line(['12-23T11:55', '1090'], [month[0], worth(month[1])])),
          },
          'perps-account-summary:0xann': { asset: 'USDC', equity: worth(now), free: '0', usedMargin: '0', withdrawable: '0' },
        };
        for (const [key, value] of Object.entries(answers)) {
          const answer = { data: { value }, failure: null, at: balanceAt };
          w.answers.set(key, answer);
          w.readings.get(key)?.set(answer);
        }
      };
      account('0xann', 'ann', '1118');
      history('0xann');
      w.answers.set(
        'next-arrivals:0xann',
        ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: at('11-13T00:00') }]),
      );
      const held = {
        symbol: 'SOL-PERP',
        side: 'long',
        size: '80',
        entryPrice: '97',
        markPrice: '100',
        unrealisedPnl: '118',
        margin: '400',
      };
      w.answers.set('p:0xann:true', ok([{ ...held, liquidationPrice: { known: false } }]));
      read(['12-24T11:59', '100'], ['12-24T12:00', '115'], '118', 1_000);

      const [then, { moneyWith }] = [await load('./then'), await openStatements()];
      const seen = () => {
        const [papers, day] = [moneyWith().statements.read(), then.change('1D', 'place').read()];
        return [
          'value' in papers ? papers.value.map((one) => [one.id, one.start]) : papers,
          'value' in day ? [day.value.from, day.value.trading] : day,
        ];
      };
      // Catches: "Opening balance" the very sum of now, going up and down with every price, while the past of a copied account is still being read
      const { pastComes } = await load('./settled');
      const { ALL_HERE, NONE_YET } = await load('../copy/words');
      pastComes(NONE_YET);
      expect(moneyWith().statements.read()).toEqual({ is: 'loading' });
      pastComes(ALL_HERE);
      // 1,000 came in and 52 had been made by the last record of November; a day ago it was 90
      const began = [
        ['2026-12', '1052'],
        ['2026-11', '1000'],
      ];
      expect(seen()).toEqual([began, ['1090', '28']]);
      // half a minute later, each read at another moment and the trade elsewhere again
      read(['12-24T12:00', '131'], ['12-24T11:59', '96'], '104', 1_500);
      expect(seen()).toEqual([began, ['1090', '14']]);
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: a month that is over told with other cents to the next device or in March, one that is kept after a single look or while a place is silent,
  // and a list that can't be read passed off as the figures that were kept.
  it('keeps a month that is over once it was told the same way twice, and then tells what is kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      const known = (...of: [string, string][]) => ({
        known: true,
        value: of.map(([day, value]) => ({ at: `2026-${day}:00.000Z`, value })),
      });
      account('0xann', 'ann', '1118.004');
      history('0xann');
      const record = ok({
        pnl: known(['11-14T00:00', '0'], ['12-01T00:00', '52.006'], ['12-24T12:00', '118.004']),
        accountValue: known(['11-14T00:00', '1000'], ['12-24T12:00', '1118.004']),
      });
      for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
      const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: '2026-11-13T00:00:00.000Z' };
      w.answers.set('next-arrivals:0xann', ok([came]));
      w.answers.set('wallet', ok({ rows: [], unread: [] }));
      w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
      const asked: { opening: unknown; months: { id: string; start: string; end: string; made: string }[] }[] = [];
      w.api.set({ call: (_record: unknown, input: (typeof asked)[number]) => Promise.resolve({ ok: true, data: asked.push(input) }) });
      const { moneyWith } = await openStatements();
      const { statements } = moneyWith();
      const seen = () => {
        const now = statements.read();
        return 'value' in now ? now.value.map((one) => [one.id, one.start, one.trading, one.end]) : now;
      };
      const looks = (seconds: number) => {
        vi.setSystemTime(Date.now() + seconds * 1_000);
        // a new answer of the exchange, which says the same
        w.readings.get('perps-account-summary:0xann')?.set({ ...(w.answers.get('perps-account-summary:0xann') as object) });
        return seen();
      };
      const told = [
        ['2026-12', '1052.01', '65.99', '1118'],
        ['2026-11', '1000', '52.01', '1052.01'],
      ];
      expect([looks(0), looks(59), asked]).toEqual([told, told, []]);
      expect(looks(2)).toEqual(told);
      expect(asked).toMatchObject([
        {
          opening: { at: '2026-11-14T00:00:00.000Z', value: '1000' },
          months: [{ id: '2026-11', start: '1000', end: '1052.01', made: '52.006' }],
        },
      ]);
      // what another device told first stands, also where it is another figure, and the month that runs begins with it
      const [first] = asked;
      const kept = { ...first!.months[0]!, trading: '51.5', end: '1051.5', made: '51.5' };
      w.readings.get('next-months:ann v:0xann:')!.set(ok({ opening: first!.opening, months: [kept] }));
      expect(looks(5)).toEqual([
        ['2026-12', '1051.5', '66.5', '1118'],
        ['2026-11', '1000', '51.5', '1051.5'],
      ]);
      // Catches: the room empty for a minute, or a correction shown that is gone again a moment later, because one list came before another.
      const list = w.readings.get('next-arrivals:0xann')!;
      const corrects = () => {
        const now = statements.read();
        return 'value' in now ? [now.is, now.value.map((one) => one.corrected), now.value[1]!.end] : now;
      };
      list.set(ok([came, { ...came, arrivalId: '1:0x2', amount: '0.5', arrivedAt: '2026-11-20T00:00:00.000Z' }]));
      expect([looks(1), corrects()]).toEqual([expect.any(Array), ['old', [undefined, undefined], '1051.5']]);
      list.set(ok([came]));
      expect([looks(1), corrects()]).toEqual([expect.any(Array), ['known', [undefined, undefined], '1051.5']]);
      list.set(ok([came, { ...came, arrivalId: '1:0x2', amount: '0.5', arrivedAt: '2026-11-20T00:00:00.000Z' }]));
      expect([looks(1), looks(61), corrects()]).toEqual([expect.any(Array), expect.any(Array), ['known', ['0.5', undefined], '1051.5']]);
      // Catches: the month standing still for 20 seconds at every cent that a price moves in the correction, with "Not listed yet" over the rest.
      list.set(ok([came, { ...came, arrivalId: '1:0x2', amount: '0.51', arrivedAt: '2026-11-20T00:00:00.000Z' }]));
      expect([looks(1), corrects()]).toEqual([expect.any(Array), ['known', ['0.51', undefined], '1051.5']]);
      const running = statements.read();
      expect('value' in running && running.value[0]!.unlisted).toBeUndefined();
      w.readings.get('next-months:ann v:0xann:')!.set(no);
      const now = statements.read();
      expect('value' in now && now.value[1]!.note).toContain('can’t be read right now');
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: "You have now" with what somebody just paid still in it for 15 seconds, beside "Everything you have" without it, because the list of payments
  // came after the balance (31 Dec 2026).
  it('ends the month that runs on what lies there now, also while a payment stands in no list yet', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      account('0xann', 'ann', '1020.5');
      history('0xann');
      const lies = (amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
      w.answers.set('wallet', lies('100'));
      const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
      w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
      w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
      const from = '2026-12-17T14:24:00.000Z';
      w.answers.set('months', ok({ opening: { at: from, value: '100', made: '0', prices: [] }, months: [] }));
      const passage = (rows: unknown[]) => ok({ network: 'Test', chainId: 84532, from: Date.parse(from), coins: null, rows, costs: [] });
      w.answers.set('passage', passage([]));
      const { statements } = (await openStatements()).moneyWith();
      const { drawnAccount } = await load('./index');
      const reading = (start: string) => [...w.readings].find(([key]) => key.startsWith(start))![1];
      const value = <T>(one: { read: () => unknown }) => (one.read() as { value: T }).value;
      const month = () => value<{ in: string; out: string; corrected?: string; unlisted?: string; end: string }[]>(statements)[0]!;
      const all = () => value<{ everything: string }>(drawnAccount).everything;
      expect([month(), all()]).toMatchObject([{ in: '1000', out: '0', end: '1120.5' }, '1120.5']);

      for (const seconds of [1, 10, 14]) {
        vi.setSystemTime(Date.now() + seconds * 1_000);
        reading('next-wallet:').set(lies('85'));
        expect([month(), all()]).toMatchObject([{ in: '1000', out: '0', unlisted: '-15', end: '1105.5' }, '1105.5']);
        expect(month().corrected).toBeUndefined();
      }
      const row = {
        hash: '0xa',
        id: 'w',
        at: Date.now() - 24_000,
        network: 'Test',
        asset: 'USDC',
        amount: '15',
        way: 'out',
        with: '0xben',
        sure: true,
      };
      reading('next-passage:').set(passage([{ ...row, failed: false, link: null }]));
      expect(month()).toMatchObject({ in: '1000', out: '-15', end: '1105.5' });
      expect([month().unlisted, month().corrected]).toEqual([undefined, undefined]);
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: "Correction +$499.00" in the month of a page opened while $500 went to the wallet, which was read before its own list told of them.
  it('never tells money between two of their places as a correction, in whatever order the answers come', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      const now = Date.now();
      const readNow = (value: unknown) => ({ ...ok(value), at: now });
      const from = '2026-12-17T14:24:00.000Z';
      const asked = { nonce: '7', asset: 'USDC', amount: '500', destination: '0xann', askedAt: new Date(now - 12_000).toISOString() };
      const fees = { fee: { known: true, value: '0' }, networkFee: { known: true, value: '1' } };
      const row = { hash: '0xa', id: 'w', at: now - 2_000, network: 'Test', asset: 'USDC', amount: '499', way: 'in', with: '0xdoor' };
      const list = (whole: number | null) =>
        readNow({
          network: 'Test',
          chainId: 84532,
          from: whole === null ? null : Date.parse(from),
          coins: null,
          costs: [],
          ...(whole === null ? {} : { whole }),
          rows: whole === null || whole < 118 ? [] : [{ ...row, block: 118, sure: true, failed: false, link: null }],
        });
      const lies = (block: number) =>
        readNow({ rows: block < 118 ? [] : [{ symbol: 'USDC', token: '0xdollar', amount: '499' }], unread: [], block });
      for (const [wallet, whole] of [
        [120, 115],
        [115, 115],
        [115, 121],
        [121, 121],
      ] as const)
        for (const then of [121, null]) {
          reload();
          w.readings.clear();
          account('0xann', 'ann', '520.5');
          history('0xann');
          w.answers.set('b:0xann', readNow([{ asset: 'USDC', free: '520.5', locked: '0', total: '520.5' }]));
          w.answers.set('next-withdrawals:0xann', readNow([{ ...asked, status: 'pending', ...fees }]));
          w.answers.set('wallet', lies(wallet));
          w.answers.set('passage', list(whole));
          const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
          w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
          w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
          w.answers.set('months', ok({ opening: { at: from, value: '0', made: '0', prices: [] }, months: [] }));
          const { statements } = (await openStatements()).moneyWith();
          const { drawnAccount } = await load('./index');
          const reading = (start: string) => [...w.readings].find(([key]) => key.startsWith(start))![1];
          const say = () => {
            const [month, all] = [statements.read(), drawnAccount.read()];
            return [
              'value' in all ? (all.value.everything ?? null) : null,
              'value' in month ? [month.value[0]?.end, month.value[0]?.corrected, month.value[0]?.unlisted] : null,
            ];
          };
          const isRight = () => {
            const [all, month] = say();
            const order = `wallet ${wallet}, list ${whole}, then ${then}`;
            expect([null, '1019.5'], order).toContain(all);
            expect([null, ['1019.5', undefined, undefined]], order).toContainEqual(month);
          };
          isRight();
          reading('next-passage:').set(list(then));
          isRight();
          reading('next-wallet:').set(lies(122));
          isRight();
          if (then !== null) expect(say()).toEqual(['1019.5', ['1019.5', undefined, undefined]]);
        }
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: "Everything you have $10,499.00" for $10,999.00, and "Went out −$500.00", on a page opened right after $500 was taken back from Spending (#23164).
  it('has what comes back from Spending in every total, in whatever order the answers come', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      const now = Date.now();
      const iso = (ago: number) => new Date(now - ago).toISOString();
      const readNow = (value: unknown) => ({ ...ok(value), at: now });
      const from = '2026-12-17T14:24:00.000Z';
      const row = { hash: '0xa', id: 'w', at: now - 2_000, network: 'Test', asset: 'USDC', amount: '100', way: 'in', with: '0xbank' };
      const list = (whole: number) =>
        readNow({
          network: 'Test',
          chainId: 84532,
          from: Date.parse(from),
          coins: null,
          costs: [],
          whole,
          rows: whole < 118 ? [] : [{ ...row, block: 118, sure: true, failed: false, link: null }],
        });
      const lies = (block: number) =>
        readNow({ rows: block < 118 ? [] : [{ symbol: 'USDC', token: '0xdollar', amount: '100' }], unread: [], block });
      const paid = { id: 'm1', direction: 'out', assetId: 'USDC', amount: '100', wallet: '0xann', partner: 'sim', partnerRef: null };
      const more = { partnerFee: '0', depositTx: null, depositConfirmed: false, depositAt: null, createdAt: iso(13_000) };
      const opening = { ...paid, ...more, status: 'opening', deliveryTx: null, sentAt: null };
      const sent = { ...opening, status: 'sent', deliveryTx: '0xA', sentAt: iso(12_000) };
      for (const [wallet, whole] of [
        [120, 115],
        [115, 115],
        [115, 121],
        [121, 121],
      ] as const)
        for (const first of [sent, opening]) {
          reload();
          w.readings.clear();
          w.askedAgain.length = 0;
          account('0xann', 'ann', '1020.5');
          history('0xann');
          const heldAt = { label: 'Partner', asOf: iso(0) };
          w.answers.set('next-money-spaces:ann', readNow([{ assetId: 'USDC', balance: '200', heldAt }]));
          w.answers.set('next-money-partner-holds:ann', readNow({ held: false }));
          w.answers.set('next-money-own-moves:ann', readNow([first]));
          w.answers.set('next-money-spent:ann', readNow({ rows: [], more: false }));
          w.answers.set(
            'next-money-pay-yourself:ann',
            readNow({ payIn: { unset: 'not_set' }, partnerFee: null, credits: [], dollarsIn: 'wallet' }),
          );
          w.answers.set('wallet', lies(wallet));
          w.answers.set('passage', list(whole));
          const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
          w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
          w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
          w.answers.set('months', ok({ opening: { at: from, value: '0', made: '0', prices: [] }, months: [] }));
          const { statements } = (await openStatements()).moneyWith();
          const { ownAccount, have } = await load('./index');
          const reading = (start: string) => [...w.readings].find(([key]) => key.startsWith(start))![1];
          const isRight = () => {
            const [all, month] = [ownAccount.read(), statements.read()];
            for (const [key, past] of w.readings)
              if (key.startsWith('next-money-spending-past:')) {
                const moments = key.split(':')[1]!.split(' ').map(Number);
                const assets = (at: number) => [{ assetId: 'USDC', came: at === Math.min(...moments) ? '0' : '300', left: '0' }];
                past.set(ok({ held: true, moments: moments.map((at) => ({ at: new Date(at).toISOString(), assets: assets(at) })) }));
              }
            const order = `wallet ${wallet}, list ${whole}, ${first.status}`;
            expect([null, '1320.5'], order).toContain('value' in all ? (all.value.everything ?? null) : null);
            const told = 'value' in month ? month.value[0]! : null;
            if (told) expect({ end: told.end, out: told.out, corrected: told.corrected }, order).toMatchObject({ end: '1320.5', out: '0' });
            return told;
          };
          isRight();
          if (!('value' in have.read())) {
            await Promise.resolve();
            expect(w.askedAgain).toContain('next-money-own-moves:ann');
          }
          reading('next-money-own-moves:').set(readNow([sent]));
          isRight();
          reading('next-passage:').set(list(121));
          isRight();
          reading('next-wallet:').set(lies(122));
          isRight();
          expect(ownAccount.read()).toMatchObject({ value: { everything: '1320.5' } });
          expect(isRight()).toMatchObject({ end: '1320.5', out: '0' });
          // Catches: all of it gone from the total once they take the rest: with nothing left in it, Spending was no place that money had left.
          vi.setSystemTime(now + 20_000);
          const late = (value: unknown) => ({ ...ok(value), at: Date.now() });
          const rest = { ...sent, id: 'm2', amount: '200', deliveryTx: '0xB', sentAt: new Date(now + 18_000).toISOString() };
          reading('next-money-own-moves:').set(late([rest, sent]));
          reading('next-money-spaces:').set(late([{ assetId: 'USDC', balance: '0', heldAt }]));
          expect(ownAccount.read()).toMatchObject({ value: { everything: '1320.5' } });
          expect(have.read()).toMatchObject({ value: { flying: ['m2'] } });
          vi.setSystemTime(now);
        }
    } finally {
      vi.useRealTimers();
    }
  });
  describe('on a page left open while money moves between Spending and the wallet', () => {
    const began = Date.parse('2026-12-24T12:00:00Z');
    const from = '2026-12-17T14:24:00.000Z';
    const [HOUR, TILL] = [3_600_000, '0xtill'];
    const at = (t: number) => new Date(t).toISOString();
    const readNow = (value: unknown) => ({ ...ok(value), at: Date.now() });
    type Says = Record<string, (key: string) => unknown>;
    const row = { network: 'Test', asset: 'USDC', sure: true, failed: false, link: null };
    const passed = (hash: string, way: 'in' | 'out', amount: string, block: number) => ({
      ...{ ...row, hash, id: hash, way, amount, block, with: way === 'in' ? '0xbank' : TILL },
      at: block < 200 ? began - HOUR : began + 1_000,
    });
    const paid = (id: string, amount: string, sentAt: number, status = 'sent') => ({
      ...{ id, amount, status, direction: 'out', assetId: 'USDC', wallet: '0xann', partner: 'sim', partnerRef: null, partnerFee: '0' },
      ...{ depositTx: null, depositConfirmed: false, depositAt: null, createdAt: at(sentAt) },
      ...(status === 'sent' ? { deliveryTx: `0x${id}`, sentAt: at(sentAt) } : { deliveryTx: null, sentAt: null }),
    });
    const passage =
      (...rows: ReturnType<typeof passed>[]) =>
      () =>
        readNow({
          network: 'Test',
          chainId: 84532,
          from: Date.parse(from),
          coins: null,
          costs: [],
          whole: Date.now() > began ? 210 : 150,
          rows,
        });
    const lies = (amount: string) => () =>
      readNow({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [], block: Date.now() > began ? 210 : 150 });
    const heldAt = { label: 'Partner', asOf: at(began) };
    const spaces = (balance: string) => () => readNow([{ assetId: 'USDC', balance, heldAt }]);
    /** What the bank's book says had come and left: nothing when the month began. */
    const book = (came: string, left: string) => (key: string) => {
      const moments = key.split(':')[1]!.split(' ').map(Number);
      const lay = (one: number) => (one === Math.min(...moments) ? { came: '0', left: '0' } : { came, left });
      return readNow({ held: true, moments: moments.map((one) => ({ at: at(one), assets: [{ assetId: 'USDC', ...lay(one) }] })) });
    };
    const payIn = { address: TILL, chainId: 84532, token: '0xdollar', tokenDecimals: 6, asset: 'USDC', confirmations: 1 };
    const till =
      (...credits: object[]) =>
      () =>
        readNow({ payIn, partnerFee: null, credits, dollarsIn: 'wallet' });
    const moves =
      (...all: object[]) =>
      () =>
        readNow(all);
    /** One that this browser just sent. */
    const sent = {
      ...{ id: 'p', owner: '0xann', asset: 'USDC', coin: 'USDC', fee: '0', is: 'going', to: null, into: null, by: null, door: null },
      ...{ takes: 10, network: 'Test', way: null, gas: null, code: false, approval: null, at: began, sentAt: began, confirmedAt: null },
      ...{ endedAt: null, nonce: null, count: null, tx: null, why: null, back: false, doubt: false },
    };
    const QUIET: Says = {
      'next-money-partner-holds:': () => readNow({ held: false }),
      'next-money-spent:': () => readNow({ rows: [], more: false }),
    };
    const box = new Map<string, string>();
    /** Opens the page with what stood there before, and looks at the month and the total. */
    async function opened(before: Says) {
      box.clear();
      vi.setSystemTime(began);
      reload();
      w.readings.clear();
      w.askedAgain.length = 0;
      account('0xann', 'ann', '1020.5');
      history('0xann');
      for (const [key, one] of Object.entries({ ...QUIET, ...before }))
        w.answers.set(key.startsWith('next-money-') ? `${key}ann` : key.slice('next-'.length, -1), one(`:${began}`));
      const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
      w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
      w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
      w.answers.set('months', ok({ opening: { at: from, value: '0', made: '0', prices: [] }, months: [] }));
      const { statements } = (await openStatements()).moneyWith();
      const { ownAccount } = await load('./index');
      const put = (key: string, all: Says) => {
        for (const [name, one] of w.readings) if (name.startsWith(key)) one.set(all[key]!(name));
      };
      const say = () => {
        const [month, all] = [statements.read(), ownAccount.read()];
        const { in: came, out, end, unlisted = '0', corrected = '0', rounding = '0' } = 'value' in month ? month.value[0]! : ({} as never);
        return { came, out, end, unlisted, corrected, rounding, all: 'value' in all ? all.value.everything : all.is };
      };
      statements.read();
      put('next-money-spending-past:', before);
      return { put, say };
    }
    beforeEach(() => {
      vi.stubGlobal('localStorage', {
        get length() {
          return box.size;
        },
        key: (i: number) => [...box.keys()][i] ?? null,
        getItem: (key: string) => box.get(key) ?? null,
        setItem: (key: string, text: string) => void box.set(key, text),
        removeItem: (key: string) => void box.delete(key),
      });
      vi.useFakeTimers({ toFake: ['Date'], now: began });
      return () => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      };
    });
    const ordersOf = (all: readonly string[]): string[][] =>
      all.length < 2 ? [[...all]] : all.flatMap((one) => ordersOf(all.filter((each) => each !== one)).map((rest) => [one, ...rest]));

    const [OLD, NEW] = [passed('0xm1', 'in', '400', 100), passed('0xm2', 'in', '600', 200)];
    const before: Says = {
      'next-money-own-moves:': moves(paid('m1', '400', began - HOUR)),
      'next-money-spaces:': spaces('600'),
      'next-money-spending-past:': book('1000', '400'),
      'next-passage:': passage(OLD),
      'next-wallet:': lies('400'),
      'next-money-pay-yourself:': till(),
    };
    const after: Says = {
      'next-money-own-moves:': moves(paid('m2', '600', began), paid('m1', '400', began - HOUR)),
      'next-money-spaces:': spaces('0'),
      'next-money-spending-past:': book('1000', '1000'),
      'next-passage:': passage(OLD, NEW),
      'next-wallet:': lies('1000'),
    };
    const stranger = { ...passed('0xs', 'in', '600', 100), with: '0xstranger' };
    // Catches: "Went out −$600.00" beside "Came in +$1,601.51" for some seconds while the rest was taken back from Spending (#23816).
    it.each([
      ['the rest comes back', before, after, { kind: 'payout', key: 'm2', amount: '600' }, {}],
      [
        'the bank is still sending it',
        before,
        { ...after, 'next-money-own-moves:': moves(paid('m2', '600', began, 'opening'), paid('m1', '400', began - HOUR)) },
        { kind: 'payout', key: 'm2', amount: '600' },
        after,
      ],
      [
        'all of it comes back at once, the first time ever',
        {
          ...before,
          'next-money-own-moves:': moves(),
          'next-money-spaces:': spaces('1000'),
          'next-money-spending-past:': book('1000', '0'),
          'next-passage:': passage(),
          'next-wallet:': lies('0'),
        },
        { ...after, 'next-money-own-moves:': moves(paid('m2', '1000', began)), 'next-passage:': passage({ ...NEW, amount: '1000' }) },
        { kind: 'payout', key: 'm2', amount: '1000' },
        {},
      ],
      [
        'it goes into Spending',
        {
          ...before,
          'next-money-own-moves:': moves(),
          'next-money-spaces:': spaces('400'),
          'next-money-spending-past:': book('400', '0'),
          'next-passage:': passage(stranger),
          'next-wallet:': lies('600'),
        },
        {
          'next-money-spaces:': spaces('1000'),
          'next-money-spending-past:': book('1000', '0'),
          'next-passage:': passage(stranger, passed('0xf', 'out', '600', 200)),
          'next-wallet:': lies('0'),
          'next-money-pay-yourself:': till({ key: 'c', txHash: '0xf', amount: '600', status: 'available' }),
        },
        {
          kind: 'fill',
          key: 'k',
          amount: '600',
          into: TILL,
          tx: '0xf',
          door: { chainId: 84532, token: '0xdollar', decimals: 6, address: TILL },
        },
        {},
      ],
    ] as const)('never tells it as money in or out, in whatever order the answers come: %s', async (_, had, has, mine, then) => {
      const right = { came: '2000', out: '0', corrected: '0', rounding: '0' };
      const bad: string[] = [];
      for (const order of ordersOf(Object.keys(has))) {
        const page = await opened(had);
        const look = (when: string) => {
          const { end, unlisted, all, ...now } = page.say();
          // on its way into Spending the total itself can have it twice for a moment, and the month ends on that
          const isWhole = mine.kind === 'fill' ? end === all : [end, all, unlisted].join() === '2020.5,2020.5,0';
          if (!isWhole || JSON.stringify(now) !== JSON.stringify(right))
            bad.push(`${order.join()} ${when} ${JSON.stringify({ ...now, end, unlisted, all })}`);
        };
        look('opened');
        const { books } = await load('../moves/sending/own');
        books('0xann').put({ ...sent, signed: mine.amount, ...mine } as never);
        look('sent');
        for (const [i, key] of order.entries()) {
          vi.setSystemTime(began + 2_000 * (i + 1));
          page.put(key, has);
          look(key);
        }
        for (const seconds of [12, 20, 35]) {
          vi.setSystemTime(began + 1_000 * seconds);
          for (const key of order) page.put(key, { ...has, ...then });
          look(`${seconds}`);
        }
      }
      expect(bad).toEqual([]);
    });
    // Catches: a card payment that the month never tells, or only minutes later, because it could have been a move of their own.
    it('tells what a shop took as gone out once the bank was asked again, and until then ends on what they have', async () => {
      const page = await opened(before);
      const paidOut = { ...before, 'next-money-spaces:': spaces('595'), 'next-money-spending-past:': book('1000', '405') };
      expect(page.say()).toMatchObject({ came: '2000', out: '0', end: '2020.5', unlisted: '0' });
      vi.setSystemTime(began + 2_000);
      page.put('next-money-spending-past:', paidOut);
      expect(page.say()).toMatchObject({ came: '2000', out: '0', end: '2020.5', unlisted: '0' });
      await Promise.resolve();
      const again = ['next-money-own-moves:ann', 'next-money-spaces:ann', expect.stringMatching(/^next-money-spending-past:[\d ]+:ann$/)];
      expect(w.askedAgain).toEqual(expect.arrayContaining(again));
      vi.setSystemTime(began + 2_300);
      page.put('next-money-spaces:', paidOut);
      expect(page.say()).toMatchObject({ came: '2000', out: '0', end: '2015.5', unlisted: '-5' });
      vi.setSystemTime(began + 2_600);
      for (const key of ['next-money-own-moves:', 'next-money-spaces:', 'next-money-spending-past:']) page.put(key, paidOut);
      expect(page.say()).toMatchObject({ came: '2000', out: '-5', end: '2015.5', unlisted: '0' });
    });
  });
  // Catches: $0.89 of interest told as a correction of the time before the account began (#22226), and a month that waits for good for savings.
  it('tells the interest that came back from savings as what savings made, and never as a correction', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      account('0xann', 'ann', '1020.5');
      history('0xann');
      w.answers.set('wallet', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '340.88682' }], unread: [] }));
      const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
      w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
      w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
      const opening = { at: '2026-12-17T14:24:00.000Z', value: '340', made: '0', prices: [] };
      w.answers.set('months', ok({ opening, months: [] }));
      const row = { network: 'Test', asset: 'USDC', with: overviews.off.at[0], sure: true, failed: false, link: null };
      const rows = [
        { ...row, hash: '0xa', id: 'a', at: Date.parse('2026-12-20T09:00:00Z'), amount: '323.5', way: 'out' },
        { ...row, hash: '0xb', id: 'b', at: Date.parse('2026-12-23T09:00:00Z'), amount: '324.38682', way: 'in' },
      ];
      w.answers.set('passage', ok({ network: 'Test', chainId: 84532, from: Date.parse(opening.at), coins: null, rows, costs: [] }));
      const savings = { ...overviews.on.savings, worth: '0', putIn: '323.5', takenOut: '324.38682', earned: '0.88682' };
      const said = w.store({ is: 'known', at: Date.now(), value: { ...overviews.off, savings, moves: [] } });
      const { statements } = (await openStatements()).moneyWith();
      (await load('./savings')).joinsSavings({ runs: w.store(true), said } as never);
      expect(statements.read()).toEqual({ is: 'loading' });
      const day = w.readings.get('next-money-savings-began:2026-12-17:ann')!;
      const point = { block: '1', at: opening.at, wallet: '0', worth: '0', putIn: '0', takenOut: '0', earned: '0' };
      day.set(ok({ day: '2026-12-17', opens: point, closes: point, earned: '0' }));
      const value = <T>(one: { read: () => unknown }) => (one.read() as { value: T }).value;
      const month = () => value<Record<string, string>[]>(statements)[0]!;
      expect(month()).toMatchObject({ start: '340', in: '1000', out: '0', trading: '20.5', coins: '0', savings: '0.89', end: '1361.39' });
      expect([month().corrected, month().unlisted]).toEqual([undefined, undefined]);
      expect(month().note ?? '').not.toMatch(/savings|correction/);
      // The practice network forgets every midnight when it starts: nothing had gone in before then, so the month is the same (the beta, 1 Jan 2027).
      const before = month();
      day.set(ok({ day: '2026-12-17', opens: null, closes: point, earned: null }));
      expect(month()).toEqual(before);
      // Nobody knows what they had made by then, for money lay in savings already: the month is told all the same, and says so.
      const passage = [...w.readings].find(([key]) => key.startsWith('next-passage:'))![1];
      const early = { ...rows[0], at: Date.parse('2026-12-16T09:00:00Z') };
      passage.set(ok({ network: 'Test', chainId: 84532, from: Date.parse('2026-12-10'), coins: null, rows: [early, rows[1]], costs: [] }));
      expect(month()).toMatchObject({ running: true, savings: '0.89', end: '1361.39' });
      expect(month().note).toContain('Savings earnings for one month are unknown right now');
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: "What happened since 1 Dec can't be told right now" for good, because one network fee of the wallet can't be read (31 Dec 2026, the beta).
  it('tells the month that runs, also when the network doesn’t say what one transaction cost', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      account('0xann', 'ann', '1020.5');
      history('0xann');
      w.answers.set('wallet', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '100' }], unread: [] }));
      const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
      w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
      w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
      const from = '2026-12-17T14:24:00.000Z';
      w.answers.set('months', ok({ opening: { at: from, value: '100.02', made: '0', prices: [] }, months: [] }));
      const cost = { hash: '0xfee', at: Date.parse('2026-12-20T09:00:00Z'), network: 'Test', asset: 'ETH', amount: null, failed: false };
      w.answers.set('passage', ok({ network: 'Test', chainId: 84532, from: Date.parse(from), coins: null, rows: [], costs: [cost] }));
      const { statements } = (await openStatements()).moneyWith();
      const { drawnAccount } = await load('./index');
      expect(statements.read()).toMatchObject({
        value: [
          {
            running: true,
            start: '100.02',
            in: '1000',
            corrected: '-0.02',
            end: '1120.5',
            note: expect.stringMatching(/^Fees exclude one unknown network fee of 20 Dec\./),
          },
        ],
      });
      expect(drawnAccount.read()).toMatchObject({ value: { everything: '1120.5' } });
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: thirteen coins read one after another, so that a month's line came after half a minute.
  it('asks for the prices of every coin at once', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const coins = ['BTC', 'ETH', 'SOL'];
    w.answers.set('b:0xann', ok(coins.map((asset) => ({ asset, free: '1', locked: '0', total: '1' }))));
    w.tickers = Object.fromEntries(coins.map((asset) => [`${asset}-USDC`, { mark: '10', last: '10', changePct: '0' }]));
    const then = await load('./then');
    expect(then.worth('1M', 'place').read().is).toBe('loading');
    const asked = [...w.readings.keys()].filter((key) => key.startsWith('next-past:')).map((key) => key.split(/[: ]/)[1]);
    expect(new Set(asked)).toEqual(new Set(['BTC-USDC', 'ETH-USDC', 'SOL-USDC']));
  });
  // Catches: "not known" for good on every range after a move to a sub-account or a vault, and that move told as a loss or as money sent away.
  it('still knows what changed after a move to a sub-account and into a vault and back', async () => {
    // 1,000 came in and trading made 20.50; 300 went to a sub-account and 50 of it came back, 200 went into a vault and 210 came back
    account('0xann', 'ann', '780.5');
    history('0xann');
    const { change } = await load('./then');
    // the lists can be from before it until each was asked for once more
    expect(change('1W', 'everything').read().is).toBe('loading');
    for (const [key, one] of w.readings) if (listsOfTrading.test(key)) one.set({ ...(one.read() as object), at: 16_000 });
    expect(change('1W', 'everything').read()).toMatchObject({
      is: 'unknown',
      why: expect.stringContaining('doesn’t match your balance'),
    });

    reload();
    w.readings.clear();
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const move = (moveId: string, kind: string, direction: string, amount: string, days: number) => ({
      moveId,
      with: kind,
      direction,
      asset: 'USDC-PERP',
      amount,
      place: `0x${'a1'.repeat(20)}`,
      movedAt: at(days),
    });
    const moves = [
      move('a', 'sub_account', 'out', '300', 4),
      move('b', 'sub_account', 'in', '50', 3),
      move('c', 'vault', 'out', '200', 1.5),
      move('d', 'vault', 'in', '210', 1),
    ];
    w.answers.set('next-own-moves:0xann', ok(moves));
    const then = await load('./then');
    for (const range of ['1W', '1M', '3M', '1Y', 'ALL'] as const)
      for (const of of ['everything', 'trading'] as const)
        expect(then.change(range, of).read()).toMatchObject({
          is: 'known',
          value: { from: '0', to: '780.5', deposits: '1000', withdrawals: '0', apart: '-240', trading: '20.5', coins: '0', fees: '0' },
        });
    expect(then.change('1W', 'trading').read()).toMatchObject({
      value: { note: 'Money in a sub-account or a vault isn’t counted here.' },
    });
    expect(then.worth('1W', 'everything').read()).toMatchObject({ value: [{ v: 0 }, { v: 750 }, { v: 780.5 }] });

    const { moneyWith } = await load('./rooms');
    const money = moneyWith();
    expect(money.activity({ what: 'money' }).read()).toMatchObject({
      value: {
        lines: [
          { words: 'USDC moved from a vault', what: 'transfer', amount: '210', effect: '210' },
          { words: 'USDC moved to a vault', what: 'transfer', amount: '-200', effect: '-200' },
          { words: 'USDC moved from a sub-account', what: 'transfer', amount: '50', effect: '50' },
          { words: 'USDC moved to a sub-account', what: 'transfer', amount: '-300', effect: '-300' },
          { words: 'USDC deposited' },
        ],
        sums: { in: '1000', out: '0', apart: '-240', earned: '0', net: '760' },
        gaps: [],
      },
    });
    expect(money.people.read()).toMatchObject({ value: [] });
    expect(money.results('1W').read()).toMatchObject({ value: { total: '20.5' } });
  });
  // Catches: $500 borrowed on their coins drawn in the line of trading as money of theirs, or a week that nobody can explain while a loan is open.
  it('leaves borrowed dollars out of what trading was worth and out of what changed it', async () => {
    account('0xann', 'ann', '1520.5');
    history('0xann');
    w.answers.set('b:0xann', ok([{ asset: 'USDC', free: '1520.5', locked: '0', total: '1520.5', owed: '500' }]));
    const loan = { moveId: 'b', with: 'loan', direction: 'in', asset: 'USDC', amount: '500', debt: '500', place: 'loan' };
    w.answers.set('next-own-moves:0xann', ok([{ ...loan, movedAt: new Date(Date.now() - 86_400_000).toISOString() }]));
    const then = await load('./then');
    for (const of of ['everything', 'trading'] as const) {
      expect(then.change('1W', of).read()).toMatchObject({
        is: 'known',
        value: { from: '0', to: '1020.5', deposits: '1000', withdrawals: '0', trading: '20.5', coins: '0', fees: '0' },
      });
      const line = then.worth('1W', of).read();
      expect('value' in line && line.value.at(-1)).toMatchObject({ v: 1020.5 });
      expect('value' in line && Math.max(...line.value.map(({ v }) => v))).toBe(1020.5);
    }
  });
  // Catches: a week that lost $400 to somebody who lent them out, or won the $500 they borrowed, where the exchange says both apart from the balance.
  it.each([
    ['borrowed', 'loan', 'in', '500', '1520.5', { lentOut: '0', owed: '500' }],
    ['lent out', 'lending', 'out', '400', '620.5', { lentOut: '400', owed: '0' }],
  ])('leaves dollars that were %s out of what changed what they have', async (_, kind, direction, amount, lies, beside) => {
    account('0xann', 'ann', lies);
    history('0xann');
    const lending = [{ asset: 'USDC', total: lies, interest: '0', ...beside }];
    w.answers.set('next-lending:0xann', { ...ok(lending), at: Date.now() });
    const move = { moveId: 'm', with: kind, direction, asset: 'USDC', amount, interest: '0', place: '' };
    w.answers.set('next-own-moves:0xann', {
      ...ok([{ ...move, movedAt: new Date(Date.now() - 86_400_000).toISOString() }]),
      at: Date.now(),
    });
    const then = await load('./then');
    for (const of of ['everything', 'trading'] as const) {
      expect(then.change('1W', of).read()).toMatchObject({
        is: 'known',
        value: { from: '0', to: '1020.5', deposits: '1000', withdrawals: '0', trading: '20.5', coins: '0', fees: '0' },
      });
      const line = then.worth('1W', of).read();
      expect('value' in line && Math.max(...line.value.map(({ v }) => v))).toBe(1020.5);
    }
  });
  // Catches: $10,000 told as $9,640 on the days between buying coins and staking them, and no day before known, because no list said that they left.
  it('knows what lay there before coins went into staking', async () => {
    account('0xann', 'ann', '9600');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.5, 4, 1, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) }]));
    const rest = { venueClientOrderId: null, symbol: 'HYPE-USDC', role: 'taker', venueFee: '0', builderFee: '0', feeAsset: 'USDC' };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '40', amount: '10', realisedPnl: null, filledAt: at(3) };
    w.answers.set('next-fills-all:0xann', ok([bought]));
    const staked = { moveId: 's', with: 'staking', direction: 'out', asset: 'HYPE', amount: '9', place: '', movedAt: at(2) };
    w.answers.set('next-own-moves:0xann', ok([staked]));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '9600'), lies('HYPE', '1')]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' } };
    for (const [step, minutes] of [
      ['30m', 30],
      ['1d', 1440],
    ] as const) {
      const last = Math.floor(Date.now() / (minutes * 60_000)) * minutes * 60_000;
      const candles = Array.from({ length: 372 }, (_, i) => ({
        openAt: new Date(last - (371 - i) * minutes * 60_000).toISOString(),
        openPrice: '40',
        closePrice: '40',
        highPrice: '40',
        lowPrice: '40',
      }));
      w.answers.set(`next-past:HYPE-USDC ${step}`, { ...ok(candles), at: Date.now() });
    }
    const then = await load('./then');
    const line = then.worth('1W', 'everything').read();
    const worth = (days: number) => ('value' in line ? line.value.findLast((one) => one.t <= Date.parse(at(days)))?.v : null);
    expect([5.2, 4, 2.5, 1].map(worth)).toEqual([0, 10_000, 10_000, 9_640]);
    expect(then.change('1W', 'everything').read()).toMatchObject({
      value: { deposits: '10000', apart: '-360', coins: '0', note: expect.stringContaining('Coins in staking aren’t counted here.') },
    });
    const { moneyWith } = await load('./rooms');
    expect(moneyWith().activity({ what: 'money' }).read()).toMatchObject({
      value: { lines: [{ words: 'HYPE moved to staking', more: null, coin: '-9', effect: '-360' }, { words: 'USDC deposited' }], gaps: [] },
    });
  });
  // Catches: every day before a reward told too high by the reward, because the coins that are held now counted as owned all along (#19172).
  it.each([
    // what was given, and the worth 5.2, 4, 2.1 and 1 day ago
    ['a reward in a coin', [], '10000', [0, 10_000, 10_000, 10_080], { deposits: '10080', fees: '0', coins: '0' }],
    [
      'an airdrop, a reward in dollars and the fee for opening the account',
      [
        { moveId: 'o', with: 'opening', direction: 'out', asset: 'USDC', amount: '1', movedAt: 4.9 },
        { moveId: 'a', with: 'airdrop', direction: 'in', asset: 'PURR', amount: '100', movedAt: 2.2 },
        { moveId: 'd', with: 'reward', direction: 'in', asset: 'USDC', amount: '50', movedAt: 1.5 },
      ],
      '10049',
      [0, 9_999, 10_009, 10_139],
      { deposits: '10130', fees: '-1', coins: '10' },
    ],
    [
      'coins that were lent out, and dollars that were borrowed',
      [
        { moveId: 'l', with: 'lending', direction: 'out', asset: 'USDC', amount: '1000', movedAt: 3 },
        { moveId: 'b', with: 'loan', direction: 'in', asset: 'USDC', amount: '500', movedAt: 1.5 },
      ],
      '9500',
      [0, 10_000, 9_000, 9_580],
      { deposits: '10080', apart: '-500', fees: '0', coins: '0' },
    ],
  ])('knows what lay there before the exchange gave them %s', async (_, more, dollars, was, change) => {
    account('0xann', 'ann', dollars);
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const pnl = [5.5, 4, 2.1, 1, 0].map((days) => ({ at: at(days), value: '0' }));
    const record = ok({ pnl: { known: true, value: pnl }, accountValue: { known: false } });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '10000', arrivedAt: at(5) }]));
    const reward = { moveId: 'r', with: 'reward', direction: 'in', asset: 'HYPE', amount: '2', movedAt: 2 };
    w.answers.set('next-own-moves:0xann', ok([reward, ...more].map((one) => ({ ...one, place: '', movedAt: at(one.movedAt) }))));
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    const given = more.some((one) => one.asset === 'PURR');
    w.answers.set('b:0xann', ok([lies('USDC', dollars), lies('HYPE', '2'), ...(given ? [lies('PURR', '100')] : [])]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' }, 'PURR-USDC': { mark: '0.1', last: '0.1', changePct: '0' } };
    alwaysAt('HYPE-USDC', '40');
    alwaysAt('PURR-USDC', '0.1');
    const then = await load('./then');
    const line = then.worth('1W', 'everything').read();
    const worth = (days: number) => ('value' in line ? line.value.findLast((one) => one.t <= Date.parse(at(days)))?.v : null);
    expect([5.2, 4, 2.1, 1].map(worth)).toEqual(was);
    expect(then.change('1W', 'everything').read()).toMatchObject({ value: change });
    const { moneyWith } = await load('./rooms');
    const told = moneyWith().activity({ what: 'money' }).read();
    const lines = 'value' in told ? told.value.lines.map(({ words, more: beside, effect }) => [words, beside, effect]) : [];
    const ROWS: Record<string, readonly (string | null)[]> = {
      r: ['HYPE reward claimed', 'From the exchange', '80'],
      o: ['Fee for opening your account', 'Taken once', '-1'],
      a: ['PURR airdrop received', 'Given out before anybody could trade it', '0'],
      d: ['USDC reward claimed', 'From the exchange', '50'],
      l: ['USDC lent out', null, '-1000'],
      b: ['USDC borrowed', null, '500'],
    };
    for (const { moveId } of [reward, ...more]) expect(lines).toContainEqual(ROWS[moveId]);
    expect(lines).toHaveLength(2 + more.length);
  });
  // Catches: "$1,080 yesterday" for $1,000, as something known, until the exchange's list told of a reward that already lay there: the list was read
  // ten seconds before the balance, and nobody asked whether it could know.
  it.each([
    ['on the first look', false],
    ['while the page is open', true],
  ])('says nothing of yesterday with a reward that its list can’t know yet, %s', async (_, open) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', '1000');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const read = (value: unknown, ago = 0) => ({ ...ok(value), at: Date.now() - ago * 1_000 });
    const pnl = [5.5, 4, 2, 1, 0].map((days) => ({ at: at(days), value: '0' }));
    for (const range of ['day', 'week', 'month', 'all'])
      w.answers.set(`perps-account-history:0xann:${range}`, read({ pnl: { known: true, value: pnl }, accountValue: { known: false } }));
    for (const list of ['arrivals', 'departures', 'own-moves']) {
      const was = w.answers.get(`next-${list}:0xann`) as { data: { value: unknown } };
      w.answers.set(`next-${list}:0xann`, read(was.data.value, 10));
    }
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    const [dollars, reward] = [lies('USDC', '1000'), lies('HYPE', '2')];
    w.answers.set('b:0xann', read(open ? [dollars] : [dollars, reward]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '10' } };
    alwaysAt('HYPE-USDC', '40');
    const [then, { ownAccount, holdings }] = [await load('./then'), await load('./index')];
    const line = then.worth('1W', 'everything');
    onTestFinished(line.watch(() => undefined));
    const yesterday = () => {
      const now = line.read();
      return now.is === 'known' ? now.value.findLast((one) => one.t <= Date.parse(at(1)))!.v : now.is;
    };
    const day = () => {
      const [now, all] = [then.change('1D', 'everything').read(), holdings.read()];
      return ['value' in now ? now.value.from : now.is, 'value' in all ? all.value.find((one) => one.asset === 'HYPE')?.day : all.is];
    };
    if (open) {
      expect([yesterday(), day()[0]]).toEqual([1_000, '1000']);
      w.readings.get('b:0xann')!.set(read([dollars, reward]));
    }
    // what they have now is known either way
    expect(ownAccount.read()).toMatchObject({ value: { everything: '1080' } });
    expect(yesterday()).toBe(open ? 1_000 : 'loading');
    expect(day()).toEqual([open ? '1000' : 'loading', null]);

    // the same list once more, from before it could know: still nothing
    vi.setSystemTime(Date.now() + 1_000);
    w.readings.get('next-own-moves:0xann')!.set(read([], 10));
    expect(yesterday()).toBe(open ? 1_000 : 'loading');
    vi.setSystemTime(Date.now() + 5_000);
    const told = { moveId: 'r', with: 'reward', direction: 'in', asset: 'HYPE', amount: '2', place: '', movedAt: at(0.001) };
    w.readings.get('next-own-moves:0xann')!.set(read([told]));
    expect(yesterday()).toBe(1_000);
    expect(then.change('1W', 'everything').read()).toMatchObject({ value: { from: '0', to: '1080', deposits: '1080', coins: '0' } });
  });
  /** $1,000 paid in five days ago, and $80 in HYPE that the exchange gave them just now and that `told` tells of. */
  const givenHype = async (coins: boolean, readAgo: number) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', '1000');
    history('0xann');
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const read = (value: unknown, ago = 0) => ({ ...ok(value), at: Date.now() - ago * 1_000 });
    const pnl = [5.5, 4, 2, 1, 0].map((days) => ({ at: at(days), value: '0' }));
    for (const range of ['day', 'week', 'month', 'all'])
      w.answers.set(`perps-account-history:0xann:${range}`, read({ pnl: { known: true, value: pnl }, accountValue: { known: false } }));
    for (const list of ['arrivals', 'departures', 'own-moves']) {
      const was = w.answers.get(`next-${list}:0xann`) as { data: { value: unknown } };
      w.answers.set(`next-${list}:0xann`, read(was.data.value, readAgo));
    }
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    const [dollars, reward] = [lies('USDC', '1000'), lies('HYPE', '2')];
    w.answers.set('b:0xann', read(coins ? [dollars, reward] : [dollars]));
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' } };
    alwaysAt('HYPE-USDC', '40');
    const then = await load('./then');
    const [line, day] = [then.worth('1W', 'everything'), then.change('1D', 'everything')];
    const heard = vi.fn();
    for (const one of [line, day]) onTestFinished(one.watch(heard));
    const before = Date.parse(at(1));
    return {
      heard,
      comes: () => w.readings.get('b:0xann')!.set(read([dollars, reward])),
      /** Every list is read again: `told`, and it tells of the reward now. */
      again: (told: boolean) => {
        for (const list of ['arrivals', 'departures'])
          w.readings.get(`next-${list}:0xann`)!.set(read((w.answers.get(`next-${list}:0xann`) as { data: { value: unknown } }).data.value));
        const row = { moveId: 'r', with: 'reward', direction: 'in', asset: 'HYPE', amount: '2', place: '', movedAt: at(0.0001) };
        w.readings.get('next-own-moves:0xann')!.set(read(told ? [row] : []));
      },
      /** Each sum that the line draws of the days before the reward, which begin before the deposit, and what the last day began with. */
      past: () => {
        const [drawn, began] = [line.read(), day.read()];
        const sums = 'value' in drawn ? drawn.value.flatMap((one) => (one.t <= before ? [one.v] : [])) : [];
        return ['value' in drawn ? [...new Set(sums)] : drawn, 'value' in began ? began.value.from : began.is, drawn.is];
      },
    };
  };
  // Catches: a past that came out wrong and stays so: "$1,080 yesterday" for $1,000, because the list was four seconds older than the balance, or was
  // read after the reward and didn't tell of it yet. Nobody can know better then. The next list does, and it comes within 28 seconds (`MOVES_MS`).
  it.each([
    ['was read four seconds before the page opened', true, 4],
    ['is read after the reward and doesn’t tell of it yet', false, 0],
  ])('draws every day anew at the next list where the first one %s', async (_, coins, ago) => {
    const { again, comes, heard, past } = await givenHype(coins, ago);
    if (!coins) {
      expect(past()).toEqual([[0, 1_000], '1000', 'known']);
      vi.advanceTimersByTime(20_000);
      comes();
      expect(past()).toEqual([[0, 1_000], '1000', 'known']);
      vi.advanceTimersByTime(1_000);
      again(false);
    }
    expect(past()).toEqual([[80, 1_080], '1080', 'known']);
    vi.advanceTimersByTime(13_000);
    again(false);
    expect(past()).toEqual([[80, 1_080], '1080', 'known']);
    vi.advanceTimersByTime(13_000);
    heard.mockClear();
    again(true);
    expect(past()).toEqual([[0, 1_000], '1000', 'known']);
    expect(heard).toHaveBeenCalled();
    // and it stays so
    vi.advanceTimersByTime(60_000);
    expect(past()).toEqual([[0, 1_000], '1000', 'known']);
  });
  // Catches: a past that stands for ever, or a page that loads for ever, while no list comes that can know of the reward. Nothing else changes meanwhile.
  it.each([
    ['on the first look', true],
    ['while the page is open', false],
  ])('says after a minute that the past isn’t known where no list catches up, %s', async (_, coins) => {
    const { again, comes, heard, past } = await givenHype(coins, 10);
    if (!coins) {
      expect(past()).toEqual([[0, 1_000], '1000', 'known']);
      comes();
    }
    const meanwhile = coins ? [{ is: 'loading' }, 'loading', 'loading'] : [[0, 1_000], '1000', 'known'];
    vi.advanceTimersByTime(29_000);
    expect(past()).toEqual(meanwhile);
    // the next list should have come by now, so it is told as what was known before
    vi.advanceTimersByTime(30_000);
    expect(past()).toEqual([...meanwhile.slice(0, 2), coins ? 'loading' : 'old']);
    heard.mockClear();
    vi.advanceTimersByTime(1_000);
    const why = 'The exchange’s history is older than your balance, so the cause of the change is unknown.';
    expect(past()).toEqual([{ is: 'unknown', why }, 'unknown', 'unknown']);
    expect(heard).toHaveBeenCalled();
    again(true);
    expect(past()).toEqual([[0, 1_000], '1000', 'known']);
  });
  // Catches: the first trade's fee counted twice where the exchange's record begins after it, and an unread wallet that nobody names.
  it('counts what trading made from nothing, and names a place that it can’t read', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const all = w.answers.get('perps-account-history:0xann:all') as { data: { value: { pnl: { value: { at: string }[] } } } };
    const { pnl, ...rest } = all.data.value;
    const value = [
      { at: pnl.value[1]!.at, value: '-0.5' },
      { at: pnl.value.at(-1)!.at, value: '20.5' },
    ];
    w.answers.set('perps-account-history:0xann:all', ok({ ...rest, pnl: { known: true, value } }));
    const { change } = await load('./then');
    expect(change('1W', 'trading').read()).toMatchObject({ value: { from: '0', deposits: '1000', trading: '20.5' } });
    expect(change('1W', 'trading').read()).not.toHaveProperty('value.note');
    expect(change('1W', 'everything').read()).toMatchObject({
      value: { note: expect.stringMatching(/^Your wallet on .+ couldn’t be read, so it isn’t counted here\.$/) },
    });
  });
  // Catches: "Opening balance −$8.78" (Hyperliquid's test network, 24 Dec 2026): the wallet couldn't be read, so it was missing from the total, and
  // what came into it still counted as money that came in.
  it.each([
    ['the whole wallet', no, '1000'],
    ['one coin of it', ok({ rows: [{ symbol: 'ETH', token: null, amount: '0' }], unread: ['USDC'] }), '1000'],
    ['nothing of it', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '500' }], unread: [] }), '1500'],
  ])('counts no move of what it leaves out: %s', async (_what, coins, deposits) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const at = Date.now() - 3 * 86_400_000;
    const row = { id: 'x', hash: '0x2', at, network: 'Base Sepolia', asset: 'USDC', amount: '500', way: 'in', with: '0xben', sure: true };
    const rows = [{ ...row, failed: false, link: null }];
    w.answers.set('passage', ok({ network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows, costs: [] }));
    w.answers.set('wallet', coins);
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const { change } = await load('./then');
    expect(change('1W', 'everything').read()).toMatchObject({ value: { from: '0', deposits, trading: '20.5' } });
  });
  // Catches: "Opening balance $9,996.46" for some seconds after $5 was sent, where it was $10,001.54 (the beta, 25 Dec 2026): the wallet is read more
  // often than the list of what moved in it.
  it('says one and the same of the days before a payment while its list doesn’t have it yet', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const at = Date.now() - 3 * 86_400_000;
    const base = { hash: '0x2', at, network: 'Base Sepolia', asset: 'USDC', with: '0xben', sure: true, failed: false, link: null };
    const came = { ...base, id: 'x', amount: '500', way: 'in' };
    const passage = (rows: unknown[]) => ok({ network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows, costs: [] });
    const lies = (amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
    w.answers.set('passage', passage([came]));
    w.answers.set('wallet', lies('500'));
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const [{ change }, { have }] = [await load('./then'), await load('./index')];
    const reading = (start: string) => [...w.readings].find(([key]) => key.startsWith(start))![1];
    const before = { value: { from: '0', deposits: '1500', withdrawals: '0', trading: '20.5' } };
    expect(change('1W', 'everything').read()).toMatchObject(before);

    reading('next-wallet:').set(lies('495'));
    expect(have.read()).toMatchObject({ value: { everything: '1515.5' } });
    expect(change('1W', 'everything').read()).toMatchObject(before);
    reading('next-passage:').set(
      passage([{ ...came }, { ...base, id: 'y', hash: '0x3', at: Date.now() - 60_000, amount: '5', way: 'out' }]),
    );
    expect(change('1W', 'everything').read()).toMatchObject({
      value: { from: '0', to: '1515.5', deposits: '1500', withdrawals: '-5', trading: '20.5' },
    });
  });
  it('says that it doesn’t know what changed when a list is silent', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('next-arrivals:0xann', no);
    const { change } = await load('./then');
    expect(change('1W', 'everything').read()).toEqual({ is: 'unknown', why: 'Your deposits at the exchange couldn’t be read.' });
  });

  // Catches: Home without its line for everybody because the moves on one network that holds nothing couldn't be read (#17416), and a deposit
  // out of that very network told as money from outside.
  it('leaves out a silent network that holds nothing, back to the last time money went anywhere, and books no statement', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('passage', no);
    w.answers.set('wallet', ok({ rows: [{ symbol: 'ETH', token: null, amount: '0' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const [then, { moneyWith }] = [await load('./then'), await openStatements()];
    const why = 'Your wallet transfers on Base Sepolia couldn’t be read';
    // the deposit of five days ago may have come from there, so nothing is said about the time before it
    const worth = then.worth('1W', 'everything').read();
    expect('value' in worth && worth.value.map((one) => one.v)).toEqual([1000, 1020.5]);
    expect(then.change('1W', 'everything').read()).toEqual({ is: 'unknown', why: `${why}.` });
    expect(then.pastFor('1W everything').read()).toMatchObject({ value: { note: `${why}, so it isn’t counted here.` } });
    expect(moneyWith().statements.read()).toEqual({ is: 'unknown', why: `${why}.` });
  });
  // Catches: "Correction −$11,848.56" and a month that begins under zero (the beta, 27 Dec 2026): the exchange paid into the person's own wallet, the
  // money went on from there, and the wallet's list begins later or lost it. Then the way in counted alone. Nothing but the figures shows it.
  it.each([
    ['begins later', 3, [400, 420.5], 'Earlier wallet transfers on Base Sepolia aren’t listed.'],
    ['lost it', null, [400, 400, 420.5], 'Some outgoing dollars aren’t in your history, so your balance then may have been higher.'],
  ])('counts nothing back past a payment to an empty wallet whose list %s', async (_what, days, line, why) => {
    // within a week of a new month the month before it is over, and its note also says with which moment it ends
    onTestFinished(() => void vi.useRealTimers());
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    account('0xann', 'ann', '420.5');
    history('0xann');
    const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const known = (...of: [number, string][]) => ({ known: true, value: of.map(([n, value]) => ({ at: ago(n), value })) });
    const pnl = known([6.9, '0'], [3.5, '0'], [2, '0'], [0, '20.5']);
    const record = ok({ pnl, accountValue: known([6.9, '0'], [3.5, '400'], [2, '400'], [0, '420.5']) });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    const fees = { fee: { known: true, value: '0' }, networkFee: { known: true, value: '1' } };
    const left = { nonce: '1', asset: 'USDC', amount: '600', destination: '0xann', status: 'done', askedAt: ago(4), ...fees };
    w.answers.set('next-withdrawals:0xann', ok([left]));
    const from = days === null ? 0 : Date.parse(ago(days));
    w.answers.set('passage', ok({ network: 'Base Sepolia', chainId: 84532, from, coins: null, rows: [], costs: [] }));
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    // the first month was kept while the list still told all of it
    w.answers.set('months', ok({ opening: { at: ago(6.9), value: '0', made: '0', prices: [] }, months: [] }));
    const [then, { moneyWith }] = [await load('./then'), await openStatements()];
    const worth = then.worth('1W', 'everything').read();
    expect('value' in worth && worth.value.map((one) => one.v)).toEqual(line);
    expect(then.change('1W', 'everything').read()).toEqual({ is: 'unknown', why });
    const now = moneyWith().statements.read();
    if (!('value' in now)) throw new Error(now.is);
    const first = now.value.at(-1)!;
    expect([first.start, first.note, now.value.some((one) => one.corrected)]).toEqual(['400', why, false]);
  });
  // Catches: "Your first month begins when money comes in" for somebody who has money, for as long as one of their networks is silent.
  it('says why a first month can’t be told, instead of that no money ever came', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('wallet', no);
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const at = new Date(Date.now() - 6.9 * 86_400_000).toISOString();
    w.answers.set('months', ok({ opening: { at, value: '250', made: '0', prices: [] }, months: [] }));
    const { moneyWith } = await openStatements();
    expect(moneyWith().statements.read()).toEqual({
      is: 'unknown',
      why: 'Your wallet on Base Sepolia couldn’t be read, so it isn’t counted here.',
    });
  });
  // Catches: "Your first month begins when money comes in" under the $10,000 of everybody who has just got their play money.
  it('says of a new account with money that its first month has only just begun', async () => {
    account('0xann', 'ann', '10000');
    history('0xann');
    w.answers.set('next-arrivals:0xann', ok([]));
    // both lines of the record have the same moments
    const moments = [5_000, 0].map((ago) => new Date(Date.now() - ago).toISOString());
    const line = (value: string) => ({ known: true, value: moments.map((at) => ({ at, value })) });
    for (const range of ['day', 'week', 'month', 'all'])
      w.answers.set(`perps-account-history:0xann:${range}`, ok({ pnl: line('0'), accountValue: line('10000') }));
    const up = { venue: { id: 'v', displayName: 'Practice', practice: true }, chainId: 84532, deposit: null };
    w.venueSays.set({ value: up, at: 1 });
    const { moneyWith } = await openStatements();
    expect(moneyWith().statements.read()).toEqual({ is: 'unknown', why: 'Your first month has only just begun.' });
  });
  it.each([
    ['holds something', ok({ rows: [{ symbol: 'ETH', token: null, amount: '1' }], unread: [] })],
    ['has a coin that can’t be read', ok({ rows: [], unread: ['USDC'] })],
    ['can’t be read at all', no],
  ])('knows nothing of the past where the silent network %s', async (_what, coins) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('passage', no);
    w.answers.set('wallet', coins);
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const { worth } = await load('./then');
    expect(worth('1W', 'everything').read()).toMatchObject({ is: 'unknown' });
  });
  // Catches: "Trading made, 10 Dec to today +$43,844.45" over days that came to +$44,759.18, because the days began only where the line of worth does.
  it('has a day for everything that was booked, so the days come to the sum over them', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const paid = (days: number, amount: string) => ({
      paymentId: `paid-${days}`,
      symbol: 'ETH-PERP',
      side: 'long',
      size: '1',
      markPrice: null,
      rate: '0.0001',
      amount,
      asset: 'USDC',
      periodAt: new Date(Date.now() - days * 86_400_000).toISOString(),
    });
    w.answers.set('next-funding-all:0xann', ok([paid(1, '-3.25'), paid(12, '-2.5')]));
    const came = {
      arrivalId: '1:0x1',
      kind: 'deposit',
      asset: 'USDC',
      amount: '1000',
      arrivedAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    };
    w.answers.set('next-arrivals:0xann', ok([came]));
    const { moneyWith } = await load('./rooms');
    const money = moneyWith(),
      [days, weeks, all] = [money.days!('ALL').read(), money.days!('ALL', 'week').read(), money.activity({}).read()];
    if (!('value' in days) || !('value' in weeks) || !('value' in all)) throw new Error('nothing is known');
    expect(all.value.sums?.earned).toBe('-5.75');
    expect([days.value.at(-1)!.soFar, weeks.value.at(-1)!.soFar]).toEqual(['-5.75', '-5.75']);
    // and it begins there: the deposit of 40 days ago booked nothing, and would stand over weeks of empty days
    expect(days.value[0]).toMatchObject({ booked: '-2.5' });
    // a range that begins after it still begins there
    const week = money.days!('1W').read();
    expect('value' in week && week.value.at(-1)!.soFar).toBe('-3.25');
  });
  // Catches: an old unconfirmed charge erasing the calendar or presenting the other fees as a complete total.
  it('keeps the Activity calendar and flags only the affected dates and weeks', async () => {
    account('0xann', 'ann', '1000');
    history('0xann');
    const cost = { network: 'Test', asset: 'USDC', failed: false };
    const costs = [
      { ...cost, hash: '0xa', amount: null, at: Date.now() - 12 * 86400000 },
      { ...cost, hash: '0xb', amount: '1.23', at: Date.now() - 86400000 },
    ];
    w.answers.set('passage', ok({ network: 'Test', chainId: 84532, from: 0, coins: null, rows: [], costs }));
    const { drawn, moneyWith } = await load('./rooms');
    const page = drawn.read();
    if (!('value' in page)) throw new Error('Activity did not load');
    expect(page.value.days[0]).toMatchObject({ missingFees: 1 });
    expect(page.value.days.at(-2)).toMatchObject({ fees: '-1.23', booked: '-1.23' });
    expect(page.value.weeks.filter((day) => day.missingFees)).toHaveLength(1);
    // Catches: Search refusing every past period over that one charge, while Activity showed them all (#23192).
    expect(moneyWith().days!('ALL').read()).toMatchObject({ is: 'known', value: page.value.days });
    expect(moneyWith().days!('ALL', 'week').read()).toMatchObject({ is: 'known', value: page.value.weeks });
    expect(moneyWith().activity({}).read()).toMatchObject({ value: { sums: { missingFees: 1, fees: '-1.23', funding: '0' } } });
    expect(
      moneyWith()
        .activity({ from: Date.now() - 2 * 86400000 })
        .read(),
    ).toMatchObject({ value: { sums: { fees: '-1.23' } } });
  });

  // Catches: a calendar of what each day made going blank because the list of deposits didn't answer, which no day's result needs.
  it('still says what each day made while only the deposits are silent', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('next-arrivals:0xann', no);
    const { moneyWith } = await load('./rooms');
    const money = moneyWith();
    expect(money.days!('1M').read()).toMatchObject({ is: 'known' });
    expect(money.years!.read().is).toBe('unknown');
  });

  // Catches: a chart fetching the statement file, or the command box never finding any months until Money has opened.
  it('brings statements on the first direct request, even for someone who only uses search', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { moneyWith, monthly } = await load('./rooms');
    const money = moneyWith();
    const fetch = vi.spyOn(monthly, 'get');
    const behind = vi.fn(() => money.preparedStatements!.read().is);
    onTestFinished(money.preparedStatements!.watch(behind));
    await vi.dynamicImportSettled();
    expect(behind).not.toHaveBeenCalled();
    expect(money.preparedStatements!.read()).toEqual({ is: 'loading' });
    expect(money.days!('1M').read()).toMatchObject({ is: 'known' });
    expect(fetch).not.toHaveBeenCalled();
    expect(monthly.here()).toBeNull();
    expect(money.statements.read()).toEqual({ is: 'loading' });
    expect(fetch).toHaveBeenCalledOnce();
    await monthly.get();
    expect(monthly.here()).not.toBeNull();
    expect(money.statements.read().is).toBe('known');
    expect(behind.mock.results[0]?.value).toBe('known');
    expect(money.preparedStatements!.read()).toEqual(money.statements.read());
  });

  // Catches: "Still reading your months…" for as long as the exchange holds back the past price of one coin they traded (#23303).
  it('stops waiting for a past price that doesn’t come, says why, and tells the month once it is there', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', '620.5');
    history('0xann');
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' } };
    const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
    w.answers.set('b:0xann', ok([lies('USDC', '620.5'), lies('HYPE', '10')]));
    const rest = { venueClientOrderId: null, symbol: 'HYPE-USDC', role: 'taker', venueFee: '0', builderFee: '0', feeAsset: 'USDC' };
    const filledAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '40', amount: '10', realisedPnl: null, filledAt };
    w.answers.set('next-fills-all:0xann', { ...ok([bought]), at: Date.now() });
    const { moneyWith } = await openStatements();
    const { statements } = moneyWith();
    const key = 'next-past:HYPE-USDC 1d';
    const says = (answer: object) => {
      w.answers.set(key, answer as never);
      w.readings.get(key)?.set(answer as never);
    };
    // it is on its way, or the exchange holds it back (`answered`)
    says({ data: null, failure: null, at: 0 });
    expect(statements.read()).toEqual({ is: 'loading' });
    vi.setSystemTime(Date.now() + 5_900);
    expect(statements.read()).toEqual({ is: 'loading' });
    vi.setSystemTime(Date.now() + 100);
    expect(statements.read()).toEqual({ is: 'unknown', why: 'The price of HYPE before then is unknown.' });
    alwaysAt('HYPE-USDC', '40');
    says(w.answers.get(key)!);
    expect(statements.read()).toMatchObject({ is: 'known', value: [{ id: '2026-12', running: true }] });
  });

  // Catches: "Still reading what moved…" and "Still reading your tax reports…" for as long as the exchange holds back one past price (#23337).
  it('lists what moved without a past price that doesn’t come, says what isn’t known, and fills it in once it is there', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', '620.5');
    history('0xann');
    w.tickers = { 'HYPE-USDC': { mark: '40', last: '40', changePct: '0' } };
    const filledAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
    // its fee was taken in another coin, so only that coin's past price says what it cost
    const rest = { venueClientOrderId: null, symbol: 'ETH-USDC', role: 'taker', builderFee: '0', realisedPnl: null, filledAt };
    const bought = { ...rest, fillId: 'a', side: 'buy', price: '40', amount: '10', venueFee: '0.1', feeAsset: 'HYPE' };
    w.answers.set('next-fills-all:0xann', { ...ok([bought]), at: Date.now() });
    const arrivedAt = new Date(Date.now() - 4 * 86_400_000).toISOString();
    w.answers.set('next-arrivals:0xann', ok([{ arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt }]));
    const { moneyWith } = await load('./rooms');
    const money = moneyWith();
    const key = 'next-past:HYPE-USDC 1d';
    const says = (answer: object) => {
      w.answers.set(key, answer as never);
      w.readings.get(key)?.set(answer as never);
    };
    const [moves, all, years] = [money.activity({ what: 'money' }), money.activity({}), money.years!];
    says({ data: null, failure: null, at: 0 });
    expect([moves.read(), all.read(), years.read()]).toEqual(Array(3).fill({ is: 'loading' }));
    vi.setSystemTime(Date.now() + 5_900);
    expect([moves.read(), years.read()]).toEqual(Array(2).fill({ is: 'loading' }));
    vi.setSystemTime(Date.now() + 100);
    expect(moves.read()).toMatchObject({ is: 'known', value: { lines: [{ amount: '1000' }], sums: { in: '1000' } } });
    const now = all.read();
    if (!('value' in now)) throw new Error(now.is);
    // what the fee was worth isn't known, and is never shown as nothing
    expect(now.value.lines.find((one) => one.what === 'trade')).toMatchObject({ fee: null });
    expect(years.read()).toEqual({
      is: 'unknown',
      why: expect.stringMatching(/^The price of HYPE on .* is unknown, so the fees have no total\.$/),
    });
    alwaysAt('HYPE-USDC', '40');
    says(w.answers.get(key)!);
    expect(years.read()).toMatchObject({ is: 'known', value: [{ id: '2026', fees: '-4' }] });
    expect(all.read()).toMatchObject({ is: 'known', value: { sums: { in: '1000', fees: '-4' } } });
  });

  // Catches: a second person seeing the first person's month as that file arrives.
  it('reads the months for the person here when they arrive', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { moneyWith, monthly } = await load('./rooms');
    const money = moneyWith();
    expect(monthly.here()).toBeNull();
    const arrived = new Promise<void>((resolve) => {
      onTestFinished(money.statements.watch(resolve));
    });
    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    await arrived;
    expect(monthly.here()).not.toBeNull();
    expect(money.statements.read()).toEqual({ is: 'loading' });
    w.userId.set('ann');
    w.owner.set({ address: '0xann', unknown: false });
    expect(money.statements.read()).toMatchObject({
      is: 'known',
      value: expect.arrayContaining([expect.objectContaining({ end: '1020.5' })]),
    });
  });

  // Catches: the list, the days or the people of the last person who used this browser on the screen of the next one.
  it('opens the money rooms only to the person they belong to, and names the list that is silent', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { moneyWith } = await openStatements();
    const money = moneyWith();
    const list = money.activity({ what: 'money' });
    expect(money.activity({ what: 'money' })).toBe(list);
    expect(list.read()).toMatchObject({ is: 'known', value: { lines: [{ amount: '1000' }], sums: { in: '1000', net: '1000' }, gaps: [] } });
    expect(money.moves.read()).toMatchObject({ value: [{ kind: 'receive', state: 'arrived' }] });

    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    const rooms = [
      list,
      money.moves,
      money.people,
      money.ways,
      money.statements,
      money.years!,
      money.days!('1M'),
      money.results('1M'),
      money.fees,
    ];
    for (const one of rooms) expect(one.read().is).toBe('loading');
    expect(await money.file({ activity: {} })).toMatchObject({ refused: 'money.unread' });
  });
  // Catches: the whole line of what everything was worth gone because one place keeps no past, and that place's money of now printed as
  // the money of then on a statement.
  it('counts Spending as it is now and says so, and leaves it out of a statement', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const heldAt = { label: 'Partner', asOf: new Date().toISOString() };
    w.answers.set('next-money-spaces:ann', ok([{ assetId: 'USDC', balance: '300', heldAt }]));
    w.answers.set('next-money-partner-holds:ann', ok({ held: false }));
    w.answers.set('next-money-own-moves:ann', ok([]));
    w.answers.set('next-money-spent:ann', ok({ rows: [], more: false }));
    w.answers.set('next-money-pay-yourself:ann', ok({ payIn: { unset: 'not_set' }, partnerFee: null, credits: [] }));
    const [then, { moneyWith }] = [await load('./then'), await openStatements()];
    const [change, worth] = [then.change('1W', 'everything').read(), then.worth('1W', 'everything').read()];
    expect(change).toMatchObject({
      is: 'known',
      value: {
        from: '300',
        to: '1320.5',
        deposits: '1000',
        trading: '20.5',
        note: expect.stringContaining('Spending is shown at its current balance'),
      },
    });
    expect('value' in worth && worth.value.map((one) => one.v)).toEqual([300, 1300, 1320.5]);
    expect(then.change('1W', 'trading').read()).toMatchObject({ value: { to: '1020.5' } });
    const { statements } = moneyWith();
    // the bank is asked what lay there when each month began, and doesn't say
    expect(statements.read().is).toBe('loading');
    const [asked] = [...w.readings.keys()].filter((key) => key.startsWith('next-money-spending-past:'));
    w.readings.get(asked!)!.set(no);
    const now = statements.read();
    if (!('value' in now)) throw new Error(now.is);
    expect(now.value[0]).toMatchObject({ end: '1020.5', note: expect.stringContaining('Spending isn’t included') });
    // Catches: the statement omits why a transfer to Spending appears as money out (#17645).
    expect(now.value[0]!.note).toContain('as an outflow');
    expect('value' in change && change.value.note).not.toContain('as an outflow');
    expect(now.value.at(-1)!.start).toBe('0');

    // Catches: a month that ends on another sum than "Everything you have", though the bank knows what lay in Spending.
    const moments = asked!.split(':')[1]!.split(' ').map(Number);
    const came = (at: number) => (at === Math.min(...moments) ? '0' : '300');
    const said = moments.map((at) => ({ at: new Date(at).toISOString(), assets: [{ assetId: 'USDC', came: came(at), left: '0' }] }));
    w.readings.get(asked!)!.set(ok({ held: true, moments: said }));
    const again = statements.read();
    if (!('value' in again)) throw new Error(again.is);
    expect(again.value[0]).toMatchObject({ end: '1320.5' });
    expect(again.value[0]!.note ?? '').not.toContain('Spending');
    expect(again.value.at(-1)).toMatchObject({ start: '0' });
    expect(again.value.map((one) => Number(one.in)).reduce((x, y) => x + y)).toBe(1300);

    // Catches: "Went out −$300.00" on a page just opened, because the balance of Spending couldn't be read and was taken for nothing.
    w.answers.set(asked!, ok({ held: true, moments: said }));
    w.answers.set('next-money-spaces:ann', no);
    w.readings.clear();
    reload();
    const blind = (await openStatements()).moneyWith().statements.read();
    if (!('value' in blind)) throw new Error(blind.is);
    expect(blind.value[0]).toMatchObject({
      out: now.value[0]!.out,
      end: '1020.5',
      note: expect.stringContaining('Spending couldn’t be read'),
    });

    // Catches: "Came in +$300.00" from nobody in a month that is over, because one list that says it was the person's own move is silent.
    const [from, to] = [new Date(Date.now() - 6 * 86_400_000).toISOString(), new Date(Date.now() - 86_400_000).toISOString()];
    const sums = { start: '0', in: '1000', out: '-300', apart: '0', trading: '0', coins: '0', funding: '0', fees: '0', corrected: '0' };
    const over = { id: from.slice(0, 7), from, to, ...sums, end: '700', made: '0', prices: [], note: null };
    w.answers.set('months', ok({ opening: { at: from, value: '0', made: '0', prices: [] }, months: [over] }));
    w.answers.set('next-money-spaces:ann', ok([{ assetId: 'USDC', balance: '300', heldAt }]));
    w.answers.set('next-money-own-moves:ann', no);
    w.readings.clear();
    reload();
    const alone = (await openStatements()).moneyWith().statements.read();
    if (!('value' in alone)) throw new Error(alone.is);
    expect(alone.value).toMatchObject([{ in: '1000', out: '-300', end: '700' }]);
    expect([...w.readings.keys()].some((key) => key.startsWith('next-money-spending-past:'))).toBe(false);
  });
  // Catches: "Some outgoing dollars aren’t in your history" for somebody who took $100 back from Spending into their other wallet (#23213).
  it('tells the month of the open wallet right when money went from Spending to another wallet of theirs', async () => {
    // one month, whatever day it is
    onTestFinished(() => void vi.useRealTimers());
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const heldAt = { label: 'Partner', asOf: new Date().toISOString() };
    const sentAt = new Date(Date.now() - 3_600_000).toISOString();
    const to = { wallet: `0x${'b2'.repeat(20)}`, deliveryTx: `0x${'f'.repeat(64)}`, partner: 'sim', partnerRef: null, partnerFee: '1' };
    const rest = { depositTx: null, depositConfirmed: false, depositAt: null, createdAt: sentAt, sentAt };
    w.answers.set(
      'next-money-own-moves:ann',
      ok([{ id: 'm1', direction: 'out', status: 'sent', assetId: 'USDC', amount: '100', ...to, ...rest }]),
    );
    w.answers.set('next-money-spaces:ann', ok([{ assetId: 'USDC', balance: '200', heldAt }]));
    w.answers.set('next-money-partner-holds:ann', ok({ held: false }));
    w.answers.set('next-money-spent:ann', ok({ rows: [], more: false }));
    w.answers.set('next-money-pay-yourself:ann', ok({ payIn: { unset: 'not_set' }, partnerFee: null, credits: [] }));
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.answers.set('passage', ok({ network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows: [], costs: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const { statements, activity } = (await openStatements()).moneyWith();
    statements.read();
    const [asked] = [...w.readings.keys()].filter((key) => key.startsWith('next-money-spending-past:'));
    const moments = asked!.split(':')[1]!.split(' ').map(Number);
    const lay = (at: number) => (at === Math.min(...moments) ? { came: '0', left: '0' } : { came: '300', left: '100' });
    const said = moments.map((at) => ({ at: new Date(at).toISOString(), assets: [{ assetId: 'USDC', ...lay(at) }] }));
    w.readings.get(asked!)!.set(ok({ held: true, moments: said }));
    const now = statements.read();
    if (!('value' in now)) throw new Error(JSON.stringify(now));
    const sum = (line: 'in' | 'out' | 'apart' | 'fees') => now.value.reduce((all, one) => all + Number(one[line] ?? 0), 0);
    expect([sum('in'), sum('out'), sum('apart'), sum('fees')]).toEqual([1300, 0, -99, -1]);
    expect(now.value[0]).toMatchObject({ end: '1220.5' });
    expect(now.value.map((one) => one.note ?? '').join()).not.toContain('outgoing');
    const lines = activity().read();
    if (!('value' in lines)) throw new Error(lines.is);
    expect(lines.value.lines.find((one) => one.id === 'spending:m1')).toMatchObject({
      words: 'USDC moved to your wallet 0xb2b2…b2b2',
      amount: '99',
    });
  });
  // Catches: "You have now $9,719.81" beside "Everything you have $9,718.81": a first dollar in Spending that came from outside counted twice.
  it.each(['1', '0.4', '300'])('ends a month on everything they have with %s in Spending that somebody else paid in', async (balance) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const heldAt = { label: 'Partner', asOf: new Date().toISOString() };
    w.answers.set('next-money-spaces:ann', ok([{ assetId: 'USDC', balance, heldAt }]));
    w.answers.set('next-money-partner-holds:ann', ok({ held: false }));
    w.answers.set('next-money-own-moves:ann', ok([]));
    w.answers.set('next-money-pay-yourself:ann', ok({ payIn: { unset: 'not_set' }, partnerFee: null, credits: [] }));
    w.answers.set('next-money-spent:ann', ok({ rows: [], more: false }));
    const { statements } = (await openStatements()).moneyWith();
    expect(statements.read().is).toBe('loading');
    const [asked] = [...w.readings.keys()].filter((key) => key.startsWith('next-money-spending-past:'));
    const moments = asked!.split(':')[1]!.split(' ').map(Number);
    const came = (at: number) => (at === Math.min(...moments) ? '0' : balance);
    const said = moments.map((at) => ({ at: new Date(at).toISOString(), assets: [{ assetId: 'USDC', came: came(at), left: '0' }] }));
    w.readings.get(asked!)!.set(ok({ held: true, moments: said }));
    const now = statements.read();
    if (!('value' in now)) throw new Error(now.is);
    expect(Number(now.value[0]!.end)).toBe(1020.5 + Number(balance));
    expect(Number(now.value.at(-1)!.start)).toBe(0);
    expect(now.value.map((one) => Number(one.in)).reduce((x, y) => x + y)).toBe(1000 + Number(balance));
  });
  // Catches: "Nothing has happened yet" for somebody who paid their rent and a coffee, and another list on their second device.
  it('tells every payment from Spending once, the same wherever they open it, and says so where that list can’t be read', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const heldAt = { label: 'Partner', asOf: new Date().toISOString() };
    const minutes = (ago: number) => String(Date.now() - ago * 60_000);
    const paid = { asset: 'USDC', waits: '0', reference: null };
    const rows = [
      {
        ...paid,
        id: 'card:1:a',
        kind: 'card',
        atMs: minutes(1),
        name: 'Corner Café',
        cents: '450',
        gone: '0',
        waits: '450',
        stage: 'held',
      },
      {
        ...paid,
        id: 'bill:7',
        kind: 'bank',
        atMs: minutes(2),
        name: 'Rent',
        cents: '21000',
        gone: '21000',
        stage: 'paid',
        reference: 'JAN',
      },
    ];
    const its = (spent: unknown) => {
      w.readings.clear();
      w.answers.set('next-money-spaces:ann', ok([{ assetId: 'USDC', balance: '85.5', heldAt }]));
      w.answers.set('next-money-partner-holds:ann', ok({ held: true }));
      w.answers.set('next-money-own-moves:ann', ok([]));
      w.answers.set('next-money-pay-yourself:ann', ok({ payIn: { unset: 'not_set' }, partnerFee: null, credits: [] }));
      w.answers.set('next-money-spent:ann', spent);
    };
    const seen = async () => {
      const { moneyWith } = await load('./rooms');
      await (await load('./lists')).spentWords.get();
      const now = moneyWith().activity().read();
      if (!('value' in now)) throw new Error(now.is);
      return {
        lines: now.value.lines.map((one) => [one.id, one.words, one.amount, one.state]),
        missing: [...(now.value.coming ?? []), ...(now.value.gaps ?? [])],
      };
    };
    its(ok({ rows, more: false }));
    const first = await seen();
    expect(first.lines.slice(0, 2)).toEqual([
      ['spent:card:1:a', 'Payment to Corner Café', '-4.5', 'on its way'],
      ['spent:bill:7', 'Paid Rent', '-210', 'done'],
    ]);
    // A second device, or a new phone: a page that knows nothing of the one before.
    reload();
    expect(await seen()).toEqual(first);
    reload();
    its(no);
    const unread = await seen();
    expect(unread.lines.some(([id]) => String(id).startsWith('spent:'))).toBe(false);
    expect(unread.missing.join()).toContain('Your card and bank payments couldn’t be read');
    reload();
    its(ok({ rows, more: true }));
    expect((await seen()).missing.join()).toContain('Only your last 2 card and bank payments are listed');
  });
  // Catches: a file with the next person's entries if they sign in while the spreadsheet code loads.
  it('refuses an export across a change of account', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { moneyWith } = await load('./rooms');
    const money = moneyWith();
    const file = money.file({ activity: {} });
    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    account('0xben', 'ben', '1020.5');
    history('0xben');
    expect(await file).toMatchObject({ refused: 'money.unread' });
    expect(await money.file({ activity: {} })).toHaveProperty('text');
  });

  // Catches: a statement of money that isn't real handed to somebody who can't know it, and one of real money that says it isn't.
  it('says in a file that the money isn’t real, exactly where it isn’t', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { moneyWith } = await openStatements();
    const money = moneyWith();
    const listed = money.statements.read();
    if (!('value' in listed)) throw new Error(listed.is);
    const month = listed.value[0]!.id;
    const texts = async () => {
      const files = await Promise.all([money.file({ activity: {} }), money.file({ statement: month })]);
      return files.map((one) => ('text' in one ? one.text : one.refused));
    };
    const its = 'isn’t real money';
    for (const text of await texts()) {
      expect(text).toContain('USD');
      expect(text).not.toContain(its);
    }
    const venue = { id: 'practice', displayName: 'Practice', practice: true };
    w.venueSays.set({ value: { venue, chainId: 84532, deposit: null }, at: 1 });
    for (const text of await texts()) {
      expect(text.trimEnd().split('\r\n').at(-1)).toContain(its);
      expect(text).not.toContain('Practice');
    }
    w.venueSays.set({ missing: 'unread', why: 'No answer.' });
    expect(await texts()).toEqual(['money.unread', 'money.unread']);
  });
  it('shows the lines it has and names what is missing, but books no day from half a list', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('next-fills-all:0xann', no);
    const { moneyWith } = await openStatements();
    const money = moneyWith();
    const why = 'Your trades at the exchange couldn’t be read';
    expect(money.activity().read()).toMatchObject({
      is: 'known',
      value: { lines: [{ amount: '1000' }], sums: null, coming: [why], gaps: [] },
    });
    for (const one of [money.days!('1M'), money.years!, money.results('1M'), money.statements])
      expect(one.read()).toEqual({ is: 'unknown', why: `${why}.` });
  });
  // Catches: two shop payments that no line told of, under sums that stood as whole, while the network's reader was hours behind (#23360).
  it('says from when the wallet’s lines are missing while its network is read late, and adds nothing up', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { moneyWith } = await openStatements();
    const { clockTime, dayDate } = await import('../../../shared/time');
    const passage = { network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows: [], costs: [] };
    const money = moneyWith();
    const [all, moves, trades] = [money.activity(), money.activity({ what: 'money' }), money.activity({ what: 'trades' })];
    const behindSince = Date.now() - 3 * 86_400_000;
    all.read();
    const list = [...w.readings].find(([key]) => key.startsWith('next-passage:'))![1];
    list.set(ok({ ...passage, behindSince }));
    const why = `Your wallet transfers on Base Sepolia since ${dayDate(behindSince)}, ${clockTime(behindSince)} are still loading`;
    for (const one of [all, moves]) expect(one.read()).toMatchObject({ is: 'known', value: { sums: null, coming: [why] } });
    // what the trades come to is the exchange's alone, and so is the calendar
    expect(money.days!('1M').read().is).toBe('known');
    expect(trades.read()).toMatchObject({ value: { sums: { earned: expect.any(String) } } });

    list.set(ok(passage));
    for (const one of [all, moves]) {
      expect(one.read()).toMatchObject({ value: { sums: { in: '1000' } } });
      expect(one.read()).not.toHaveProperty('value.coming');
    }
  });
  // Catches: a failed list of withdrawals or of what was sent told as "nothing left trading", so that profit already taken out was offered again (#19651).
  it('knows what left trading only once the exchange’s lists of it are read', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const [{ leftRead }, { moneyWith }] = [await load('./lists'), await load('./rooms')];
    expect(leftRead.read()).toBe(true);
    const nothing = { data: null, failure: null, at: 0 };
    for (const list of ['next-withdrawals:0xann', 'next-departures:0xann']) {
      const reading = w.readings.get(list)!;
      reading.set(no);
      expect([moneyWith().moves.read().is, leftRead.read()]).toEqual(['known', false]);
      reading.set(nothing);
      expect(leftRead.read()).toBe(false);
      reading.set(ok([]));
      expect(leftRead.read()).toBe(true);
    }
  });
  // Catches: "Funding $0.00" for the minutes in which the exchange has taken an hour and not published its rate (#21876).
  it('tells funding whose rate isn’t published as pending, and its amount by itself when it is', async () => {
    const HOUR = 3_600_000;
    const hour = Math.floor(Date.now() / HOUR) * HOUR;
    const at = new Date(hour).toISOString();
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const waiting = { data: { value: [], pendingFrom: at }, failure: null, at: hour + 60_000 };
    w.answers.set('next-funding:0xann', waiting);
    const { drawn, moneyWith } = await load('./rooms');
    const money = moneyWith();
    const [all, only] = [money.activity({}), money.activity({ what: 'funding' })];
    const stop = [drawn, all, only].map((one) => one.watch(() => undefined));
    const words = `Funding for ${clockTime(hour)}`;
    const line = { words, at: hour, amount: null, effect: null, pending: true };
    const gap = `The amount of ${words.replace('F', 'f')} is pending, so the sums leave it out`;
    expect(only.read()).toMatchObject({ value: { lines: [line], sums: { pending: 1, funding: '0' }, gaps: [gap] } });
    expect(all.read()).toMatchObject({ value: { lines: expect.arrayContaining([expect.objectContaining(line)]), sums: { pending: 1 } } });
    const today = () => {
      const now = drawn.read();
      if (!('value' in now)) throw new Error('nothing is known');
      return now.value.days.at(-1);
    };
    expect(today()).toMatchObject({ pending: 1, funding: '0' });
    const reading = w.readings.get('next-funding:0xann')!;
    // another hour strikes before the first is published
    reading.set({ ...waiting, at: hour + HOUR + 60_000 });
    expect(only.read()).toMatchObject({ value: { lines: [{ words: `Funding since ${clockTime(hour)}` }] } });
    const paid = { paymentId: 'p1', symbol: 'BTC-PERP', side: 'long', size: '1', markPrice: null, rate: '0.0001', amount: '-1.25' };
    reading.set(ok([{ ...paid, asset: 'USDC', periodAt: at }]));
    const told = only.read();
    expect(told).toMatchObject({
      value: { lines: [{ words: 'BTC-PERP funding', amount: '-1.25' }], sums: { funding: '-1.25' }, gaps: [] },
    });
    expect('value' in told && told.value.sums).not.toHaveProperty('pending');
    expect(today()).toMatchObject({ funding: '-1.25' });
    expect(today()).not.toHaveProperty('pending');
    for (const end of stop) end();
  });
  // Catches: a list of BTC and its position say nothing of an hour that BTC owes, or a coin that wasn't held then says it owes one (#21903).
  it('tells funding that is pending in the list of each coin that was open then, and of no other', async () => {
    const HOUR = 3_600_000;
    const hour = Math.floor(Date.now() / HOUR) * HOUR;
    const fill = (symbol: string, side: string, before: string, at: number) => ({
      fillId: `${symbol}${at}`,
      venueOrderId: `${symbol}${at}`,
      symbol,
      side,
      price: '100',
      amount: '1',
      positionBefore: before,
      venueFee: '0',
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: '0',
      role: 'taker',
      filledAt: new Date(at).toISOString(),
    });
    const fills = [
      fill('ETH-PERP', 'buy', '0', hour - 9_000),
      fill('SOL-PERP', 'buy', '0', hour - 8_000),
      fill('SOL-PERP', 'sell', '1', hour - 5_000),
      fill('BTC-PERP', 'buy', '0', hour - 3_000),
      fill('DOGE-PERP', 'buy', '0', hour + 1_000),
      // ended after the hour, so it paid for it
      fill('ETH-PERP', 'sell', '1', hour + 2_000),
    ];
    const held = (symbol: string) => ({ symbol, side: 'long', size: '1', entryPrice: '100', markPrice: '100', unrealisedPnl: '0' });
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('p:0xann:true', ok([held('BTC-PERP'), held('DOGE-PERP')]));
    w.answers.set('f:0xann:origins', ok(fills));
    w.answers.set('next-fills-all:0xann', { ...ok(fills), at: Date.now() });
    w.answers.set('next-funding:0xann', {
      data: { value: [], pendingFrom: new Date(hour).toISOString() },
      failure: null,
      at: hour + 60_000,
    });
    const { moneyWith } = await load('./rooms');
    const money = moneyWith();
    const pending = (ask: object) => {
      const one = money.activity({ what: 'funding', ...ask });
      const end = one.watch(() => undefined);
      const now = one.read();
      end();
      if (!('value' in now)) throw new Error('nothing is known');
      return now.value.sums?.pending ?? 0;
    };
    const coins = ['BTC', 'ETH', 'SOL', 'DOGE'];
    expect(coins.map((coin) => pending({ market: `${coin}-PERP` }))).toEqual([1, 1, 0, 0]);
    expect(coins.map((coin) => pending({ text: coin }))).toEqual([1, 1, 0, 0]);
    // the week of a position, as the desk asks for it
    expect(pending({ market: 'BTC-PERP', from: hour - 7 * 24 * HOUR })).toBe(1);
    expect(pending({})).toBe(1);
  });
  /** What the exchange lists of what came into the trading account, left it or was made in it. */
  const listsOfTrading = /^(f:0xann:origins|next-(arrivals|withdrawals|departures|own-moves|funding):0xann)$/;
  // Catches: "$0 came in" for twenty seconds on a page opened right after $10,000 came in: the balance had it, and the list from before it counted as whole.
  const costs = { venueFee: '0', builderFee: '0', feeAsset: 'USDC' };
  const trade = { symbol: 'BTC-PERP', side: 'sell', price: '20000', amount: '0.5', role: 'taker', ...costs };
  const [earlier, just] = [2 * 86_400_000, 5_000].map((ago) => () => new Date(Date.now() - ago).toISOString()) as [
    () => string,
    () => string,
  ];
  /** The 20.50 that `history` made, in the lists too. */
  function traded() {
    history('0xann');
    w.answers.set('f:0xann:origins', ok([{ ...trade, fillId: 'a', realisedPnl: '20.5', filledAt: earlier() }]));
    w.answers.set('next-funding:0xann', ok([]));
  }
  it.each([
    [
      'came in',
      '1520.5',
      'next-arrivals:0xann',
      () => ({ arrivalId: '1:0x2', kind: 'deposit', asset: 'USDC', amount: '500', arrivedAt: just() }),
      { in: '1500', out: '0', earned: '20.5' },
    ],
    [
      'went out',
      '420.5',
      'next-departures:0xann',
      () => ({ departureId: '1:0x2', kind: 'withdrawal', asset: 'USDC', amount: '600', fee: null, to: '0xsomebody', leftAt: just() }),
      { in: '1000', out: '-600', earned: '20.5' },
    ],
    [
      'was earned',
      '1060.5',
      'f:0xann:origins',
      () => ({ ...trade, fillId: 'c', realisedPnl: '40', filledAt: just() }),
      { in: '1000', out: '0', earned: '60.5' },
    ],
  ])('adds nothing up while the balance has what just %s and no list does', async (_what, dollars, list, line, sums) => {
    account('0xann', 'ann', dollars);
    traded();
    const [{ moneyWith }, then] = [await openStatements(), await load('./then')];
    const money = moneyWith();
    const all = money.activity({ what: 'all' });
    expect(all.read()).toMatchObject({ value: { sums: null, coming: ['Your latest transfers are still loading'] } });
    for (const one of [then.change('1D', 'everything'), then.change('ALL', 'trading'), then.worth('1D', 'everything'), money.statements])
      expect(one.read().is).toBe('loading');
    // and nobody waits for the list's next turn
    await Promise.resolve();
    expect(w.askedAgain).toContain('next-arrivals:0xann');
    expect(w.askedAgain).toContain('next-departures:0xann');

    const told = (w.readings.get(list)!.read() as { data: { value: object[] } }).data.value;
    w.readings.get(list)!.set(ok([line(), ...told]));
    expect(all.read()).toMatchObject({ value: { sums } });
    expect(all.read()).not.toHaveProperty('value.coming');
    expect(then.change('1D', 'everything').read().is).not.toBe('loading');
  });
  // Catches: "$0 came in" for twenty seconds after a deposit that came from outside: until the wallet's list said that it hadn't left the wallet, it was
  // told, and summed up, as moved between two places of their own.
  it.each([
    ['came from outside', 'in', 'USDC deposited', '1500'],
    ['left it', 'out', 'USDC moved to trading', '1000'],
  ])('sums nothing up until the wallet’s list says whether a deposit %s', async (_what, way, words, cameIn) => {
    account('0xann', 'ann', '1520.5');
    traded();
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    const up = { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit };
    w.venueSays.set({ value: up, at: 2 });
    w.answers.set('next-money-venue:ann', ok({ enabled: true, available: true, deposit }));
    const hash = `0x${'9'.repeat(64)}`;
    const came = { kind: 'deposit', asset: 'USDC', amount: '500', arrivedAt: just(), arrivalId: `84532:${hash}:0` };
    const before = (w.answers.get('next-arrivals:0xann') as { data: { value: object[] } }).data.value;
    w.answers.set('next-arrivals:0xann', ok([came, ...before]));
    const passage = { network: 'Test', chainId: 84532, from: 1, coins: null, rows: [], costs: [] };
    w.answers.set('passage', { ...ok(passage), at: Date.now() });
    const { moneyWith } = await load('./rooms');
    const money = moneyWith();
    const all = money.activity({ what: 'money' });
    expect(all.read()).toMatchObject({
      value: { lines: [{ amount: '500' }, {}], sums: null, coming: ['Your latest transfers are still loading'] },
    });
    // what trading made has nothing to do with it
    expect(money.activity({ what: 'trades' }).read()).toMatchObject({ value: { sums: { earned: '20.5' } } });
    const row = { hash, id: 'w', at: Date.now(), network: 'Test', asset: 'USDC', amount: '500', way: 'out', with: '0xdoor', sure: true };
    const rows = way === 'out' ? [{ ...row, failed: false, link: null }] : [];
    for (const [key, one] of w.readings)
      if (key.startsWith('next-passage:')) one.set({ ...ok({ ...passage, rows }), at: Date.now() + 20_000 });
    expect(all.read()).toMatchObject({ value: { lines: [{ words }, {}], sums: { in: cameIn, out: '0' } } });
  });
  // Catches: "still being read" for as long as the page is open, on an account with something in its past that no list of the exchange tells.
  it('waits for one new list and no longer where none explains what lies there, and not at all where that is old', async () => {
    account('0xann', 'ann', '1300');
    traded();
    let all = (await load('./rooms')).moneyWith().activity({ what: 'all' });
    expect(all.read()).toMatchObject({ value: { sums: null } });
    const reads = [...w.readings].filter(([key]) => listsOfTrading.test(key));
    expect(reads).toHaveLength(6);
    const readAt = (at: number) => reads.forEach(([, one]) => one.set({ ...(one.read() as object), at }));
    // our service gives a list out again for so long and says that it is new
    readAt(15_999);
    expect(all.read()).toMatchObject({ value: { sums: null } });
    readAt(16_000);
    expect(all.read()).toMatchObject({ value: { sums: { in: '1000', out: '0' } } });

    // $279.50 that no list has, and the exchange's own record knew them an hour ago already
    reload();
    w.readings.clear();
    const moments = [2, 1].map((ago) => new Date(Date.now() - ago * 3_600_000).toISOString());
    const hours = (value: string) => ({ known: true, value: moments.map((at) => ({ at, value })) });
    w.answers.set('perps-account-history:0xann:all', ok({ pnl: hours('20.5'), accountValue: hours('1300') }));
    all = (await load('./rooms')).moneyWith().activity({ what: 'all' });
    expect(all.read()).toMatchObject({ value: { sums: { in: '1000', out: '0' } } });
    // and the next deposit is noticed all the same
    account('0xann', 'ann', '1800');
    for (const key of ['b:0xann', 'perps-account-summary:0xann']) w.readings.get(key)!.set(w.answers.get(key));
    expect(all.read()).toMatchObject({ value: { sums: null } });
  });
  // Catches: "$0 came in" for ten seconds on an open page while the wallet already showed the $249 that somebody had sent.
  it('sums nothing up while dollars that somebody sent lie in the wallet and its list doesn’t tell of them', async () => {
    account('0xann', 'ann', '1020.5');
    traded();
    const lies = (amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
    w.answers.set('wallet', lies('0'));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit }, at: 2 });
    const passage = { network: 'Test', chainId: 84532, from: 1, coins: null, costs: [] };
    w.answers.set('passage', ok({ ...passage, rows: [] }));
    const all = (await load('./rooms')).moneyWith().activity({ what: 'money' });
    expect(all.read()).toMatchObject({ value: { sums: { in: '1000' } } });
    const reading = (of: string) => [...w.readings].find(([key]) => key.startsWith(of))!;
    reading('next-wallet:')[1].set(lies('249'));
    expect(all.read()).toMatchObject({ value: { sums: null, coming: ['Your latest transfers are still loading'] } });
    await Promise.resolve();
    expect(w.askedAgain).toEqual([reading('next-passage:')[0]]);
    const row = { hash: '0xa', id: 'w', at: Date.now(), network: 'Test', asset: 'USDC', amount: '249', way: 'in', with: '0xb', sure: true };
    reading('next-passage:')[1].set(ok({ ...passage, rows: [{ ...row, failed: false, link: null }] }));
    expect(all.read()).toMatchObject({ value: { sums: { in: '1249', out: '0' } } });
  });
  // Catches: "No transfers yet" for somebody who just paid five people, while the service behind the wallet's list still reads the network.
  it('says that newer transfers are missing until the wallet’s list has caught up', async () => {
    account('0xann', 'ann', '1020.5');
    traded();
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit: null }, at: 2 });
    const passage = { network: 'Base Sepolia', chainId: 84532, from: 1, coins: null, costs: [], rows: [] };
    w.answers.set('passage', ok({ ...passage, from: null, behindSince: null }));
    const money = (await load('./rooms')).moneyWith();
    const all = money.activity({ what: 'money' });
    const coming = ['Your wallet transfers on Base Sepolia are still loading'];
    expect(all.read()).toMatchObject({ value: { lines: [{ amount: '1000' }], sums: null, coming, gaps: [] } });
    // funding is on the exchange's list, and that one is whole
    expect(money.activity({ what: 'funding' }).read()).not.toHaveProperty('value.coming');
    expect(money.activity({ what: 'funding' }).read()).toMatchObject({ value: { sums: { funding: expect.any(String) } } });
    const reading = [...w.readings].find(([key]) => key.startsWith('next-passage:'))![1];
    reading.set({ data: null, failure: { message: 'Closed.' }, at: 3 });
    expect(all.read()).toMatchObject({ value: { coming: ['Your wallet transfers on Base Sepolia couldn’t be read'] } });
    reading.set(ok(passage));
    expect(all.read()).toMatchObject({ value: { sums: { in: '1000' } } });
    expect(all.read()).not.toHaveProperty('value.coming');
  });
  // Catches: half a minute of "still being read" for everybody who just got their play money: it is there from the start, and no list ever tells of it.
  it('doesn’t wait for a list of the play money that an account begins with, and does for what came after it', async () => {
    account('0xann', 'ann', '10000');
    traded();
    for (const key of ['next-arrivals:0xann', 'f:0xann:origins']) w.answers.set(key, ok([]));
    const moments = [just(), new Date().toISOString()];
    const line = (value: string) => ({ known: true, value: moments.map((at) => ({ at, value })) });
    w.answers.set('perps-account-history:0xann:all', ok({ pnl: line('0'), accountValue: line('10000') }));
    const up = { venue: { id: 'v', displayName: 'Practice', practice: true }, chainId: 84532, deposit: null };
    w.venueSays.set({ value: up, at: 1 });
    const all = (await load('./rooms')).moneyWith().activity({ what: 'all' });
    expect(all.read()).toMatchObject({ value: { sums: { in: '0', out: '0' } } });
    account('0xann', 'ann', '10500');
    for (const key of ['b:0xann', 'perps-account-summary:0xann']) w.readings.get(key)!.set(w.answers.get(key));
    expect(all.read()).toMatchObject({ value: { sums: null } });
  });
  // Catches: $600 gone from the exchange without a line in its list of withdrawals, and the profit from before it offered as if it still lay there. And no
  // offer for a minute after every close, because the exchange's record is from before it and a price moved in between.
  it('knows whether the lists explain what lies in trading, also right after a trade that the exchange’s record doesn’t have yet', async () => {
    const [now, soon] = [Date.now(), Date.now() + 60_000].map((at) => new Date(at).toISOString());
    const left = ok([{ departureId: '1:0x2', kind: 'withdrawal', asset: 'USDC', amount: '600', fee: null, to: '0xann', leftAt: now }]);
    const costs = { venueFee: '4', builderFee: '0', feeAsset: 'USDC' };
    const closed = {
      fillId: 'c',
      symbol: 'BTC-PERP',
      side: 'sell',
      price: '20000',
      amount: '0.5',
      role: 'taker',
      realisedPnl: '44',
      ...costs,
    };
    const traded = ok([{ ...closed, filledAt: soon }]);
    const [list, week, record] = ['next-departures:0xann', 'f:0xann:origins', 'perps-account-history:0xann:all'];
    for (const [dollars, answers, is] of [
      ['1020.5', {}, true],
      ['420.5', {}, false],
      ['420.5', { [list]: left }, true],
      ['1060.5', {}, false],
      ['1060.5', { [week]: traded }, true],
      ['460.5', { [week]: traded }, false],
      ['1020.5', { [record]: no }, false],
      ['1020.5', { [record]: { data: null, failure: null, at: 0 } }, 'loading'],
    ] as const) {
      reload();
      w.readings.clear();
      w.answers.clear();
      account('0xann', 'ann', dollars);
      history('0xann');
      for (const [key, answer] of Object.entries(answers)) w.answers.set(key, answer);
      const { explained } = await load('./then');
      expect([dollars, Object.keys(answers), explained.read()]).toEqual([dollars, Object.keys(answers), is]);
    }
  });
  // Catches: eight lists silent at once, and the headline of the week went from $1,207.25 to $1,210.25, the fees of those that were left, over days
  // that came to $1,207.26 (a walk on the beta, 25 Dec 2026).
  it('keeps the last whole sum when a list goes silent that had answered, and adds nothing up while one has never answered', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const paid = (days: number, amount: string) => ({
      paymentId: `paid-${days}`,
      symbol: 'ETH-PERP',
      side: 'long',
      size: '1',
      markPrice: null,
      rate: '0.0001',
      amount,
      asset: 'USDC',
      periodAt: new Date(Date.now() - days * 86_400_000).toISOString(),
    });
    // a third of a cent in each: every day by itself comes to a cent more or less than their sum
    w.answers.set('next-funding-all:0xann', ok([paid(1, '-3.333'), paid(2, '-3.333'), paid(3, '-3.333'), paid(12, '-2.0051')]));
    const { drawn, moneyWith } = await load('./rooms');
    const money = moneyWith(),
      all = money.activity({}),
      stop = [drawn.watch(() => undefined), all.watch(() => undefined)];
    const sum = (of: readonly string[]) => of.reduce((n, one) => n + Math.round(Number(one) * 100), 0) / 100;
    const says = () => {
      const [page, list] = [drawn.read(), all.read()];
      if (!('value' in page) || !('value' in list)) throw new Error('nothing is known');
      return {
        days: sum(page.value.days.map((one) => one.cents)),
        weeks: sum(page.value.weeks.map((one) => one.cents)),
        sum: list.value.sums?.earned,
        coming: list.value.coming,
      };
    };
    const whole = { days: -12, weeks: -12, sum: '-12.0041', coming: undefined };
    expect(says()).toEqual(whole);
    for (const list of ['next-funding-all:0xann', 'next-fills-all:0xann', 'next-departures:0xann']) w.readings.get(list)!.set(no);
    expect(says()).toEqual(whole);
    expect(drawn.read().is).toBe('old');

    // somebody else, whose funding has never answered: nothing of the one before, and no sum of what is left
    account('0xben', 'ben', '5');
    history('0xben');
    w.answers.set('next-funding-all:0xben', no);
    w.userId.set('ben');
    w.owner.set({ address: '0xben', unknown: false });
    expect(all.read()).toMatchObject({ value: { sums: null, coming: ['Your funding at the exchange couldn’t be read'] } });
    expect(drawn.read()).toMatchObject({ is: 'unknown' });
    for (const end of stop) end();
  });
  // What left their wallet and hasn't come in, and what somebody sent there while the exchange knew nothing of it.
  const beside = (owner: string) => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const row = { hash: '0xab', network: 'Base Sepolia', asset: 'USDC', sure: true, failed: false, link: null };
    const rows = [
      { ...row, id: 'went', at: Date.parse(ago(1)), amount: '9', way: 'out', with: '0xdoor' },
      { ...row, id: 'came', hash: '0xcd', at: Date.parse(ago(3)), amount: '500', way: 'in', with: '0xben' },
    ];
    w.answers.set('passage', ok({ network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, rows, costs: [] }));
    w.answers.set('wallet', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '491' }], unread: [] }));
    const waits = { status: 'confirming', txHash: '0xab', depositRef: 'd', asset: 'USDC', amount: '9', seenAt: ago(1) };
    w.answers.set(`next-deposits:${owner}`, ok([waits]));
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    const up = { venue: { id: 'v', displayName: 'Hyperliquid', practice: true }, chainId: 84532, deposit };
    w.venueStatus.set({ up, closed: null });
    w.venueSays.set({ value: up, at: 2 });
    w.walletNow.set({ connected: { provider: {} }, address: owner, chainId: 84532 });
  };
  // Catches: 9 dollars that never came in told as money in trading: "You added +$9" on the line, and a past that nothing explained any more.
  it('counts no money in trading that is still on its way there', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    const { change } = await load('./then');
    expect(change('1W', 'trading').read()).toMatchObject({ value: { deposits: '1000', trading: '20.5', to: '1020.5' } });
    // it left nothing of theirs: with it on its way there everything is as much as before
    expect(change('1W', 'everything').read()).toMatchObject({ value: { deposits: '1500', trading: '20.5', to: '1520.5' } });
  });
  // Catches: "Kept by INTAFACED" over money that only its owner can take out, and "Only you can take it out" where nothing can leave at all.
  it('says that only they can take money out of trading, where it can leave', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    const { moneyWith } = await load('./rooms');
    const trading = () => {
      const places = moneyWith().places.read();
      return places.is === 'known' ? places.value.find((p) => p.where === 'trading') : places;
    };
    expect(trading()).toMatchObject({ keptBy: '', yours: true });
    const { up } = w.venueStatus.read() as { up: object };
    w.venueStatus.set({ up: { ...up, deposit: null }, closed: null });
    expect(trading()).toMatchObject({ keptBy: '' });
    expect(trading()).not.toHaveProperty('yours');
    w.venueStatus.set({ up: { ...up, venue: { id: 'v', displayName: 'Hyperliquid' } }, closed: null });
    expect(trading()).toMatchObject({ keptBy: 'Hyperliquid', yours: true });
  });
  // Catches: $100 on its way to their own wallet missing from the total, and a month that began $100 lower, until the exchange's list told of it.
  it('counts what this browser just withdrew before any list tells of it, and once when it does', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    const [open, key] = [{ to: null, into: null, way: null, door: null, gas: null, code: false, approval: null }, 'if.next.money.0xann.m'];
    const sent = {
      id: 'm',
      kind: 'withdraw',
      owner: '0xann',
      asset: 'USDC',
      coin: 'USDC',
      amount: '100',
      fee: '1',
      signed: '100',
      ...open,
    };
    const now = { takes: 10, network: null, key: 'k', at: Date.now(), is: 'left', confirmedAt: null, sentAt: Date.now(), endedAt: null };
    const text = JSON.stringify({ ...sent, ...now, nonce: '77', count: null, tx: null, why: null, back: false, doubt: false });
    let length = 0;
    const box = { key: () => key, getItem: () => text };
    vi.stubGlobal('localStorage', Object.defineProperty(box, 'length', { get: () => length }));
    onTestFinished(() => void vi.unstubAllGlobals());
    const [{ change }, money] = [await load('./then'), await load('./index')];
    const month = change('1W', 'everything');
    money.drawnAccount.read();
    length = 1;
    const reading = (start: string) => [...w.readings].find(([name]) => name.startsWith(start))![1];
    const said = () => {
      const [now, past] = [money.drawnAccount.read(), month.read()];
      if (!('value' in now) || !('value' in past)) throw new Error(`${now.is} ${past.is}`);
      return [now.value.everything, past.value.from, past.value.to];
    };
    const stops = [month, money.drawnAccount].map((one) => one.watch(() => undefined));
    expect(said()).toEqual(['1520.5', '0', '1520.5']);

    // trading is read again, and no list knows of it: the total goes on without the fee, and the month waits
    reading('b:0xann').set(ok([{ asset: 'USDC', free: '920.5', locked: '0', total: '920.5' }]));
    // its other read doesn't have it yet, and with it on its way it would count twice
    expect(said()).toEqual(['1520.5', '0', '1520.5']);
    reading('perps-account-summary:0xann').set(
      ok({ asset: 'USDC', equity: '920.5', free: '920.5', usedMargin: '0', withdrawable: '920.5' }),
    );
    expect(said()).toEqual(['1519.5', '0', '1520.5']);
    // it lies in the wallet, and then its list tells of it for the first time
    reading('next-wallet:').set(ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '590' }], unread: [] }));
    expect(said()).toEqual(['1519.5', '0', '1520.5']);
    const [askedAt, none] = [new Date().toISOString(), { known: true, value: '0' }];
    const row = {
      nonce: '77',
      asset: 'USDC',
      amount: '100',
      destination: '0xann',
      status: 'done',
      askedAt,
      arrivedAt: askedAt,
      txHash: '0xef',
    };
    reading('next-withdrawals:').set(ok([{ ...row, fee: none, networkFee: { known: true, value: '1' } }]));
    expect(said()).toEqual(['1519.5', '0', '1519.5']);
    for (const stop of stops) stop();
    vi.unstubAllGlobals();
  });
  // Catches: $25 in the wallet and on its way to trading as well, once the exchange's list had it: another payment had left the wallet just before, and from
  // then on nothing asked the wallet's own list any more (Bombadil, 2 Jan 2027).
  it('counts a deposit that this browser sent once, also where the exchange lists it before the wallet was read again', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    w.answers.set('next-deposits:0xann', ok([]));
    const lies = (amount: string, block: number) =>
      ok({ block: String(block), rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
    const row = { network: 'Test', asset: 'USDC', token: '0xdollar', sure: true, failed: false, link: null, way: 'out' };
    const list = (whole: number, ...rows: object[]) =>
      ok({ network: 'Test', chainId: 84532, from: 0, coins: null, costs: [], whole, rows: rows.map((one) => ({ ...row, ...one })) });
    w.answers.set('wallet', lies('500', 10));
    w.answers.set('passage', list(10));
    const sentAt = Date.now() + 1_000;
    const sent = {
      ...{ id: 'm', kind: 'deposit', owner: '0xann', asset: 'USDC', coin: 'USDC', amount: '25', fee: '0', signed: '25', takes: 10 },
      ...{ to: null, into: null, way: null, gas: null, code: false, approval: null, network: 'Test', key: 'k', at: sentAt, is: 'left' },
      ...{ door: { chainId: 84532, token: '0xdollar', decimals: 6, address: '0xdoor' }, confirmedAt: null, sentAt, endedAt: null },
      ...{ nonce: null, count: 1, tx: '0x25', why: null, back: false, doubt: false },
    };
    let length = 0;
    const box = { key: () => 'if.next.money.0xann.m', getItem: () => JSON.stringify(sent) };
    vi.stubGlobal('localStorage', Object.defineProperty(box, 'length', { get: () => length }));
    onTestFinished(() => void vi.unstubAllGlobals());
    const { drawnAccount } = await load('./index');
    const all = () => {
      const now = drawnAccount.read();
      return 'value' in now ? now.value.everything : now.is;
    };
    const reading = (start: string) => [...w.readings].find(([name]) => name.startsWith(start))![1];
    expect(all()).toBe('1520.5');
    // somebody else is paid
    reading('next-wallet:').set(lies('440', 11));
    expect(all()).toBe('1460.5');
    length = 1;
    onTestFinished(drawnAccount.watch(() => undefined));
    const listed = {
      status: 'confirming',
      txHash: '0x25',
      depositRef: 'd',
      asset: 'USDC',
      amount: '25',
      seenAt: new Date(sentAt).toISOString(),
    };
    reading('next-deposits:').set(ok([listed]));
    const paid = { id: 'a', hash: '0x60', at: sentAt - 9_000, amount: '60', with: '0xben', block: 11 };
    reading('next-passage:').set(list(11, paid));
    expect(all()).toBe('1460.5');
    reading('next-passage:').set(list(12, paid, { id: 'b', hash: '0x25', at: sentAt, amount: '25', with: '0xdoor', block: 12 }));
    expect(all()).toBe('1460.5');
    reading('next-wallet:').set(lies('415', 12));
    expect(all()).toBe('1460.5');
  });
  // Catches: "Opening balance" $5 higher until the wallet was read again, because the list of what left it was read first.
  it('keeps what the month began with whichever of the wallet and its list tells of a payment first', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    const { change } = await load('./then');
    const month = change('1W', 'everything');
    const stop = month.watch(() => undefined);
    const reading = (start: string) => [...w.readings].find(([name]) => name.startsWith(start))![1];
    const ends = () => {
      const now = month.read();
      return 'value' in now ? [now.value.from, now.value.withdrawals, now.value.to] : now;
    };
    const lies = (amount: string) => reading('next-wallet:').set(ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] }));
    const listed = reading('next-passage:').read() as { data: { value: { rows: Record<string, unknown>[] } } };
    const { value } = listed.data;
    const tells = (hash: string) => {
      const row = { ...value.rows[0], id: hash, hash, at: Date.now() - 60_000, amount: '5', way: 'out', with: '0xben' };
      value.rows = [...value.rows, row];
      reading('next-passage:').set(ok({ ...value }));
    };
    expect(ends()).toEqual(['0', '0', '1520.5']);
    tells('0x01');
    expect(ends()).toEqual(['0', '0', '1520.5']);
    lies('486');
    expect(ends()).toEqual(['0', '-5', '1515.5']);
    // and the other way round
    lies('481');
    expect(ends()).toEqual(['0', '-5', '1515.5']);
    tells('0x02');
    expect(ends()).toEqual(['0', '-10', '1510.5']);
    stop();
  });
  // Catches: "Opening balance $6,865.30" for $6,864.24 (the beta, 29 Dec 2026, #20050): the wallet couldn't be read after a payment, and its last amount
  // stood beside a list that had the payment already. That figure was also in the file, and a month that was just over was kept with it.
  it.each([
    ['seen before', true],
    ['first asked for in the silence', false],
  ])('keeps what a month began with while the wallet can’t be read after a payment, however long: %s', async (_, isSeen) => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-03T12:00:00Z') });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    // the exchange wrote down the first hour of December
    const line = (...of: string[]) => ({
      known: true,
      value: ['11-27T00:00', '12-01T00:00', '12-03T12:00'].map((day, i) => ({ at: `2026-${day}:00.000Z`, value: of[i] })),
    });
    const record = ok({ pnl: line('0', '0', '20.5'), accountValue: line('0', '1000', '1020.5') });
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
    w.venueStatus.set({ up: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit: null }, closed: null });
    const now = (value: unknown) => ({ ...ok(value), at: Date.now() });
    const dollars = (amount: string) => now({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
    w.answers.set('wallet', dollars('491'));
    const asked: { months: { id: string; end: string }[] }[] = [];
    w.api.set({ call: (_record: unknown, input: (typeof asked)[number]) => Promise.resolve({ ok: true, data: asked.push(input) }) });
    const [{ change }, { moneyWith }, { have }] = [await load('./then'), await openStatements(), await load('./index')];
    const { listed } = await load('./lists');
    const { statements, file } = moneyWith();
    const week = change('1W', 'everything');
    const month = () => {
      const is = statements.read();
      return 'value' in is ? is.value.map((one) => [one.id, one.start, one.end]) : is;
    };
    const saved = async () => {
      const one = await file({ statement: '2026-12' });
      return 'text' in one ? one.text : one;
    };
    const began = () => {
      const is = week.read();
      return 'value' in is ? is.value.from : is.is;
    };
    const reading = (start: string) => [...w.readings].find(([name]) => name.startsWith(start))![1];
    // the page knows the wallet in both cases, and the months only in one
    expect(have.read()).toMatchObject({ value: { everything: '1520.5' } });
    expect(listed.read()).toMatchObject({ value: { gaps: [] } });
    const told = isSeen ? [month(), await saved(), began()] : null;
    const months = (end: string) => [
      ['2026-12', '1500', end],
      ['2026-11', '0', '1500'],
    ];
    if (told) expect(told).toEqual([months('1520.5'), expect.stringContaining('At the start,1500'), '0']);

    vi.setSystemTime(Date.now() + 5_000);
    const { value } = (reading('next-passage:').read() as { data: { value: { rows: Record<string, unknown>[] } } }).data;
    const paid = { ...value.rows[0], id: '0x05', hash: '0x05', at: Date.now(), amount: '5', with: '0xben' };
    vi.setSystemTime(Date.now() + 5_000);
    reading('next-passage:').set(now({ ...value, rows: [...value.rows, paid] }));
    reading('next-wallet:').set(no);
    const why = 'Your wallet couldn’t be read after its last transfer, so the cause of the change is unknown.';
    for (const seconds of [0, 30, 40, 70, 300]) {
      vi.setSystemTime(Date.now() + seconds * 1_000);
      reading('perps-account-summary:0xann').set({ ...(w.answers.get('perps-account-summary:0xann') as object) });
      if (told) expect([month(), await saved(), began()]).toEqual(told);
      else expect([month(), began()]).toEqual([{ is: 'unknown', why }, 'unknown']);
    }
    // a month that is over is kept only as it was
    for (const one of asked) expect(one.months).toMatchObject([{ id: '2026-11', end: '1500' }]);

    reading('next-wallet:').set(dollars('486'));
    expect([month(), await saved(), began()]).toEqual([months('1515.5'), expect.stringContaining('At the start,1500'), '0']);
  });
  // Catches: a day that begins with $1,143.50 or $1,156.50 for $1,148.50, and stands there as known, because the list of payments lacks one (#19776).
  describe('when the list of payments lacks one', () => {
    const LACKS = 'Your wallet has a transfer that isn’t in its history, so your balance before then is unknown.';
    /** $123 in the wallet and $1,020.50 in trading. `hour`: so long after that, with what the wallet says and its list, asked until a minute is over. */
    async function day() {
      const began = Date.parse('2026-12-28T00:00:00Z');
      vi.useFakeTimers({ toFake: ['Date'], now: began });
      onTestFinished(() => void vi.useRealTimers());
      account('0xann', 'ann', '1020.5');
      history('0xann');
      beside('0xann');
      w.answers.set('next-deposits:0xann', ok([]));
      w.venueStatus.set({ up: { venue: { id: 'v', displayName: 'Hyperliquid' }, chainId: 84532, deposit: null }, closed: null });
      const now = (of: unknown) => ({ ...ok(of), at: Date.now() });
      const line = (value: (hoursAgo: number) => string) => ({
        known: true,
        value: Array.from({ length: 167 }, (_, i) => ({
          at: new Date(Date.now() - (166 - i) * 3_600_000).toISOString(),
          value: value(166 - i),
        })),
      });
      const record = () =>
        now({ pnl: line((h) => (h > 100 ? '0' : '20.5')), accountValue: line((h) => (h > 120 ? '0' : h > 100 ? '1000' : '1020.5')) });
      const list = { network: 'Base Sepolia', chainId: 84532, from: 0, coins: null, costs: [] };
      const row = (id: string, hour: number, amount: string, way = 'in') => ({
        ...{ id, hash: id, at: began + hour * 3_600_000 - 1_000, network: 'Base Sepolia', asset: 'USDC', amount, way, with: '0xben' },
        ...{ sure: true, failed: false, link: null },
      });
      const dollars = (amount: string) => now({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
      const ranges = ['day', 'week', 'month', 'all'].map((range) => `perps-account-history:0xann:${range}`);
      for (const range of ranges) w.answers.set(range, record());
      w.answers.set('passage', now({ ...list, rows: [] }));
      w.answers.set('wallet', dollars('123'));
      const { change, worth } = await load('./then');
      const [today, line24] = [change('1D', 'everything'), worth('1D', 'everything')];
      const { statements } = (await openStatements()).moneyWith();
      const said = () => {
        const is = today.read();
        return 'value' in is ? [is.value.from, is.value.to] : is;
      };
      const reading = (start: string) => [...w.readings].filter(([key]) => key.startsWith(start)).map(([, one]) => one);
      expect(said()).toEqual(['1143.5', '1143.5']);
      const hour = (at: number, lies: string, rows: unknown[]) => {
        vi.setSystemTime(began + at * 3_600_000);
        for (const range of ranges) for (const one of reading(range)) one.set(record());
        const all: unknown[] = [];
        for (const seconds of [0, 20, 50]) {
          vi.setSystemTime(Date.now() + seconds * 1_000);
          for (const one of reading('next-wallet:')) one.set(dollars(lies));
          for (const one of reading('next-passage:')) one.set(now({ ...list, rows }));
          all.push(said());
          // the line of the day and the months stand on the same page
          void [line24.read(), statements.read()];
        }
        return all;
      };
      return { hour, statements, five: row('0x05', 0.5, '5'), eight: row('0x08', 2.5, '8'), sent: row('0x06', 25.7, '5', 'out') };
    }
    it('that it told before, the day begins with the same as before', async () => {
      const { hour, five, eight, sent } = await day();
      hour(0.5, '128', [five]);
      hour(2.5, '136', [five, eight]);
      const right = ['1148.5', '1156.5'];
      expect(hour(25.6, '136', [eight, five])).toEqual([right, right, right]);
      // the list is as long as before, and without the $5
      expect(hour(25.65, '136', [eight])).toEqual([right, right, right]);
      // $5 goes out, and no list tells of it: both mistakes together came to the same as none
      const [first, second, last] = hour(25.7, '131', [eight]);
      expect([first, second, last]).toEqual([right, right, { is: 'unknown', why: LACKS }]);
      const after = ['1148.5', '1151.5'];
      expect(hour(25.75, '131', [sent, eight])).toEqual([after, after, after]);
    });
    it('that it never told, nobody is told that the day before it is known', async () => {
      const asked: { opening: { value: string } | null }[] = [];
      w.api.set({ call: (_record: unknown, input: (typeof asked)[number]) => Promise.resolve({ ok: true, data: asked.push(input) }) });
      const { hour, statements, five, eight } = await day();
      hour(0.5, '128', []);
      hour(2.5, '136', []);
      const unknown = { is: 'unknown', why: LACKS };
      expect(hour(25.6, '136', [five])).toEqual([unknown, unknown, unknown]);
      // the month begins after the last of them and says why, and none is kept that begins there
      expect(statements.read()).toMatchObject({ value: [{ from: Date.parse('2026-12-28T02:36:00Z'), start: '1156.5', note: LACKS }] });
      expect(asked).toEqual([]);
      // once a day is over since the last of them, all of it is known
      expect(hour(27.7, '136', [five]).at(-1)).toEqual(['1156.5', '1156.5']);
      // the whole list brings the whole past back
      const right = ['1148.5', '1156.5'];
      expect(hour(25.6, '136', [eight, five])).toEqual([right, right, right]);
      expect(statements.read()).toMatchObject({ value: [{ id: '2026-12', start: '123', end: '1156.5' }] });
      expect(asked).toMatchObject([{ opening: { value: '123' } }]);
    });
  });
  // Catches: "Opening balance" $5 too high until the wallet was read again, for whoever has a second network that can't be read (#20052): then nobody
  // compared the other one with its list either.
  it('keeps what a month began with while another network of the wallet can’t be read, whichever of the two tells of a payment first', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T00:00:00Z') });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    const { value } = (w.answers.get('passage') as { data: { value: { rows: Record<string, unknown>[] } } }).data;
    const up = {
      ...(w.venueSays.read() as { value: object }).value,
      chainId: 421614,
      withdrawalNetworks: [{ chainId: 421614, token: '0xdollar' }],
    };
    w.venueStatus.set({ up, closed: null });
    w.venueSays.set({ value: up, at: 3 });
    w.answers.set('wallet', no);
    w.answers.set('passage', no);
    const now = (of: unknown) => ({ ...ok(of), at: Date.now() });
    const [{ change }, { have }, { listed }] = [await load('./then'), await load('./index'), await load('./lists')];
    // asks for both networks before anybody asks for a past
    void [have.read(), listed.read()];
    const reading = (start: string, chain: string) => [...w.readings].find(([key]) => key.startsWith(start) && key.includes(chain))![1];
    const lies = (amount: string) =>
      reading('next-wallet:', ':84532:').set(now({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] }));
    let rows = value.rows;
    const tells = (id: string) => {
      rows = [...rows, { ...rows[0], id, hash: id, at: Date.now() - 1_000, amount: '5', with: '0xben' }];
      reading('next-passage:', ':84532 ').set(now({ ...value, rows }));
    };
    reading('next-passage:', ':84532 ').set(now(value));
    const other = { ...value, network: 'Arbitrum Sepolia', chainId: 421614 };
    // what moved on the silent network is in no total, and nobody waits for it
    const there = { ...rows[1], id: 'there', hash: '0x09', network: 'Arbitrum Sepolia', amount: '70' };
    const arbitrum = (...rows: unknown[]) => reading('next-passage:', ':421614 ').set(now({ ...other, rows }));
    arbitrum(there);
    lies('491');
    const month = change('1W', 'everything');
    const ends = () => {
      const is = month.read();
      return 'value' in is ? [is.value.from, is.value.withdrawals, is.value.to] : is;
    };
    expect(have.read()).toMatchObject({ value: { gaps: [{ id: 'wallet-Arbitrum Sepolia' }] } });
    expect(ends()).toEqual(['0', '0', '1520.5']);
    vi.setSystemTime(Date.now() + 10_000);
    tells('0x01');
    arbitrum({ ...there, id: 'more', hash: '0x08', at: Date.now() - 1_000, amount: '3' }, there);
    expect(ends()).toEqual(['0', '0', '1520.5']);
    lies('486');
    expect(ends()).toEqual(['0', '-5', '1515.5']);
    // and the other way round
    vi.setSystemTime(Date.now() + 10_000);
    lies('481');
    expect(ends()).toEqual(['0', '-5', '1515.5']);
    tells('0x02');
    expect(ends()).toEqual(['0', '-10', '1510.5']);
    // the browser wallet goes to the silent one at the very moment when a list is the first to tell, and comes back. $7 lay there before its list begins
    vi.setSystemTime(Date.now() + 10_000);
    tells('0x03');
    w.answers.set('wallet', now({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '80' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 421614 });
    expect(ends()).toEqual(['0', '-10', '1510.5']);
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    vi.setSystemTime(Date.now() + 10_000);
    lies('476');
    expect(ends()).toEqual(['7', '-15', '1585.5']);
  });
  // Catches: a week that is still loading a minute after the wallet and its list agreed, because the list had told of a payment first and nobody had
  // seen a week yet (an outside reader, 28 Dec 2026). And one that stands $5 too high for a minute where somebody had.
  it.each([
    ['only after both agree', 6, { 0: 'loading', 5: 'loading', 6: ['5', '-5', '1520.5'], 56: ['5', '-5', '1520.5'] }],
    ['at once', 0, { 0: ['10', '-5', '1525.5'], 5: ['5', '-5', '1520.5'], 56: ['5', '-5', '1520.5'] }],
  ])(
    'has a week as soon as the wallet shows a payment that its list told first, when the exchange’s record comes %s',
    async (_, comes, expected) => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T00:00:00Z') });
      account('0xann', 'ann', '1020.5');
      history('0xann');
      beside('0xann');
      const now = (value: unknown) => ({ ...ok(value), at: Date.now() });
      const dollars = (amount: string) => now({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
      const passage = w.answers.get('passage') as { data: { value: { rows: Record<string, unknown>[] } } };
      const paid = { ...passage.data.value.rows[0], id: '0x05', hash: '0x05', at: Date.now() - 1_000, amount: '5', with: '0xben' };
      w.answers.set('passage', now({ ...passage.data.value, rows: [...passage.data.value.rows, paid] }));
      // it was read before the payment, and stands until it is read again
      w.answers.set('wallet', { ...dollars('496'), at: Date.now() - 5_000 });
      const records = [...w.answers].filter(([key]) => key.startsWith('perps-account-history:'));
      if (comes > 0) for (const [key] of records) w.answers.set(key, { data: null, failure: null, at: 0 });

      const { change } = await load('./then');
      const week = change('1W', 'everything');
      const stop = week.watch(() => undefined);
      const reading = (start: string) => [...w.readings].filter(([name]) => name.startsWith(start)).map(([, one]) => one);
      const said: Record<number, unknown> = {};
      for (let second = 0; second <= 56; second++) {
        if (second > 0 && second % 10 === 5) for (const one of reading('next-wallet:')) one.set(dollars('491'));
        if (second === comes) for (const [key, record] of records) reading(key).forEach((one) => one.set(record));
        const is = week.read();
        if (second in expected) said[second] = 'value' in is ? [is.value.from, is.value.withdrawals, is.value.to] : is.is;
        vi.setSystemTime(Date.now() + 1_000);
      }
      expect(said).toEqual(expected);
      stop();
    },
  );
  // Catches: "Deposit arrives +$1,023.01, late" on Home and "on its way" in Money for a transfer that arrived hours ago, as soon as a public account was
  // copied (seen on the beta, 25 Dec 2026): the copy never got it, and the wallet still lists it. After "Clear" the same for what went into the copy.
  it('says that a transfer arrived which another account of theirs here received', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    w.answers.set('next-deposits:0xann', ok([]));
    const says = (copy: boolean, paidElsewhere: string[] | null) => ({
      is: 'known',
      value: { account: '2', copy, paidElsewhere },
      at: 1,
    });
    const which = w.store<unknown>({ is: 'loading' });
    (await load('./copied')).asksWhich(which as never);
    const [money, { change }] = [(await load('./rooms')).moneyWith(), await load('./then')];
    const it = () => {
      const now = money.moves.read();
      if (!('value' in now)) throw new Error(now.is);
      return now.value.find((one) => one.id === 'went');
    };
    // nobody knows yet whose it was: neither "late" nor "arrived"
    expect(it()).toMatchObject({ state: 'moving', late: false, unread: true, expected: null });
    which.set(says(true, null));
    expect(it()).toMatchObject({ state: 'moving', late: false, unread: true });

    for (const copy of [true, false]) {
      which.set(says(copy, ['84532:0xAB:0']));
      expect(it()).toMatchObject({
        kind: 'deposit',
        state: 'arrived',
        late: false,
        amount: '9',
        endedAt: expect.any(Number),
        elsewhere: true,
        now: { words: 'Arrived in the account you had then.' },
      });
      expect(it()).not.toHaveProperty('unread');
      const said = money.activity({ what: 'money' }).read();
      expect('value' in said && said.value.lines.find((one) => one.id === 'went')).toMatchObject({
        words: 'USDC moved to trading',
        more: 'To the account you had then',
        state: 'done',
        amount: '9',
      });
    }
    // it is gone from the wallet, and the account that stands here never had it
    expect(change('1W', 'trading').read()).toMatchObject({ value: { deposits: '1000', withdrawals: '0', to: '1020.5' } });
    expect(change('1W', 'everything').read()).toMatchObject({ value: { deposits: '1500', withdrawals: '-9', to: '1511.5' } });

    // one that no account of theirs received is still missing, and is told so
    which.set(says(true, []));
    expect(it()).toMatchObject({ state: 'moving', late: true });
    // unless the list that would have it can't be read
    [...w.readings].find(([name]) => name === 'next-arrivals:0xann')![1].set(no);
    expect(it()).toMatchObject({ state: 'moving', late: false, unread: true });
  });
  // Catches: "The exchange's history doesn't match your balance" for good, and no month any more, because $10 had left the account that stood there the
  // day before another one was copied (the beta, 1 Jan 2027). Our service still lists that withdrawal, and the exchange lists it for the old account only.
  it('takes nothing off the account that stands here for what left the one before it', async () => {
    const at = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const row = { nonce: '7', asset: 'USDC', amount: '10', destination: '0xann', status: 'done', askedAt: at };
    const costs = { fee: { known: true, value: '0' }, networkFee: { known: true, value: '1' } };
    const own = { departureId: 'withdrawal:7', kind: 'withdrawal', asset: 'USDC', amount: '9', accountFee: '1', destination: '0xann' };
    /** `here`: what the exchange lists as gone from the account that stands here. */
    const weekWith = async (here: readonly unknown[]) => {
      reload();
      w.readings.clear();
      account('0xann', 'ann', '1020.5');
      history('0xann');
      beside('0xann');
      w.answers.set('next-withdrawals:0xann', ok([{ ...row, ...costs }]));
      w.answers.set('next-departures:0xann', { ...ok(here), at: Date.now() });
      const value = { account: '2', copy: true, paidElsewhere: ['84532:0xAB:0'] };
      (await load('./copied')).asksWhich(w.store({ is: 'known', value, at: 1 }) as never);
      return (await load('./then')).change('1W', 'trading').read();
    };
    expect(await weekWith([])).toMatchObject({ value: { deposits: '1000', withdrawals: '0', trading: '20.5', to: '1020.5' } });
    const said = (await load('./rooms')).moneyWith().activity({ what: 'money' }).read();
    expect('value' in said && said.value.lines.find((one) => one.id === 'withdrawal:7')).toMatchObject({
      more: 'From the account you had then',
    });
    // one that did leave the account of now still counts, so here something really is missing
    expect(await weekWith([{ ...own, leftAt: at, nonce: '7' }])).not.toHaveProperty('value');
  });
  // Catches: the same "late" for a move this browser wrote down itself: a deposit that a copy received, told on the account that "Clear" brought back,
  // and a deposit or a withdrawal from before a move named its account, told on a copy.
  it('tells of what this browser sent only what the account that stands here sent or received', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    w.answers.set('next-deposits:0xann', ok([]));
    const old = Date.now() - 86_400_000;
    const usual = { to: null, owner: '0xann', asset: 'USDC', coin: 'USDC', amount: '9', fee: '0', signed: '9', takes: 60, network: null };
    const open = { way: null, door: null, gas: null, at: old, is: 'left', code: false, approval: null, confirmedAt: null, sentAt: old };
    const left = { ...usual, ...open, endedAt: null, nonce: null, count: null, tx: null, why: null, back: false, doubt: false };
    const sent = (id: string, kind: string, of: { account: string | null; tx?: string; nonce?: string }) => ({
      ...left,
      id,
      key: id,
      kind,
      ...of,
    });
    const kept = [
      sent('old deposit', 'deposit', { account: null, tx: '0xab' }),
      sent('old withdrawal', 'withdraw', { account: null, nonce: '7' }),
      sent('own deposit the copy got', 'deposit', { account: '1', tx: '0xa1' }),
      sent('missing in the copy', 'deposit', { account: '2', tx: '0xa2' }),
      sent('missing', 'deposit', { account: '1', tx: '0xa3' }),
    ].map((one) => [`if.next.money.0xann.${one.id}`, JSON.stringify(one)] as const);
    vi.stubGlobal('localStorage', {
      length: kept.length,
      key: (i: number) => kept[i]?.[0] ?? null,
      getItem: (key: string) => kept.find(([name]) => name === key)?.[1] ?? null,
    });
    const { accountHeard } = await load('../../../shared/account-stands');
    const which = w.store<unknown>({ is: 'loading' });
    (await load('./copied')).asksWhich(which as never);
    const { joinSending } = await load('../moves/sending');
    const { rows } = joinSending({ acting: () => null as never, status: () => null, whileAsked: (one) => () => one.read() });
    let asked = 0;
    const stands = (account: string, copy: boolean, paidElsewhere: string[] | null) => {
      asked += 1;
      accountHeard('0xann', { venueId: 'v', account, asOf: new Date(Date.now() + asked * 1_000).toISOString() });
      which.set({ is: 'known', value: { account, copy, paidElsewhere }, at: 1 });
    };
    const told = () => {
      const now = rows.read();
      if (!('value' in now)) throw new Error(now.is);
      return Object.fromEntries(now.value.map(({ move }) => [move.id, move.unread ? 'nobody knows' : move.late ? 'late' : move.state]));
    };
    stands('2', true, null);
    expect(told()).toEqual({ 'old deposit': 'nobody knows', 'missing in the copy': 'nobody knows' });
    stands('2', true, ['84532:0xAB:0']);
    expect(told()).toEqual({ 'missing in the copy': 'late' });

    // cleared: the person's own account is back, with what it sent and received itself
    const done = { nonce: '7', asset: 'USDC', amount: '9', destination: '0xann', status: 'done', askedAt: new Date(old).toISOString() };
    const none = { known: true, value: '0' };
    [...w.readings].find(([name]) => name.startsWith('next-withdrawals:'))![1].set(ok([{ ...done, fee: none, networkFee: none }]));
    [...w.readings]
      .find(([name]) => name === 'next-arrivals:0xann')![1]
      .set(ok([{ arrivalId: '84532:0xab:0', kind: 'deposit', asset: 'USDC', amount: '9', arrivedAt: new Date(old).toISOString() }]));
    stands('1', false, ['84532:0xA1:0']);
    expect(told()).toEqual({ 'old deposit': 'arrived', 'old withdrawal': 'arrived', missing: 'late' });
    vi.unstubAllGlobals();
  });
  // Catches: "+$500 came in" on the account of somebody else, for money that a friend sent to the person's own wallet.
  it('adds nothing they moved themselves to a copied account, and still lists it', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    beside('0xann');
    (await load('./copied')).asksWhich(w.store({ is: 'known', value: { account: '2', copy: true, paidElsewhere: [] }, at: 1 }) as never);
    const [then, { moneyWith }] = [await load('./then'), await load('./rooms')];
    expect(then.change('1W', 'everything').read()).toMatchObject({ value: { deposits: '1000', trading: '20.5', to: '1020.5' } });
    const money = moneyWith();
    const [said, now] = [money.activity({ what: 'money' }).read(), then.began.read()];
    if (!('value' in said) || !('value' in now)) throw new Error(`${said.is} ${now.is}`);
    expect(said.value.sums).toMatchObject({ in: '1000', out: '0', fees: '0', net: '1000', lines: 3 });
    expect(said.value.lines.map(({ amount, aside, effect }) => [amount, aside ?? false, effect])).toEqual([
      ['9', true, '0'],
      ['500', true, '0'],
      ['1000', false, '1000'],
    ]);
  });
  // Catches: a year for the tax that leaves out a fee whose coin has no price, and says nothing.
  it('adds up no day and no year over a fee that it can’t put in dollars', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const bought = {
      fillId: 'x',
      symbol: 'AAA-BBB',
      side: 'buy',
      price: '2',
      amount: '5',
      role: 'taker',
      venueFee: '0.1',
      builderFee: '0',
    };
    const at = new Date(Date.now() - 86_400_000).toISOString();
    w.answers.set('next-fills-all:0xann', ok([{ ...bought, venueClientOrderId: null, feeAsset: 'AAA', realisedPnl: null, filledAt: at }]));
    const { moneyWith } = await load('./rooms');
    const money = moneyWith();
    for (const one of [money.days!('1M'), money.years!])
      expect(one.read()).toMatchObject({ is: 'unknown', why: expect.stringContaining('The price of AAA on') });
    expect(money.activity().read()).toMatchObject({ value: { gaps: [expect.stringContaining('is unknown')] } });
    expect(await money.file({ year: '2026' })).toMatchObject({ refused: 'money.unread' });
  });
  // Catches: "−$0.16 in fees this week" in the search beside $3.24 on the desk: it was made from the trades alone, without withdrawals and the network.
  it('tells the search every fee that the results of the week count, and none while a list or a price is missing', async () => {
    // 1,000 came in and 20.50 was made; 100 went out, and the coin that was bought and sold again left the 0.06 of its fee
    account('0xann', 'ann', '920.44');
    history('0xann');
    const at = Date.now() - 3_600_000;
    const one = { side: 'buy', price: '2', amount: '5', role: 'taker', builderFee: '0', venueClientOrderId: null, realisedPnl: null };
    const filledAt = new Date(at).toISOString();
    w.answers.set(
      'next-fills-all:0xann',
      ok([
        { ...one, fillId: 'futures', symbol: 'ETH-PERP', venueFee: '0.1', feeAsset: 'USDC', filledAt },
        { ...one, fillId: 'coin', symbol: 'PURR-USDC', venueFee: '0.03', feeAsset: 'PURR', filledAt },
        { ...one, fillId: 'sold', symbol: 'PURR-USDC', side: 'sell', amount: '4.97', venueFee: '0', feeAsset: 'USDC', filledAt },
      ]),
    );
    const left = { nonce: '7', asset: 'USDC', amount: '100', destination: '0xben', status: 'done', askedAt: filledAt };
    w.answers.set('next-withdrawals:0xann', ok([{ ...left, fee: { known: false }, networkFee: { known: true, value: '3' } }]));
    const paidIn = (asset: string) =>
      ok({
        network: 'Test',
        chainId: 84532,
        from: 0,
        coins: null,
        rows: [],
        costs: [{ hash: '0x9', at, network: 'Test', asset, amount: '0.08', failed: false }],
      });
    w.answers.set('passage', paidIn('USDC'));
    const [{ answersFrom, createRest }, { moneyWith }, whole] = [await load('../rest'), await load('./rooms'), await load('../say/whole')];
    const none = { read: () => ({ is: 'known', value: [], at: 1 }), watch: () => () => undefined };
    const who = { ...none, read: () => ({ is: 'known', value: { as: 'person' }, at: 1 }) };
    const { paid } = createRest(none as never, () => ({}) as never, {} as never, none as never, none as never);
    const { told, uncounted } = answersFrom({ who, positions: none, events: none, paid, reach: 0, now: Date.now } as never, () => whole);
    expect(moneyWith().results('1W').read()).toMatchObject({ value: { fees: '-3.24' } });
    const asks = 'what did I pay in fees in the last 7 days?';
    expect(told(asks)).toMatchObject({
      title: '−$3.24 in fees in the last 7 days',
      lines: [
        { words: 'Trading', amount: '-0.16' },
        { words: 'Withdrawals', amount: '-3' },
        { words: 'Network', amount: '-0.08' },
        { words: 'Funding' },
      ],
    });
    const wallet = [...w.readings].find(([key]) => key.startsWith('next-passage:'))![1];
    wallet.set(paidIn('AAA'));
    expect([told(asks), uncounted(asks)]).toEqual([null, expect.stringContaining('The price of AAA on')]);
  });
  it.each([
    ['next-withdrawals:0xann', no, 'unknown'],
    ['next-fills-all:0xann', { data: null, failure: null, at: 0 }, 'loading'],
  ])('knows no fee of the week while %s is missing', async (list, answer, is) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set(list, answer);
    const { weekFees } = await load('./rooms');
    expect(weekFees.read()).toMatchObject({ is });
  });
  // Catches: "we take nothing", told while nobody knows yet what we take.
  it('says nothing about our part of the fees before it is read', async () => {
    const known = (value: string) => ({ known: true, value });
    const row = { symbol: 'ETH-USDC', kind: 'spot', makerFeeBps: known('4'), takerFeeBps: known('7') };
    w.listing.set(ok([row]));
    w.answers.set('next-fee-tier:0xann', ok({ account: null, schedule: { tiers: [] } }));
    w.answers.set('next-builder-fee:0xann', ok('0'));
    const { fees } = (await load('./rooms')).moneyWith();
    const venue = { id: 'v', displayName: 'Hyperliquid' };
    const says = (builder: unknown) => (
      w.venueStatus.set({ up: { venue, chainId: 1, deposit: null, builder }, closed: null }),
      fees.read()
    );
    w.venueStatus.set({ up: null, closed: null });
    expect(fees.read().is).toBe('loading');
    expect(says({ feeBps: 'none' }).is).toBe('unknown');
    // Of a coin we take our part when it is sold, and nothing when it is bought.
    expect(says({ feeBps: '2' })).toMatchObject({
      value: {
        trading: [
          { name: 'Buying a coin', now: { exchange: '0.0007', ours: '0' } },
          { name: 'Selling a coin', now: { exchange: '0.0007', ours: '0.0002' } },
        ],
      },
    });
    expect(says(null)).toMatchObject({ value: { trading: [{ name: 'Coins to own', now: { exchange: '0.0007', ours: '0' } }] } });
  });
  it('sends nothing', async () => {
    const { moneyWith } = await load('./rooms');
    const money = moneyWith();
    const draft = { do: 'move', asset: 'USDC', amount: '1', from: 'wallet', to: 'trading' } as const;
    expect(money.preview(draft).problems).toMatchObject([{ weight: 'stops' }]);
    expect(await money.review(draft)).toMatchObject({ refused: 'money.closed' });
    expect(await money.reply('one', 'go on')).toMatchObject({ refused: 'money.closed' });
  });

  // Catches: `ends` creating fresh `price`/`paid` closures every 2s tick, missing WayKept 100% of the time and re-walking moves.
  it('reuses ends wayBack cache across steady-state balance ticks and updates when 24h prices change', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      account('0xann', 'ann', '1070.5');
      history('0xann');
      const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
      const record = ok({
        pnl: {
          known: true,
          value: [
            { at: at(6.9), value: '0' },
            { at: at(1.01), value: '0' },
            { at: at(0), value: '20.5' },
          ],
        },
        accountValue: { known: false },
      });
      for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
      w.answers.set(
        'next-arrivals:0xann',
        ok([
          { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: at(5) },
          { arrivalId: '1:0x2', kind: 'deposit', asset: 'USDC', amount: '50', arrivedAt: at(0.5) },
        ]),
      );

      const day = await load('./then');
      const change = day.change('1D', 'everything');
      const first = change.read();
      expect(first).toMatchObject({ is: 'known', value: { from: '1000', to: '1070.5', deposits: '50', trading: '20.5' } });

      // Spy on the recent move's legs getter on a subsequent tick: `ends` must hit WayKept and not re-walk moved legs on dollar-only ticks.
      const { listed } = await load('./lists');
      const movedNow = listed.read();
      if (!('value' in movedNow)) throw new Error('expected listed');
      let legReads = 0;
      const recent = movedNow.value.moved.find((one) => one.id === '1:0x2')!;
      const origLegs = recent.legs;
      Object.defineProperty(recent, 'legs', {
        configurable: true,
        enumerable: true,
        get() {
          legReads += 1;
          return origLegs;
        },
      });

      // Advance clock by 2s and update equity/balance within drift tolerance (dollar-only tick, no new moves).
      vi.setSystemTime(Date.now() + 2_000);
      w.readings
        .get('perps-account-summary:0xann')!
        .set(ok({ asset: 'USDC', equity: '1071', free: '1071', usedMargin: '0', withdrawable: '1071' }));
      w.readings.get('b:0xann')!.set(ok([{ asset: 'USDC', free: '1071', locked: '0', total: '1071' }]));

      const second = change.read();
      expect(second).toMatchObject({ is: 'known', value: { from: '1000', to: '1071', deposits: '50', trading: '21' } });
      expect(legReads).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what is lent out and borrowed at the exchange', () => {
  interface Line {
    asset: string;
    total: string;
    lentOut: string;
    owed: string;
    interest: string;
  }
  const line = (asset: string, total: string, lentOut: string, owed: string, interest = '0'): Line => ({
    asset,
    total,
    lentOut,
    owed,
    interest,
  });
  /** Read at this moment: what the exchange says of loans stands for half a minute. */
  const read = (value: unknown) => ({ ...ok(value), at: Date.now() });
  const lies = (asset: string, total: string) => ({ asset, free: total, locked: '0', total });
  const summary = (equity: string, asset = 'USDC') => ({ asset, equity, free: equity, usedMargin: '0', withdrawable: equity });
  const LENDING = 'next-lending:0xann';
  /** An account with `dollars` in its balance, of which the exchange says `lending`. Null: it hasn't answered yet. */
  async function lender(dollars: string, lending: readonly Line[] | null, coins: readonly ReturnType<typeof lies>[] = []) {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    account('0xann', 'ann', dollars);
    w.answers.set('b:0xann', read([lies('USDC', dollars), ...coins]));
    w.answers.set(LENDING, lending ? read(lending) : { data: null, failure: null, at: 0 });
    const [money, { totalOf }] = [await load('./index'), await load('../../base/total')];
    onTestFinished(money.ownAccount.watch(() => undefined));
    const set = (key: string, answer: unknown) => w.readings.get(key)!.set(answer);
    return {
      money,
      lending: (answer: unknown) => set(LENDING, answer),
      cash: (total: string) => set('b:0xann', read([lies('USDC', total)])),
      sum: (equity: string) => set('perps-account-summary:0xann', read(summary(equity))),
      /** The one figure for all that they have. Null: the app says that it doesn't know. */
      total: () => {
        const own = money.ownAccount.read();
        return 'value' in own ? totalOf(own.value) : own.is;
      },
    };
  }

  // Catches: "All of it" of a coin taking what a loan or a waiting order holds (#22738), and that free part changing what somebody has.
  it.each([
    ['never lent or owed', null],
    ['borrowed on it', [line('USDC', '1000', '0', '500'), line('BTC', '1.5', '0', '0')]],
  ])('says what of a coin is free to sell, of somebody who %s', async (_, lending) => {
    w.tickers = { 'BTC-USDC': { mark: '100', last: '100', changePct: '0' } };
    const { money, total } = await lender('1000', lending ?? [], [{ asset: 'BTC', free: '0.4', locked: '1.1', total: '1.5' }]);
    if (lending === null) w.readings.get(LENDING)!.set(read(null));
    const own = money.holdings.read();
    const rows = 'value' in own ? own.value : [];
    expect(rows.find((one) => one.asset === 'BTC')).toMatchObject({ amount: '1.5', free: '0.4', value: '150' });
    // what of the dollars is free is the account's own to say
    expect(rows.find((one) => one.asset === 'USDC')).not.toHaveProperty('free');
    expect(total()).toBe(lending ? '650' : '1150');
  });

  // Catches: $1,000 told as $1,500 after borrowing 500 and as $600 after lending 400 out (#19586). Worked out by hand: what lies there, more what is lent,
  // less what is owed. The two long ones are public accounts of 27 December 2026.
  it.each<[string, string, Line[], string]>([
    ['borrowed 500', '1500', [line('USDC', '1500', '0', '500')], '1000'],
    ['lent 400 out', '600', [line('USDC', '600', '400', '0')], '1000'],
    ['borrowed 500 and lent 400 of it out', '1100', [line('USDC', '1100', '400', '500')], '1000'],
    ['owes a cent', '1000.01', [line('USDC', '1000.01', '0', '0.01')], '1000'],
    // 400 of another dollar at 0.995 are $398, and at 1.005 $402. 500 owed at 1.005 are $502.50.
    ['lent out 400 of a dollar at 0.995', '602', [line('USDC', '602', '0', '0'), line('USDH', '0', '400', '0')], '1000'],
    ['lent out 400 of a dollar at 1.005', '598', [line('USDC', '598', '0', '0'), line('USDX', '0', '400', '0')], '1000'],
    ['owes 500 of a dollar at 1.005', '1502.5', [line('USDC', '1502.5', '0', '0'), line('USDX', '0', '0', '500')], '1000'],
    ['owes 10 coins and sold them', '1400', [line('USDC', '1400', '0', '0'), line('HYPE', '0', '0', '10')], '1000'],
    ['lent 50,000 dollars out', '139740.490116', [line('USDC', '139740.490116', '50083.42301882', '0')], '189823.91313482'],
    [
      'borrowed dollars on coins that are lent out',
      '2714.514867',
      [line('USDC', '2714.514867', '0', '11968.91698505'), line('HYPE', '3.5', '678.55121399', '0')],
      '18027.64644155',
    ],
  ])('counts what is theirs of somebody who %s', async (_, dollars, lending, all) => {
    const price = (mark: string) => ({ mark, last: mark, changePct: '0' });
    w.tickers = { 'HYPE-USDC': price('40'), 'USDH-USDC': price('0.995'), 'USDX-USDC': price('1.005') };
    const { money, total } = await lender(
      dollars,
      lending,
      lending.filter((one) => one.asset !== 'USDC' && one.total !== '0').map((one) => lies(one.asset, one.total)),
    );
    expect(total()).toBe(all);
    expect(money.ownAccount.read()).toMatchObject({ is: 'known', value: { everything: all, inTrading: all } });
    // and the coins below it make the same sum
    const own = money.holdings.read();
    expect(sum('value' in own ? own.value.map((one) => one.value) : [])).toBe(all);
    // exact, and its parts come to it: in whole cents the debt is rounded up and what can leave down, so a cent can be in the sum alone
    const exactly = money.have.read();
    const [there] = 'value' in exactly ? exactly.value.places : [];
    expect(there).toMatchObject({ where: 'trading', value: all });
    expect(sum([there!.mayLeave, ...there!.stuck.map((one) => one.amount)])).toBe(all);
    // and as they are written: each to its own cent, also a coin that is owed, which is below zero
    const [says, rows] = [money.places.read(), money.holdings.read()];
    const [told] = 'value' in says ? says.value : [];
    const isNear = (cents: string | null | undefined, exact: string | null) =>
      cents != null && exact !== null && Math.abs(Number(cents) - Number(exact)) < 0.0101;
    expect([told!.value, isNear(told!.mayLeave, there!.mayLeave)]).toEqual([nearest(all), true]);
    const lie = 'value' in rows ? rows.value.filter((one) => one.where === 'trading') : [];
    expect(lie.filter((one) => !isNear(one.cents, one.value))).toEqual([]);
    expect(sum(lie.map((one) => one.cents ?? null))).toBe(nearest(all));
  });

  it('says beside the dollars that can leave what is lent out and what is borrowed', async () => {
    const { money } = await lender('1100', [line('USDC', '1100', '400', '500')]);
    expect(money.places.read()).toMatchObject({
      value: expect.arrayContaining([
        expect.objectContaining({
          where: 'trading',
          value: '1000',
          mayLeave: '1100',
          stuck: [
            expect.objectContaining({ why: 'loan', amount: '-500' }),
            expect.objectContaining({ why: 'lent', words: 'Lent out at the exchange', amount: '400' }),
          ],
        }),
      ]),
    });
  });

  // Catches: the dollars behind futures, which nobody lends or borrows there, lost from the sum of an account with two sides, or counted twice.
  it('keeps the dollars behind futures beside those that are lent out, where the exchange keeps the two apart', async () => {
    account('0xann', 'ann', '0');
    w.answers.set('perps-account-summary:0xann', ok(summary('11.13', 'USDC-PERP')));
    w.answers.set('b:0xann', ok([lies('USDC-PERP', '11.13'), lies('USDC', '1100')]));
    w.answers.set(LENDING, read([line('USDC', '1100', '400', '500')]));
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1011.13', inTrading: '1011.13' } });
  });

  // Catches: $1,500 for $1,000 while nobody knows yet, or can't know, that 500 of it are borrowed.
  it('says no total before the exchange said what is borrowed, and none where it doesn’t say', async () => {
    const { money, lending, total } = await lender('1500', null);
    expect([total(), money.have.read().is]).toEqual([null, 'loading']);
    lending(no);
    expect(total()).toBeNull();
    expect(money.have.read()).toMatchObject({
      value: { everything: null, gaps: expect.arrayContaining([expect.objectContaining({ id: 'trading' })]) },
    });
    lending(read([line('USDC', '1500', '0', '500')]));
    expect(total()).toBe('1000');
  });

  // Catches: $1,500 for $1,000 for as long as the balances take, where the account's own worth came first.
  it('takes the account’s own worth for no total while the loans or the balances aren’t read', async () => {
    // the page has only just opened: once the balances were read, the last of them stand
    account('0xann', 'ann', '1500');
    w.answers.set('b:0xann', { data: null, failure: null, at: 0 });
    w.answers.set(LENDING, read([line('USDC', '1500', '0', '500')]));
    const [money, { totalOf }] = [await load('./index'), await load('../../base/total')];
    onTestFinished(money.ownAccount.watch(() => undefined));
    const total = () => {
      const own = money.ownAccount.read();
      return 'value' in own ? totalOf(own.value) : own.is;
    };
    expect(total()).toBeNull();
    // who never lent or borrowed has it at once
    w.readings.get(LENDING)!.set(read(null));
    expect(total()).toBe('1500');
  });

  // Catches: a debt without a price left out of the sum without a word: $1,400 for somebody who owes coins worth 400 of it.
  it('says no total where a debt has no price', async () => {
    const { money, total } = await lender('1400', [line('USDC', '1400', '0', '0'), line('HYPE', '0', '0', '10')]);
    expect(total()).toBeNull();
    expect(money.have.read()).toMatchObject({ value: { everything: null } });
  });

  // Catches: $1,000 of their own read as $1,500 or $500 for some seconds after each loan, because the balance and the loans are of two moments (#19648).
  it('stays the same whichever of the balance, the summary and the loans is read first', async () => {
    const { cash, sum: summed, lending, total } = await lender('1500', [line('USDC', '1500', '0', '500')]);
    expect(total()).toBe('1000');
    // 200 more are borrowed
    summed('1700');
    expect(total()).toBe('1000');
    cash('1700');
    expect(total()).toBe('1000');
    lending(read([line('USDC', '1700', '0', '700')]));
    expect(total()).toBe('1000');
    // and all of it is paid back, which the loans tell first
    lending(read([line('USDC', '1000', '0', '0')]));
    expect(total()).toBe('1000');
    cash('1000');
    summed('1000');
    expect(total()).toBe('1000');
  });

  // Catches: a total that goes on standing for somebody who owes money after the exchange stopped saying how much.
  it('takes the total back half a minute after the loans were last read, and has it again with the next answer', async () => {
    const { money, lending, total } = await lender('1500', [line('USDC', '1500', '0', '500')]);
    expect(total()).toBe('1000');
    vi.advanceTimersByTime(29_000);
    expect(total()).toBe('1000');
    vi.advanceTimersByTime(1_000);
    expect(total()).toBeNull();
    expect(money.have.read()).toMatchObject({
      value: {
        gaps: expect.arrayContaining([
          expect.objectContaining({ id: 'trading', why: 'Your lent and borrowed amounts there are unknown right now' }),
        ]),
      },
    });
    // one from before is no answer to what is owed now
    lending({ ...ok([line('USDC', '1500', '0', '500')]), at: Date.now() - 31_000 });
    expect(total()).toBeNull();
    lending(read([line('USDC', '1500', '0', '500.02')]));
    expect(total()).toBe('999.98');
  });

  // Catches: the total gone for everybody, also who never borrowed, a minute after the exchange went silent, where the last one stands with its time.
  it('keeps the last total as an earlier one while the whole exchange is silent', async () => {
    const { money, lending } = await lender('1500', [line('USDC', '1500', '0', '500')]);
    expect(money.have.read()).toMatchObject({ is: 'known', value: { everything: '1000' } });
    const was = Date.now();
    vi.advanceTimersByTime(40_000);
    const silent = (value: unknown) => ({ ...ok(value), failure: { message: 'No answer.' }, at: was });
    w.readings.get('b:0xann')!.set(silent([lies('USDC', '1500')]));
    w.readings.get('perps-account-summary:0xann')!.set(silent(summary('1500')));
    lending(silent([line('USDC', '1500', '0', '500')]));
    expect(money.have.read()).toMatchObject({ is: 'old', value: { everything: '1000' } });
    // it speaks again, and only what is borrowed isn't said
    w.readings.get('b:0xann')!.set(read([lies('USDC', '1700')]));
    expect(money.ownAccount.read()).toMatchObject({ value: { inTrading: null } });
  });
});

describe('dollars in savings', () => {
  type Row = Record<string, unknown>;
  const lies = (amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
  const says = (worth: string, ...moves: Row[]) => ({
    is: 'known' as const,
    at: Date.now(),
    value: { ...overviews.on, savings: { ...overviews.on.savings, worth }, moves },
  });
  const move = (way: string, state: string, amount = '800'): Row => ({ id: `m-${way}`, way, state, amount, at: new Date().toISOString() });
  const value = <T>(one: { read(): unknown }): T => (one.read() as { value: T }).value;
  async function opens(first: Row, dollars: string, block?: string) {
    account('0xann', 'ann', '1000');
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    w.answers.set(
      'wallet',
      block ? ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: dollars }], unread: [], block }) : lies(dollars),
    );
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const said = w.store<unknown>(first);
    (await load('./savings')).joinsSavings({ runs: w.store(true), said } as never);
    const money = await load('./index');
    const all = () => value<{ everything: string }>(money.ownAccount).everything;
    all();
    const wallet = [...w.readings].find(([key]) => key.startsWith('next-wallet:'))![1];
    return { said, all, wallet, money };
  }

  // Catches: a total that is $800 lower, or $800 higher, for the seconds in which one of the two places knows of a move and the other doesn't.
  it.each(['the savings', 'the wallet'])(
    'the total stays the same on the way in and back, whichever of them says it first: %s',
    async (first) => {
      const { said, all, wallet } = await opens(says('0'), '1000');
      expect(all()).toBe('2000');
      const steps = (inside: () => void, outside: () => void) => (first === 'the savings' ? [inside, outside] : [outside, inside]);
      said.set(says('0', move('in', 'sending')));
      expect(all()).toBe('2000');
      for (const step of steps(
        () => said.set(says('800', move('in', 'arrived'))),
        () => wallet.set(lies('200')),
      )) {
        step();
        expect(all()).toBe('2000');
      }
      said.set(says('800', move('out', 'sending')));
      expect(all()).toBe('2000');
      for (const step of steps(
        () => said.set(says('0', move('out', 'arrived'))),
        () => wallet.set(lies('1000')),
      )) {
        step();
        expect(all()).toBe('2000');
      }
    },
  );
  // Catches: $800 too much for minutes, because what went back to the wallet they had before was waited for in the one they have now.
  it('waits for nothing in the wallet of now when savings go back to the one before it', async () => {
    const before = (row: ReturnType<typeof says>) => ({ ...row, value: { ...overviews.elsewhere, ...row.value, elsewhere: '0xbefore' } });
    const { said, all } = await opens(before(says('800')), '1000');
    expect(all()).toBe('2800');
    said.set(before(says('0', move('out', 'arrived'))));
    expect(all()).toBe('2000');
  });
  // Catches: "Everything you have" $70 too high for 13 seconds after a payment, because the wallet stood at $1,000 before it and after its refill (#21534).
  it('counts what came back for a payment once, although the wallet reads as before', async () => {
    const at = (block: string, row: ReturnType<typeof says>) => ({
      ...row,
      value: { ...row.value, asOf: { block, at: new Date().toISOString() } },
    });
    const wallet = (block: string, amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [], block });
    const { said, all, wallet: read } = await opens(at('10', says('800')), '1000');
    read.set(wallet('10', '1000'));
    expect(all()).toBe('2800');
    said.set(at('13', says('800', move('out', 'sending', '70'))));
    expect(all()).toBe('2800');
    // The wallet hasn't been read since: neither the payment nor what came back is in it.
    said.set(at('15', says('730', move('out', 'arrived', '70'))));
    expect(all()).toBe('2800');
    read.set(wallet('20', '1000'));
    expect(all()).toBe('2730');
  });
  // Catches: $150 too much while the wallet shows what came out for a payment, decided and landed between two looks at the savings.
  it.each([
    ['came from them', '249', '1499'],
    ['came from somebody else', '399', '1649'],
  ])('holds the sum when the wallet rises first, until the savings say whether it %s', async (_from, worth, then) => {
    const at = (block: string, row: ReturnType<typeof says>) => ({
      ...row,
      value: { ...row.value, asOf: { block, at: new Date().toISOString() } },
    });
    const lay = (block: string, amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [], block });
    const { said, all, wallet } = await opens(at('10', says('399')), '100');
    wallet.set(lay('10', '100'));
    expect(all()).toBe('1499');
    wallet.set(lay('20', '250'));
    expect(all()).toBe('1499');
    said.set(at('20', worth === '249' ? says(worth, move('out', 'arrived', '150')) : says(worth)));
    expect(all()).toBe(then);
  });
  // Catches: $229 to spend instead of $349 for four seconds: a move that was first heard of when it had landed was in no place, because nobody could say
  // whether the wallet had it.
  it.each([
    ['19', '100', '150'],
    ['20', '250', undefined],
  ])(
    'knows by its block where a move lies that it first hears of when it landed, with a wallet read at %s',
    async (block, dollars, refill) => {
      const at = (read: string, row: ReturnType<typeof says>) => ({
        ...row,
        value: { ...row.value, asOf: { block: read, at: new Date().toISOString() } },
      });
      const lay = (read: string, amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [], block: read });
      const { said, all, wallet, money } = await opens(at('10', says('399')), '100');
      wallet.set(lay('10', '100'));
      expect(all()).toBe('1499');
      wallet.set(lay(block, dollars));
      said.set(at('22', says('249', { ...move('out', 'arrived', '150'), transaction: { hash: '0xabc', url: null, block: '20' } })));
      expect(all()).toBe('1499');
      expect(value<{ refill?: string }>(money.have).refill).toBe(refill);
    },
  );
  // Catches: $500 counted twice for as long as the wallet is read as before, because the network took more than two minutes for the move.
  it('counts a move once that lands minutes after it was decided', async () => {
    const { said, all, wallet } = await opens(says('0'), '1000');
    const slow = (state: string): Row => ({ ...move('in', state), at: new Date(Date.now() - 125_000).toISOString() });
    said.set(says('0', slow('sending')));
    expect(all()).toBe('2000');
    said.set(says('800', slow('arrived')));
    expect(all()).toBe('2000');
    wallet.set(lies('200'));
    expect(all()).toBe('2000');
  });
  // Catches: the same for a page that never saw it on its way, because it was opened, or looked away, until it had landed.
  it('counts a move once that took minutes, also when it is first heard of as landed', async () => {
    const lay = (block: string, amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [], block });
    const at = (block: string, row: ReturnType<typeof says>) => ({
      ...row,
      value: { ...row.value, asOf: { block, at: new Date().toISOString() } },
    });
    const { said, all, wallet } = await opens(at('10', says('0')), '1000');
    wallet.set(lay('10', '1000'));
    expect(all()).toBe('2000');
    const late = {
      ...move('in', 'arrived'),
      at: new Date(Date.now() - 600_000).toISOString(),
      transaction: { hash: '0xabc', url: null, block: '20' },
    };
    said.set(at('20', says('800', late)));
    expect(all()).toBe('2000');
    wallet.set(lay('20', '200'));
    expect(all()).toBe('2000');
  });
  // Catches: $800 gone, or there twice, on a page that opens while the wallet was last read before the block the move landed in.
  it.each([
    ['in', '1000', '800', undefined, '200'],
    ['out', '200', '0', '2000', '1000'],
  ])('opens right after a move %s with a sum that is right, or with none yet', async (way, before, worth, first, after) => {
    const lay = (block: string, amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [], block });
    const row = says(worth, { ...move(way, 'arrived'), transaction: { hash: '0xabc', url: null, block: '20' } });
    const { all, wallet, money } = await opens(
      { ...row, value: { ...row.value, asOf: { block: '21', at: new Date().toISOString() } } },
      before,
      '19',
    );
    expect(way === 'in' ? money.have.read().is : all()).toBe(first ?? 'loading');
    wallet.set(lay('21', after));
    expect(all()).toBe('2000');
  });
  // Catches: savings that nobody can read for a minute, shown as money that is gone.
  it('keeps them in the total while they can’t be read, and says so on a page that opens then', async () => {
    const { said, all, money } = await opens(says('800'), '200');
    expect(all()).toBe('2000');
    expect(value<Row[]>(money.places)).toContainEqual(expect.objectContaining({ where: 'savings', value: '800' }));
    said.set({ is: 'unknown', why: 'away' });
    expect(money.drawnAccount.read()).toMatchObject({ value: { everything: '2000' } });
  });
  it('shows the way in to somebody who has none yet, once they answer', async () => {
    const { all, money } = await opens(says('0'), '1000');
    expect(all()).toBe('2000');
    expect(value<Row[]>(money.places)).toContainEqual(expect.objectContaining({ where: 'savings', value: '0' }));
  });
  // Catches: "Your savings couldn’t be read" in the withdrawal of somebody who never had any, because the network was silent for a moment.
  it('knows while the network is silent that somebody who never saved has none, and says it of nobody else', async () => {
    const unseen = { asOf: null, savings: null, rate: null, free: null },
      of = (more: Row) => ({ ...says('0'), value: { ...overviews.off, ...unseen, ...more } });
    const { said, all, money } = await opens(of({}), '1000');
    const gaps = () => value<Row[]>(money.gaps).map((one) => one.id);
    expect([all(), gaps()]).toEqual(['2000', []]);
    for (const more of [
      { state: 'on', plan: overviews.on.plan },
      { state: 'stopping', canSignStop: true },
      { moves: overviews.stopping.moves },
      { elsewhere: overviews.elsewhere.elsewhere },
    ]) {
      said.set(of(more));
      expect(gaps()).toEqual(['savings']);
    }
  });
  // Catches: $800 less than they have and not a word about it, on a new device or right after they switched it on.
  it('waits for them, and says that they can’t be read, where nobody has said yet that there are none', async () => {
    const { said, all, money } = await opens({ is: 'loading' }, '200');
    // The account is there, and no total yet.
    expect(all()).toBeUndefined();
    said.set({ is: 'unknown', why: 'away' });
    expect(value<Row[]>(money.gaps)).toEqual([expect.objectContaining({ id: 'savings' })]);
    said.set(says('800'));
    expect(all()).toBe('2000');
  });
  it('waits for them when it was on before anything had gone in', async () => {
    const { said, all, money } = await opens({ ...says('0'), value: { ...says('0').value, plan: overviews.on.plan } }, '1000');
    expect(all()).toBe('2000');
    said.set({ is: 'loading' });
    expect(money.drawnAccount.read()).not.toMatchObject({ is: 'known', value: { everything: '1200' } });
    expect((await load('./savings')).inSavings((one) => one.read())).toMatchObject({ missing: 'loading' });
  });
  // Catches: a total without what they put in, on a page that opens right after they switched savings on, or on a device that heard of none before that.
  it.each(['here', 'on another device'])('waits for them after "there are none", when they were switched on since %s', async (where) => {
    const { said, all } = await opens({ ...says('0'), value: overviews.off }, '200');
    expect(all()).toBe('1200');
    const savings = await load('./savings');
    if (where === 'here') savings.maybeSavings('ann', overviews.on.plan!);
    said.set({ is: 'loading' });
    expect(savings.inSavings((one) => one.read())).toMatchObject({ missing: 'loading' });
    said.set({ is: 'unknown', why: 'away' });
    expect(savings.inSavings((one) => one.read())).toMatchObject({ missing: 'unread' });
    said.set(says('800'));
    expect(all()).toBe('2000');
  });
  /** The room itself, with a service that takes the yes or doesn't, and reads that answer what the test says. */
  async function switchesOn(before: Row = overviews.off) {
    const token = '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
      person = '0x1111111111111111111111111111111111111111',
      { address } = savingsPlace(token),
      endsAt = Math.floor(Date.now() / 1_000) + 365 * 86_400,
      plan = { keep: '200', most: '10000', until: new Date(endsAt * 1_000).toISOString() },
      dollars = { chainId: 84532, token },
      off = { ...before, dollars },
      lost = { ok: false, reason: 'unreachable', message: '' };
    const typedData = planTypedData(
      { chainId: 84532, savings: address },
      { person, runner: person, pool: person, keep: 200_000_000n, most: 10_000_000_000n, number: 1n, endsAt: BigInt(endsAt) },
    );
    account('0xann', 'ann', '1000');
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    w.answers.set('wallet', lies('1000'));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    /** What the service says now. The yes hangs until the test ends it. */
    const service = { overview: { ok: true, data: off } as Row, ends: null as ((answer: Row) => void) | null };
    const taken = vi.fn();
    const api = {
      scopedRest: (_: string, path: string) => {
        if (path === '/v1/overview') return Promise.resolve(service.overview);
        if (path === '/v1/plans') return Promise.resolve({ ok: true, data: { id: 'one', plan, toSign: [{ part: 'plan', typedData }] } });
        taken();
        return new Promise((done) => (service.ends = done));
      },
    };
    const reading = w.store<Row>({ data: null, failure: null, at: 0 });
    let ask: ((signal: AbortSignal) => Promise<Row>) | null = null;
    /** One look, as the shared reads do it: what fails leaves the last answer where it is. */
    const look = async () => {
      const said = await ask!(new AbortController().signal);
      reading.set(said.ok ? { data: said.data, failure: null, at: Date.now() } : { ...reading.read(), failure: said });
    };
    const money = await load('./index');
    const deps = {
      api: () => api,
      userId: w.userId,
      address: w.store(person),
      sign: async () => ({ status: 'signed', signature: '0x1' }),
      alone: async (_: string, work: () => Promise<unknown>) => ({ done: await work() }),
      read: (_: string, load: typeof ask) => ((ask = load), reading),
      again: () => undefined,
      wait: async () => undefined,
    } as never;
    const room = (await load('../rooms/savings')).createSavings(deps);
    (await load('./savings')).joinsSavings({ runs: w.store(true), said: room.now } as never);
    /** $800 leaves the wallet for savings, and only the wallet is read. */
    const goesIn = () => [...w.readings].find(([key]) => key.startsWith('next-wallet:'))![1].set(lies('200'));
    /** The total, and which places it says it couldn't read. */
    const shown = () => [value<{ everything?: string }>(money.drawnAccount).everything, ...value<Row[]>(money.gaps).map((one) => one.id)];
    /** The sum of now, which the months and the lines are made from, and how the savings stand in their own row. */
    const stands = () => [
      value<{ everything: string | null }>(money.have).everything,
      value<Row[]>(money.places).find((one) => one.where === 'savings')?.read,
    ];
    // Asked for once, as by a page that opens.
    money.ownAccount.read();
    await look();
    const pressed = () => room.on({ keep: '200', most: '10000' });
    const inside = { ...says('800').value, dollars, plan };
    return { pressed, service, look, shown, stands, goesIn, taken, lost, on: { ...off, plan }, inside };
  }
  // Catches: $800 less than they have and not a word about it for half a minute, after they switched savings on and the savings stopped answering: what
  // they said before that still counted. And under the right total a "You have now" that is $800 lower, beside savings of "$0.00".
  it.each(['is lost', 'comes'])(
    'leaves nothing out in silence from the yes until savings are read again, when its answer %s',
    async (answer) => {
      const { pressed, service, look, shown, stands, goesIn, taken, lost, on, inside } = await switchesOn();
      expect(shown()).toEqual(['2000']);
      const done = pressed();
      await vi.waitFor(() => expect(taken).toHaveBeenCalled());
      goesIn();
      expect(shown()).toEqual(['2000']);
      // A look that was asked before the service had the yes knows of no money either.
      await look();
      expect(shown()).toEqual(['2000']);
      service.overview = lost;
      await look();
      expect(shown()).toEqual(['2000', 'savings']);
      expect(stands()).toEqual([null, 'unknown']);
      for (let tries = 1; tries <= (answer === 'comes' ? 1 : 4); tries += 1) {
        await vi.waitFor(() => expect(taken).toHaveBeenCalledTimes(tries));
        service.ends!(answer === 'comes' ? { ok: true, data: on } : lost);
      }
      await done;
      await look();
      expect(shown()).toEqual(['2000', 'savings']);
      service.overview = { ok: true, data: inside };
      await look();
      expect(shown()).toEqual(['2000']);
      expect(stands()).toEqual(['2000', 'known']);
    },
  );
  // Catches: a total that waits for ever, or a word about savings, for somebody whose yes was turned down.
  it('goes on with "there are none" once they say so after the yes was turned down', async () => {
    const browser = browserKeeps();
    const { pressed, service, look, shown, taken, lost } = await switchesOn();
    const done = pressed();
    await vi.waitFor(() => expect(taken).toHaveBeenCalled());
    expect(browser['if.next.savings-at.ann']).toBe('true');
    service.ends!({ ok: false, reason: 'error', code: 'savings.frozen', message: 'Your account is frozen.' });
    await done;
    await look();
    await vi.waitFor(() => expect(browser['if.next.savings-at.ann']).toBe('[]'));
    expect(shown()).toEqual(['2000']);
    service.overview = lost;
    await look();
    expect(shown()).toEqual(['2000']);
  });
  // Catches: the same silence when they were read once more, just before the money went in.
  it.each([
    ['they are starting', { state: 'starting' }, true],
    ['something is due to go in', { next: { amount: '800', from: new Date(Date.now() - 1_000).toISOString(), again: false } }, true],
    ['nothing is due', { next: null }, false],
    ['nobody switched them on', { state: 'off', plan: null }, false],
  ])('when one look at them fails, says so only if money can have gone in since: %s', async (_when, last, tells) => {
    const { service, look, shown, lost, on } = await switchesOn();
    service.overview = { ok: true, data: { ...on, ...last } };
    await look();
    expect(shown()).toEqual(['2000']);
    service.overview = lost;
    await look();
    expect(shown()).toEqual(tells ? ['2000', 'savings'] : ['2000']);
  });
  // Catches: $800 less than they have and not a word about it, after a sign-out while the savings are away: their service isn't in the list of rooms then.
  it.each([
    ['who has some', says('800'), ['savings']],
    ['who had none', { ...says('0'), value: overviews.off }, []],
  ])('after a sign-out and while their service is away, tells it only to somebody %s', async (_who, first, gaps) => {
    const browser = browserKeeps();
    await opens(first, '200');
    sweep('ann');
    sweep(null);
    expect(JSON.stringify(browser)).not.toMatch(/0x/);
    reload();
    account('0xann', 'ann', '1000');
    (await load('./savings')).joinsSavings({ runs: w.store(false), said: w.store({ is: 'unknown', why: 'away' }) } as never);
    expect(value<Row[]>((await load('./index')).gaps).map((one) => one.id)).toEqual(gaps);
  });
  // Catches: the same silence while their service is down: it isn't among the rooms that run then. And a word about savings where there never were any.
  it.each([
    ['is down', false, true, ['savings']],
    ['is down, or not here: nobody can say', false, null, ['savings']],
    ['isn’t here', false, false, []],
  ])('remembers "none", and their service %s', async (_how, runs, away, gaps) => {
    browserKeeps();
    await opens({ ...says('0'), value: overviews.off }, '1000').then(({ all }) => all());
    reload();
    account('0xann', 'ann', '1000');
    const said = w.store({ is: 'unknown', why: 'away' });
    (await load('./savings')).joinsSavings({ runs: w.store(runs), away: w.store(away), said } as never);
    expect(value<Row[]>((await load('./index')).gaps).map((one) => one.id)).toEqual(gaps);
  });
  // Catches: a new phone that says nothing about the savings that it can't read, because it never heard of any.
  it('never heard of any, and their service is down: it says so', async () => {
    account('0xann', 'ann', '1000');
    const [runs, away, said] = [w.store(false), w.store<boolean | null>(true), w.store({ is: 'unknown', why: 'away' })];
    (await load('./savings')).joinsSavings({ runs, away, said } as never);
    const { gaps } = await load('./index');
    const named = () => value<Row[]>(gaps).map((one) => one.id);
    expect(named()).toContain('savings');
    // The list of rooms can't be read, so nobody can say whether they are down or were never here.
    away.set(null);
    expect(named()).toContain('savings');
    away.set(false);
    expect(named()).not.toContain('savings');
  });
  // Catches: "Your savings couldn't be read" at every visit of somebody who trades from a wallet of another app, and so can't have any.
  it('says nothing about savings that can’t be read to somebody who has no wallet of ours', async () => {
    const off = { ...says('0'), value: overviews.noWallet };
    const { said, all, money } = await opens(off, '1000');
    expect(all()).toBe('2000');
    said.set({ is: 'unknown', why: 'away' });
    expect(all()).toBe('2000');
    expect(value(money.gaps)).toEqual([]);
    expect(value<Row[]>(money.places).map((one) => one.where)).not.toContain('savings');
  });
  // Catches: $800 less and not a word about it, on a phone that remembers "no savings" from before they were switched on at the laptop.
  it('says "none" only while the savings answer', async () => {
    const off = { ...says('0'), value: overviews.off };
    const { said, all, money } = await opens(off, '1000');
    expect(all()).toBe('2000');
    expect(value(money.gaps)).toEqual([]);
    said.set({ is: 'unknown', why: 'away' });
    expect(value<Row[]>(money.gaps).map((one) => one.id)).toEqual(['savings']);
    said.set({ ...off, is: 'old', at: Date.now() - 60_000 });
    expect(value<Row[]>(money.gaps).map((one) => one.id)).toEqual(['savings']);
    said.set({ ...off, at: Date.now() });
    expect(value(money.gaps)).toEqual([]);
  });
});

describe('protected money', () => {
  const [SAFE, SHOP] = ['0x5afe', '0x5409'];
  const day = 86_400_000;
  type Kept = Record<string, unknown>;
  const kept = (more: Kept = {}, holds: string | null = '300'): Kept => ({
    address: SAFE,
    network: 'Test',
    chainId: 1,
    now: Date.now(),
    key: 'main',
    owner: '0xkey',
    everyday: '0xAnn',
    coins: [{ asset: 'USDC', holds, worth: holds, dollar: true, aDay: '100', perPayee: '100', left: '100', caps: [] }],
    happened: [],
    ...more,
  });
  beforeEach(() => {
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
  });
  /** What the engine of these accounts says. The page is put together by whoever opens it, as in `live/index.ts`. */
  async function joins(first: unknown) {
    const [accounts, paying] = [w.store(first), w.store<unknown[]>([])];
    (await load('./protected')).asksProtected({ accounts, paying } as never);
    return { accounts, paying };
  }
  const says = (...all: Kept[]) => ({ value: all, at: Date.now() });
  const moved = (more: Kept): Kept => ({
    hash: '0xin',
    id: 'wallet:0xin:0',
    asset: 'USDC',
    amount: '300',
    at: Date.now() - day / 2,
    network: 'Test',
    failed: false,
    link: null,
    way: 'out',
    with: SAFE,
    sure: true,
    ...more,
  });
  function listsOf(...rows: Kept[]) {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('passage', ok({ network: 'Test', chainId: 1, from: 0, coins: null, rows, costs: [] }));
  }
  const value = <T>(one: { read(): unknown }): T => (one.read() as { value: T }).value;

  // Catches: the total on the laptop $70 lower for a minute, without a word, after $70 went into an account that was made on the phone (main, 31 Dec 2026).
  it('asks at once whether there is an account when another amount lies in the wallet, and not at every other read', async () => {
    account('0xann', 'ann', '1000');
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    const lies = (amount: string) => ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
    w.answers.set('wallet', lies('300'));
    const accounts = w.store<unknown>(says()),
      again = vi.fn(() => accounts.set(says(kept({}, '70'))));
    (await load('./protected')).asksProtected({ accounts, paying: w.store([]), again } as never);
    const money = await load('./index');
    onTestFinished(money.ownAccount.watch(() => undefined));
    const total = () => value<{ everything: string }>(money.ownAccount).everything;
    const wallet = [...w.readings].find(([key]) => key.startsWith('next-wallet:'))![1];
    wallet.set(lies('300'));
    await Promise.resolve();
    expect([total(), again.mock.calls.length]).toEqual(['1300', 0]);
    wallet.set(lies('230'));
    await Promise.resolve();
    expect([total(), again.mock.calls.length]).toEqual(['1300', 1]);
  });

  // Catches: "Everything you have" $50 too high, and the month's opening with it, on the laptop right after $50 went in or came back on the phone: the
  // page's first look had the money in its new place, and the list that tells of it came after that (the beta, 2 Jan 2027).
  it.each([
    ['in', 'the wallet’s own list', { wallet: '250', there: '50' }],
    ['back', 'the account itself', { wallet: '300', there: '0' }],
  ] as const)('counts what went %s on another device once, told by %s', async (way, _, lay) => {
    account('0xann', 'ann', '1000');
    const at = Date.now() - 20_000;
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    const wallet = (block: string, amount: string) => ok({ block, rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
    const passage = { network: 'Test', chainId: 84532, from: 1, whole: 20, coins: null, costs: [] };
    const paid = { what: 'pay', asset: 'USDC', amount: '50', to: { address: '0xANN', name: null }, at, tx: '0xOUT', block: 12 };
    const reads = (block: number, holds: string) =>
      says(kept({ chainId: 84532, block, happened: way === 'back' && block >= 12 ? [paid] : [] }, holds));
    w.answers.set('wallet', wallet('20', lay.wallet));
    w.answers.set('passage', ok({ ...passage, rows: [] }));
    // What came back is in the wallet already, and the account was read before it: this page can't know that yet, and says the sum with its next answer.
    const { accounts } = await joins(reads(way === 'in' ? 20 : 11, '50'));
    const money = await load('./index');
    onTestFinished(money.ownAccount.watch(() => undefined));
    const total = () => value<{ everything: string }>(money.ownAccount).everything;
    const flies = () => value<{ onItsWay?: true }[]>(money.holdings).some((one) => one.onItsWay);
    if (way === 'in') {
      expect([total(), flies()]).toEqual(['1300', false]);
      const list = [...w.readings].find(([key]) => key.startsWith('next-passage:'))![1];
      list.set(ok({ ...passage, rows: [moved({ amount: '50', at, block: 12, token: '0xdollar' })] }));
    } else accounts.set(reads(20, '0'));
    expect([total(), flies()]).toEqual(['1300', false]);
  });

  // Catches: $11,058.56 for $11,008.56 for some seconds, on a laptop that hears of the account only when its first $50 lie there (the beta, 2 Jan 2027).
  it('doesn’t count the first money of an account it had never heard of until the wallet was read again', async () => {
    account('0xann', 'ann', '1000');
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    const lies = (block: string, amount: string) => ok({ block, rows: [{ symbol: 'USDC', token: '0xdollar', amount }], unread: [] });
    w.answers.set('wallet', lies('11', '300'));
    w.answers.set('passage', ok({ network: 'Test', chainId: 84532, from: 1, whole: 11, coins: null, costs: [], rows: [] }));
    const { accounts } = await joins({ value: null, at: Date.now() });
    const money = await load('./index');
    onTestFinished(money.ownAccount.watch(() => undefined));
    const total = () => value<{ everything: string }>(money.ownAccount).everything;
    expect(total()).toBe('1300');
    accounts.set(says(kept({ chainId: 84532, block: 20 }, '50')));
    expect(total()).toBe('1300');
    const wallet = [...w.readings].find(([key]) => key.startsWith('next-wallet:'))![1];
    wallet.set(lies('21', '250'));
    expect(total()).toBe('1300');
  });

  // Catches: "All your money" $3,000 lower after somebody moved $3,000 to where nobody can take it (main, 30 Dec 2026).
  it('counts in the total, as a place of its own from which nothing leaves by a form', async () => {
    account('0xann', 'ann', '1000');
    await joins(says(kept(), kept({ address: '0x5afe2' }, '20.5')));
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1320.5' } });
    expect(value<unknown[]>(money.places)).toContainEqual(
      expect.objectContaining({ where: 'protected', value: '320.5', mayLeave: '0', read: 'known' }),
    );
    expect(value(money.holdings)).toContainEqual(expect.objectContaining({ asset: 'USDC', where: 'protected', amount: '320.5' }));
    expect(money.mayLeave.read()).toMatchObject({ value: '1000' });
  });

  // Catches: "went out −$3,000" for money that only changed its place, a line of the total that falls on that day, and a day that lost $3,000.
  it('is a move when it goes there and when it comes back, and the line of the total stays where it was', async () => {
    const back = moved({ hash: '0xout', id: 'wallet:0xout:0', way: 'in', amount: '100', at: Date.now() - day / 4 });
    listsOf(moved({}), back, moved({ hash: '0xshop', id: 'wallet:0xshop:0', with: SHOP, amount: '7', at: Date.now() - day / 8 }));
    const paid = { what: 'pay', asset: 'USDC', amount: '100', to: { address: '0xANN', name: null }, at: Date.now() - day / 4, tx: '0xOUT' };
    await joins(says(kept({ happened: [paid] }, '200')));
    const { listed } = await load('./lists');
    const rows = value<{ moved: { kind: string; what: string; words: string; more: string; to: string | null; other: string | null }[] }>(
      listed,
    );
    expect(rows.moved.filter((one) => one.kind !== 'in').map(({ kind, what, words, more, to }) => [kind, what, words, more, to])).toEqual([
      ['out', 'withdrawal', 'USDC sent', `To ${SHOP}`, null],
      ['own', 'transfer', 'USDC moved to your wallet', 'From protected money', 'wallet'],
      ['own', 'transfer', 'USDC moved to protected money', 'From your wallet', 'protected'],
    ]);
    // 207 lay in the wallet before: 200 of it lie in the account now, and 7 went to the shop
    const { change, worth } = await load('./then');
    const now = value<{ deposits: string; withdrawals: string; note?: string }>(change('1W', 'everything'));
    expect(now).toMatchObject({ deposits: '1000', withdrawals: '-7' });
    expect(now.note ?? '').not.toContain('protected');
    expect(value<{ v: number }[]>(worth('1W', 'everything')).map((one) => one.v)).toEqual([207, 1207, 1220.5]);
  });

  // Catches: "Everything you have" too high by the whole amount, for as long as the exchange takes, on a page that was opened after money from trading had
  // arrived there. What went in from their own wallet is no answer to it, and where no account can tell, the sum leaves it out and says so.
  it.each([
    ['there, and the account lists it', '549', [{}], '1549', 0],
    ['not there yet', '50', [], '1549', 1],
    ['not there yet, and as much came from the wallet', '549', [{ from: '0xANN' }], '2048', 1],
    ['there, and nobody can read what came in', '549', null, '1549', 0],
  ] as const)('counts what trading pays straight into it once: %s', async (_, holds, came, total, flying) => {
    const readNow = (value: unknown) => ({ ...ok(value), at: Date.now() });
    account('0xann', 'ann', '1000');
    w.answers.set('b:0xann', readNow([{ asset: 'USDC', free: '1000', locked: '0', total: '1000' }]));
    const [now, asked] = [Date.now(), Date.now() - 40_000];
    const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    w.answers.set('wallet', readNow({ block: '20', rows: [], unread: [] }));
    w.answers.set('passage', readNow({ network: 'Test', chainId: 84532, from: 1, whole: 20, coins: null, costs: [], rows: [] }));
    const fees = { fee: { known: true, value: '0' }, networkFee: { known: true, value: '1' } };
    const row = { nonce: '7', asset: 'USDC', amount: '500', destination: SAFE, status: 'pending', askedAt: new Date(asked).toISOString() };
    w.answers.set('next-withdrawals:0xann', readNow([{ ...row, ...fees }]));
    const paidIn = { asset: 'USDC', amount: '499', from: '0xbridge', at: now - 20_000, tx: '0xin', block: 12 };
    const list = came && { came: { since: now - 500_000, assets: ['USDC'], all: came.map((one) => ({ ...paidIn, ...one })) } };
    await joins(says(kept({ chainId: 84532, block: 20, ...list }, holds)));
    const money = await load('./index');
    onTestFinished(money.ownAccount.watch(() => undefined));
    expect(value<{ everything: string }>(money.ownAccount).everything).toBe(total);
    expect(value<{ onItsWay?: true }[]>(money.holdings).filter((one) => one.onItsWay)).toHaveLength(flying);
  });

  // Catches: a withdrawal straight to it as money that left, the coins for its key's fees as a payment to somebody, and a list that calls the address a
  // stranger's until its engine answers.
  it('knows its address and its main key wherever something goes to them', async () => {
    listsOf(moved({}), moved({ hash: '0xfee', id: 'wallet:0xfee:0', with: '0xKEY', asset: 'ETH', amount: '0.01' }));
    const row = { nonce: '7', asset: 'USDC', amount: '50', destination: '0x5AFE', status: 'done', askedAt: new Date().toISOString() };
    const free = { fee: { known: true, value: '0' }, networkFee: { known: true, value: '0' } };
    w.answers.set('next-withdrawals:0xann', ok([{ ...row, ...free }]));
    const { accounts } = await joins({ missing: 'loading' });
    const [{ listed }, { moneyWith }] = [await load('./lists'), await load('./rooms')];
    expect(listed.read()).toMatchObject({ missing: 'loading' });
    // on the laptop: the phone holds the key
    accounts.set(says(kept({ key: null }, '350')));
    const { moved: all } = value<{ moved: { words: string; kind: string; other: string | null; amount: string }[] }>(listed);
    expect(all).toContainEqual(expect.objectContaining({ kind: 'own', words: expect.stringMatching(/protected money/), amount: '50' }));
    expect(all).toContainEqual(expect.objectContaining({ words: 'ETH sent to your main key', name: 'your main key' }));
    expect(all.some((one) => one.other === SAFE)).toBe(false);
    expect(value(moneyWith().people)).toEqual([]);
  });

  // Catches: coins of a stranger told as ours because ours lie beside them, and a guess where the wallet's list can't be read.
  it('says who put the coin for network fees there only when all of it is ours, and that nobody knows when its list is silent', async () => {
    const [door, network] = ['0xD00R', 'Base Sepolia'];
    const gas = (more: Kept = {}) =>
      moved({ hash: '0xgas', id: 'wallet:0xgas:native:0', asset: 'ETH', amount: '0.001', way: 'in', ...more });
    const ours = gas({ with: door.toLowerCase(), network });
    const from = async (rows: Kept[], { practice = true, whole = 20 as number | null, lies = '0.001' } = {}) => {
      reload();
      w.readings.clear();
      listsOf(...rows);
      const deposit = { chainId: 84532, token: '0xdollar', asset: 'USDC', tokenDecimals: 6, address: door, credits: 'sender' };
      w.venueSays.set({ value: { venue: { id: 'v', displayName: 'V', practice }, chainId: 84532, deposit }, at: 2 });
      w.answers.set('wallet', ok({ rows: [{ symbol: 'ETH', token: null, amount: lies }], unread: [] }));
      const list = { network, chainId: 84532, from: whole === null ? null : 0, coins: null, rows, costs: [] };
      w.answers.set('passage', ok(whole === null ? list : { ...list, whole }));
      return value((await load('./lists')).feeCoinFrom);
    };
    expect(await from([ours])).toBe('us');
    expect(await from([ours, gas({ id: 'b', hash: '0xb', with: '0xstranger', network })])).toBeNull();
    expect(await from([ours], { lies: '0.5' })).toBeNull();
    expect(await from([])).toBeNull();
    expect(await from([ours], { practice: false })).toBeNull();
    expect(await from([], { whole: null })).toBe('unknown');
  });

  // Catches: "Went out −$56.70" beside payments of $50.14, because $6.56 had gone to their own main key for its fees (the beta, 2 Jan 2027).
  it('never counts what their own main key got for its fees as money that went out', async () => {
    const at = Date.now() - day / 4;
    const fee = moved({ hash: '0xfee', id: 'wallet:0xfee:0', with: '0xKEY', amount: '6.56', at });
    listsOf(fee, moved({ hash: '0xshop', id: 'wallet:0xshop:0', with: SHOP, amount: '50.14', at }));
    await joins(says(kept({}, '0')));
    const { change } = await load('./then');
    expect(change('1W', 'everything').read()).toMatchObject({ value: { withdrawals: '-50.14', apart: '-6.56' } });
  });

  // Catches: the total that falls for the minute between the wallet's answer and the account's, and "Sent to 0x5afe…" about their own money.
  it('follows what this browser sends in from the wallet until it lies there', async () => {
    account('0xann', 'ann', '1000');
    const token = '0xdollar';
    const deposit = { chainId: 84532, token, asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    w.answers.set('wallet', ok({ block: '1', rows: [{ symbol: 'USDC', token, amount: '305' }], unread: [] }));
    const sent = {
      id: 'm',
      kind: 'send',
      to: '0x5AFE',
      owner: '0xann',
      asset: 'USDC',
      coin: 'USDC',
      amount: '300',
      fee: '0',
      signed: '300',
      takes: 10,
      network: 'Test',
      way: null,
      door: null,
      gas: null,
      key: 'k',
      at: Date.now(),
      is: 'left',
      code: false,
      approval: null,
      confirmedAt: null,
      sentAt: Date.now(),
      endedAt: null,
      nonce: null,
      count: 1,
      tx: '0xin',
      why: null,
      back: false,
      doubt: false,
    };
    const box = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() {
        return box.size;
      },
      key: (i: number) => [...box.keys()][i] ?? null,
      getItem: (key: string) => box.get(key) ?? null,
      setItem: (key: string, text: string) => void box.set(key, text),
      removeItem: (key: string) => void box.delete(key),
    });
    onTestFinished(() => void vi.unstubAllGlobals());
    const { accounts } = await joins(says(kept({}, '20')));
    const money = await load('./index');
    const total = () => value<{ everything: string }>(money.ownAccount).everything;
    expect(total()).toBe('1325');
    box.set('if.next.money.0xann.m', JSON.stringify(sent));
    expect(total()).toBe('1325');
    const wallet = [...w.readings].find(([key]) => key.startsWith('next-wallet:'))![1];
    wallet.set(ok({ block: '2', rows: [{ symbol: 'USDC', token, amount: '5' }], unread: [] }));
    expect(total()).toBe('1325');
    expect(value(money.holdings)).toContainEqual(expect.objectContaining({ where: 'protected', amount: '300', onItsWay: true }));
    const { joinSending } = await load('../moves/sending');
    const idle = { acting: () => null, status: () => null, whileAsked: () => () => null };
    const { rows } = joinSending(idle as never);
    const own = value<{ move: { kind: string; to: unknown; words: string } }[]>(rows)[0]!.move;
    expect(own).toMatchObject({ kind: 'move', words: 'Moving 300 USDC to protected money', to: { where: 'protected' } });
    accounts.set(says(kept({}, '320')));
    expect(total()).toBe('1325');
    expect(value<{ onItsWay?: true }[]>(money.holdings).some((one) => one.onItsWay)).toBe(false);
  });

  // Catches: a payment from there to a shop that no list tells, and the past of the total too low by it.
  it('tells what went out of there to somebody else, once, and says when it can’t follow the rest back', async () => {
    listsOf(moved({}));
    const paid = { what: 'pay', asset: 'USDC', amount: '50', to: { address: SHOP, name: null }, at: Date.now() - day / 4, tx: '0xpaid' };
    const { accounts } = await joins(says(kept({ happened: [paid] }, '250')));
    const [{ listed }, { change }] = [await load('./lists'), await load('./then')];
    expect(value<{ moved: unknown[] }>(listed).moved).toContainEqual(
      expect.objectContaining({ kind: 'out', words: 'USDC sent', where: 'protected', amount: '-50', other: SHOP }),
    );
    expect(value(change('1W', 'everything'))).toMatchObject({ withdrawals: '-50' });
    expect(value(change('1W', 'everything'))).not.toMatchObject({ note: expect.stringContaining('protected money') });
    // a friend sent 40 there, which stands in no list
    accounts.set(says(kept({ happened: [paid] }, '290')));
    expect(value(change('1W', 'everything'))).toMatchObject({ withdrawals: '-50', note: expect.stringContaining('protected money') });
  });

  // Catches: the total that falls by $3,000 because the network didn't answer, as if somebody had taken it.
  it('keeps the last whole total and names what is missing while it can’t be read', async () => {
    account('0xann', 'ann', '1000');
    const { accounts } = await joins(says(kept()));
    const money = await load('./index');
    expect(money.drawnAccount.read()).toMatchObject({ is: 'known', value: { everything: '1300' } });
    const named = () =>
      value<{ where: string; words: string }[]>(money.gaps).flatMap((one) => (one.where === 'protected' ? [one.words] : []));
    for (const silent of [
      { missing: 'unread', why: 'No answer.' },
      says(kept({}, null)),
      { ...says(kept()), at: Date.now() - 60_000, late: true },
    ]) {
      accounts.set(silent);
      expect(money.drawnAccount.read()).toMatchObject({ is: 'old', value: { everything: '1300' } });
      expect(named()).toEqual(['Your protected money couldn’t be read']);
      accounts.set(says(kept()));
      expect([money.drawnAccount.read().is, named()]).toEqual(['known', []]);
    }

    // a page that opens and never hears of it says so beside the rest
    reload();
    await joins({ missing: 'unread', why: 'No answer.' });
    const next = await load('./index');
    expect(next.ownAccount.read()).toMatchObject({ value: { everything: '1000' } });
    expect(value(next.gaps)).toMatchObject([{ id: 'protected', where: 'protected' }]);
    const { lacksPlace } = await import('./have');
    expect(lacksPlace(value(next.have))).toBe(true);
  });

  // Catches: money that went into a protected account from the phone in no total on the laptop, which remembers that there was none, and no word about it.
  it('is no "none" until that is read, whatever this browser remembers', async () => {
    const box = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() {
        return box.size;
      },
      key: (i: number) => [...box.keys()][i] ?? null,
      getItem: (key: string) => box.get(key) ?? null,
      setItem: (key: string, text: string) => void box.set(key, text),
      removeItem: (key: string) => void box.delete(key),
    });
    onTestFinished(() => void vi.unstubAllGlobals());
    const opened = async (first: unknown) => {
      account('0xann', 'ann', '1000');
      reload();
      const { accounts } = await joins(first);
      const { ownAccount, gaps } = await load('./index');
      return { accounts, total: () => (ownAccount.read() as { value: { everything?: string } }).value.everything, gaps };
    };
    const LOADING = { missing: 'loading' };
    const first = await opened(LOADING);
    expect(first.total()).toBeUndefined();
    first.accounts.set({ value: null, at: 1 });
    expect(first.total()).toBe('1000');
    const waits = await opened(LOADING);
    expect(waits.total()).toBeUndefined();
    waits.accounts.set(says(kept()));
    expect(waits.total()).toBe('1300');
    waits.accounts.set({ value: null, at: Date.now() });
    expect(waits.total()).toBe('1000');
    const away = await opened({ missing: 'unread', why: 'No answer.' });
    expect([away.total(), value(away.gaps)]).toMatchObject([
      '1000',
      [{ id: 'protected', words: 'Your protected money couldn’t be read', why: 'There was none when we last looked.' }],
    ]);
    // while the reads fail, "none" of a moment ago stands, and that of three minutes ago doesn't
    const late = await opened({ value: null, at: Date.now(), late: true });
    expect(value(late.gaps)).toEqual([]);
    late.accounts.set({ value: null, at: Date.now() - 180_000, late: true });
    expect(value(late.gaps)).toMatchObject([{ id: 'protected' }]);
    // it knows of one from now on, so the next page waits for it
    const has = await opened(says(kept()));
    expect(has.total()).toBe('1300');
    expect((await opened(LOADING)).total()).toBeUndefined();
  });

  // Catches: $1,000,000 in "All your money" because somebody typed the address of an account that isn't theirs.
  it('leaves out an account that they only said is theirs, by name', async () => {
    account('0xann', 'ann', '1000');
    await joins(says(kept({ key: 'other', everyday: '0xsomebody' }, '1000000')));
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1000' } });
    expect(value(money.gaps)).toMatchObject([
      { where: 'protected', words: expect.stringContaining('isn’t counted until one of your keys') },
    ]);
    expect(value<{ where: string }[]>(money.places).some((one) => one.where === 'protected')).toBe(false);
  });

  // Catches: the dollars that went back to the wallet counted there and in the account they had left.
  it('counts what it sends back once, before the wallet and after it', async () => {
    account('0xann', 'ann', '1000');
    const token = '0xdollar';
    const deposit = { chainId: 84532, token, asset: 'USDC', tokenDecimals: 6, address: '0xdoor', credits: 'sender' };
    w.venueSays.set({ value: { venue: { id: 'v', displayName: 'Test' }, chainId: 84532, deposit }, at: 2 });
    w.answers.set('wallet', ok({ block: '1', rows: [{ symbol: 'USDC', token, amount: '5' }], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
    const { accounts, paying } = await joins(says(kept()));
    const money = await load('./index');
    const total = () => value<{ everything: string }>(money.ownAccount).everything;
    expect(total()).toBe('1305');
    paying.set([{ tx: '0xBACK', account: SAFE, asset: 'USDC', amount: '100' }]);
    expect(total()).toBe('1305');
    // the wallet has it first
    const wallet = [...w.readings].find(([key]) => key.startsWith('next-wallet:'))![1];
    wallet.set(ok({ block: '2', rows: [{ symbol: 'USDC', token, amount: '105' }], unread: [] }));
    expect(total()).toBe('1305');
    const paid = { what: 'pay', asset: 'USDC', amount: '100', to: { address: '0xann', name: null }, at: Date.now(), tx: '0xback' };
    accounts.set(says(kept({ happened: [paid] }, '200')));
    expect(total()).toBe('1305');
    // the second time the account says it first
    const again = { ...paid, amount: '50', tx: '0xmore' };
    accounts.set(says(kept({ happened: [again, paid] }, '150')));
    expect(total()).toBe('1305');
    expect(value(money.holdings)).toContainEqual(expect.objectContaining({ where: 'wallet', amount: '50', onItsWay: true }));
    wallet.set(ok({ block: '3', rows: [{ symbol: 'USDC', token, amount: '155' }], unread: [] }));
    expect(total()).toBe('1305');
    expect(value<{ onItsWay?: true }[]>(money.holdings).some((one) => one.onItsWay)).toBe(false);
  });
});

describe('what trades automatically, and the wallet its own orders wait in', () => {
  const day = 86_400_000;
  const iso = (ago: number): string => new Date(Date.now() - ago).toISOString();
  type Row = Record<string, unknown>;
  const run = (more: Row = {}): Row => ({
    runId: 'r1',
    name: 'Buy the dip',
    account: '0xIDEA',
    state: 'running',
    symbol: 'BTC-PERP',
    made: { today: '-2', total: '-12.5', worth: '487.5', asOf: iso(0) },
    startedAt: iso(day / 2),
    ...more,
  });
  const says = (...runs: Row[]) => ({ data: { runs }, failure: null, at: Date.now() });
  const lost = { data: null, failure: { ok: false, reason: 'unreachable', message: '' }, at: 0 };
  const value = <T>(one: { read(): unknown }): T => (one.read() as { value: T }).value;
  beforeEach(() => {
    w.answers.set('wallet', ok({ rows: [], unread: [] }));
    w.walletNow.set({ connected: { provider: {} }, address: '0xann', chainId: 84532 });
  });
  async function ideas(first: unknown, result: unknown = lost) {
    const list = w.store(first);
    (await load('./ideas')).asksIdeas({ list: () => list, result: () => w.store(result) } as never);
    return list;
  }

  // Catches: the total on the phone $500 lower and "nothing of yours is open" for up to a minute after an idea was started on the laptop (main, 31 Dec 2026).
  it('asks at once for their ideas when money left trading that no list tells of, and not while a price moves', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const list = w.store<unknown>(says()),
      again = vi.fn(() => list.set(says(run({ made: { today: '0', total: '0', worth: '500', asOf: iso(0) } }))));
    (await load('./ideas')).asksIdeas({ list: () => list, result: () => w.store(lost), again } as never);
    const money = await load('./index');
    const { change } = await load('./then');
    onTestFinished(change('1D', 'everything').watch(() => undefined));
    onTestFinished(money.ownAccount.watch(() => undefined));
    const total = () => value<{ everything: string }>(money.ownAccount).everything;
    const holds = async (equity: string) => {
      const at = Date.now();
      w.readings
        .get('perps-account-summary:0xann')!
        .set({ ...ok({ asset: 'USDC', equity, free: equity, usedMargin: '0', withdrawable: equity }), at });
      w.readings.get('b:0xann')!.set({ ...ok([{ asset: 'USDC', free: equity, locked: '0', total: equity }]), at });
      await Promise.resolve();
    };
    await holds('1020.6');
    expect([total(), again.mock.calls]).toEqual(['1020.6', []]);
    await holds('520.6');
    expect([total(), again.mock.calls]).toEqual(['1020.6', [['ann']]]);
  });

  // Catches: "All your money" $500 lower as soon as an idea trades with it, and "Not counted here" under every total (main, 30 Dec 2026).
  it('counts what an idea holds, once for each account, as a place that nothing leaves by a form', async () => {
    account('0xann', 'ann', '1000');
    await ideas(
      says(
        run(),
        run({ runId: 'r0', state: 'over', made: null, worth: null }),
        run({ runId: 'r9', account: '0xother', made: null, worth: '3' }),
      ),
    );
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1490.5' } });
    expect(value<unknown[]>(money.places)).toContainEqual(
      expect.objectContaining({ where: 'ideas', name: 'Ideas and copies', value: '490.5', mayLeave: '0', read: 'known' }),
    );
    expect(money.mayLeave.read()).toMatchObject({ value: '1000' });
  });

  // Catches: a total that is whole to look at while nobody can say what the ideas hold.
  it('names what can’t be read, also to somebody who had none', async () => {
    account('0xann', 'ann', '1000');
    const list = await ideas(says(run({ made: null, worth: null })));
    const money = await load('./index');
    const words = () => value<{ words: string }[]>(money.gaps).map((one) => one.words);
    expect(words()).toEqual(['The balance of your ideas and copies couldn’t be read']);
    list.set(says());
    expect(words()).toEqual([]);
    list.set({ data: null, failure: null, at: 0 });
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1000' } });
    list.set(lost);
    expect(words()).toEqual(['The balance of your ideas and copies couldn’t be read']);
    // "None" of a moment ago stands while the reads fail, and that of three minutes ago doesn't.
    const none = (ago: number) => ({ ...says(), at: Date.now() - ago, failure: lost.failure });
    list.set(none(30_000));
    expect(words()).toEqual([]);
    list.set(none(180_000));
    expect(words()).toEqual(['The balance of your ideas and copies couldn’t be read']);
  });
  // Catches: $1,000 that went into an idea from the phone in no total on the laptop, which remembers that there was none, and no word about it.
  it('is no "none" on a device that remembers none, while the list is read or can’t be', async () => {
    account('0xann', 'ann', '1000');
    vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'if.next.ideas-at.ann' ? '[]' : null), setItem: () => undefined });
    onTestFinished(() => void vi.unstubAllGlobals());
    history('0xann');
    const list = await ideas({ data: null, failure: null, at: 0 });
    const money = await load('./index');
    const { activity } = (await load('./rooms')).moneyWith();
    expect(money.have.read()).toEqual({ is: 'loading' });
    expect(value<{ everything?: string }>(money.ownAccount).everything).toBeUndefined();
    expect(activity({}).read()).toMatchObject({ is: 'loading' });
    list.set(lost);
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1000' } });
    expect(value(money.gaps)).toMatchObject([{ id: 'ideas', asset: 'USDC', why: 'There was none when we last looked.' }]);
    expect(value<{ coming: string[] }>(activity({})).coming).toContain('What your ideas and copies made couldn’t be read');
    list.set(says(run({ made: { today: '0', total: '0', worth: '1000', asOf: iso(0) } })));
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '2000' } });
    expect(value(money.gaps)).toEqual([]);
    expect(value<{ coming?: string[] }>(activity({})).coming).toBeUndefined();
  });

  // Catches: "went out −$500" for money that only changed its place, and a loss of the idea that is in no change of the total.
  it('has the move as a move, and what the idea made in the change of the total', async () => {
    account('0xann', 'ann', '520.5');
    history('0xann');
    w.answers.set('passage', ok({ network: 'Test', chainId: 1, from: 0, coins: null, rows: [], costs: [] }));
    const row = {
      moveId: 'a',
      with: 'sub_account',
      direction: 'out',
      asset: 'USDC',
      amount: '500',
      place: '0xidea',
      movedAt: iso(day / 2 + 1),
    };
    w.answers.set('next-own-moves:0xann', ok([row]));
    const trade = { n: 1, closedAt: iso(day / 4), openedAt: iso(day / 3), net: '-10', fees: '0.5' };
    await ideas(says(run()), {
      data: { net: '-12.5', trades: [trade, { ...trade, n: 2, closedAt: null, net: null }] },
      failure: null,
      at: 1,
    });
    const { listed } = await load('./lists');
    const rows = value<{ moved: { id: string; kind: string; words: string; more: string; to: string }[] }>(listed).moved;
    expect(rows).toContainEqual(
      expect.objectContaining({ id: 'a', kind: 'own', to: 'ideas', words: 'USDC moved to your ideas and copies' }),
    );
    expect(rows).toContainEqual(expect.objectContaining({ id: 'idea:r1:1', words: 'BTC-PERP closed', more: 'By your idea “Buy the dip”' }));
    const { change } = await load('./then');
    const now = value<Record<string, string>>(change('1W', 'everything'));
    // 1000 came in, the account made 20.5, the idea lost 12.5: a trade closed at −9.5 before its fee, and 2.5 is open
    expect(now).toMatchObject({ to: '1008', deposits: '1000', withdrawals: '0', trading: '8.5', fees: '-0.5' });
    expect(now['note'] ?? '').not.toMatch(/sub-account|ideas/);
  });

  // Catches: what its trades came to told as all it made, while what is open now can't be read and its own page says "PnL unavailable".
  it('lists the trades that ended, and says that what it made in all isn’t known', async () => {
    account('0xann', 'ann', '1000');
    history('0xann');
    const trade = { n: 1, closedAt: iso(day / 4), openedAt: iso(day / 3), net: '-10', fees: '0.5' };
    await ideas(says(run({ made: null, worth: null })), { data: { net: '-12.5', trades: [trade] }, failure: null, at: 1 });
    const { activity } = (await load('./rooms')).moneyWith();
    expect(value<{ coming: string[] }>(activity({})).coming).toContain('What your ideas and copies made couldn’t be read');
    const { listed } = await load('./lists');
    const rows = value<{ moved: { id: string }[] }>(listed).moved.filter(({ id }) => id.startsWith('idea:'));
    expect(rows.map(({ id }) => id)).toEqual(['idea:r1:1']);
  });

  // Catches: the $500 in neither place, or in both, for the seconds between the signature and the next read of each.
  it('counts money once while it goes to an idea', async () => {
    account('0xann', 'ann', '1000');
    const list = await ideas(says());
    const { countsIdeas } = await load('./ideas-moves');
    const money = await load('./index');
    const all = () => value<{ everything: string }>(money.ownAccount).everything;
    expect(all()).toBe('1000');
    let ends!: (end: unknown) => void;
    const part = countsIdeas({
      start: (_: unknown, step: (now: string) => void) => (step('move_money'), new Promise((end) => (ends = end))),
    } as never);
    const going = part.start({ id: 'r1', money: '500' } as never, () => undefined);
    expect(all()).toBe('1000');
    account('0xann', 'ann', '500');
    expect(all()).toBe('1000');
    list.set(says(run({ made: { today: '0', total: '0', worth: '500', asOf: iso(0) } })));
    expect(all()).toBe('1000');
    ends({ is: 'trades', id: 'r1' });
    await going;
    expect(all()).toBe('1000');
  });

  // Catches: the total that falls for some seconds, because $500 were looked for on the way while only $1.60 moved: the rest lay there from before.
  it('counts only what moves as on its way where most of it lies there already', async () => {
    account('0xann', 'ann', '1000');
    const lies = (worth: string) => says(run({ made: { today: '0', total: '0', worth, asOf: iso(0) } }));
    const list = await ideas(lies('498.4'));
    const { countsIdeas } = await load('./ideas-moves');
    const money = await load('./index');
    const all = () => value<{ everything: string }>(money.ownAccount).everything;
    expect(all()).toBe('1498.4');
    let ends!: (end: unknown) => void;
    const told: unknown[][] = [];
    const part = countsIdeas({
      start: (_: unknown, step: (now: string, goesIn?: string) => void) => (step('move_money', '1.6'), new Promise((end) => (ends = end))),
    } as never);
    const going = part.start({ id: 'r2', money: '500' } as never, (...one) => void told.push(one));
    expect(told).toEqual([['move_money', '1.6']]);
    account('0xann', 'ann', '998.4');
    expect(all()).toBe('1498.4');
    list.set(lies('500'));
    expect(all()).toBe('1498.4');
    ends({ is: 'trades', id: 'r2' });
    await going;
    expect(all()).toBe('1498.4');
  });

  // Catches: "Close it with your wallet" that has the wallet close nothing, because the count of the money dropped that word on its way.
  it('passes on that their wallet closes the trade first', async () => {
    account('0xann', 'ann', '1000');
    const { countsIdeas } = await load('./ideas-moves');
    for (const list of [[], [run({ made: { today: '0', total: '0', worth: '500', asOf: iso(0) } })]]) {
      await ideas(says(...list));
      const asked: unknown[][] = [];
      const part = countsIdeas({ bringBack: async (...given: unknown[]) => (asked.push(given), { ok: true, amount: null }) } as never);
      await part.bringBack('r1', true);
      expect(asked).toEqual([['r1', true]]);
    }
  });

  const desk = (more: Row = {}) => ({
    value: { wallet: 'ready', chainId: 9, network: 'our own network', have: { USDC: '300', ETH: '0' }, fuel: '0', ...more },
    at: Date.now(),
  });
  async function orders(
    now: unknown,
    runs: unknown = { value: true, at: 1 },
    trades: unknown = { value: { list: [], more: false }, at: 1 },
  ) {
    const [is, on, traded] = [w.store(now), w.store(runs), w.store(trades)];
    (await load('./orders-wallet')).asksOrdersWallet({
      now: is,
      aside: w.store({ value: [], at: 1 }),
      runs: on,
      fuel: () => w.store({ missing: 'unread', why: '' }),
      trades: traded,
    } as never);
    return { is, on, traded };
  }
  /** A weekly buy of $14, which came in as this much ETH. */
  const bought = (more: Row = {}) => ({
    id: '0xf1',
    at: Date.now() - 3_600_000,
    side: 'buy',
    coin: 'ETH',
    gives: { asset: 'USDC', amount: '14' },
    got: { asset: 'ETH', amount: '0.008' },
    transaction: '0xabc',
    proof: null,
    ...more,
  });
  const traded = (...list: Row[]) => ({ value: { list, more: false }, at: 1 });
  /** Nobody connected this wallet for trading, so whatever is asked about its trading account is refused, also whether a copy stands there. */
  function unconnected() {
    history('0xann');
    account('0xann', 'ann', '0');
    const refused = {
      data: null,
      failure: { message: 'This wallet is not connected to your account. Connect it first.', code: UNCONNECTED },
      at: 0,
    };
    for (const key of w.answers.keys()) if (key.includes('0xann')) w.answers.set(key, refused);
    for (const key of ['f:0xann:origins', 'funding:0xann']) w.answers.set(key, refused);
    const up = { venue: { id: 'v', displayName: 'Hyperliquid', practice: true }, chainId: 84532, deposit: null };
    w.venueStatus.set({ up, closed: null });
    w.venueSays.set({ value: up, at: 2 });
  }
  const NOT_THERE = 'This wallet isn’t connected for trading. Its trading account history isn’t listed';
  type Told = { lines: Row[]; sums: unknown; gaps: string[]; coming?: string[]; unconnected?: true };
  // Catches: "Everything that happened: Whether this is a copied account can’t be read right now." over an empty Activity, and "Everything you have: Not
  // known" with nothing under it, for somebody whose own wallet had just traded and was never connected for trading (#21397).
  it('tells what a wallet traded once, also when it isn’t connected for trading', async () => {
    unconnected();
    await orders(desk({ have: { USDC: '9986', ETH: '0.008' } }), undefined, traded(bought()));
    (await load('./copied')).asksWhich(w.store({ is: 'known', value: null, at: 1 }) as never);
    w.tickers = { 'ETH-USDC': { mark: '1800', last: '1800', changePct: '0', change24h: '0' } };
    alwaysAt('ETH-USDC', '1800');
    const [money, { moneyWith }] = [await load('./index'), await openStatements()];
    const rooms = moneyWith();
    // Catches: "Loading your months…" for ever.
    expect(rooms.statements.read()).toMatchObject({ is: 'unknown', why: expect.stringContaining('not connected') });
    const said = value<Told>(rooms.activity());
    expect(said.lines).toMatchObject([
      {
        id: 'ordered:0xf1',
        what: 'trade',
        words: 'ETH-USDC bought',
        more: '0.008 at 1750',
        market: 'ETH-USDC',
        where: 'orders',
        arrives: { amount: '0.008', asset: 'ETH' },
        effect: '0',
        proof: { words: 'On our own network', value: '0xabc' },
      },
    ]);
    // one true sentence, and nobody is told that we keep asking for what only they can change
    expect(said.gaps).toContain(NOT_THERE);
    expect(said).toMatchObject({ sums: null, unconnected: true });
    expect(said.coming).toBeUndefined();
    expect(JSON.stringify(said)).not.toMatch(/copied|couldn’t be read/);
    for (const ask of [{ what: 'trades' }, { market: 'ETH-USDC' }, { id: 'ordered:0xf1' }, { text: 'eth' }] as const)
      expect(value<Told>(rooms.activity(ask)).lines).toHaveLength(1);
    expect(value<Told>(rooms.activity({ what: 'money' })).lines).toEqual([]);

    expect(value(money.holdings)).toMatchObject([
      { asset: 'USDC', where: 'orders', amount: '9986' },
      { asset: 'ETH', where: 'orders', amount: '0.008' },
    ]);
    expect(value<{ words: string }[]>(money.gaps).map((one) => one.words)).toContain(
      'This wallet isn’t connected for trading. Its trading account isn’t shown',
    );
  });
  // Catches: the same buy told twice, once by its order and once by the wallet's own list, where that one reads the network.
  it('leaves a trade to the wallet’s own list where that has the network', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { is } = await orders(desk({ chainId: 84532 }), undefined, traded(bought()));
    const activity = (await load('./rooms')).moneyWith().activity({ what: 'trades' });
    expect(value<Told>(activity).lines).toEqual([]);
    is.set(desk());
    expect(value<Told>(activity).lines).toMatchObject([{ id: 'ordered:0xf1' }]);
  });
  // Catches: an hour that nobody read beside a trade, or a trade left out and nothing said. And one list that is away emptying all the others.
  it('names what it can’t tell of those trades, and shows the rest', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const { traded: now } = await orders(desk(), undefined, traded(bought({ id: '0xf2', at: null }), bought()));
    const rooms = (await load('./rooms')).moneyWith();
    const all = () => value<Told>(rooms.activity());
    expect(all()).toMatchObject({ sums: null, coming: ['The times of some wallet trades are still loading'] });
    expect(all().lines.map((one) => one.id)).toEqual(['ordered:0xf1', expect.stringContaining('0x1')]);
    now.set(traded(bought()));
    expect(all().sums).not.toBeNull();
    expect(all().coming).toBeUndefined();
    reload();
    await orders(desk(), undefined, { missing: 'unread', why: '' });
    const late = value<Told>((await load('./rooms')).moneyWith().activity());
    expect(late).toMatchObject({ sums: null, coming: ['Fills of your wallet orders couldn’t be read'] });
    expect(late.lines).toHaveLength(1);
  });
  // Catches: a coin sold from the own wallet that made nothing in any sum, though what it had cost there is known.
  it('counts what a coin made that was bought and sold by orders from the wallet', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    const sale = bought({
      id: '0xf3',
      at: Date.now() - 60_000,
      side: 'sell',
      gives: { asset: 'ETH', amount: '0.004' },
      got: { asset: 'USDC', amount: '8' },
    });
    await orders(desk(), undefined, traded(sale, bought()));
    const said = value<Told>((await load('./rooms')).moneyWith().activity({ what: 'trades' }));
    expect(said.lines).toMatchObject([
      { words: 'ETH-USDC sold', more: '0.004 at 2000', effect: '1', arrives: { amount: '8', asset: 'USDC' } },
      { words: 'ETH-USDC bought', effect: '0' },
    ]);
    expect(said.sums).toMatchObject({ earned: '1', fees: '0' });
  });
  // Catches: one answer that doesn't come, whether it is a copied account, taking everything else that happened away with it (#21397).
  it('shows what happened while nobody can say whether a copied account stands there, and adds nothing up', async () => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.answers.set('wallet', ok({ rows: [{ symbol: 'USDC', token: '0xdollar', amount: '99' }], unread: [] }));
    const up = { venue: { id: 'v', displayName: 'Hyperliquid', practice: true }, chainId: 84532, deposit: null };
    w.venueStatus.set({ up, closed: null });
    const which = w.store<unknown>({ is: 'unknown', why: '' });
    (await load('./copied')).asksWhich(which as never);
    const [money, { moneyWith }] = [await load('./index'), await load('./rooms')];
    const rooms = moneyWith();
    expect(value<Told>(rooms.activity())).toMatchObject({
      lines: [{ what: 'deposit', amount: '1000' }],
      sums: null,
      coming: expect.arrayContaining(['Whether this is a copied account couldn’t be read']),
    });
    for (const one of [rooms.years, rooms.results('ALL')]) expect('value' in (one?.read() ?? {})).toBe(false);
    expect(value<Row[]>(money.holdings).some((one) => one.where === 'trading')).toBe(false);
    which.set({ is: 'known', value: { account: '1', copy: false, paidElsewhere: [] }, at: 1 });
    expect(value<Told>(rooms.activity())).toMatchObject({ sums: { in: '1000' } });
    expect(value<Row[]>(money.holdings)).toContainEqual(expect.objectContaining({ where: 'trading' }));
  });
  // Catches: $300 in the wallet on the network its orders trade on, in no total (main, 30 Dec 2026). And the same wallet twice where the total reads that network.
  it('counts the wallet on the orders’ own network, and never a network twice', async () => {
    account('0xann', 'ann', '1000');
    const { is } = await orders(desk());
    const money = await load('./index');
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1300' } });
    expect(value<unknown[]>(money.places)).toContainEqual(
      expect.objectContaining({ where: 'orders', value: '300', mayLeave: '0', on: ['our own network'] }),
    );
    // Catches: the same wallet $1,585 poorer on the phone, where only its service can say what pays the network.
    is.set(desk({ fuel: '1' }));
    expect(value<{ words: string }[]>(money.gaps).map((one) => one.words)).toEqual(['1 ETH has no price']);
    is.set(desk({ fuel: undefined }));
    expect(value<{ words: string }[]>(money.gaps).map((one) => one.words)).toEqual([
      'The ETH balance of your wallet for orders couldn’t be read',
    ]);
    is.set(desk({ chainId: 84532 }));
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1000' } });
    expect(value(money.gaps)).toEqual([]);
    is.set({ missing: 'unread', why: '' });
    expect(value(money.gaps)).toMatchObject([{ id: 'orders', why: 'It was empty at the last check.' }]);
  });
  // Catches: "Came in" told as a fact at +$28,022.39, then .33, .26 and .07, while nothing was pressed (beta, 1 Jan 2027, #22804): what an ETH cost when it
  // came is counted on the way through that day's candle, whose last price moves until the day is over.
  it('calls what came in an estimate while the candle of that day still forms, and a fact once it has ended', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      const at = Date.parse('2026-12-24T06:30:00Z');
      const ESTIMATE = 'Came in is an estimate until today’s prices are final.';
      /** What the month says at `now`, when an ETH has gone from 2000 to `last` on the 24th. */
      const read = async (now: string, last: string, asset = 'ETH') => {
        vi.setSystemTime(Date.parse(now));
        reload();
        w.readings.clear();
        account('0xann', 'ann', '1000');
        history('0xann');
        const line = (value: string) => ({ known: true, value: ['2026-12-24T06:23:00.000Z', now].map((one) => ({ at: one, value })) });
        const record = ok({ pnl: line('0'), accountValue: line('1000') });
        for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
        const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: '2026-12-24T06:00:00.000Z' };
        w.answers.set('next-arrivals:0xann', ok([came]));
        w.answers.set('wallet', ok({ rows: [], unread: [] }));
        w.answers.set('months', ok({ opening: { at: '2026-12-24T06:23:00.000Z', value: '1000', made: '0', prices: [] }, months: [] }));
        w.tickers = { 'ETH-USDC': { mark: last, last, changePct: '0', change24h: '0' } };
        alwaysAt('ETH-USDC', '2000');
        const days = w.answers.get('next-past:ETH-USDC 1d') as { data: { value: Row[] } };
        for (const one of days.data.value)
          if (one['openAt'] === '2026-12-24T00:00:00.000Z') Object.assign(one, { closePrice: last, highPrice: last });
        const told = { value: { list: [], more: false, given: [{ asset, amount: '5', at }] }, at: 1 };
        await orders(desk({ have: { [asset]: '5' }, fuel: '0' }), undefined, told);
        const [month] = value<Row[]>((await openStatements()).moneyWith().statements);
        return [month!['in'], String(month!['note'] ?? '').includes(ESTIMATE)];
      };
      // 6.5 of the 12 hours that were read, and then of 13: the same arrival at another price
      const [noon, later] = [await read('2026-12-24T12:00:00.000Z', '2012'), await read('2026-12-24T13:00:00.000Z', '2012')];
      expect([noon, later]).toEqual([
        ['10032.5', true],
        ['10030', true],
      ]);
      // the day is over: 6.5 of 24 hours, now and for good
      for (const now of ['2026-12-25T00:30:00.000Z', '2026-12-25T12:00:00.000Z'])
        expect(await read(now, '2012')).toEqual(['10016.25', false]);
      // dollars are worth what they are
      expect(await read('2026-12-24T12:00:00.000Z', '2012', 'USDC')).toEqual(['5', false]);
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: "Correction +$19,616.72 … is of the time before 1 Jan, 06:23 UTC and was found only later", about money that somebody had put into the wallet
  // for orders minutes after that (beta, 1 Jan 2027, #21959).
  it('tells what was put into the wallet for orders after the month began as come in, and names no earlier time', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
    try {
      account('0xann', 'ann', '1020.5');
      history('0xann');
      const line = (...of: [string, string][]) => ({
        known: true,
        value: of.map(([at, value]) => ({ at: `2026-12-${at}:00.000Z`, value })),
      });
      const record = ok({
        pnl: line(['24T06:23', '20.5'], ['24T12:00', '20.5']),
        accountValue: line(['24T06:23', '1020.5'], ['24T12:00', '1020.5']),
      });
      for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
      const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: '2026-12-24T06:00:00.000Z' };
      w.answers.set('next-arrivals:0xann', ok([came]));
      w.answers.set('wallet', ok({ rows: [], unread: [] }));
      w.answers.set('months', ok({ opening: { at: '2026-12-24T06:23:00.000Z', value: '1020.5', made: '20.5', prices: [] }, months: [] }));
      w.tickers = { 'ETH-USDC': { mark: '2000', last: '2000', changePct: '0', change24h: '0' } };
      alwaysAt('ETH-USDC', '2000');
      const at = Date.parse('2026-12-24T06:30:00Z');
      const given = [
        { asset: 'USDC', amount: '10000', at },
        { asset: 'ETH', amount: '5', at },
        { asset: 'ETH', amount: '1', at },
      ];
      const buy = bought({ at: at + 60_000, gives: { asset: 'USDC', amount: '5' }, got: { asset: 'ETH', amount: '0.0025' } });
      const told = (more: Row) => ({ value: { list: [buy], more: false, ...more }, at: 1 });
      // a little of what pays the network went there, and no list tells that
      const { traded: now } = await orders(desk({ have: { USDC: '9995', ETH: '5.0025' }, fuel: '0.9999' }), undefined, told({ given }));
      const [rooms, { change }] = [(await openStatements()).moneyWith(), await load('./then')];
      const [month] = value<Row[]>(rooms.statements);
      expect(month).toMatchObject({ start: '1020.5', in: '22000', coins: '-0.2', end: '23020.3' });
      expect(month).not.toHaveProperty('corrected');
      expect(month).not.toHaveProperty('unlisted');
      expect(month!.note ?? '').not.toMatch(/correction|time before|wallet for orders/i);
      expect(change('ALL', 'everything').read()).toMatchObject({ value: { deposits: '22000' } });
      const lines = () => value<Told>(rooms.activity({ what: 'money' }));
      expect(lines().lines).toMatchObject([
        { words: 'USDC added', amount: '10000', where: 'orders', more: 'From us. Not real money' },
        { words: 'ETH added', coin: '6', where: 'orders' },
        { words: 'USDC deposited' },
      ]);
      // nobody takes money whose arrival can't be read for money that was always there
      now.set(told({ given: null }));
      expect(value<Told>(rooms.activity())).toMatchObject({
        sums: null,
        coming: ['Deposits to your wallet for orders couldn’t be read'],
      });
      // Catches: the same $22,000 as a correction while that list doesn't answer, which a month that ends then keeps for good (#22593)
      reload();
      await orders(desk({ have: { USDC: '9995', ETH: '5.0025' }, fuel: '0.9999' }), undefined, told({ given: null }));
      const unread = (await openStatements()).moneyWith().statements.read();
      expect(unread).toMatchObject({
        is: 'unknown',
        why: 'Deposits to your wallet for orders couldn’t be read.',
      });
    } finally {
      vi.useRealTimers();
    }
  });
  // Catches: "Correction +$126.66", then +$120.66 and +$114.05 within 13 minutes, where nothing was found and only the market moved (beta, 1 Jan 2027, #22266).
  it.each([
    // the figure that is kept says nothing of them: what they were counted with then stays a correction, and it stands still
    ['a start from before that was written down', { value: '3020.5' }, '-0.2', ['0', '350.12', '-350.12']],
    ['a start that counted them at $1,950', { value: '2970.31', unseen: [['0.9999', '1950']] }, undefined, ['49.99', '400.11', '-300.13']],
    [
      'a start that counted half an ETH less',
      { value: '1995.31', unseen: [['0.4999', '1950']] },
      undefined,
      ['24.99', '350.11', '-300.13'],
    ],
    // nobody knows since when they lie there, so their price made nothing that could be told
    ['no start yet', null, undefined, ['0', '300.12', '-300.13']],
  ] as const)(
    'tells what coins in the wallet for orders made that no list saw come with the coins, from %s',
    async (_what, opens, late, made) => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T12:00:00Z') });
      try {
        account('0xann', 'ann', '1020.5');
        history('0xann');
        const line = (...of: [string, string][]) => ({
          known: true,
          value: of.map(([at, value]) => ({ at: `2026-12-${at}:00.000Z`, value })),
        });
        const record = ok({
          pnl: line(['24T06:23', '20.5'], ['24T12:00', '20.5']),
          accountValue: line(['24T06:23', '1020.5'], ['24T12:00', '1020.5']),
        });
        for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, record);
        const came = { arrivalId: '1:0x1', kind: 'deposit', asset: 'USDC', amount: '1000', arrivedAt: '2026-12-24T06:00:00.000Z' };
        w.answers.set('next-arrivals:0xann', ok([came]));
        w.answers.set('wallet', ok({ rows: [], unread: [] }));
        const unseen = opens && 'unseen' in opens ? opens.unseen.map(([amount, price]) => ({ asset: 'ETH', amount, price })) : null;
        const opening = opens && {
          at: '2026-12-24T06:23:00.000Z',
          value: opens.value,
          made: '20.5',
          prices: [],
          ...(unseen ? { unseen } : {}),
        };
        w.answers.set('months', ok({ opening, months: [] }));
        const at = Date.parse('2026-12-24T06:30:00Z');
        const given = [
          { asset: 'USDC', amount: '10000', at },
          { asset: 'ETH', amount: '6', at },
        ];
        const buy = bought({ at: at + 60_000, gives: { asset: 'USDC', amount: '5' }, got: { asset: 'ETH', amount: '0.0025' } });
        const told: Row[] = [];
        for (const mark of ['2000', '2050', '1950']) {
          w.tickers = { 'ETH-USDC': { mark, last: mark, changePct: '0', change24h: '0' } };
          alwaysAt('ETH-USDC', '2000');
          reload();
          const lists = { value: { list: [buy], more: false, given }, at: 1 };
          await orders(desk({ have: { USDC: '9995', ETH: '6.0025' }, fuel: '0.9999', price: mark }), undefined, lists);
          told.push(value<Row[]>((await openStatements()).moneyWith().statements)[0]!);
        }
        expect(told.map((one) => one.coins)).toEqual(made);
        expect(told.map((one) => one.corrected)).toEqual([late, late, late]);
        for (const one of told) {
          const lines = ['in', 'out', 'trading', 'coins', 'funding', 'fees', 'corrected', 'rounding'].map(
            (of) => (one[of] as string) ?? '0',
          );
          expect(sum([one.start as string, ...lines])).toBe(one.end);
          expect(one.note).toMatch(/wallet for orders have an unknown date, so they count from the start/);
        }
        expect(told.map((one) => one.end)).toEqual(['25020.3', '25370.42', '24670.18']);
      } finally {
        vi.useRealTimers();
      }
    },
  );
  // Catches: "Ethereum +$210.95 +2.2%" in the last 24 hours about coins that came minutes before, and the same dollars in the sum of the day (beta, 31 Dec 2026).
  it.each([
    ['in the wallet for orders, whose past nobody keeps', 'orders'],
    ['in the wallet, before anybody listed what moves there', 'wallet'],
    ['in the wallet, that no list saw come', 'unseen'],
    ['in protected money, that no list saw come', 'protected'],
    ['in the wallet, from a person who sent it today', 'sent'],
  ])('counts no move of a whole day for a coin %s', async (_what, where) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    w.tickers = { 'ETH-USDC': { mark: '2200', last: '2200', changePct: '10', change24h: '0.1' } };
    alwaysAt('ETH-USDC', '2000');
    if (where === 'orders') await orders(desk({ fuel: '1' }));
    else if (where === 'protected') {
      w.answers.set('wallet', ok({ rows: [], unread: [] }));
      const coins = [{ asset: 'ETH', holds: '1', dollar: false }];
      const kept = { address: '0xSAFE', owner: '0xKEY', key: 'main', everyday: '0xANN', network: 'Test', chainId: 1, coins, happened: [] };
      const [accounts, paying] = [w.store({ value: [kept], at: Date.now() }), w.store([])];
      (await load('./protected')).asksProtected({ accounts, paying } as never);
    } else w.answers.set('wallet', ok({ rows: [{ symbol: 'ETH', token: null, amount: '1' }], unread: [] }));
    const row = { hash: '0xin', id: 'wallet:0xin:0', asset: 'ETH', amount: '1', at: Date.now() - 60_000, network: 'Test', failed: false };
    const sent = [{ ...row, link: null, way: 'in', with: '0xBEN', sure: true }];
    const passage = { network: 'Test', chainId: 1, from: where === 'wallet' ? Date.now() - day / 2 : 0, coins: null, costs: [] };
    w.answers.set('passage', ok({ ...passage, rows: where === 'sent' ? sent : [] }));
    const { holdings, change } = await load('./then');
    const own = value<{ asset: string; value: string; day: string | null }[]>(holdings).find((one) => one.asset === 'ETH');
    expect(own).toMatchObject({ value: '2200', day: null });
    const now = change('1W', 'everything').read() as { value?: { coins: string; by?: { asset: string }[]; note?: string } };
    if (where === 'unseen' || where === 'protected') {
      expect(now.value).toMatchObject({ coins: '0' });
      expect(now.value!.by!.some((one) => one.asset === 'ETH')).toBe(false);
    }
    if (where !== 'orders') return;
    expect(now.value).toMatchObject({ coins: '0', to: '3520.5', from: '2500' });
    expect(now.value!.by!.some((one) => one.asset === 'ETH')).toBe(false);
    expect(now.value!.note).toContain('Your wallet for orders is shown at its current balance');
  });
  // Catches: "Ethereum +0.5%" of the day about coins that came through a contract and went on to somebody an hour later (main, 31 Dec 2026).
  it.each([
    ['a part of it', '1', '2200'],
    ['all of it', '0', null],
  ])('counts no move from before it went out, for a coin that no list saw come and of which they sent %s', async (_what, lies, left) => {
    account('0xann', 'ann', '1020.5');
    history('0xann');
    // the record of the day has its beginning too, so the row and the sum of the day are joined
    const line = (...of: [number, string][]) => ({
      known: true,
      value: of.map(([days, worth]) => ({ at: new Date(Date.now() - days * day).toISOString(), value: worth })),
    });
    const pnl = line([6.9, '0'], [2, '0'], [1.01, '0'], [0.5, '20.5'], [0, '20.5']);
    const accountValue = line([6.9, '0'], [2, '1000'], [1.01, '1000'], [0.5, '1020.5'], [0, '1020.5']);
    for (const range of ['day', 'week', 'month', 'all']) w.answers.set(`perps-account-history:0xann:${range}`, ok({ pnl, accountValue }));
    w.tickers = { 'ETH-USDC': { mark: '2200', last: '2200', changePct: '10', change24h: '0.1' } };
    alwaysAt('ETH-USDC', '2000');
    w.answers.set('wallet', ok({ rows: [{ symbol: 'ETH', token: null, amount: lies }], unread: [] }));
    const row = {
      hash: '0xout',
      id: 'wallet:0xout:0',
      asset: 'ETH',
      amount: '3',
      at: Date.now() - 3_600_000,
      network: 'Test',
      failed: false,
    };
    const rows = [{ ...row, link: null, way: 'out', with: '0xBEN', sure: true }];
    w.answers.set('passage', ok({ network: 'Test', chainId: 1, from: 0, coins: null, costs: [], rows }));
    const { holdings, change } = await load('./then');
    expect(value<{ asset: string; day: string | null }[]>(holdings).find((one) => one.asset === 'ETH')?.day ?? null).toBeNull();
    // Catches: "Ethereum $0.00, 0.0%" of the day, as if somebody knew that it made nothing (main, 31 Dec 2026).
    const today = change('1D', 'everything').read() as { value: { by: readonly object[] } };
    expect(today.value.by).toContainEqual(expect.objectContaining({ asset: 'ETH', where: 'wallet', exact: '0' }));
    const now = change('1W', 'everything').read() as { value: { coins: string; to: string; deposits: string; withdrawals: string } };
    expect(now.value).toMatchObject({ coins: '0', to: String(1020.5 + Number(left ?? 0)) });
    // Beside the 1,000 of their first day: what went out came in for the same, and wasn't theirs at the prices from before.
    expect(now.value).toMatchObject({ deposits: '7000', withdrawals: '-6000' });
  });
  it('names it when it can’t be read, also while its whole service is away', async () => {
    account('0xann', 'ann', '1000');
    const { on } = await orders({ missing: 'unread', why: '' });
    const money = await load('./index');
    expect(value<{ words: string }[]>(money.gaps).map((one) => one.words)).toEqual(['Your wallet for orders couldn’t be read']);
    on.set({ value: false, at: 1 });
    expect(value(money.gaps)).toEqual([]);
  });
  // Catches: "Not read" for $19,863 without a word why, to somebody who had just frozen their account and thought that the freeze took it. The service had
  // only been started again: first it wasn't there, and then it had not caught up (beta, 31 Dec 2026, #21266).
  it('says why it can’t be read, that the money is still there, and shows it again by itself', async () => {
    const browser = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => browser.get(key) ?? null,
      setItem: (key: string, text: string) => void browser.set(key, text),
    });
    onTestFinished(() => void vi.unstubAllGlobals());
    account('0xann', 'ann', '1000');
    await orders(desk());
    expect((await load('./index')).ownAccount.read()).toMatchObject({ value: { everything: '1300' } });
    // the page opens anew, as after signing in again: nothing in it has an earlier answer
    reload();
    const again = await orders(desk({ have: {}, fuel: undefined, late: 'Our service was away for a while.' }));
    const money = await load('./index');
    const { gapLine } = await load('../../base/total');
    const said = () => value<Parameters<typeof gapLine>[0][]>(money.gaps).map(gapLine);
    expect(said()).toEqual([
      'Your wallet for orders couldn’t be read. Our service was away for a while. The money is still in your wallet and will show here again.',
    ]);
    expect(value<unknown[]>(money.places)).toContainEqual(expect.objectContaining({ where: 'orders', read: 'unknown' }));
    again.on.set({ value: false, at: 1 });
    expect(said()[0]).toContain('Our service for it is down right now.');
    again.on.set({ value: true, at: 2 });
    again.is.set(desk());
    expect(said()).toEqual([]);
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1300' } });
  });
  // Catches: a total without the wallet for orders and not a word about it, to somebody who signed out and in again while its service was away (#21341).
  it.each([
    ['had money there', [desk()], true],
    ['never had any', [desk({ chainId: 84532 })], false],
    ['took all of it out', [desk(), desk({ have: { USDC: '0' } })], false],
  ])('after a sign-out too, says that it can’t be read to somebody who %s, and to nobody else', async (_who, reads, tells) => {
    const browser = browserKeeps();
    account('0xann', 'ann', '1000');
    const before = await orders(reads[0]);
    const { ownAccount } = await load('./index');
    for (const one of reads) {
      before.is.set(one);
      ownAccount.read();
    }
    sweep('ann');
    sweep(null);
    // what stays is a yes at most: no address, no amount, no name of a network
    expect(Object.entries(browser)).toEqual(tells ? [['if.next.orders-at.ann', 'true']] : []);
    // the sign-in page is opened anew too, and somebody else was here in between
    for (const who of [null, 'ben', null, 'ann']) sweep(who);
    reload();
    const again = await orders({ missing: 'unread', why: '' }, { value: false, at: 1 });
    const money = await load('./index');
    const { gapLine } = await load('../../base/total');
    const said = () => value<Parameters<typeof gapLine>[0][]>(money.gaps).map(gapLine);
    const line =
      'Your wallet for orders couldn’t be read. Our service for it is down right now. The money is still in your wallet and will show here again.';
    expect(said()).toEqual(tells ? [line] : []);
    // and the list of rooms itself can be what doesn't answer
    again.on.set({ missing: 'unread', why: '' });
    expect(said()).toEqual(tells ? [line] : []);
    if (!tells) return;
    again.on.set({ value: true, at: 2 });
    again.is.set(desk());
    expect(said()).toEqual([]);
    expect(money.ownAccount.read()).toMatchObject({ value: { everything: '1300' } });
    // once it is empty, the yes goes too
    again.is.set(desk({ have: { USDC: '0' } }));
    money.ownAccount.read();
    again.on.set({ value: false, at: 3 });
    expect(said()).toEqual([]);
  });
});

// Catches: a balance that loads for ever, because one of their places never answers.
it('goes on without a place that has not answered for ten seconds, names it, and counts it once it does', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  onTestFinished(() => void vi.useRealTimers());
  account('0xslow', 'slow', '1000');
  w.answers.delete('b:0xslow');
  w.userId.set('slow');
  w.owner.set({ address: '0xslow', unknown: false });
  onTestFinished(() => {
    w.userId.set('ann');
    w.owner.set({ address: '0xann', unknown: false });
  });
  reload();
  const { have } = await load('./index');
  expect(have.read()).toEqual({ is: 'loading' });
  const heard = vi.fn();
  onTestFinished(have.watch(heard));
  vi.advanceTimersByTime(9_000);
  expect(have.read()).toEqual({ is: 'loading' });
  vi.advanceTimersByTime(1_500);
  expect(heard).toHaveBeenCalled();
  expect(have.read()).toMatchObject({
    value: { everything: null, gaps: expect.arrayContaining([expect.objectContaining({ id: 'trading' })]) },
  });
  w.readings.get('b:0xslow')!.set(ok([{ asset: 'USDC', free: '1000', locked: '0', total: '1000' }]));
  expect(have.read()).toMatchObject({ value: { everything: '1000' } });
});
