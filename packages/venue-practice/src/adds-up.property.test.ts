import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { ZERO, type Amount } from '@intafaced/ledger-client/money';
import { withdrawalAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import type { Person, World } from './practice.testkit.js';
import { practiceForRandomRuns } from './random-run.testkit.js';

const { a, BTC, exit, f, key, market, order, person, send, world } = await practiceForRandomRuns();

/** The same run for the same seed, so a failure can be played again. */
function dice(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!, up: (to: number) => Math.floor(next() * to) };
}

const COINS = [
  { coin: 'BTC', symbol: BTC, from: 100_000, step: 1, size: (n: number) => ((n + 1) / 100).toString() },
  { coin: 'HYPE', symbol: 'HYPE-PERP', from: 60, step: 0.001, size: (n: number) => ((n + 1) * 5).toString() },
  { coin: 'xyz:TSLA', symbol: 'xyz:TSLA-PERP', from: 400, step: 0.01, size: (n: number) => (n + 1).toString() },
];
const HOUR = 3_600_000;

const SCALE = 10n ** 18n;

interface Held {
  /** What the account is worth: its dollars and what its open positions made so far. */
  readonly dollars: Amount;
  readonly coins: Record<string, Amount>;
}

/**
 * What the account must be worth by its own records, added up without the engine: start + what its sales brought - what its purchases
 * cost - fees + funding + what was covered - what was taken + what came in - what went out, and what is still open at the mark price. It
 * uses no entry price, no cost and no result of the engine's: like Hyperliquid's those are cut, and the money must be exact all the same.
 * A coin trade counts by its own fill: price times size in dollars, and the fee where it was paid.
 */
async function byTheRecords(w: World, no: number, marks: ReadonlyMap<string, Amount>): Promise<Held> {
  const db = new DatabaseSync(await w.copy(), { readOnly: true });
  const all = (sql: string) => db.prepare(sql).all(no) as { body: string; kind: string; amount: string }[];
  const n = (value: { $n: string } | null): bigint => (value === null ? 0n : BigInt(value.$n));
  let total = ZERO;
  const coins: Record<string, Amount> = {};
  const open = new Map<string, Amount>();
  for (const r of all('SELECT body FROM fills WHERE account = ?')) {
    const fill = JSON.parse(r.body);
    if (!fill.symbol.endsWith('-USDC')) {
      const by = fill.side === 'buy' ? n(fill.amount) : -n(fill.amount);
      open.set(fill.symbol, (open.get(fill.symbol) ?? ZERO) + by);
      total -= (by * n(fill.price)) / SCALE + n(fill.venueFee) + n(fill.builderFee);
      continue;
    }
    const coin = fill.symbol.slice(0, -'-USDC'.length);
    const worth = (n(fill.price) * n(fill.amount)) / SCALE;
    const bought = fill.side === 'buy';
    expect(fill.feeAsset).toBe(bought ? coin : 'USDC');
    total += bought ? -worth : worth - n(fill.venueFee) - n(fill.builderFee);
    coins[coin] = (coins[coin] ?? ZERO) + (bought ? n(fill.amount) - n(fill.venueFee) : -n(fill.amount));
  }
  for (const [symbol, size] of open) if (size !== ZERO) total += (size * marks.get(symbol)!) / SCALE;
  for (const r of all('SELECT body FROM arrivals WHERE account = ?')) total += n(JSON.parse(r.body).amount);
  for (const r of all('SELECT body FROM withdrawals WHERE account = ?')) {
    const gone = JSON.parse(r.body);
    if (gone.status !== 'failed') total -= n(gone.amount);
  }
  for (const r of all('SELECT body FROM fundings WHERE account = ?')) total += n(JSON.parse(r.body).amount);
  // Borrowed dollars lie in the account until they are paid back, and a coin that was sold for a debt is gone.
  for (const r of all('SELECT body FROM own_moves WHERE account = ?')) {
    const move = JSON.parse(r.body);
    expect(move.with).toBe('loan');
    const by = move.direction === 'in' ? n(move.amount) : -n(move.amount);
    if (move.asset === 'USDC') total += by;
    else coins[move.asset] = (coins[move.asset] ?? ZERO) + by;
  }
  for (const r of all("SELECT amount FROM entries WHERE account = ? AND kind IN ('start', 'covered', 'forfeit')"))
    total += BigInt(r.amount);
  db.close();
  return { dollars: total, coins };
}

/** The same, as the exchange answers it, with the mark prices it counts the open positions at. */
async function byTheVenue(w: World, who: Person): Promise<Held & { readonly marks: ReadonlyMap<string, Amount> }> {
  const [dollars, ...coins] = (await w.venue.balances(who.account)).value;
  const open = (await w.venue.positions(who.account)).value;
  return {
    dollars: open.reduce((sum, p) => sum + p.unrealisedPnl, dollars!.total),
    coins: Object.fromEntries(coins.map((c) => [c.asset, c.total])),
    marks: new Map(open.map((p) => [p.symbol, p.markPrice])),
  };
}
const said = ({ dollars, coins }: Held) => ({
  dollars: f(dollars),
  coins: Object.fromEntries(
    Object.entries(coins)
      .filter(([, amount]) => amount !== ZERO)
      .map(([coin, amount]) => [coin, f(amount)])
      .sort(),
  ),
});

async function play(seed: number, { lends = false } = {}) {
  const d = dice(seed);
  const w = world({ lends });
  if (lends) w.venue.onLoanRate('0.05');
  const people = [person(`a${seed}`), person(`b${seed}`)];
  const at = new Map(COINS.map((c) => [c.coin, c.from]));
  const price = (c: (typeof COINS)[number], away: number) => Number((at.get(c.coin)! * (1 + away)).toPrecision(5)).toString();
  const show = (c: (typeof COINS)[number]) => {
    const size = c.size(d.up(40));
    w.book(c.coin, { bid: price(c, -0.0002), ask: price(c, 0.0002), size });
    w.behind(c.coin, (away) => price(c, away), size);
    w.prices(c.coin, price(c, 0));
  };
  COINS.forEach(show);
  let acted = 0;
  const act = async (who: Person) => {
    const c = d.pick(COINS);
    const side = d.pick(['buy', 'sell'] as const);
    const size = c.size(d.up(30));
    const more = { symbol: c.symbol, builderFee: d.next() < 0.5 ? { builder: `0x${'ab'.repeat(20)}`, feeBps: a('2') } : null };
    const worst = price(c, side === 'buy' ? 0.05 : -0.05);
    const near = price(c, (side === 'buy' ? -1 : 1) * d.next() * 0.01);
    const actionKey = key('group');
    const other = side === 'buy' ? 'sell' : 'buy';
    const down = side === 'buy' ? -1 : 1;
    const intents: (() => VenueIntent)[] = [
      () => market(side, { amount: size, price: worst, ...more }),
      () => market(side, { amount: size, price: worst, ...more, reduceOnly: true }),
      () => order(side, { amount: size, price: near, ...more }),
      () => order(side, { amount: size, price: near, ...more, reduceOnly: true }),
      () =>
        market(side, {
          amount: size,
          price: worst,
          ...more,
          trigger: { price: a(price(c, -down * d.next() * 0.02)), source: 'mark', role: 'stop_loss' },
        }),
      () => ({
        kind: 'place_orders',
        actionKey,
        orders: [
          market(side, { amount: size, price: worst, ...more, clientOrderKey: `${actionKey}:entry` }),
          exit('stop_loss', other, {
            amount: size,
            at: price(c, down * 0.01),
            symbol: c.symbol,
            clientOrderKey: `${actionKey}:stop`,
            parentClientOrderKey: `${actionKey}:entry`,
          }),
          exit('take_profit', other, {
            amount: size,
            at: price(c, -down * 0.01),
            symbol: c.symbol,
            clientOrderKey: `${actionKey}:target`,
            parentClientOrderKey: `${actionKey}:entry`,
          }),
        ],
      }),
      () => ({
        kind: 'update_leverage',
        symbol: c.symbol,
        leverageBps: (1 + d.up(10)) * 10_000,
        marginMode: c.coin === 'xyz:TSLA' ? 'isolated' : d.pick(['cross', 'isolated'] as const),
      }),
      ...['BTC', 'HYPE'].flatMap((coin) => {
        const own = COINS.find((one) => one.coin === coin)!;
        const [amount, one] = [own.size(d.up(12)), { symbol: `${coin}-USDC`, builderFee: side === 'sell' ? more.builderFee : null }];
        return [
          () => market(side, { amount, price: price(own, side === 'buy' ? 0.05 : -0.05), ...one }),
          () => order(side, { amount, price: price(own, (side === 'buy' ? -1 : 1) * d.next() * 0.01), ...one }),
        ];
      }),
      () => ({
        kind: 'withdraw',
        asset: withdrawalAssetOf({}, 'USDC'),
        amount: a(String(2 + d.up(900))),
        destination: `0x${'c0'.repeat(20)}`,
        withdrawalKey: key('withdraw'),
      }),
      () =>
        ({
          kind: 'update_isolated_margin',
          symbol: c.symbol,
          direction: d.pick(['add', 'remove'] as const),
          amount: a(String(1 + d.up(300))),
        }) as VenueIntent,
    ];
    const behind = d.pick(['BTC', 'HYPE']);
    const room = lends ? ((await w.venue.loan(who.account)).value.coins.find((one) => one.asset === behind)?.room ?? ZERO) : ZERO;
    // Up to a tenth more than there is room for.
    const wanted = ((room * BigInt(1 + d.up(110))) / 100n / 10n ** 12n) * 10n ** 12n;
    // As much of it as that takes, now and then a little more or less.
    const at = lends ? (await w.venue.loan(who.account)).value.coins.find((one) => one.asset === behind)?.price : null;
    const [unit, times] = [10n ** 10n, BigInt(d.pick([400, 500, 500, 510]))];
    const taken = at ? (((wanted === ZERO ? a('20') : wanted) * times * SCALE) / 100n / at / unit + 1n) * unit : ZERO;
    const loans: (() => VenueIntent)[] = [
      () => ({
        kind: 'borrow',
        asset: 'USDC',
        amount: wanted === ZERO ? a('20') : wanted,
        behind: { asset: behind, amount: taken },
        moveKey: key('loan'),
      }),
      () => ({
        kind: 'repay',
        asset: 'USDC',
        amount: a(String(1 + d.up(d.next() < 0.3 ? 90_000 : 900) / 7).slice(0, 8)),
        moveKey: key('repay'),
      }),
    ];
    try {
      const intent = lends && d.next() < 0.4 ? d.pick(loans)() : d.pick(intents)();
      const outcome = await send(w, who, intent);
      if (outcome.definite && outcome.accepted) acted += 1;
      // The answer got lost: the same wish is signed again, and it is done once.
      if ('moveKey' in intent && d.next() < 0.3)
        expect(await send(w, who, intent)).toMatchObject({ definite: true, accepted: outcome.definite && outcome.accepted });
    } catch (error) {
      if (!(error instanceof Error && error.name === 'VenueRefusalError')) throw error;
    }
  };
  for (const who of people) await send(w, who, { kind: 'approve_builder_fee', builder: `0x${'ab'.repeat(20)}`, maxFeeBps: a('5') });
  for (const who of lends ? people : [])
    for (const c of COINS.slice(0, 2))
      await send(w, who, market('buy', { symbol: `${c.coin}-USDC`, amount: c.size(0), price: price(c, 0.05) }));

  let paidIn = 0;
  for (let step = 0; step < 160; step++) {
    // Two things in one millisecond would share one point of the curve.
    w.now += 1;
    const roll = d.next();
    if (d.next() < 0.12) {
      // Seen twice, as a watcher that restarts sees it, and credited once.
      const [who, amount, ref] = [d.pick(people), a(String(5 + d.up(2000))), `84532:tx-${seed}-${++paidIn}:0`];
      expect(w.venue.credit(who.account, { asset: 'USDC', amount, ref })).toBe(true);
      expect(w.venue.credit(who.account, { asset: 'USDC', amount, ref })).toBe(false);
    }
    for (const out of d.next() < 0.3 ? w.venue.pendingWithdrawals() : []) {
      const how = d.pick(['done', 'failed'] as const);
      expect(w.venue.settleWithdrawal(out.account, out.nonce, { outcome: how })).toBe(true);
      expect(w.venue.settleWithdrawal(out.account, out.nonce, { outcome: 'failed' }), 'what is settled never comes back').toBe(false);
    }
    const c = d.pick(COINS);
    if (roll < 0.45) await act(d.pick(people));
    else if (roll < 0.75) {
      at.set(c.coin, at.get(c.coin)! * (1 + (d.next() - 0.5) * (d.next() < 0.08 ? 0.5 : 0.03)));
      if (lends && d.next() < 0.3) at.set(c.coin, d.pick([c.from, c.from * 0.24, c.from * 0.1]));
      show(c);
    } else if (roll < 0.85)
      w.trade(c.coin, { px: price(c, (d.next() - 0.5) * 0.01), sz: c.size(d.up(60)), takerSide: d.pick(['buy', 'sell'] as const) });
    else if (roll < 0.9) {
      const hour = Math.floor(w.now / HOUR) * HOUR + HOUR;
      w.now = hour + 5_000;
      if (lends && d.next() < 0.7) w.venue.onLoanRate(d.pick(['0.05', '0.31', '1']));
      COINS.forEach(show);
      w.venue.tick();
      for (const [n, rate] of ['0.0001', '-0.0003'].entries()) if (d.up(2) === n) w.rates.push({ timeMs: hour, rate, premium: null });
      await w.venue.settleFunding();
    } else if (roll < 0.95) {
      w.venue.onAway([c.coin], 'the line dropped');
      await act(d.pick(people));
      show(c);
    } else {
      w.restart();
      COINS.forEach(show);
    }
  }
  expect(w.warnings).toEqual([]);
  let [fills, liquidated, coinTrades, coinWaited, wentOut, lent, sold] = [0, 0, 0, 0, 0, 0, 0];
  for (const who of people) {
    const waits = (await w.venue.openOrders(who.account)).value.filter((o) => o.symbol.endsWith('-USDC') && o.side === 'sell');
    const loan = lends ? (await w.venue.loan(who.account)).value : null;
    for (const { asset, free, locked, total, owed } of (await w.venue.balances(who.account)).value) {
      expect(f(free + locked), `seed ${seed}: ${asset} free and held`).toBe(f(total));
      if (asset === 'USDC') {
        expect(owed, `seed ${seed}: the debt beside the dollars`).toBe(loan?.owed);
        continue;
      }
      const promised =
        waits.filter((o) => o.symbol === `${asset}-USDC`).reduce((sum, o) => sum + o.remaining, ZERO) +
        (loan?.coins.find((one) => one.asset === asset)?.pledged ?? ZERO);
      expect([free >= ZERO, f(locked)], `seed ${seed}: no ${asset} is promised twice`).toEqual([true, f(promised)]);
    }
  }
  for (const who of lends ? people : []) {
    const { owed, charged } = (await w.venue.loan(who.account)).value;
    const moves = (await w.venue.ownMoves(who.account)).value;
    lent += moves.filter((m) => m.direction === 'in').length;
    sold += moves.filter((m) => m.asset !== 'USDC').length;
    // Each line says what it did to the debt, so together they are the debt, and those of the interest are what it cost.
    const debt = (of: typeof moves) => f(of.reduce((sum, m) => sum + (m.debt ?? ZERO), ZERO));
    expect([debt(moves), debt(moves.filter((m) => m.with === 'interest'))], `seed ${seed}: what is owed against the list`).toEqual([
      f(owed),
      f(charged),
    ]);
  }
  const totals = async () => Promise.all(people.map((who) => byTheVenue(w, who)));
  const held = await totals();
  const before = held.map(said);
  const records: ReturnType<typeof said>[] = [];
  for (const [i, { marks }] of held.entries()) records.push(said(await byTheRecords(w, i + 1, marks)));
  expect(records, `seed ${seed}: what each is worth against the records`).toEqual(before);
  w.restart();
  // Only the prices: the first book also goes on with a stop that had gone off and was filled in part.
  for (const c of COINS) w.prices(c.coin, price(c, 0));
  expect((await totals()).map(said), `seed ${seed}: what each is worth after a restart`).toEqual(before);
  COINS.forEach(show);
  for (const who of people) {
    const own = (await w.venue.fills(who.account, new Date(0))).value;
    fills += own.length;
    const coins = own.filter((one) => one.symbol.endsWith('-USDC'));
    coinTrades += coins.length;
    coinWaited += coins.filter((one) => one.role === 'maker').length;
    wentOut += (await w.venue.departures(who.account)).value.length;
    // What futures made is what is there now, less all that came in from outside and plus all that went out.
    const { value } = await w.venue.accountHistory(who.account, 'all');
    const [made, equity] = [value.pnl, value.accountValue].map((line) => (line.known ? line.value.at(-1)!.value : ZERO)) as [
      Amount,
      Amount,
    ];
    const moved = own.reduce((sum, one) => {
      if (!one.symbol.endsWith('-USDC')) return sum;
      const worth = (one.price * one.amount) / SCALE;
      return one.side === 'buy' ? sum - worth : sum + worth - one.venueFee - one.builderFee;
    }, ZERO);
    const inward = (await w.venue.arrivals(who.account)).value.reduce((sum, one) => sum + one.amount, ZERO);
    const outward = (await w.venue.departures(who.account)).value.reduce((sum, one) => sum + one.amount + (one.accountFee ?? ZERO), ZERO);
    // The record leaves out what is owed. Interest and a forced sale change the debt and no dollars, so they stand in it like a cost and like a sale.
    const borrowed = (await w.venue.ownMoves(who.account)).value.reduce(
      (sum, one) =>
        sum - (one.debt ?? ZERO) + (one.asset !== 'USDC' || one.with !== 'loan' ? ZERO : one.direction === 'in' ? one.amount : -one.amount),
      ZERO,
    );
    expect(f(made), `seed ${seed}: what futures made`).toBe(f(equity - a('10000') - inward + outward - moved - borrowed));
    liquidated += (await w.venue.liquidations(who.account, new Date(0))).value.length;
  }
  return { acted, fills, liquidated, coinTrades, coinWaited, wentOut, lent, sold };
}

// Catches: a rounding, a failed step, a restart, a liquidation or a funding hour that makes or loses practice money. The store checks each
// commit against its own entries; this adds the fills, fees and funding up on their own and must reach the same balance.
describe('money adds up after any mix of orders, coins, deposits, withdrawals, prices, liquidations, funding and restarts', () => {
  const total = { fills: 0, liquidated: 0, coinTrades: 0, coinWaited: 0, wentOut: 0 };
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))(
    'seed %i',
    async (seed) => {
      const run = await play(seed);
      total.fills += run.fills;
      total.liquidated += run.liquidated;
      total.coinTrades += run.coinTrades;
      total.coinWaited += run.coinWaited;
      total.wentOut += run.wentOut;
    },
    60_000,
  );

  it('and the mix held enough of each to prove it', () => {
    expect(total.fills).toBeGreaterThan(200);
    expect(total.liquidated).toBeGreaterThan(2);
    expect(total.coinTrades).toBeGreaterThan(40);
    expect(total.coinWaited).toBeGreaterThan(20);
    expect(total.wentOut).toBeGreaterThan(20);
  });
});

// Catches: a dollar borrowed, paid back or charged that no record explains, a debt that a crash, a restart or a repeated wish changes twice, and a coin
// that stands behind a loan and is sold all the same.
describe('money adds up with loans on coins among all the rest', () => {
  const total = { lent: 0, sold: 0 };
  it.each(Array.from({ length: 12 }, (_, i) => i + 101))(
    'seed %i',
    async (seed) => {
      const { lent, sold } = await play(seed, { lends: true });
      total.lent += lent;
      total.sold += sold;
    },
    60_000,
  );
  it('and the runs did lend, and did sell what stood behind a loan', () => {
    expect(total.lent).toBeGreaterThan(30);
    expect(total.sold).toBeGreaterThan(10);
  });
});
