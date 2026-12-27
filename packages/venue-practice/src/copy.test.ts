import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AddressReaderError,
  type FillsOptions,
  type RealAccount,
  type RealCoins,
  type RealFill,
  type RealLines,
  type RealFunding,
  type RealMove,
  type RealOrder,
  type RealPosition,
} from '@intafaced/address-reader';
import { add, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire, type AccountCopyPast, type UserVenueAccountCopy } from '@intafaced/venue-contracts';
import {
  a,
  BTC,
  f,
  fillsOf,
  key,
  market,
  openOf,
  order,
  person,
  positionOf,
  send,
  signed,
  world as worldIn,
  type Person,
  type World,
} from './practice.testkit.js';
import { freshFiles } from './fresh-file.testkit.js';
import { pastOf } from './past.js';
import type { PublicReads } from './venue.js';

const freshFile = freshFiles();
/** A world on a file of its own. */
const world = (over: Parameters<typeof worldIn>[0] = {}): World => worldIn({ path: freshFile(), ...over });
/**
 * Waits as long as `vi.waitFor` does, but looks again at once instead of every 50 ms: the pretend exchange answers without a clock, so whatever
 * follows by itself has happened by the next look.
 */
const soon = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { interval: 1 });

/** Made up, like every account in this file. */
const PUBLIC = `0x${'c0'.repeat(20)}`;
const OTHER = `0x${'d1'.repeat(20)}`;
const KEY = `0x${'e2'.repeat(20)}`;
const [DOLLAR, HYPE, USDH, UNKNOWN, PREDICTION] = [0, 150, 360, 999, 100_014_881] as const;

const COINS: RealCoins = {
  prices: new Map([
    [DOLLAR, a('1')],
    [HYPE, a('60')],
    [USDH, a('0.9987')],
    [UNKNOWN, a('3.21')],
    [PREDICTION, a('0.4')],
  ]),
  pairs: new Map([
    ['@107', { token: HYPE, paidIn: DOLLAR }],
    ['@999', { token: UNKNOWN, paidIn: DOLLAR }],
    ['#14881', { token: PREDICTION, paidIn: DOLLAR }],
  ]),
  named: new Map([
    ['USDC', DOLLAR],
    ['HYPE', HYPE],
    ['LEFT', UNKNOWN],
  ]),
};
const long = (coin: string, size: string, { from, now, ...more }: { from: string; now: string } & Partial<RealPosition>): RealPosition => {
  const value = (a(size) * a(now)) / a('1');
  return { coin, size: a(size), value, profit: value - (a(size) * a(from)) / a('1'), margin: ZERO, isolated: false, leverage: 10, ...more };
};
let ids = 0;
const waits = (more: Partial<RealOrder> = {}): RealOrder => ({
  id: String(++ids),
  coin: 'BTC',
  side: 'buy',
  kind: 'limit',
  limit: true,
  price: a('90000'),
  trigger: null,
  size: a('0.01'),
  wholePosition: false,
  closesOnly: false,
  placedAtMs: Date.parse('2026-12-01T00:00:00Z'),
  behind: null,
  ...more,
});
const stop = (more: Partial<RealOrder> = {}): RealOrder =>
  waits({ side: 'sell', kind: 'stop', limit: false, price: a('85500'), trigger: a('95000'), closesOnly: true, ...more });

interface There extends Partial<Omit<RealAccount, 'coins' | 'lists'>> {
  readonly dollars?: string;
  readonly coins?: RealAccount['coins'];
  readonly open?: readonly RealPosition[];
  readonly elsewhere?: RealAccount['lists'];
}
/** An account that keeps all its money together: its dollars hold the open results, as the exchange tells them. */
function there({ dollars = '0', coins = [], open = [], elsewhere = [], ...more }: There = {}): RealAccount {
  const results = open.reduce((sum, p) => sum + p.profit, ZERO);
  const total = a(dollars) + results;
  return {
    money: 'together',
    lists: [{ list: '', token: DOLLAR, worth: ZERO, positions: open }, ...elsewhere],
    coins: [...(total === ZERO ? [] : [{ token: DOLLAR, name: 'USDC', total }]), ...coins],
    orders: [],
    ordersCut: false,
    sliced: [],
    leverage: new Map(),
    atMs: Date.parse('2026-12-22T10:10:00Z'),
    steady: true,
    ...more,
  };
}

const NOTHING = { worth: ZERO, futures: ZERO };
/** What the exchange tells of these lines for any span of time. */
const fundingIn = (lines: readonly RealFunding[]) =>
  vi.fn(
    async (
      _address: string,
      { fromMs, untilMs }: { fromMs: number; untilMs: number },
      _turn?: string,
    ): Promise<readonly RealFunding[] | null> => lines.filter(({ atMs }) => atMs >= fromMs && atMs <= untilMs),
  );
/** What the exchange says to the next readings. `hold` keeps an answer back until the test lets it go. */
function reads(answer: RealAccount | Error, total: Amount = ZERO) {
  const held = { until: Promise.resolve(), go: () => {} };
  const account = vi.fn(async (address: string) => {
    await held.until;
    if (address === KEY) return there();
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return {
    account,
    coins: async () => COINS,
    volume: async () => new Map([['2026-12-20', a('6000000')]]),
    role: async (address: string) => (address === KEY ? { is: 'trading key' as const, of: PUBLIC } : { is: 'never used' as const }),
    others: async () => [{ name: 'second', address: OTHER }],
    hold: () => void (held.until = new Promise((go) => (held.go = go))),
    letGo: () => held.go(),
    traders: async (): Promise<readonly string[]> => [],
    fills: async () => ({ fromMs: null, lines: [] }),
    hasTrades: (_address: string) => false,
    funding: async (): Promise<readonly RealFunding[] | null> => [],
    record: async () => ({ now: { worth: total, futures: ZERO }, points: [], futures: [] }),
    moves: async () => ({ fromMs: null, lines: [] }),
  } satisfies PublicReads & Record<string, unknown>;
}

const open: World[] = [];
const start = (addresses: PublicReads): World => {
  const w = world({ addresses });
  open.push(w);
  w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
  w.live('HYPE', { bid: '59.9', ask: '60.1', mark: '60' });
  w.live('xyz:TSLA', { bid: '399.9', ask: '400.1', mark: '400' });
  return w;
};
afterEach(() => open.splice(0).forEach((w) => w.close()));

/** As our service gets it: every time and amount has crossed the line between the two. */
const view = async (w: World, who: Person): Promise<UserVenueAccountCopy> => {
  const { value } = await w.venue.accountCopy(who.account);
  const arrived = decodeVenueWire<UserVenueAccountCopy>(JSON.parse(JSON.stringify(encodeVenueWire(value))));
  expect(arrived).toEqual(value);
  return arrived;
};
/** Who had the trades of an account read, apart from the search for its costliest ten minutes, which our service does by itself for one it lends. */
const askedFills = (fills: { mock: { calls: unknown[][] } }): unknown[] =>
  fills.mock.calls.map(([, turn]) => turn).filter((turn) => turn !== 'replay');
/** Pastes an address and waits until nothing more happens by itself. */
async function pasted(w: World, who: Person, address = PUBLIC): Promise<UserVenueAccountCopy> {
  await w.venue.readForCopy(who.account, { address });
  await soon(async () => {
    const { reading, copy, refused } = await view(w, who);
    expect(reading?.state === 'failed' || refused !== null || copy?.reading === reading?.id).toBe(true);
  });
  return view(w, who);
}
const allowed = async (w: World, who: Person, { reading, stands }: UserVenueAccountCopy, over = stands) =>
  (await w.venue.copyAccount(who.account, { reading: reading!.id, over })).value;
const cleared = async (w: World, who: Person, { stands }: UserVenueAccountCopy, evenTraded = false) =>
  (await w.venue.undoCopy(who.account, { stands, evenTraded })).value;
const equity = async (w: World, who: Person): Promise<Amount> => (await w.venue.accountSummary(who.account)).value.equity;
const coinsOf = async (w: World, who: Person) =>
  Object.fromEntries((await w.venue.balances(who.account)).value.map(({ asset, total }) => [asset, f(total)]));

describe('a copied account is worth here what it is worth there', () => {
  /** The same run for the same seed. */
  const dice = (seed: number) => {
    let s = seed;
    return (most: number) => (s = (s * 48_271) % 2_147_483_647) % most;
  };
  const amount = (n: number, decimals: number) => (n / 10 ** decimals).toFixed(decimals);

  it.each(Array.from({ length: 25 }, (_, seed) => seed + 1))('account %i', async (seed) => {
    const roll = dice(seed * 7_919);
    const sign = () => (roll(2) ? '' : '-');
    const position = (coin: string, now: number, decimals: number, isolated: boolean): RealPosition => {
      const size = `${sign()}${amount(1 + roll(5_000), decimals)}`;
      const p = long(coin, size, { from: (now * (0.9 + roll(200) / 1_000)).toFixed(2), now: String(now), leverage: 2 + roll(8) });
      return isolated
        ? { ...p, isolated, margin: (p.value < 0n ? -p.value : p.value) / BigInt(p.leverage) + (p.profit > 0n ? p.profit : 0n) }
        : p;
    };
    const mine = [position('BTC', 100_000, 5, false), position('HYPE', 60, 2, roll(2) === 0), position('xyz:TSLA', 400, 3, true)].filter(
      () => roll(4) > 0,
    );
    const strange = roll(2) ? [position('km:US500', 700, 3, false)] : [];
    const money = (['together', 'by list', 'with loans'] as const)[roll(3)]!;
    const owes = money === 'with loans';
    const token = (n: number, name: string, total: string) => ({ token: n, name, total: a(total) });
    const strangeResult = strange.reduce((sum, p) => sum + p.profit, ZERO);
    const account = there({
      dollars: owes ? `-${amount(roll(2_000_000_000), 8)}` : amount(9_000_000 * 10 ** 6 + roll(2_000_000_000), 6),
      open: mine,
      money,
      elsewhere: [{ list: 'km', token: USDH, worth: ZERO, positions: strange }],
      coins: [
        token(HYPE, 'HYPE', amount((owes ? 100_000 : 0) * 10 ** 6 + roll(2_000_000_000), 6)),
        { token: USDH, name: 'USDH', total: a(amount(roll(900_000), 3)) + strangeResult },
        token(UNKNOWN, 'WHAT', amount(roll(90_000), 4)),
      ],
      orders: [waits(), stop({ coin: 'HYPE', trigger: a('1'), price: a('0.9') }), waits({ coin: '@999' })],
    });
    // With a dollar list of its own, that list holds the dollars and the results, and nothing of it stands beside the coins.
    const [usdc] = account.coins;
    const real: RealAccount =
      money === 'by list' && usdc?.token === DOLLAR
        ? { ...account, coins: account.coins.slice(1), lists: account.lists.map((l, i) => (i === 0 ? { ...l, worth: usdc.total } : l)) }
        : account;

    const worth = account.coins.reduce((sum, c) => sum + (c.total * COINS.prices.get(c.token!)!) / a('1'), ZERO);
    const w = start(reads(real));
    const who = person(`copy${seed}`);
    const { copy, reading } = await pasted(w, who);
    if (!copy || !reading?.found) throw new Error('nothing was copied');
    const coin = (await w.venue.balances(who.account)).value.find(({ asset }) => asset === 'HYPE')?.total ?? ZERO;
    const here = (await equity(w, who)) + (coin * a('60')) / a('1');
    const leftCoins = copy.left.reduce((sum, l) => sum + (l.what === 'coin' ? (l.worth ?? ZERO) : ZERO), ZERO);
    // Every coin that becomes dollars is cut below a millionth, and never rounded up.
    const lost = worth - leftCoins - here;
    expect(lost).toBeGreaterThanOrEqual(-3n);
    expect(lost).toBeLessThan(a('0.000004'));
    expect(copy.here - here).toBeLessThan(3n);
    expect(copy.there - worth).toBeLessThan(3n);
    // What was shown before anything was saved is what stands here now, to the last digit.
    const shown = reading.found;
    expect(shown.dollars + shown.positions.reduce((sum, p) => sum + p.result, ZERO)).toBe(await equity(w, who));
    for (const p of mine) {
      const mineHere = await positionOf(w, who, `${p.coin}-PERP`);
      const liquidation = mineHere?.liquidationPrice.known ? mineHere.liquidationPrice.value : null;
      expect(shown.positions.find(({ symbol }) => symbol === mineHere?.symbol)).toMatchObject({ entry: mineHere?.entryPrice, liquidation });
      expect(mineHere).toMatchObject({
        marginMode: p.isolated ? 'isolated' : 'cross',
        leverageBps: p.leverage * 10_000,
        unrealisedPnl: p.profit,
      });
    }
    expect(copy.left.map(({ name }) => name)).toEqual(expect.arrayContaining(['@999', ...strange.map((p) => p.coin)]));
    // Nobody who lives there is closed by force here the next second.
    if (owes) expect((await w.venue.accountSummary(who.account)).value.crossAvailable).toMatchObject({ known: true });
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    expect(await w.venue.liquidations(who.account, new Date(0))).toMatchObject({ value: [] });
    // The store adds every entry up again when it opens, and what it reads is the same account.
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    w.live('HYPE', { bid: '59.9', ask: '60.1', mark: '60' });
    w.live('xyz:TSLA', { bid: '399.9', ask: '400.1', mark: '400' });
    expect((await equity(w, who)) + (coin * a('60')) / a('1')).toBe(here);
  });
});

// Catches: what somebody else lost before the copy, told to whoever has it now as their own loss of the day.
it('keeps what its trades had made when it was copied, so what came after can be told apart to the last digit', async () => {
  const btc = long('BTC', '0.1', { from: '110000', now: '100000' });
  const hype = long('HYPE', '-20', { from: '50', now: '60', isolated: true, leverage: 5, margin: a('240') });
  const w = start(reads(there({ dollars: '20000', open: [btc, hype] })));
  const who = person('since');
  await w.venue.accountSummary(who.account);
  await send(w, who, market('buy', { amount: '0.001', price: '101000' }));
  const asked = await pasted(w, who);
  // Read at 100,000, and 1,000 lower by the time they say yes. That thousand wasn't theirs either.
  w.live('BTC', { bid: '98990', ask: '99010', mark: '99000' });
  const { copy } = await allowed(w, who, asked);
  expect(copy?.openResult).toBe(a('-1300'));
  const before = await equity(w, who);
  w.live('BTC', { bid: '97990', ask: '98010', mark: '98000' });
  await send(w, who, market('sell', { amount: '0.04', price: '97000', reduceOnly: true }));
  await send(w, who, market('buy', { amount: '0.01', price: '99000' }));
  const fills = await fillsOf(w, who);
  expect(fills).toHaveLength(2);
  const closed = fills.reduce((sum, x) => sum + (x.realisedPnl ?? ZERO) - x.venueFee - x.builderFee, ZERO);
  const stands = (await w.venue.positions(who.account)).value.reduce((sum, p) => sum + p.unrealisedPnl, ZERO);
  expect(closed + stands - copy!.openResult!).toBe((await equity(w, who)) - before);
  expect(closed + stands - copy!.openResult!).toBeLessThan(a('-100'));
});

// Catches: treating a copied position's open profit as removable cash or writing off its negative posted margin on a partial close.
it.each(['long', 'short'] as const)(
  'keeps signed copied margin, refuses removal, closes proportionally and charges funding (%s)',
  async (side) => {
    const who = person('own');
    const movePx = side === 'long' ? '200000' : '100000';
    const closeSide = side === 'long' ? 'sell' : 'buy';
    // The source reports 9,700 of isolated equity including 10,000 of open profit. Its posted margin is therefore -300.
    const btc = long('BTC', side === 'long' ? '0.1' : '-0.1', {
      from: side === 'long' ? '100000' : '200000',
      now: movePx,
      isolated: true,
      margin: a('9700'),
    });
    // A second positive margin keeps the balance breakdown visible.
    const hype = long('HYPE', '200', { from: '50', now: '50', isolated: true, leverage: 5, margin: a('2000') });
    const w = start(reads(there({ dollars: '10000', open: [btc, hype] })));
    w.live('BTC', { bid: movePx, ask: movePx });
    w.live('HYPE', { bid: '50', ask: '50' });
    expect((await pasted(w, who)).copy?.positions).toBe(2);
    const negPos = (await positionOf(w, who, BTC))!;
    expect(negPos.margin).toBe(a('-300'));
    const iso = (await w.venue.isolatedMargin(who.account, BTC)).value;
    expect(iso.margin).toBe(negPos.margin);
    expect(iso.removable).toBe(ZERO);
    expect(
      await send(w, who, {
        kind: 'update_isolated_margin',
        symbol: BTC,
        direction: 'remove',
        amount: a('0.000001'),
        changeKey: key('margin'),
      }),
    ).toMatchObject({ definite: true, accepted: false, refusal: { code: 'venue_rejected' } });
    expect((await positionOf(w, who, BTC))!.margin).toBe(negPos.margin);

    const levQuote = (await w.venue.leverageChange(who.account, BTC, 80_000, 'isolated')).value;
    expect(levQuote).toMatchObject({ marginNow: negPos.margin, marginAfter: negPos.margin, difference: ZERO });

    const summary = (await w.venue.accountSummary(who.account)).value;
    expect(summary.usedMargin).toBe(a('2000'));

    const [usdc] = (await w.venue.balances(who.account)).value;
    expect(usdc?.marginFor?.positions).toContainEqual({ symbol: BTC, side, margin: ZERO });
    for (const row of usdc?.marginFor?.positions ?? []) expect(row.margin >= ZERO).toBe(true);

    // Partial close (0.001 of 0.1 = 1%) must NOT fabricate `covered` money; equity changes only by fee.
    const equityBefore = summary.equity;
    const fillsBefore = (await fillsOf(w, who)).length;
    expect(await send(w, who, market(closeSide, { amount: '0.001', price: movePx, reduceOnly: true }))).toMatchObject({
      definite: true,
      accepted: true,
    });
    const closeFill = (await fillsOf(w, who))[fillsBefore]!;
    const equityAfter = await equity(w, who);
    expect(equityAfter).toBe(sub(equityBefore, closeFill.venueFee));

    const db = new DatabaseSync(await w.copy(), { readOnly: true });
    const coveredRows = db.prepare("SELECT amount FROM entries WHERE kind = 'covered'").all() as { amount: string }[];
    const bookedSum = (db.prepare('SELECT amount FROM entries JOIN copies USING (account)').all() as { amount: string }[]).reduce(
      (sum, r) => sum + BigInt(r.amount),
      ZERO,
    );
    db.close();
    expect(coveredRows).toEqual([]);
    expect(bookedSum).toBe((await w.venue.balances(who.account)).value[0]!.total);

    // Hourly funding MUST still debit the negative-margin profitable isolated position.
    const posBeforeFund = (await positionOf(w, who, BTC))!;
    expect(posBeforeFund.margin < ZERO).toBe(true);
    const nextHour = Date.parse('2026-12-22T11:00:00Z');
    w.now = nextHour + 5_000;
    w.live('BTC', { bid: movePx, ask: movePx });
    w.live('HYPE', { bid: '50', ask: '50' });
    // Positive rate debits longs; negative rate debits shorts.
    w.rates.push({ timeMs: nextHour, rate: side === 'long' ? '0.001' : '-0.001', premium: null });
    w.venue.tick();
    await w.venue.settleFunding();
    const btcFundings = (await w.venue.fundingPayments(who.account, new Date(0))).value.filter((p) => p.symbol === BTC);
    expect(btcFundings).toHaveLength(1);
    const expectedFunding = -mul(mul(posBeforeFund.size, a(movePx)), a('0.001'));
    expect(btcFundings[0]!.amount).toBe(expectedFunding);
    expect((await positionOf(w, who, BTC))!.margin).toBe(add(posBeforeFund.margin, expectedFunding));

    // Extreme funding debit caps at current isolated equity (`margin + unrealised`), never exceeding it.
    const beforeCap = (await positionOf(w, who, BTC))!;
    const isoEquity = add(beforeCap.margin, beforeCap.unrealisedPnl);
    const hourTwo = Date.parse('2026-12-22T12:00:00Z');
    w.now = hourTwo + 5_000;
    w.live('BTC', { bid: movePx, ask: movePx });
    w.live('HYPE', { bid: '50', ask: '50' });
    w.rates.push({ timeMs: hourTwo, rate: side === 'long' ? '2' : '-2', premium: null });
    w.venue.tick();
    await w.venue.settleFunding();
    const afterCapFundings = (await w.venue.fundingPayments(who.account, new Date(0))).value.filter((p) => p.symbol === BTC);
    expect(afterCapFundings).toHaveLength(2);
    const cappedAmount: Amount = afterCapFundings[1]!.amount;
    expect(cappedAmount < ZERO).toBe(true);
    expect(-cappedAmount <= isoEquity).toBe(true);
    expect(cappedAmount).toBe(-((isoEquity / a('0.000001')) * a('0.000001')));
  },
);

it('is a person’s own from then on: a trade is closed and a stop moved, and its orders do what they did there', async () => {
  const entry = waits({ price: a('98000'), size: a('0.02') });
  const w = start(
    reads(
      there({
        dollars: '5000',
        open: [long('BTC', '0.1', { from: '96000', now: '100000' })],
        orders: [
          stop({ size: ZERO, wholePosition: true }),
          waits({ kind: 'target', side: 'sell', limit: true, trigger: a('110000'), price: a('110000'), size: a('0.05'), closesOnly: true }),
          entry,
          stop({ behind: entry.id, trigger: a('97000'), price: a('90000'), size: a('0.02') }),
          waits({ coin: '@107', side: 'sell', price: a('70'), size: a('2') }),
          waits({ kind: 'unknown' }),
          stop({ coin: 'HYPE' }),
        ],
        sliced: [{ coin: 'BTC', side: 'buy', left: a('3') }],
        coins: [{ token: HYPE, name: 'HYPE', total: a('3.5') }],
      }),
    ),
  );
  const who = person('own');
  const { copy } = await pasted(w, who);
  expect(copy).toMatchObject({ address: PUBLIC, positions: 1, orders: 5, coins: 1, at: new Date('2026-12-22T10:10:00Z') });
  expect(copy?.left.map(({ what, name, why }) => [what, name, why])).toEqual([
    ['order', 'BTC', 'unknown_kind'],
    ['order', 'HYPE', 'closes_nothing'],
    ['order', 'BTC', 'in_slices'],
  ]);
  expect(await coinsOf(w, who)).toEqual({ USDC: '5000', HYPE: '3.5' });
  expect(await positionOf(w, who)).toMatchObject({ side: 'long', size: a('0.1'), entryPrice: a('96000'), unrealisedPnl: a('400') });
  expect((await w.venue.accountSummary(who.account)).value.hasPlacedOrder).toBe(false);
  const orders = await openOf(w, who);
  expect(
    orders.map((o) => [o.symbol, o.side, f(o.amount), o.trigger ? f(o.trigger.price) : null, o.reduceOnly, o.waitsForEntry === true]),
  ).toEqual([
    [BTC, 'sell', '0.1', '95000', true, false],
    [BTC, 'sell', '0.05', '110000', true, false],
    [BTC, 'buy', '0.02', null, false, false],
    ['HYPE-USDC', 'sell', '2', null, false, false],
    [BTC, 'sell', '0.02', '97000', true, true],
  ]);
  // The fee is the one the account pays there: it traded six million in the last two weeks.
  expect((await w.venue.feeStatus(who.account)).value.account?.tierName).toBe('Tier 1');

  const [first] = orders;
  const venueClientOrderId = String(first?.venueClientOrderId);
  const moved = await send(w, who, { kind: 'move_trigger', symbol: BTC, venueClientOrderId, triggerPrice: a('96500'), price: a('86850') });
  expect(moved).toMatchObject({ accepted: true });
  expect((await view(w, who)).traded).toBe(true);
  w.live('BTC', { bid: '96400', ask: '96410', mark: '96400' });
  expect((await w.venue.accountSummary(who.account)).value.hasPlacedOrder).toBe(false);
  // The moved stop has closed the trade, and what was paid and made is in the dollars, exactly.
  expect(await positionOf(w, who)).toBeNull();
  const fills = await fillsOf(w, who);
  const brought = fills.reduce(
    (sum, x) => sum + ((x.side === 'sell' ? x.price : -x.price) * x.amount) / a('1') - x.venueFee - x.builderFee,
    ZERO,
  );
  // The trade it came with had cost 0.1 at 96,000.
  expect((await coinsOf(w, who))['USDC']).toBe(f(a('5000') + brought - a('9600')));
});

// Catches: a copy made of the first hundred orders that says nothing of the others, so that the app calls a trade unprotected (#19580).
it('hands on that the exchange named only a part of the orders, before the copy and after it, and counts none it does not know', async () => {
  const orders = Array.from({ length: 100 }, (_, i) => waits({ price: a(String(80_000 + i)), size: a('0.001') }));
  const account = there({ dollars: '900000', open: [long('BTC', '0.1', { from: '96000', now: '100000' })], orders });
  const cut = await pasted(start(reads({ ...account, ordersCut: true })), person('cut'));
  for (const told of [cut.reading?.found, cut.copy]) expect(told).toMatchObject({ ordersCut: true, leftInAll: 0 });
  const whole = await pasted(start(reads(account)), person('whole'));
  for (const told of [whole.reading?.found, whole.copy]) expect(told).not.toHaveProperty('ordersCut');
});

// Catches: what nobody can own here going missing without a word, or counting as nothing where the exchange has a price for it.
it('names what it leaves out, a side of a prediction market with its worth and what nobody knows without one', async () => {
  const w = start(
    reads(
      there({
        dollars: '9600',
        open: [long('BTC', '0.1', { from: '96000', now: '100000' })],
        coins: [
          { token: PREDICTION, name: '+14881', total: a('250') },
          { token: null, name: 'WHAT', total: a('5') },
        ],
        orders: [waits({ coin: '#14881', price: a('0.3'), size: a('10') })],
      }),
    ),
  );
  const { copy, reading } = await pasted(w, person('predicts'));
  expect(reading?.found?.positions).toHaveLength(1);
  expect([copy!.there, copy!.here].map(f)).toEqual(['10100', '10000']);
  expect(copy!.left).toMatchObject([
    { what: 'order', name: '#14881', side: 'buy', why: 'not_here' },
    { what: 'coin', name: '+14881', size: a('250'), worth: a('100'), why: 'not_here' },
    { what: 'coin', name: 'WHAT', size: a('5'), worth: null, why: 'not_here' },
  ]);
});

describe('nothing is lost and nothing happens twice', () => {
  const rich = () => reads(there({ dollars: '7000', open: [long('BTC', '0.05', { from: '99000', now: '100000' })] }));
  const buys = (amount: string) => market('buy', { amount, price: '101000' });

  // Catches: showing the returning trader's ticket on a borrowed account or forgetting an unfilled order on a previous one.
  it('counts only orders the person placed, across copies and restarts', async () => {
    const w = start(rich());
    const who = person('own-order');
    const placed = async (one: Person) => (await w.venue.accountSummary(one.account)).value.hasPlacedOrder;
    const copy = await pasted(w, who);
    expect(await placed(who)).toBe(false);
    expect(await send(w, who, order('buy', { amount: '0.01', price: '96000' }))).toMatchObject({ accepted: true });
    expect(await fillsOf(w, who)).toHaveLength(0);
    expect(await placed(who)).toBe(true);
    await cleared(w, who, copy, true);
    w.restart();
    expect(await placed(who)).toBe(true);
    expect(await placed(person('no-orders'))).toBe(false);
  });

  it('who has never traded here has it by itself, and no call makes a second copy', async () => {
    const from = rich();
    const w = start(from);
    const who = person('twice');
    from.hold();
    await w.venue.readForCopy(who.account, { address: PUBLIC });
    expect((await w.venue.readForCopy(who.account, { address: PUBLIC })).value.reading?.state).toBe('reading');
    from.letGo();
    const first = await pasted(w, who);
    expect(first).toMatchObject({ refused: null, traded: false, copy: { address: PUBLIC } });
    await send(w, who, buys('0.01'));
    // The same yes once more, now that they have traded on it, and after a restart that forgot what was read.
    expect(await allowed(w, who, first)).toMatchObject({ stands: first.stands, refused: null, traded: true });
    w.restart();
    expect(await allowed(w, who, first)).toMatchObject({ stands: first.stands, refused: null });
    expect(await fillsOf(w, who)).toHaveLength(1);
  });

  // Catches: a crowd that isn't told to wait, or somebody in it who gets no copy, two, or one of an account that nobody read for them.
  it('of twelve at once five are read, the others hear how many are before them, and each has one copy in the end', async () => {
    const from = rich();
    const w = start(from);
    from.hold();
    const crowd = Array.from({ length: 12 }, (_, i) => ({ who: person(`crowd-${i}`), address: `0x${(i + 16).toString(16).repeat(20)}` }));
    const all = () => Promise.all(crowd.map(({ who }) => view(w, who)));
    for (const { who, address } of crowd) await w.venue.readForCopy(who.account, { address });
    // They press again while they wait: it stays the same wish, and the same place.
    for (const { who, address } of crowd) await w.venue.readForCopy(who.account, { address });
    const waits = (await all()).filter(({ reading }) => reading?.state === 'waiting');
    expect(waits.map(({ reading }) => reading?.ahead)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    from.letGo();
    await soon(async () => expect((await all()).every(({ reading, copy }) => copy !== null && copy.reading === reading?.id)).toBe(true));
    expect((await all()).map(({ copy }) => copy?.address)).toEqual(crowd.map(({ address }) => address));
    expect(from.account.mock.calls.map(([address]) => address).sort()).toEqual(crowd.map(({ address }) => address).sort());
  });

  it('who has traded is asked first, their account is set aside whole, and it comes back as it was', async () => {
    const from = rich();
    const w = start(from);
    const [who, neighbour] = [person('traded'), person('neighbour')];
    const { prepared, signature } = await signed(w, who, buys('0.02'));
    await w.venue.submit(prepared, signature);
    await send(w, neighbour, buys('0.03'));
    const paid = { asset: 'USDC', amount: a('25'), ref: '0xpaid:1' };
    expect(w.venue.credit(who.account, paid)).toBe(true);
    const theirs = await coinsOf(w, neighbour);
    const mine = { coins: await coinsOf(w, who), position: await positionOf(w, who), fills: await fillsOf(w, who) };

    const asked = await pasted(w, who);
    expect(asked).toMatchObject({
      refused: 'has_traded',
      traded: true,
      copy: null,
      reading: { state: 'done', found: { address: PUBLIC } },
    });
    expect(await allowed(w, who, asked, 'another account')).toMatchObject({ refused: 'has_traded', stands: asked.stands });
    expect(await coinsOf(w, who)).toEqual(mine.coins);

    const copy = await allowed(w, who, asked);
    expect(copy).toMatchObject({ refused: null, traded: false, copy: { address: PUBLIC } });
    expect((await w.venue.accountSummary(who.account)).value.hasPlacedOrder).toBe(true);
    expect(await coinsOf(w, who)).toEqual({ USDC: '7000' });
    // The order they had already sent is answered as before and fills nothing on the new account, and what was paid in is not paid in twice.
    await w.venue.submit(prepared, signature);
    expect(w.venue.credit(who.account, paid)).toBe(false);
    const later = { ...paid, ref: '0xpaid:2' };
    expect(w.venue.credit(who.account, later)).toBe(true);
    expect(await fillsOf(w, who)).toEqual([]);
    expect(await coinsOf(w, who)).toEqual({ USDC: '7025' });

    // Catches: money that arrived long ago told as still on its way, because the account that stands here never got it.
    expect([(await view(w, neighbour)).paidElsewhere, (await view(w, who)).paidElsewhere]).toEqual([[], [paid.ref]]);

    // What they do on the copy goes with it only when they say so.
    await send(w, who, buys('0.01'));
    expect(await cleared(w, who, copy)).toMatchObject({ refused: 'has_traded', stands: copy.stands });
    expect(await cleared(w, who, copy, true)).toMatchObject({
      refused: null,
      stands: asked.stands,
      traded: true,
      copy: null,
      reading: null,
      paidElsewhere: [later.ref],
    });
    expect({ coins: await coinsOf(w, who), position: await positionOf(w, who), fills: await fillsOf(w, who) }).toEqual(mine);
    // Late calls of before: the copy doesn't come again, and what stands here isn't cleared.
    expect(await allowed(w, who, asked)).toMatchObject({ refused: 'read_again', stands: asked.stands });
    expect(await cleared(w, who, copy, true)).toMatchObject({ stands: asked.stands });
    await w.venue.submit(prepared, signature);
    expect([w.venue.credit(who.account, paid), w.venue.credit(who.account, later)]).toEqual([false, false]);
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    expect(await fillsOf(w, who)).toEqual(mine.fills);
    expect((await positionOf(w, who))?.size).toBe(a('0.02'));
    expect([await coinsOf(w, neighbour), (await positionOf(w, neighbour))?.size]).toEqual([theirs, a('0.03')]);
  });

  // Catches: an hour that was owed when the account was set aside and is never paid, is paid by the copy, or is paid again after it came back.
  it('an hour that is owed when the account is copied is paid once, when it is back, and one the copy owes goes with the copy', async () => {
    const w = start(rich());
    const [who, stays] = [person('owes-and-copies'), person('owes-and-stays')];
    for (const one of [who, stays]) expect(await send(w, one, buys('0.02'))).toMatchObject({ accepted: true });
    const [eleven, twelve] = [Date.parse('2026-12-22T11:00:00Z'), Date.parse('2026-12-22T12:00:00Z')];
    const strikes = async (hour: number) => {
      w.now = hour;
      w.opens.push({ openMs: hour, open: '100000', high: '100000', low: '100000', close: '100000', volume: '1' });
      w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
      w.venue.tick();
      await w.venue.settleFunding();
    };
    const publish = async (hour: number, rate: string) => {
      w.rates.push({ timeMs: hour + 36, rate, premium: null });
      await w.venue.settleFunding();
    };
    const paid = async (one: Person) =>
      (await w.venue.fundingPayments(one.account, new Date(0))).value
        .map((p) => `${new Date(p.periodAt).getUTCHours()}: ${f(p.amount)}`)
        .sort();

    await strikes(eleven);
    const asked = await pasted(w, who);
    const copy = await allowed(w, who, asked);
    expect(copy).toMatchObject({ refused: null, copy: { address: PUBLIC } });
    await publish(eleven, '0.0001');
    expect([await paid(stays), await paid(who)]).toEqual([['11: -0.2'], []]);
    expect(await coinsOf(w, who)).toEqual({ USDC: '7000' });

    await strikes(twelve);
    expect(await cleared(w, who, copy, true)).toMatchObject({ refused: null, stands: asked.stands, copy: null });
    await publish(twelve, '-0.00002');
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    await w.venue.settleFunding();
    for (const one of [stays, who]) expect(await paid(one)).toEqual(['11: -0.2', '12: 0.04']);
    expect(await coinsOf(w, who)).toEqual(await coinsOf(w, stays));
    expect(await equity(w, who)).toBe(await equity(w, stays));
  });

  // Catches: a page that adds the trades of the account before a copy to those of the copy, because both answer for the same address.
  it('every answer about an account says which one was read, and a copy and its end change that everywhere at once', async () => {
    const w = start(rich());
    const who = person('says which');
    await send(w, who, buys('0.02'));
    const { account, owner = account.owner } = { account: who.account };
    const said = async () => {
      const { venue } = w;
      const since = new Date(0);
      const answers = await Promise.all([
        venue.balances(account),
        venue.accountSummary(account),
        venue.accountMode(account),
        venue.positionMode(account, BTC),
        venue.accountHistory(account, 'day'),
        venue.positions(account),
        venue.openOrders(account),
        venue.orderByClientId(account, `0x${'00'.repeat(16)}`),
        venue.orderHistory(account),
        venue.fills(account, since, true),
        venue.fundingPayments(account, since, true),
        venue.liquidations(account, since),
        venue.liquidationStatus(account, BTC),
        venue.leverage(account, BTC),
        venue.leverageChange(account, BTC, 20_000, 'cross'),
        venue.scheduledCancel(account),
        venue.feeStatus(account),
        venue.builderFeeApproval(account, owner),
        venue.agents(account),
        venue.withdrawal(account, '1'),
        venue.deposits(account),
        venue.arrivals(account, true),
        venue.departures(account, true),
        venue.ownMoves(account, true),
        venue.marginChange(account, '1'),
      ]);
      expect(answers.every((one) => one.asOf instanceof Date)).toBe(true);
      return [...new Set(answers.map((one) => one.account))];
    };
    const asked = await pasted(w, who);
    expect(await said()).toEqual([asked.stands]);
    const copy = await allowed(w, who, asked);
    expect(copy.stands).not.toBe(asked.stands);
    expect(await said()).toEqual([copy.stands]);
    expect((await cleared(w, who, copy)).stands).toBe(asked.stands);
    expect(await said()).toEqual([asked.stands]);
  });

  it('a second address over a copy nobody touched goes back to the account from before both', async () => {
    const w = start(rich());
    const who = person('second');
    const { stands } = await view(w, who);
    await pasted(w, who);
    const second = await pasted(w, who, OTHER);
    expect(second).toMatchObject({ refused: null, copy: { address: OTHER } });
    expect(await cleared(w, who, second)).toMatchObject({ stands, copy: null, traded: false });
    expect(await coinsOf(w, who)).toEqual({ USDC: '10000' });
  });

  it('a key that only trades leads to the account it trades for, and the other accounts are named', async () => {
    const w = start(rich());
    const who = person('key');
    const others = [{ name: 'second', address: OTHER }];
    expect(await pasted(w, who, KEY)).toMatchObject({ reading: { byKey: true, others }, copy: { address: PUBLIC } });
    expect(await coinsOf(w, who)).toEqual({ USDC: '7000' });
  });

  it('a trade made while the account was being read wins over the copy', async () => {
    const from = rich();
    const w = start(from);
    const who = person('meanwhile');
    from.hold();
    await w.venue.readForCopy(who.account, { address: PUBLIC });
    await send(w, who, buys('0.01'));
    from.letGo();
    expect(await pasted(w, who)).toMatchObject({ refused: 'has_traded', copy: null });
    expect((await positionOf(w, who))?.size).toBe(a('0.01'));
  });

  // Catches: an address that stays written down although nobody can reach that copy any more, or a copy that goes together with it.
  it('the address goes by itself or with its copy, and only a copy that can come back keeps it', async () => {
    const w = start(rich());
    const who = person('forgets');
    const first = await pasted(w, who);
    const forgotten = (await w.venue.forgetCopied(who.account, { stands: first.stands })).value;
    expect(forgotten).toMatchObject({ reading: null, stands: first.stands, copy: { address: null, reading: first.copy!.reading } });
    expect(await coinsOf(w, who)).toEqual({ USDC: '7000' });
    expect(w.knows(PUBLIC)).toBe(false);

    await pasted(w, who);
    await send(w, who, buys('0.01'));
    const other = await allowed(w, who, await pasted(w, who, OTHER));
    expect([w.knows(PUBLIC), w.knows(OTHER)]).toEqual([true, true]);
    const back = await cleared(w, who, other);
    expect(back).toMatchObject({ copy: { address: PUBLIC }, traded: true });
    expect([w.knows(PUBLIC), w.knows(OTHER)]).toEqual([true, false]);
    await cleared(w, who, back, true);
    expect(w.knows(PUBLIC)).toBe(false);

    // The same account copied again on top of a copy they traded on: one press takes the address out of both.
    await pasted(w, who);
    await send(w, who, buys('0.01'));
    const again = await allowed(w, who, await pasted(w, who));
    await w.venue.forgetCopied(who.account, { stands: again.stands });
    expect(w.knows(PUBLIC)).toBe(false);
    expect(await cleared(w, who, again)).toMatchObject({ copy: { address: null }, traded: true });
  });

  it('a stop in the middle leaves the account as it was', async () => {
    const from = rich();
    const w = start(from);
    const who = person('stopped');
    from.hold();
    await w.venue.readForCopy(who.account, { address: PUBLIC });
    w.restart();
    expect(await view(w, who)).toMatchObject({ reading: null, copy: null });
    expect(await coinsOf(w, who)).toEqual({ USDC: '10000' });
  });

  it.each([
    ['0x12', rich(), 'not_an_address'],
    [PUBLIC, reads(there()), 'nothing_there'],
    [PUBLIC, reads(there(), a('5000')), 'nothing_to_copy'],
    [PUBLIC, reads(there({ coins: [{ token: UNKNOWN, name: 'WHAT', total: a('9') }] })), 'nothing_to_copy'],
    [KEY, reads(there()), 'nothing_there'],
    [PUBLIC, reads(new AddressReaderError('down', 'no answer')), 'no_answer'],
    [PUBLIC, reads(new AddressReaderError('unreadable', 'strange')), 'unreadable'],
  ] as const)('%s ends honestly, and the account stays (%#)', async (address, from, failure) => {
    const w = start(from);
    const who = person('fails');
    expect(await pasted(w, who, address)).toMatchObject({ reading: { state: 'failed', failure, found: null }, copy: null });
    expect(await coinsOf(w, who)).toEqual({ USDC: '10000' });
    expect(w.warnings.join()).not.toContain(PUBLIC);
  });
});

it('a borrowed book comes over whole, says whose it is to nobody, and is never one of our own people', async () => {
  const [mine, hers, small, good] = ['a1', 'b2', 'c3', 'd4'].map((two) => `0x${two.repeat(20)}`) as [string, string, string, string];
  const book = there({
    dollars: '9000',
    open: [
      long('BTC', '0.1', { from: '96000', now: '100000' }),
      long('HYPE', '-20', { from: '61', now: '60' }),
      long('xyz:TSLA', '4', { from: '390', now: '400' }),
    ],
    orders: [stop({ size: ZERO, wholePosition: true })],
  });
  const from = { ...reads(book), traders: async () => [mine, hers, small, good] };
  const reading = async (address: string) => (address === small ? there({ dollars: '40' }) : book);
  const w = start({ ...from, account: reading });
  // One of them has an account here, and one was pasted by somebody.
  await w.venue.accountCopy({ venueId: 'practice', owner: mine, subAccount: null });
  await pasted(w, person('hers'), hers);

  const who = person('borrows');
  await w.venue.borrowedBooks();
  await soon(async () => expect((await w.venue.borrowedBooks()).value).toHaveLength(1));
  const [one] = (await w.venue.borrowedBooks()).value;
  expect(one).toMatchObject({ trades: 3, markets: [BTC, 'xyz:TSLA-PERP', 'HYPE-PERP'], noStop: 2 });
  await w.venue.readForCopy(who.account, { book: one!.id });
  await soon(async () => expect((await view(w, who)).copy).not.toBeNull());
  const now = await view(w, who);
  expect(now.copy).toMatchObject({ address: null, elsewhere: null, positions: 3, orders: 1 });
  expect(now.reading?.found).toMatchObject({ address: null, elsewhere: null, history: null });
  const told = JSON.stringify([one, now], (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value));
  expect(told).not.toContain(good.slice(2));
  expect((await positionOf(w, who))?.size).toBe(a('0.1'));

  // The book of somebody who came to us since is gone.
  await w.venue.accountCopy({ venueId: 'practice', owner: good, subAccount: null });
  expect((await w.venue.readForCopy(person('late').account, { book: one!.id })).value.reading).toMatchObject({ failure: 'not_an_address' });
});

// Catches: the borrowed account gone from the page after a reload, because our service took a new version meanwhile (the beta, 26 Dec 2026).
it('a borrowed account can be read again after our service began anew, and some hours later nothing says whose it was', async () => {
  const open = ['BTC', 'HYPE', 'xyz:TSLA'].map((coin) => long(coin, '1', { from: '60', now: '60' }));
  let traders = [PUBLIC];
  const w = start({ ...reads(there({ dollars: '9000', open })), traders: async () => traders });
  await soon(async () => expect((await w.venue.borrowedBooks()).value).toHaveLength(1));
  const book = (await w.venue.borrowedBooks()).value[0]!.id;
  traders = [];
  w.restart();
  const again = async () => (await w.venue.visitorReading('somebody', { book })).value;
  const kept = () => {
    let row: unknown;
    w.restart(() => {
      const file = new DatabaseSync(w.path);
      row = file.prepare("SELECT v FROM venue WHERE k = 'lent'").get();
      file.close();
    });
    return JSON.stringify(row).includes(PUBLIC);
  };
  await again();
  await soon(async () =>
    expect((await w.venue.visitorReading('somebody', null)).value).toMatchObject({ state: 'done', book, found: { address: null } }),
  );
  expect(kept()).toBe(true);
  w.now += 3 * 3_600_000;
  await w.venue.borrowedBooks();
  expect(await again()).toMatchObject({ failure: 'not_an_address' });
  expect(kept()).toBe(false);
});

// Catches: the first account a visitor borrows holding $234,000 and trades of a few dollars, so that the page's first sentence is about three cents.
it('offers the first account it finds at once, and those whose trades matter before the others', async () => {
  const trades = (btc: string) => [
    long('BTC', btc, { from: '99000', now: '100000' }),
    long('HYPE', '20', { from: '59', now: '60' }),
    long('xyz:TSLA', '4', { from: '390', now: '400' }),
  ];
  const crumbs = there({ dollars: '200000', open: trades('0.01') });
  const real = there({ dollars: '9000', open: trades('0.1') });
  const people = Array.from({ length: 6 }, (_, i) => `0x${`c${i}`.repeat(20)}`);
  const last = { until: Promise.resolve(), go: () => {} };
  last.until = new Promise((go) => (last.go = go));
  const w = start({
    ...reads(real),
    traders: async () => people,
    account: async (address) => {
      if (address !== people[0]) await last.until;
      return address === people[4] ? real : crumbs;
    },
  });
  const offered = async () => (await w.venue.borrowedBooks()).value.map(({ worth }) => (worth < a('100000') ? 'matters' : 'crumbs'));
  await offered();
  await soon(async () => expect(await offered()).toEqual(['crumbs']));
  last.go();
  await soon(async () => expect(await offered()).toEqual(['matters', 'crumbs', 'crumbs']));
});

// Catches: "if BTC falls 5%, this trade loses $1,440", and $721 a moment later for the same trade, because the lent account quotes right at the price.
it('offers an account whose orders wait away from the price before one that quotes at it', async () => {
  const open = [
    long('BTC', '0.1', { from: '99000', now: '100000' }),
    long('HYPE', '-200', { from: '61', now: '60' }),
    long('xyz:TSLA', '4', { from: '390', now: '400' }),
  ];
  const buy = (price: string) => waits({ size: a('0.1'), price: a(price) });
  const sell = (price: string) => waits({ coin: 'HYPE', side: 'sell', size: a('200'), price: a(price) });
  const book = (dollars: string, orders: RealOrder[]) => there({ dollars, open, orders });
  const people: Record<string, RealAccount> = {
    [`0x${'c1'.repeat(20)}`]: book('9001', [buy('99950')]),
    [`0x${'c2'.repeat(20)}`]: book('9002', [sell('60.1')]),
    [`0x${'c3'.repeat(20)}`]: book('9003', [buy('99990'), sell('60.01')]),
    // a purchase further down, and orders near the price that only make a trade smaller
    [`0x${'c4'.repeat(20)}`]: book('9004', [
      buy('90000'),
      waits({ side: 'sell', closesOnly: true, price: a('100100') }),
      stop({ size: ZERO, wholePosition: true }),
    ]),
  };
  const w = start({
    ...reads(there()),
    traders: async () => Object.keys(people),
    account: async (address) => people[address] ?? there(),
  });
  const offered = async () => (await w.venue.borrowedBooks()).value.map(({ noStop }) => noStop);
  await soon(async () => expect((await offered())[0]).toBe(2));
  // the others stand in while there are too few that stand still, and an empty offer helps nobody
  expect(await offered()).toEqual([2, 3, 3]);
});

describe('a visitor sees an account and gets none', () => {
  const ME = '11111111-1111-4111-8111-111111111111';
  const book = there({ dollars: '7000', open: [long('BTC', '0.05', { from: '99000', now: '100000' })] });
  const asked = async (w: World, visitor = ME) => {
    const { value } = await w.venue.visitorReading(visitor, null);
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(value))))).toEqual(value);
    return value;
  };
  const done = (w: World, visitor = ME) => soon(async () => expect(await asked(w, visitor)).toMatchObject({ state: 'done' }));

  it('what is read is what a copy would hold, nothing is written down, and it is forgotten', async () => {
    const w = start(reads(book, a('9000')));
    expect(await asked(w)).toBeNull();
    await w.venue.visitorReading(ME, { address: PUBLIC });
    await done(w);
    await soon(async () => expect((await asked(w))?.found?.elsewhere).not.toBeNull());
    const seen = await asked(w);
    expect(seen).toMatchObject({ found: { address: PUBLIC, positions: [{ symbol: BTC, side: 'long', size: a('0.05') }] } });
    expect(w.knows(PUBLIC) || w.knows(`visitor:${ME}`)).toBe(false);
    // Another one sees nothing of it, and the same account read by somebody who has one here says the same.
    expect(await asked(w, `${ME}0`)).toBeNull();
    const theirs = await pasted(w, person('has one'));
    expect({ ...theirs.reading?.found, history: null }).toEqual({ ...seen?.found, history: null });
    w.now += 16 * 60_000;
    expect(await asked(w)).toBeNull();
  });

  // Catches: every visitor costing the exchange's longest answer, and the second or the size of a trade of the account that we lend.
  it('what it did before is asked once, and only when somebody wants to see it. Of a lent one it is days and results', async () => {
    const lent = there({
      dollars: '9000',
      open: [
        long('BTC', '0.1', { from: '96000', now: '100000' }),
        long('HYPE', '-20', { from: '61', now: '60' }),
        long('xyz:TSLA', '4', { from: '390', now: '400' }),
      ],
      orders: [waits({ placedAtMs: Date.parse('2026-12-01T13:14:15.678Z') })],
    });
    const did = (id: string, more: Partial<RealFill>): RealFill => ({
      id,
      orderId: id,
      coin: 'BTC',
      side: 'buy',
      price: a('98000'),
      size: a('0.031'),
      before: ZERO,
      made: null,
      taker: true,
      fee: a('0.25'),
      feeCoin: 'USDC',
      liquidates: false,
      atMs: Date.parse('2026-12-19T09:41:07.123Z'),
      ...more,
    });
    const traded = [
      did('1', {}),
      did('2', { side: 'sell', before: a('0.031'), made: a('12.5'), fee: a('0.5'), atMs: Date.parse('2026-12-20T10:42:08.456Z') }),
    ];
    const fills = vi.fn(async (_address: string, _turn?: string): Promise<RealLines<RealFill>> => ({ fromMs: null, lines: traded }));
    const w = start({ ...reads(lent), traders: async () => [PUBLIC], fills });
    await soon(async () => expect((await w.venue.borrowedBooks()).value).toHaveLength(1));
    const [book] = (await w.venue.borrowedBooks()).value;
    await w.venue.visitorReading(ME, { book: book!.id });
    await done(w);
    const { id, found } = (await asked(w))!;
    expect(found!.orders[0]!.placedAt).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(askedFills(fills)).toEqual([]);

    const before = async (reading = id, visitor = ME) => (await w.venue.visitorBefore(visitor, reading)).value;
    expect(await before()).toMatchObject({ state: 'coming', lent: true, closed: [], fills: [] });
    await soon(async () => expect((await before())!.state).toBe('here'));
    expect(await before()).toEqual({
      state: 'here',
      lent: true,
      tradesFrom: null,
      closed: [{ symbol: BTC, side: 'long', result: a('11.75'), filledAt: new Date('2026-12-20T00:00:00Z') }],
      fills: [],
    });
    expect(askedFills(fills)).toHaveLength(1);
    // nobody else sees it, and neither does another reading
    expect(await before(id, `${ME}0`)).toBeNull();
    expect(await before('1-999')).toBeNull();
  });

  // Catches: a funding that never comes keeping the whole past from somebody, or told as nothing, and the trades waiting for it. A trade that began
  // before the list told with a part of what it made. And the account we lend asked about by its address.
  it.each([
    [
      'its hours',
      async () => [{ coin: 'BTC', size: a('0.031'), rate: ZERO, amount: a('-0.35'), atMs: Date.parse('2026-12-20T10:00:00.026Z') }],
      '-0.35',
    ],
    ['nothing', async () => Promise.reject(new Error('the exchange is silent')), null],
  ])('the newest finished trade of a pasted account says what holding it cost when the exchange tells %s', async (_, answers, told) => {
    const did = (id: string, more: Partial<RealFill>): RealFill => ({
      id,
      orderId: id,
      coin: 'BTC',
      side: 'buy',
      price: a('100000'),
      size: a('0.031'),
      before: ZERO,
      made: null,
      taker: true,
      fee: a('0.25'),
      feeCoin: 'USDC',
      liquidates: false,
      atMs: Date.parse('2026-12-20T09:41:07.123Z'),
      ...more,
    });
    const lines = [
      did('1', {}),
      did('2', { side: 'sell', before: a('0.031'), made: a('12.5'), fee: a('0.5'), atMs: Date.parse('2026-12-20T10:42:08.456Z') }),
    ];
    let answer = (): void => undefined;
    const held = new Promise<void>((go) => (answer = go));
    const funding = vi.fn(async (): Promise<readonly RealFunding[] | null> => held.then(answers));
    const fromMs = Date.parse('2026-12-19T00:00:00.000Z');
    // its first line is the end of a trade that began before the list
    const older = did('0', { coin: 'HYPE', side: 'sell', before: a('0.031'), made: a('700'), atMs: fromMs });
    const w = start({ ...reads(there({ dollars: '9000' })), fills: async () => ({ fromMs, lines: [older, ...lines] }), funding });
    await w.venue.visitorReading(ME, { address: OTHER });
    await done(w);
    const { id } = (await asked(w))!;
    const before = async () => (await w.venue.visitorBefore(ME, id)).value;
    expect(await before()).toMatchObject({ state: 'coming', tradesFrom: null, closed: [], fills: [] });
    // its trades are told while that cost is still being read, and nothing but that cost changes afterwards
    await soon(async () => expect((await before())!.closed).toHaveLength(1));
    const first = (await before())!;
    expect(first).toMatchObject({ state: 'coming', tradesFrom: new Date(fromMs) });
    expect(first.fills.map(({ id }) => id)).toEqual(['2:sell', '1:buy', '0:sell']);
    expect(first.closed[0]!.trade).not.toHaveProperty('fundingTotal');
    answer();
    await soon(async () => expect((await before())!.state).toBe('here'));
    expect(await before()).toEqual({ ...first, state: 'here', closed: [expect.objectContaining({ result: first.closed[0]!.result })] });
    expect((await before())!.closed).toEqual([
      {
        symbol: BTC,
        side: 'long',
        result: a('11.75'),
        filledAt: new Date('2026-12-20T10:42:08.456Z'),
        trade: {
          openAt: new Date('2026-12-20T09:41:07.123Z'),
          size: a('0.031'),
          entryPrice: a('100000'),
          closePrice: a('100000'),
          pricePnl: a('12.5'),
          feesTotal: a('0.75'),
          fills: 2,
          ...(told !== null && { fundingTotal: a(told) }),
        },
      },
    ]);
    expect(funding).toHaveBeenCalledTimes(1);
  });

  // Catches: a person who opens the past and waits a minute for it behind nobody (the beta, 26 Dec 2026), and a crowd that takes the charts' share.
  it('the past of the first two in a minute is read at once, of the next ones behind everybody, and of a lent account an hour later too', async () => {
    const fills = vi.fn(async (_address: string, _turn?: string): Promise<RealLines<RealFill>> => ({ fromMs: null, lines: [] }));
    const w = start({
      ...reads(there({ dollars: '9000', open: ['BTC', 'HYPE', 'xyz:TSLA'].map((coin) => long(coin, '1', { from: '60', now: '60' })) })),
      traders: async () => [PUBLIC],
      fills,
    });
    await soon(async () => expect((await w.venue.borrowedBooks()).value).toHaveLength(1));
    const [lent] = (await w.venue.borrowedBooks()).value;
    const visitors = ['a', 'b', 'c', 'd', 'e'];
    const from = (one: string) => (one === 'd' ? { book: lent!.id } : { address: OTHER });
    for (const one of visitors) await w.venue.visitorReading(one, from(one));
    const readings = new Map<string, string>();
    for (const one of visitors) {
      await soon(async () => expect((await asked(w, one))?.state).toBe('done'));
      readings.set(one, (await asked(w, one))!.id);
      expect((await asked(w, one))!.book).toBe(one === 'd' ? lent!.id : null);
    }
    const before = async (one: string) => (await w.venue.visitorBefore(one, readings.get(one)!)).value;
    for (const one of ['a', 'b', 'c']) await before(one);
    expect(askedFills(fills)).toEqual(['person', 'person', 'past']);
    w.now += 60 * 60_000;
    expect(await asked(w, 'd')).toBeNull();
    expect(await before('d')).toMatchObject({ state: 'coming', lent: true });
    // what somebody pasted themselves is forgotten after its quarter of an hour
    expect(await before('e')).toBeNull();
    w.now += 61 * 60_000;
    expect(await before('d')).toBeNull();
  });

  // Catches: the third person in a minute waiting 31 to 57 s for their own last trade, and the fifth told to come back later (measured, 27 Dec 2026).
  // And those who see theirs taking the quick places of somebody who doesn't.
  it('ten people in a minute see their last trade at once, and who has to wait for the whole list goes before them', async () => {
    const trade = (n: number, more: Partial<RealFill>): RealFill => ({
      id: String(n),
      orderId: String(n),
      coin: 'BTC',
      side: 'buy',
      price: a('100000'),
      size: a('0.5'),
      before: ZERO,
      made: null,
      taker: true,
      fee: a('0.25'),
      feeCoin: 'USDC',
      liquidates: false,
      atMs: Date.parse('2026-12-20T09:00:00Z') + n * 60_000,
      ...more,
    });
    const ends = (n: number) => trade(n, { side: 'sell', before: a('0.5'), made: a('12.5') });
    const [older, newest] = [
      [trade(1, {}), ends(2)],
      [trade(3, {}), ends(4)],
    ];
    const fromMs = newest[0]!.atMs - 1;
    const [busy, slow] = [`0x${'b5'.repeat(20)}`, `0x${'b6'.repeat(20)}`];
    let answer = (): void => undefined;
    const held = new Promise<void>((go) => (answer = go));
    const turns: (string | undefined)[] = [];
    const fills = vi.fn(async (address: string, turn?: string, how?: FillsOptions): Promise<RealLines<RealFill>> => {
      turns.push(turn);
      // Its first list tells the last trade, before the second one is asked for.
      if (address === busy) turns.push(how?.next?.({ fromMs, lines: newest }));
      await held;
      return { fromMs: null, lines: [...older, ...newest] };
    });
    const funding = vi.fn(async (): Promise<readonly RealFunding[] | null> => null);
    const w = start({
      ...reads(there()),
      fills,
      funding,
      account: async (address) => {
        // The last trade of these two began before their newest lines.
        const waits = address === busy || address === slow;
        const slices = { fromMs: null, lines: [] };
        return there({ dollars: '9000', newest: { fills: { fromMs, lines: waits ? newest.slice(1) : newest }, slices }, paid: slices });
      },
    });
    const looks = async (one: string, address = OTHER) => {
      await w.venue.visitorReading(one, { address });
      await done(w, one);
      const { id } = (await asked(w, one))!;
      return async () => (await w.venue.visitorBefore(one, id)).value!;
    };
    const people: Awaited<ReturnType<typeof looks>>[] = [];
    for (let i = 0; i < 10; i++) people.push(await looks(`person ${i}`));
    for (const before of people) {
      const told = await before();
      expect(told).toMatchObject({ state: 'coming', lent: false, tradesFrom: new Date(fromMs) });
      // It was over within the hour, so holding it cost nothing, and that is known already.
      expect(told.closed).toMatchObject([{ result: a('12'), trade: { fundingTotal: ZERO } }]);
      expect(told.fills.map(({ id }) => id)).toEqual(['4:sell', '3:buy']);
    }
    expect(turns).toEqual(['person', 'person']);

    // Two more go at once, although two did in this minute: they don't see their last trade yet.
    const waits = [await looks('busy', busy), await looks('slow', slow), await looks('one more', slow)];
    expect(await waits[0]!()).toMatchObject({ state: 'coming', closed: [{ result: a('12') }] });
    expect(turns.slice(2)).toEqual(['person', 'past']);
    // How it ended is known at once, and never what it came to. That holds for whoever finds no room in this minute, too.
    const ended = { state: 'coming', closed: [], fills: [{ id: '4:sell' }] };
    expect(await waits[1]!()).toMatchObject(ended);
    expect(turns.slice(4)).toEqual(['person']);
    expect(await waits[2]!()).toMatchObject(ended);
    expect(turns).toHaveLength(5);

    answer();
    for (const before of [people[0]!, waits[0]!]) {
      await soon(async () => expect((await before()).state).toBe('here'));
      const whole = await before();
      expect(whole.closed.map(({ filledAt }) => filledAt.getTime())).toEqual([newest[1]!.atMs, older[1]!.atMs]);
      expect(whole.tradesFrom).toBeNull();
    }
    expect(funding).not.toHaveBeenCalled();
    // One list doesn't come. Then that is told, the newest trades stay, and after a minute it is asked for again.
    w.now += 61_000;
    const away = await looks('away');
    const page = { tradesFrom: new Date(fromMs), closed: [{ result: a('12') }], fills: [{ id: '4:sell' }, { id: '3:buy' }] };
    fills.mockRejectedValueOnce(new Error('TEST: away'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      expect(await away()).toMatchObject({ state: 'coming', ...page });
      await vi.advanceTimersByTimeAsync(1);
      expect(await away()).toMatchObject({ state: 'missing', ...page });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await away()).toMatchObject({ state: 'coming', ...page });
    } finally {
      vi.useRealTimers();
    }
    await soon(async () => expect((await away()).state).toBe('here'));
    // The others get the whole list as soon as a minute has room for it.
    expect((await people[9]!()).state).toBe('coming');
    w.now += 61_000;
    await people[9]!();
    await soon(async () => expect((await people[9]!()).state).toBe('here'));
  });

  // Catches: somebody who signs up after they saw their own account and finds the places of the minute taken, by their own first look among others.
  it('whoever looks at an account that was read a moment ago takes nobody’s place', async () => {
    const fills = vi.fn(async (_address: string, _turn?: string): Promise<RealLines<RealFill>> => ({ fromMs: null, lines: [] }));
    const empty = { fromMs: 1, lines: [] };
    const seen = new Set<string>();
    const w = start({
      ...reads(there({ dollars: '9000', newest: { fills: empty, slices: empty } })),
      fills: (address, turn) => (seen.add(address), fills(address, turn)),
      hasTrades: (address) => seen.has(address),
    });
    const looks = async (one: string, address = OTHER) => {
      await w.venue.visitorReading(one, { address });
      await soon(async () => expect((await asked(w, one))?.state).toBe('done'));
      return (await w.venue.visitorBefore(one, (await asked(w, one))!.id)).value!.state;
    };
    for (let i = 0; i < 6; i++) expect(await looks(`same ${i}`)).toBe('coming');
    expect(askedFills(fills)).toEqual(['person', 'past', 'past', 'past', 'past', 'past']);
    // Three more accounts still find their place, the first of them at once. The next one waits for the minute.
    const others = [1, 2, 3, 4].map((n) => `0x${`c${n}`.repeat(20)}`);
    const states: string[] = [];
    for (const [i, address] of others.entries()) states.push(await looks(`other ${i}`, address));
    expect(states).toEqual(['coming', 'coming', 'coming', 'too_often']);
    expect(askedFills(fills).slice(6)).toEqual(['person', 'person', 'person']);
  });

  // Catches: the third who looks at the same lent account in a minute standing before "Loading…" for half a minute, and the fifth told to come back
  // later (the beta, 27 Dec 2026). And one list for all that lacks the trade that has ended since.
  it('what a lent account did before is read once for everybody, and anew once a trade of it has ended', async () => {
    const btc = (size: string) => long('BTC', size, { from: '96000', now: '100000' });
    const [hype, tesla] = [long('HYPE', '-20', { from: '61', now: '60' }), long('xyz:TSLA', '4', { from: '390', now: '400' })];
    let open = [btc('0.1'), hype, tesla];
    const fills = vi.fn(async (_address: string, _turn?: string): Promise<RealLines<RealFill>> => ({ fromMs: null, lines: [] }));
    const w = start({
      ...reads(there({ dollars: '9000', open })),
      account: async () => there({ dollars: '9000', open, atMs: w?.now }),
      traders: async () => [PUBLIC],
      fills,
    });
    await soon(async () => expect((await w.venue.borrowedBooks()).value).toHaveLength(1));
    const [lent] = (await w.venue.borrowedBooks()).value;
    const looks = async (one: string) => {
      await w.venue.visitorReading(one, { book: lent!.id });
      await soon(async () => expect((await asked(w, one))?.state).toBe('done'));
      const { id } = (await asked(w, one))!;
      return async () => (await w.venue.visitorBefore(one, id)).value!.state;
    };
    const all = [];
    for (const one of ['a', 'b', 'c', 'd', 'e', 'f']) all.push(await looks(one));
    for (const before of all) expect(await before()).toBe('coming');
    for (const before of all) await soon(async () => expect(await before()).toBe('here'));
    expect(askedFills(fills)).toEqual(['person']);

    // One that grew or shrank is the same trade.
    w.now += 60_000;
    open = [btc('0.05'), hype, tesla];
    await (
      await looks('g')
    )();
    expect(askedFills(fills)).toHaveLength(1);
    // One that ended, or turned around, is not.
    open = [btc('0.05'), hype];
    await (
      await looks('h')
    )();
    expect(askedFills(fills)).toHaveLength(2);
    open = [btc('-0.1'), hype];
    await (
      await looks('i')
    )();
    expect(askedFills(fills)).toHaveLength(3);
    // And after five minutes it is read anew in any case.
    w.now += 4 * 60_000;
    await (
      await looks('j')
    )();
    expect(askedFills(fills)).toHaveLength(3);
    w.now += 60_000;
    // What didn't come serves nobody.
    fills.mockRejectedValueOnce(new Error('TEST: away'));
    const [away, next] = [await looks('k'), await looks('l')];
    await away();
    await soon(async () => expect(await away()).toBe('missing'));
    await next();
    expect(askedFills(fills)).toHaveLength(5);
  });

  it('a borrowed reading shows only times and worth from the record, to visitors and to people who sign in', async () => {
    const positions = [
      long('BTC', '0.1', { from: '96000', now: '100000' }),
      long('HYPE', '-20', { from: '61', now: '60' }),
      long('xyz:TSLA', '4', { from: '390', now: '400' }),
    ];
    const points = [1, 2].map((day) => ({ atMs: Date.UTC(2026, 11, day), worth: a(day === 1 ? '8000' : '9300'), made: a('300') }));
    const w = start({
      ...reads(there({ dollars: '9000', open: positions })),
      traders: async () => [PUBLIC],
      record: async () => ({ now: { worth: a('24000'), futures: a('2500') }, points, futures: points }),
    });
    await soon(async () => expect((await w.venue.borrowedBooks()).value).toHaveLength(1));
    const [one] = (await w.venue.borrowedBooks()).value;
    const from = { book: one!.id };
    await w.venue.visitorReading(ME, from);
    await soon(async () => expect((await asked(w))?.found?.history).toHaveLength(2));
    const who = person('borrows');
    await w.venue.readForCopy(who.account, from);
    await soon(async () => expect((await view(w, who)).copy).not.toBeNull());
    const now = await view(w, who);
    const visitor = await asked(w);
    for (const reading of [visitor, now.reading]) {
      expect(reading).toMatchObject({ byKey: false, others: [], found: { address: null, elsewhere: null } });
      expect(reading?.found?.history).toEqual(points.map(({ atMs, worth }) => ({ at: new Date(atMs), worth })));
    }
    expect(now.copy).toMatchObject({ address: null, elsewhere: null, past: null });
    expect(now.copy).not.toHaveProperty('history');
    const told = JSON.stringify(encodeVenueWire([one, visitor, now]));
    expect(told).not.toContain(PUBLIC.slice(2));
    expect(told).not.toContain(OTHER.slice(2));

    // The public reading expires. Only the chart, with no address or trades, belongs to this copy on another device.
    w.now += 16 * 60_000;
    w.restart();
    const back = await view(w, who);
    expect(back.reading).toBeNull();
    expect(back.chart).toEqual(points.map(({ atMs, worth }) => ({ at: new Date(atMs), worth })));
    expect(back.copy).toEqual(now.copy);
    expect((await view(w, person('another'))).chart).toBeUndefined();
    await w.venue.undoCopy(who.account, { stands: back.stands, evenTraded: true });
    expect((await view(w, who)).chart).toBeUndefined();
  });

  it('they stand behind everybody who has an account here, two at once, and a crowd of them is told to wait', async () => {
    const from = reads(book);
    const w = start(from);
    from.hold();
    const crowd = Array.from({ length: 50 }, (_, i) => `visitor-${i}`);
    for (const one of crowd) await w.venue.visitorReading(one, { address: PUBLIC });
    const states = await Promise.all(crowd.map(async (one) => (await asked(w, one))!));
    expect(states.filter(({ state }) => state === 'reading')).toHaveLength(2);
    expect(states.filter(({ state }) => state === 'waiting')).toHaveLength(40);
    expect(new Set(states.slice(42).map(({ failure }) => failure))).toEqual(new Set(['too_many_waiting']));
    const last = person('last to come');
    await w.venue.readForCopy(last.account, { address: PUBLIC });
    expect((await view(w, last)).reading).toMatchObject({ state: 'reading', ahead: 0 });
    from.letGo();
    // Thirty in a minute, whatever they do. The rest goes on when that minute is over.
    const read = async () => (await Promise.all(crowd.slice(0, 42).map((one) => asked(w, one)))).filter((one) => one?.state === 'done');
    await soon(async () => expect(await read()).toHaveLength(30));
    w.venue.tick();
    expect(await read()).toHaveLength(30);
    w.now += 61_000;
    w.venue.tick();
    await soon(async () => expect(await read()).toHaveLength(42));
  });
});

// Catches: somebody's old trades counted as money, as fees or as losses here, or missing without a word.
it('what was there before stands beside the copy: it moves no dollar, and only who asks for the past sees it', async () => {
  const at = (hour: number) => Date.parse('2026-12-21T00:00:00Z') + hour * 3_600_000;
  const fill = (id: string, more: Partial<RealFill>): RealFill => ({
    id,
    orderId: `9${id}`,
    coin: 'BTC',
    side: 'buy',
    price: a('96000'),
    size: a('0.1'),
    before: ZERO,
    made: null,
    taker: true,
    fee: a('4.32'),
    feeCoin: 'USDC',
    liquidates: false,
    atMs: at(1),
    ...more,
  });
  const move = (id: string, more: Partial<RealMove>): RealMove => ({
    id,
    what: 'transfer',
    coin: 'USDC',
    amount: ZERO,
    fee: ZERO,
    feeCoin: 'USDC',
    worth: ZERO,
    other: null,
    atMs: 0,
    ...more,
  });
  const lines = [
    fill('1', { coin: '@999', price: a('3') }),
    // Its market has ended, so the exchange prices it no more. It was never a future.
    fill('0', { coin: '#199900', price: a('1'), side: 'sell', before: a('0.1'), made: a('38'), fee: a('1.7') }),
    fill('2', { coin: '@107', price: a('55'), size: a('10'), fee: a('0.007'), feeCoin: 'HYPE', atMs: at(5) }),
    fill('3', { liquidates: true }),
    // After the copy: it happened there, and never here.
    fill('4', { side: 'sell', before: a('0.1'), made: a('400'), atMs: at(100) }),
  ];
  const paid = { coin: 'BTC', size: a('0.1'), rate: a('0.0000125'), amount: a('-0.12'), atMs: at(2) };
  const from = {
    ...reads(there({ dollars: '9600', open: [long('BTC', '0.1', { from: '96000', now: '100000' })] })),
    fills: vi.fn(async () => ({ fromMs: at(0), lines })),
    funding: fundingIn([paid]),
    // It holds 5,000 more in a vault. Long ago it got 10,000 that no list tells of.
    record: async () => ({
      now: NOTHING,
      points: [
        { atMs: at(-900), worth: a('4000'), made: a('-900') },
        { atMs: at(3), worth: a('13800'), made: a('-1500') },
        { atMs: at(7), worth: a('14100'), made: a('-1200') },
        { atMs: at(15), worth: a('14000'), made: a('-1000') },
        { atMs: at(30), worth: a('15000'), made: ZERO },
      ],
      futures: [
        { atMs: at(-900), made: a('-900') },
        { atMs: at(3), made: a('-1400') },
        { atMs: at(7), made: a('-1100') },
        { atMs: at(15), made: a('-950') },
        { atMs: at(30), made: ZERO },
      ],
    }),
    moves: async () => ({
      fromMs: at(-9_000),
      lines: [
        move('a', { atMs: at(4), coin: 'LEFT', amount: a('70'), worth: ZERO }),
        move('b', { atMs: at(10), amount: a('-299'), fee: a('1'), worth: a('-300') }),
        move('c', { atMs: at(20), what: 'vault', amount: a('-700'), worth: ZERO, other: OTHER }),
        // After the copy, like the last trade.
        move('d', { atMs: at(100), amount: a('50'), worth: a('50') }),
      ],
    }),
  };
  // While the account was read, and once more behind the copy.
  from.fills.mockRejectedValueOnce(new Error('no answer')).mockRejectedValueOnce(new Error('no answer'));
  const w = start(from);
  const who = person('past');
  const copied = await pasted(w, who);
  expect(copied.copy?.past).toMatchObject({ state: 'coming', trades: 0 });
  const before = [await equity(w, who), await coinsOf(w, who)];

  // The first tries failed, and then the exchange was started again. The next one finds it.
  await soon(() => expect(w.warnings.join()).toContain('the past of a copy was not read: no answer'));
  w.restart();
  w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
  w.venue.tick();
  await soon(async () => expect((await view(w, who)).copy?.past).toMatchObject({ state: 'here', trades: 2, left: 2 }));
  expect([await equity(w, who), await coinsOf(w, who)]).toEqual(before);
  // Its funding goes back as far as its trades: without it an older trade would have come to more or less than it did.
  expect(await view(w, who)).toMatchObject({
    traded: false,
    copy: { past: { tradesFrom: new Date(at(0)), fundingFrom: new Date(at(0)) } },
  });

  const all = new Date(0);
  expect(await fillsOf(w, who)).toEqual([]);
  expect((await w.venue.fundingPayments(who.account, all)).value).toEqual([]);
  const past = (await w.venue.fills(who.account, all, true)).value;
  expect(past.map(({ fillId, symbol, feeAsset, builderFee, origin }) => [fillId, symbol, feeAsset, builderFee, origin])).toEqual([
    ['copied:2:buy', 'HYPE-USDC', 'HYPE', ZERO, undefined],
    ['copied:3:buy', BTC, 'USDC', ZERO, 'liquidation'],
  ]);
  expect((await w.venue.fundingPayments(who.account, all, true)).value).toMatchObject([{ amount: a('-0.12'), side: 'long' }]);

  // So does the money that came and went. Nobody else hears of it: not the notices, and not the count of what was done here.
  const { venue } = w;
  const moves = async (before: boolean) => [
    ...(await venue.arrivals(who.account, before)).value.map((one) => [one.arrivalId, f(one.amount)]),
    ...(await venue.departures(who.account, before)).value.map((one) => [one.departureId, f(one.amount), f(one.accountFee ?? ZERO)]),
    ...(await venue.ownMoves(who.account, before)).value.map((one) => [one.moveId, one.direction, f(one.amount)]),
  ];
  expect(await moves(false)).toEqual([]);
  expect(await moves(true)).toEqual([
    ['copied:b', '299', '1'],
    ['copied:c', 'out', '700'],
  ]);

  // Its line ends where the copy begins. Every dollar on it is explained by those lists, and it begins where one isn't.
  const { accountValue, pnl } = (await w.venue.accountHistory(who.account, 'all')).value;
  if (!accountValue.known || !pnl.known) throw new Error('the line is not known');
  expect(accountValue.value.slice(0, 3).map((one) => [one.at.getTime(), f(one.value)])).toEqual([
    [at(3), '10150'],
    [at(7), '9900'],
    [at(15), '9750'],
  ]);
  expect(f(accountValue.value.at(-1)!.value)).toBe('10000');
  expect(f(pnl.value.at(-1)!.value)).toBe('1400');

  // Closing it here ends the trade that began there.
  await send(w, who, market('sell', { amount: '0.1', price: '90000', reduceOnly: true }));
  const [ending] = (await w.venue.fills(who.account, all, true)).value.slice(-1);
  expect(ending).toMatchObject({ positionBefore: a('0.1'), side: 'sell' });
  expect(await fillsOf(w, who)).toHaveLength(1);
  await cleared(w, who, await view(w, who), true);
  expect((await w.venue.fills(who.account, all, true)).value).toEqual([]);
});

// Catches: a copied account whose first screen stands unfinished for minutes, because its last days waited for years of funding (seen on the beta, 25 Dec 2026).
describe('the last days come with the copy, and the older funding follows by itself, the newest first', () => {
  const [HOUR, read] = [3_600_000, Date.parse('2026-12-22T10:10:00Z')];
  const DAYS = 200;
  const bought: RealFill = {
    id: '1',
    orderId: '91',
    coin: 'BTC',
    side: 'buy',
    price: a('96000'),
    size: a('0.1'),
    before: ZERO,
    made: null,
    taker: true,
    fee: a('4.32'),
    feeCoin: 'USDC',
    liquidates: false,
    atMs: read - DAYS * 24 * HOUR,
  };
  /** Every hour since then, in front of what the exchange tells only of the hour after the reading. */
  const hours = Array.from({ length: DAYS * 24 }, (_, i) => Math.floor(read / HOUR) * HOUR - i * HOUR + 40).reverse();
  const every = hours.map((atMs) => ({ coin: 'BTC', size: a('0.1'), rate: a('0.0000125'), amount: a('-0.12'), atMs }));
  const account = () => ({
    ...reads(there({ dollars: '9600', open: [long('BTC', '0.1', { from: '96000', now: '100000' })], atMs: read })),
    fills: vi.fn(async () => ({ fromMs: null, lines: [bought] })),
    funding: fundingIn([...every, { ...every.at(-1)!, atMs: read + HOUR }]),
  });
  const times = async (w: World, who: Person) =>
    (await w.venue.fundingPayments(who.account, new Date(0), true)).value.map(({ periodAt }) => periodAt.getTime());

  it('nobody ever sees the copy without its last days, and every hour is told once, also when it is stopped in between', async () => {
    const from = account();
    const older = { until: Promise.resolve(), go: () => {} };
    const waits = () => void (older.until = new Promise((go) => (older.go = go)));
    const { funding } = from;
    from.funding = vi.fn(async (address, span, turn) => {
      if (turn === 'past') await older.until;
      return funding(address, span, turn);
    });
    waits();
    const w = start(from);
    const who = person('whole at once');
    await w.venue.readForCopy(who.account, { address: PUBLIC });
    const seen: (AccountCopyPast | null)[] = [];
    await soon(async () => {
      const { copy } = await view(w, who);
      if (copy) seen.push(copy.past);
      expect(copy).not.toBeNull();
    });
    const first = seen[0]!;
    expect(first).toMatchObject({ state: 'here', trades: 1, tradesFrom: null, older: true });
    expect(first.fundingFrom!.getTime()).toBeLessThanOrEqual(read - 8 * 24 * HOUR);
    const since = hours.filter((at) => at >= first.fundingFrom!.getTime());
    expect(await times(w, who)).toEqual(since);

    // One part more, and the exchange here is stopped in the middle of the next one.
    older.go();
    await soon(async () => expect((await times(w, who)).length).toBeGreaterThan(since.length));
    waits();
    const part = await times(w, who);
    expect(part).toEqual(hours.slice(-part.length));
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    older.go();
    w.venue.tick();
    const boughtDay = Math.floor(bought.atMs / (24 * HOUR)) * 24 * HOUR;
    await soon(async () =>
      // Funding reads round down to 00:00 UTC of the opening day so older daily-aggregated funding rows are fetched.
      expect((await view(w, who)).copy?.past).toMatchObject({ older: false, fundingFrom: new Date(boughtDay) }),
    );
    expect(await times(w, who)).toEqual(hours.filter((at) => at >= bought.atMs));
    const asked = from.funding.mock.calls.filter(([, , turn]) => turn === 'past').map(([, span]) => span.untilMs);
    expect(asked).toEqual(asked.toSorted((x, y) => y - x));
    // The dollars are those of the copy, whatever was told since.
    expect(f(await equity(w, who))).toBe('10000');
  });

  it('one that the exchange tells late comes behind the copy, asked for once', async () => {
    const from = account();
    const { fills } = from;
    const late = { go: () => {} };
    from.fills = vi.fn(async () => {
      await new Promise<void>((go) => (late.go = go));
      return fills();
    });
    const w = start(from);
    const who = person('told late');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await w.venue.readForCopy(who.account, { address: PUBLIC });
      // Nobody waits longer than two seconds for it: then the copy is there without it, and says so.
      await vi.advanceTimersByTimeAsync(1_999);
      expect((await view(w, who)).copy).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect((await view(w, who)).copy?.past).toMatchObject({ state: 'coming', trades: 0, older: false });
    } finally {
      vi.useRealTimers();
    }
    late.go();
    await soon(async () => expect((await view(w, who)).copy?.past).toMatchObject({ state: 'here', trades: 1 }));
    expect(from.fills).toHaveBeenCalledTimes(1);
  });

  it('a sum with a hole is never told: what can’t be read whole is where the funding begins', async () => {
    const from = account();
    const { funding } = from;
    from.funding = vi.fn(async (address, span, turn) => (turn === 'past' ? null : funding(address, span, turn)));
    const w = start(from);
    const who = person('too much');
    const { copy } = await pasted(w, who);
    const begins = copy!.past!.fundingFrom!;
    await soon(async () => expect((await view(w, who)).copy?.past).toMatchObject({ older: false, fundingFrom: begins }));
    expect(await times(w, who)).toEqual(hours.filter((at) => at >= begins.getTime()));
  });

  it('nothing older is asked for once the address is forgotten', async () => {
    const from = account();
    const { funding } = from;
    from.funding = vi.fn(async (address, span, turn) => {
      if (turn === 'past') throw new Error('busy');
      return funding(address, span, turn);
    });
    const w = start(from);
    const who = person('forgets early');
    const { stands, copy } = await pasted(w, who);
    expect(copy?.past).toMatchObject({ state: 'here', older: true });
    await w.venue.forgetCopied(who.account, { stands });
    from.funding.mockClear();
    w.now += HOUR;
    w.venue.tick();
    expect((await view(w, who)).copy).toMatchObject({ address: null, past: { state: 'here', older: false } });
    expect(from.funding).not.toHaveBeenCalled();
  });
});

// Catches: copied accounts starting funding reads at the first fill's timestamp instead of 00:00 UTC, missing older daily-aggregated opening-day funding rows and losing samples.
it('fetches opening-day daily-aggregated funding stamped at 00:00 UTC before the first fill and keeps samples', async () => {
  const [HOUR, DAY] = [3_600_000, 86_400_000];
  const read = Date.parse('2026-12-22T10:10:00.000Z');
  const openDay = Date.parse('2026-11-10T00:00:00.000Z');
  const openedAt = openDay + 16 * HOUR + 29 * 60_000; // 16:29 UTC
  const bought: RealFill = {
    id: '1',
    orderId: '91',
    coin: 'BTC',
    side: 'buy',
    price: a('96000'),
    size: a('0.1'),
    before: ZERO,
    made: null,
    taker: true,
    fee: a('4.32'),
    feeCoin: 'USDC',
    liquidates: false,
    atMs: openedAt,
  };
  const fundingRows: RealFunding[] = [
    { coin: 'BTC', size: a('0.1'), rate: a('0.0001'), amount: a('-1.4'), atMs: openDay, samples: 7 },
    { coin: 'BTC', size: a('0.1'), rate: a('0.0001'), amount: a('-4.8'), atMs: openDay + DAY, samples: 24 },
    { coin: 'BTC', size: a('0.1'), rate: a('0.0001'), amount: a('-0.2'), atMs: Math.floor(read / HOUR) * HOUR },
  ];
  const from = {
    ...reads(there({ dollars: '9600', open: [long('BTC', '0.1', { from: '96000', now: '100000' })], atMs: read })),
    fills: vi.fn(async () => ({ fromMs: null, lines: [bought] })),
    funding: fundingIn(fundingRows),
  };
  const w = start(from);
  const who = person('daily-opening-day');
  await pasted(w, who);
  await soon(async () =>
    expect((await view(w, who)).copy?.past).toMatchObject({ state: 'here', older: false, fundingFrom: new Date(openDay) }),
  );
  const check = async () =>
    (await w.venue.fundingPayments(who.account, new Date(0), true)).value.map((p) => [
      p.periodAt.toISOString(),
      f(p.amount),
      p.samples,
      'samples' in p,
    ]);
  const expected = [
    ['2026-11-10T00:00:00.000Z', '-1.4', 7, true],
    ['2026-11-11T00:00:00.000Z', '-4.8', 24, true],
    ['2026-12-22T10:00:00.000Z', '-0.2', undefined, false],
  ];
  expect(await check()).toEqual(expected);
  // Persists samples cleanly across store freeze/thaw on restart.
  w.restart();
  expect(await check()).toEqual(expected);
});

// Catches: what happened there between the reading and a late yes told as well, so an hour of funding counts twice and a trade that is open here has ended.
it('the past ends at the reading, also when the yes comes minutes later', async () => {
  const [read, hour] = [Date.parse('2026-12-22T10:58:00Z'), Date.parse('2026-12-22T11:00:00Z')];
  const paid = (atMs: number) => ({ coin: 'BTC', size: a('0.1'), rate: a('0.0000125'), amount: a('-0.12'), atMs });
  const closing: RealFill = {
    id: '1',
    orderId: '91',
    coin: 'BTC',
    side: 'sell',
    price: a('99000'),
    size: a('0.1'),
    before: a('0.1'),
    made: a('300'),
    taker: true,
    fee: a('4.4'),
    feeCoin: 'USDC',
    liquidates: false,
    atMs: read + 60_000,
  };
  const from = {
    ...reads(there({ dollars: '9600', open: [long('BTC', '0.1', { from: '96000', now: '100000' })], atMs: read })),
    fills: async () => ({ fromMs: null, lines: [closing] }),
    funding: fundingIn([paid(hour - 3_600_000 + 20), paid(hour + 20)]),
  };
  const w = start(from);
  const who = person('late');
  w.now = read;
  await send(w, who, market('buy', { amount: '0.01', price: '101000' }));
  const asked = await pasted(w, who);
  w.now = hour + 90_000;
  w.rates.push({ timeMs: hour + 12, rate: '0.0000125', premium: null });
  w.opens.push({ openMs: hour, open: '100000', high: '1', low: '1', close: '1', volume: '1' });
  w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
  await allowed(w, who, asked);
  await soon(async () => expect((await view(w, who)).copy?.past).toMatchObject({ state: 'here', trades: 0 }));
  await soon(async () => {
    w.venue.tick();
    await w.venue.settleFunding();
    const hours = (await w.venue.fundingPayments(who.account, new Date(0), true)).value.map(({ periodAt }) =>
      periodAt.toISOString().slice(11, 16),
    );
    expect(hours).toEqual(['10:00', '11:00']);
  });
});

// Catches: a past that is read an hour late beginning with what the account made in that hour as well, or with a guess where nobody knows it.
it.each([
  ['1040', '9860'],
  [null, '10000'],
])('a past that is read late begins with what had been made by the time of the copy: %s', async (known, first) => {
  const [hour, read] = [3_600_000, Date.parse('2026-12-22T10:10:00Z')];
  const later = {
    id: '1',
    orderId: '91',
    coin: 'BTC',
    side: 'buy',
    price: a('99000'),
    size: a('0.1'),
    before: a('0.1'),
    made: null,
  } as const;
  const from = {
    ...reads(there({ dollars: '9600', open: [long('BTC', '0.1', { from: '96000', now: '100000' })] })),
    // They traded there since, so the copy made something else than they did.
    fills: vi.fn(async () => ({
      fromMs: null,
      lines: [{ ...later, taker: true, fee: a('4.4'), feeCoin: 'USDC', liquidates: false, atMs: read + hour / 2 }],
    })),
    record: async (_: string, turn?: 'person' | 'past') => {
      if (turn !== 'past' && known === null) throw new Error('busy');
      return {
        now: { worth: a('10000'), futures: a(turn === 'past' ? '2000' : known!) },
        points: [
          { atMs: read - 2 * hour, worth: a('8900'), made: a('-1100') },
          { atMs: read + hour, worth: a('10000'), made: ZERO },
        ],
        futures: [
          { atMs: read - 2 * hour, made: a('-1100') },
          { atMs: read + hour, made: ZERO },
        ],
      };
    },
  };
  from.fills.mockRejectedValueOnce(new Error('no answer')).mockRejectedValueOnce(new Error('no answer'));
  const w = start(from);
  const who = person('read late');
  const { reading } = await pasted(w, who);
  // What it was worth before comes with the same answer, and everything else is told without it too.
  expect(reading?.found?.history?.map(({ worth }) => f(worth)) ?? null).toEqual(known && ['8900', '10000']);
  await soon(() => expect(w.warnings.join()).toContain('the past of a copy was not read'));
  w.now += hour;
  w.live('BTC', { bid: '109990', ask: '110010', mark: '110000' });
  w.venue.tick();
  await soon(async () => expect((await view(w, who)).copy?.past).toMatchObject({ state: 'here' }));
  const { accountValue } = (await w.venue.accountHistory(who.account, 'all')).value;
  if (!accountValue.known) throw new Error('the line is not known');
  // 960 of the 1,100 came after the copy.
  expect(f(accountValue.value[0]!.value)).toBe(first);
});

// Catches: a slice traded behind the reading that nobody hears of, because at the reading there was none and the list of them was taken for whole. The copy's
// line would then begin beside the truth by as much as that slice made.
it('a past asks for both lists of trades anew, however whole they were when the account was read', async () => {
  const lists = { fills: { fromMs: null, lines: [] }, slices: { fromMs: null, lines: [] } };
  const fills = vi.fn(async (_address: string, _turn?: string, _how?: FillsOptions): Promise<RealLines<RealFill>> => ({ fromMs: null, lines: [] }));
  const w = start({ ...reads(there({ dollars: '9600', newest: lists })), fills });
  const who = person('slices');
  await pasted(w, who);
  await soon(async () => expect((await view(w, who)).copy?.past).toMatchObject({ state: 'here' }));
  expect(fills).toHaveBeenCalled();
  for (const [, , how] of fills.mock.calls) expect(how?.newest).toBeUndefined();
});

// Catches: a withdrawal the exchange lists minutes after its dollars left putting them back on the line, or ending it there.
it('a withdrawal that is listed late left when the record shows it', () => {
  const [minute, at] = [60_000, new Date('2026-12-22T11:00:00Z')];
  const point = (before: number, worth: string) => ({ atMs: at.getTime() - before * minute, worth: a(worth), made: ZERO });
  const points = [point(180, '5000'), point(120, '4000'), point(60, '4000'), point(0, '4000')];
  const left = { id: 'w', what: 'withdrawal', coin: 'USDC', amount: a('-999'), fee: a('1'), feeCoin: 'USDC', worth: a('-1000') } as const;
  const past = pastOf(
    {
      record: { now: NOTHING, points, futures: points },
      fills: { fromMs: null, lines: [] },
      funding: { fromMs: null, lines: [] },
      moves: { fromMs: null, lines: [{ ...left, other: null, atMs: at.getTime() - 115 * minute }] },
      coins: COINS,
    },
    { at, begins: { value: a('4000'), pnl: ZERO }, madeThen: ZERO, cloidOf: (id) => id },
  );
  expect(past.points.map((one) => f(one.value))).toEqual(['5000', '4000', '4000', '4000']);
  expect(past.moves).toMatchObject([{ is: 'departure', row: { amount: a('999'), leftAt: new Date(points[1]!.atMs) } }]);
});

// Catches: a start that reads old pasts again throwing away one that can never be read again, because its address is forgotten.
it('a past from before the moves were told is read again, unless its address is forgotten', async () => {
  const fill: RealFill = {
    id: '1',
    orderId: '91',
    coin: 'BTC',
    side: 'buy',
    price: a('99000'),
    size: a('0.1'),
    before: ZERO,
    made: null,
    taker: true,
    fee: a('4.4'),
    feeCoin: 'USDC',
    atMs: Date.parse('2026-12-20T00:00:00Z'),
    liquidates: false,
  };
  const left = { what: 'withdrawal', coin: 'USDC', amount: a('-99'), fee: a('1'), feeCoin: 'USDC', worth: a('-100'), other: KEY } as const;
  const from = {
    ...reads(there({ dollars: '7000' })),
    fills: vi.fn<PublicReads['fills']>(async () => ({ fromMs: null, lines: [fill] })),
    moves: async () => ({ fromMs: null, lines: [{ ...left, id: '0xabc', atMs: fill.atMs }] }),
  };
  const w = start(from);
  const [keeps, forgets] = [person('keeps'), person('forgets')];
  const here = (who: Person) => soon(async () => expect((await view(w, who)).copy?.past).toMatchObject({ state: 'here', trades: 1 }));
  await pasted(w, keeps);
  await here(keeps);
  const { stands } = await pasted(w, forgets, OTHER);
  await here(forgets);
  const wentOut = async (who: Person) => (await w.venue.departures(who.account, true)).value;
  const [moved] = await wentOut(forgets);
  expect(moved).toMatchObject({ departureId: 'copied:0xabc', destination: KEY, amount: a('99') });
  await w.venue.forgetCopied(forgets.account, { stands });
  // What it moved stays. The transaction and the other end would say whose account it was.
  expect(await wentOut(forgets)).toEqual([{ ...moved, departureId: 'copied:0', destination: null }]);
  expect(await wentOut(keeps)).toEqual([moved]);
  from.fills.mockClear();

  w.restart(() => {
    const file = new DatabaseSync(w.path);
    file.exec("DELETE FROM venue WHERE k = 'pasts to the second'");
    file.close();
  });
  expect((await view(w, forgets)).copy).toMatchObject({ address: null, past: { state: 'here', trades: 1 } });
  expect((await view(w, keeps)).copy?.past).toMatchObject({ state: 'coming' });
  w.venue.tick();
  await here(keeps);
  expect(from.fills.mock.calls.map(([address]) => address)).toEqual([PUBLIC]);
  expect((await w.venue.fills(forgets.account, new Date(0), true)).value).toHaveLength(1);
});
