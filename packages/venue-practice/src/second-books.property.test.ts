import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { venueClientOrderId, withdrawalAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import type { Person } from './practice.testkit.js';
import { practiceForRandomRuns } from './random-run.testkit.js';
import { FINE, ONE, RATE, SecondBooks, type Answer, type HandOrder, type Rules, type Shown, type Side } from './second-books.testkit.js';

const { a, f, market, order, person, send, sendTimes, world } = await practiceForRandomRuns();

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
  {
    coin: 'BTC',
    symbol: 'BTC-PERP',
    from: 100_000,
    lot: 10n,
    tick: 100_000n,
    keeps: [
      { above: 0n, part: 125n },
      { above: 150_000_000n, part: 250n },
    ],
  },
  { coin: 'HYPE', symbol: 'HYPE-PERP', from: 60, lot: 10_000n, tick: 100n, keeps: [{ above: 0n, part: 500n }] },
  { coin: 'xyz:TSLA', symbol: 'xyz:TSLA-PERP', from: 400, lot: 1_000n, tick: 1_000n, keeps: [{ above: 0n, part: 500n }] },
] as const;
type Coin = (typeof COINS)[number];
const RULES = new Map<string, Rules>(COINS.map(({ symbol, tick, lot, keeps }) => [symbol, { tick, lot, keeps }]));
const HOUR = 3_600_000;
const clientId = (key: string): string => venueClientOrderId('practice', key);
/** What an ordinary hour costs, and one dear hour in some days: half a percent. */
const RATES = ['0.0000125', '0.0000125', '-0.0000207', '0.0001', '-0.00005', '0.0003', '-0.00021'];
const DEAR = '0.005';
const OUT = `0x${'c0'.repeat(20)}`;
const BUILDER = `0x${'ab'.repeat(20)}`;

/** Written and read without the exchange's own money functions. */
const millionths = (text: string): bigint => {
  const [whole = '0', part = ''] = text.replace('-', '').split('.');
  if (part.length > 6) throw new Error(`${text} is finer than a millionth`);
  return (text.startsWith('-') ? -1n : 1n) * (BigInt(whole) * ONE + BigInt(part.padEnd(6, '0')));
};
const say = (n: bigint): string => {
  const abs = n < 0n ? -n : n;
  const part = String(abs % ONE)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return `${n < 0n ? '-' : ''}${abs / ONE}${part ? `.${part}` : ''}`;
};
/** The same for a margin, which is kept finer. */
const sayFine = (n: bigint): string => {
  const abs = n < 0n ? -n : n;
  const part = String(abs % (ONE * FINE))
    .padStart(18, '0')
    .replace(/0+$/, '');
  return `${n < 0n ? '-' : ''}${abs / (ONE * FINE)}${part ? `.${part}` : ''}`;
};
const rateOf = (text: string): bigint => {
  const [, part = ''] = text.split('.');
  return (text.startsWith('-') ? -1n : 1n) * (BigInt(text.replace('-', '').split('.')[0]!) * RATE + BigInt(part.padEnd(10, '0')));
};

interface Trader {
  readonly who: Person;
  readonly books: SecondBooks;
  readonly coins: readonly Coin[];
  readonly builder: boolean;
  /** Most trade with room to spare. Some go up to all they have or ask for more, and some have taken nearly everything out first. */
  readonly kind: 'careful' | 'bold' | 'small';
  readonly name: string;
  /** Everything this case consists of, without whose it is. */
  readonly story: string[];
  moves: number;
}

const DAY_STEPS = 34;
const PEOPLE = 40;

/** One day of the market, and forty people who each trade through it in their own way. */
async function day(seed: number, total: Record<string, number>, stories: Set<string>): Promise<void> {
  const d = dice(seed * 7_907);
  const start = d.pick(['1000', '10000', '10000', '250000', '3000000']);
  const published: { coin: string; timeMs: number; rate: string }[] = [];
  const w = world({
    start,
    history: {
      fundingHistory: async ({ coin, startMs }) =>
        published.filter((r) => r.coin === coin && r.timeMs >= startMs).map((r) => ({ ...r, premium: null })),
      candles: async ({ coin, startMs }) =>
        opened
          .filter((one) => one.coin === coin && one.openMs >= startMs)
          .map((one) => ({ ...one, high: one.open, low: one.open, close: one.open, volume: '1' })),
      // What a very large order asks for: nothing rests behind the steps everybody sees.
      wideBook: async ({ coin }) => ({ coin, timeMs: w.now, bids: [], asks: [] }),
    },
  });
  const at = new Map<string, number>(COINS.map((c) => [c.coin, c.from * (0.97 + d.next() * 0.06)]));
  const rates = new Map<string, string>(COINS.map((c) => [c.coin, d.pick(RATES)]));
  const waiting: { c: Coin; hour: number; rate: string; open: string }[] = [];
  const opened: { coin: string; openMs: number; open: string }[] = [];
  let dear = d.next() < 0.3;
  const price = (c: Coin, away: number): string => Number((at.get(c.coin)! * (1 + away)).toPrecision(5)).toString();
  const lots = (c: Coin, dollars: number): bigint => (BigInt(Math.floor((dollars / at.get(c.coin)!) * 1e6)) / c.lot) * c.lot;

  const people = Array.from({ length: PEOPLE }, (_, n): Trader => {
    const cross = d.next() < 0.6;
    const coins = cross ? [COINS[0], COINS[1]] : [...COINS];
    const only = d.up(coins.length);
    const kind = d.pick(['careful', 'careful', 'careful', 'careful', 'bold', 'small'] as const);
    const own = d.next() < 0.6 ? [coins[only]!] : coins;
    // The bold take what the exchange lends at most: forty times on one market, ten on the others.
    const most = own.every((c) => c.coin === 'BTC') ? 40 : 10;
    const x = kind === 'bold' ? most - d.up(most / 4) : cross ? 3 + d.up(8) : 2 + d.up(3);
    return {
      who: person(`books ${seed} ${n}`),
      books: new SecondBooks({ start: millionths(start), x: BigInt(x), cross, rules: RULES }),
      coins: own,
      builder: d.next() < 0.3,
      kind,
      name: `day ${seed}, person ${n}`,
      story: [`${kind} ${cross ? 'cross' : 'isolated'} ${x}x from ${start}`],
      moves: 0,
    };
  });

  const show = (c: Coin, how: 'first' | 'live' | 'back' = 'live'): void => {
    const [near, deep] = [lots(c, Number(start) * (0.02 + d.next() * 0.5)), lots(c, Number(start) * 200)];
    const level = (px: string, size: bigint) => ({ px, sz: say(size) });
    const [bids, asks] = [
      [level(price(c, -0.0002), near), level(price(c, -0.0008), deep)],
      [level(price(c, 0.0002), near), level(price(c, 0.0008), deep)],
    ];
    w.now += 1;
    w.venue.onBook({ coin: c.coin, timeMs: w.now, bids, asks });
    const mark = price(c, 0);
    const [oracle, funding] = [price(c, 0.0001), rates.get(c.coin)!];
    w.venue.onPrices({ coin: c.coin, mark, oracle, funding, dayOpen: null, openInterest: null, dayBaseVolume: null, dayVolume: null });
    const live = { oracle: millionths(oracle), expected: rateOf(funding), mark: millionths(mark) };
    const side = (all: typeof bids) => all.map((l) => ({ px: millionths(l.px), size: millionths(l.sz) }));
    const shown: Shown = { bids: side(bids), asks: side(asks) };
    for (const { books, story } of people) {
      // After a start the first book is judged only once its market has a price too.
      if (how === 'back') books.sees(c.symbol, live);
      books.book(c.symbol, shown);
      books.mark(c.symbol, live, w.now);
      if (how !== 'first' && (books.size(c.symbol) !== 0n || books.orders.size > 0)) story.push(`${c.coin} ${mark} ${bids[0]!.sz}`);
    }
  };

  /** The exchange against the second books, for one person. */
  const agree = async ({ who, books, name }: Trader, when: string): Promise<void> => {
    const where = `${name}, ${when}`;
    const { equity, withdrawable, free } = (await w.venue.accountSummary(who.account)).value;
    const held = (await w.venue.positions(who.account)).value.map((p) => [
      p.symbol,
      p.side,
      f(p.size),
      f(p.entryPrice),
      f(p.unrealisedPnl),
      f(p.margin),
    ]);
    const open = (await w.venue.openOrders(who.account)).value.map((o) => [
      o.side,
      f(o.price),
      f(o.remaining),
      o.trigger ? f(o.trigger.price) : null,
    ]);
    expect({ worth: f(equity), free: f(free), leaves: f(withdrawable ?? (-1n as typeof free)), held: held.sort(), open }, where).toEqual({
      worth: sayFine(books.worth()),
      free: books.free() > 0n ? sayFine(books.free()) : '0',
      leaves: say(books.leaves()),
      held: [...books.held]
        .map(([symbol, size]) => {
          const { entry, result, margin } = books.shows(symbol);
          return [symbol, size > 0n ? 'long' : 'short', say(size > 0n ? size : -size), say(entry), say(result), sayFine(margin)];
        })
        .sort(),
      open: [...books.orders.values()].map((o) => [o.side, say(o.px), say(o.left), o.waits ? say(o.waits.at) : null]),
    });
  };

  for (const { who, books, coins, builder } of people) {
    await w.venue.accountSummary(who.account);
    if (builder) await send(w, who, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') });
    for (const c of coins)
      await send(w, who, {
        kind: 'update_leverage',
        symbol: c.symbol,
        leverageBps: Number(books.x) * 10_000,
        marginMode: books.cross ? 'cross' : 'isolated',
      });
  }
  COINS.forEach((c) => show(c, 'first'));

  const add = (what: string, n = 1): void => {
    total[what] = (total[what] ?? 0) + n;
  };
  const trades = new Set<string>(['place_order', 'place_orders', 'replace_order']);
  const act = async (t: Trader): Promise<void> => {
    const { who, books, builder } = t;
    const c = d.pick(t.coins);
    const { symbol } = c;
    const key = `case:${seed}:${people.indexOf(t)}:${++t.moves}`;
    const held = books.size(symbol);
    const size = held < 0n ? -held : held;
    const worth = Math.max(0, Number(books.worth() / FINE) / 1e6);
    const share = worth / Number(start);
    const mine = [...books.orders.values()].filter((o) => o.symbol === symbol);
    const used = [...books.held].reduce(
      (sum, [s, n]) => sum + Math.abs(Number(n) / 1e6) * at.get(COINS.find((one) => one.symbol === s)!.coin)!,
      0,
    );
    const promised = [...books.orders.values()].reduce(
      (sum, o) => sum + (o.closesOnly ? 0 : (Number(o.left) / 1e6) * (Number(o.px) / 1e6)),
      0,
    );
    // The bold ask for up to a fifth more than all they have can carry.
    const room = (t.kind === 'bold' ? 1.2 * Number(books.x) : Math.min(2, 0.45 * Number(books.x))) * worth - used - promised;
    const fee = builder ? { builderFee: { builder: BUILDER, feeBps: a('2') } } : {};
    const worst = (side: Side) => price(c, side === 'buy' ? 0.05 : -0.05);
    const other = (side: Side): Side => (side === 'buy' ? 'sell' : 'buy');
    const out: Side = held > 0n ? 'sell' : 'buy';
    const away = (side: Side, by: number) => price(c, side === 'buy' ? -by : by);

    const closesAt = (
      role: 'stop_loss' | 'take_profit',
      side: Side,
      at: string,
      more: { amount: string; clientOrderKey: string; parentClientOrderKey?: string },
    ) =>
      market(side, {
        symbol,
        price: away(side, -0.12),
        reduceOnly: true,
        trigger: { price: a(at), source: 'mark', role },
        ...more,
        ...fee,
      });

    const does = async (what: string, intent: VenueIntent, expected: Answer, times = 1): Promise<void> => {
      t.story.push(what);
      add('sent');
      if (trades.has(intent.kind) && expected === 'done') {
        if (share < 0.05) add('tradesBelowTwentieth');
        if (share >= 0.045 && share < 0.05) add('tradesJustBelow');
        if (share >= 0.05 && share < 0.055) add('tradesJustAbove');
      }
      if (expected === 'insufficient_balance' && trades.has(intent.kind)) add('refusedForMargin');
      let answer: string;
      try {
        const outcome = await sendTimes(w, who, { intent, times });
        answer = !outcome.definite ? outcome.reason : outcome.accepted ? 'done' : outcome.refusal.code;
      } catch (error) {
        if (!(error instanceof Error && error.name === 'VenueRefusalError')) throw error;
        answer = (error as Error & { refusal: { code: string } }).refusal.code;
      }
      expect(answer, `${t.name}: ${what}`).toBe(times > 1 ? 'already_submitted' : expected);
    };
    /** Now and then an answer gets lost: the same signed order arrives twice, or is signed again under the same key. */
    const sends = async (what: string, intent: VenueIntent, expected: Answer): Promise<void> => {
      const lost = d.next();
      await does(what, intent, expected, expected === 'done' && lost < 0.08 ? 2 : 1);
      if (expected === 'done' && lost > 0.92) await does(`${what} again`, intent, 'already_submitted');
    };
    const places = async (side: Side, amount: bigint, how: 'now' | 'rest' | 'rest only', px: string, closesOnly = false): Promise<void> => {
      const ok = books.place({ key, symbol, side, px: millionths(px), size: amount, how, closesOnly, builder });
      const more = { symbol, amount: say(amount), price: px, reduceOnly: closesOnly, clientOrderKey: key, ...fee };
      const intent = how === 'now' ? market(side, more) : order(side, { ...more, timeInForce: how === 'rest' ? 'GTC' : 'ALO' });
      await sends(`${side} ${say(amount)} ${c.coin} ${how} ${px}${closesOnly ? ' to close' : ''}`, intent, ok);
    };

    const enters = async (side: Side): Promise<void> => {
      const amount = lots(c, room * (0.05 + d.next() * 0.9));
      if (amount === 0n || Number(amount) * at.get(c.coin)! < 15e6) return;
      const how = d.next();
      if (how < 0.35) return places(side, amount, 'now', worst(side));
      if (how < 0.55) return places(side, amount, d.next() < 0.5 ? 'rest' : 'rest only', away(side, 0.001 + d.next() * 0.02));
      if (how < 0.62) return places(side, amount, d.next() < 0.7 ? 'rest' : 'rest only', away(side, -0.0004));
      // An entry with its stop, its target or both.
      const now = d.next() < 0.7;
      const px = now ? worst(side) : away(side, 0.001 + d.next() * 0.015);
      const exits = d.pick([['stop_loss'], ['take_profit'], ['stop_loss', 'take_profit'], ['stop_loss', 'take_profit']] as const);
      const [entry, back] = [`${key}:entry`, other(side)];
      const ok = books.place({
        key: entry,
        symbol,
        side,
        px: millionths(px),
        size: amount,
        how: now ? 'now' : 'rest',
        closesOnly: false,
        builder,
      });
      const legs = exits.map((role) => {
        const by = (role === 'stop_loss' ? 1 : -1) * (0.003 + d.next() * 0.03) + (now ? 0 : 0.016);
        const trigger = away(side, role === 'stop_loss' ? Math.abs(by) : now ? by : by + 0.01);
        const leg = closesAt(role, back, trigger, { amount: say(amount), clientOrderKey: `${key}:${role}`, parentClientOrderKey: entry });
        const own = { key: `${key}:${role}`, symbol, side: back, px: millionths(f(leg.price)), builder, size: amount, entry };
        // An entry that is turned down takes its stop and its target with it.
        if (ok === 'done') books.protect({ ...own, role, at: millionths(trigger) });
        return leg;
      });
      const first = { symbol, amount: say(amount), price: px, clientOrderKey: entry, ...fee };
      await sends(
        `${side} ${say(amount)} ${c.coin} ${now ? 'now' : 'at'} ${px} with ${legs.map((l) => `${l.trigger!.role} ${f(l.trigger!.price)}`).join(' and ')}`,
        { kind: 'place_orders', actionKey: key, orders: [now ? market(side, first) : order(side, first), ...legs] },
        ok,
      );
    };
    const protects = async (): Promise<void> => {
      const role = d.pick(['stop_loss', 'stop_loss', 'take_profit'] as const);
      const amount = d.next() < 0.6 ? size : (size / 2n / c.lot) * c.lot;
      if (amount === 0n) return;
      const trigger = away(other(out), (role === 'stop_loss' ? 1 : -1) * (0.002 + d.next() * 0.025));
      const leg = closesAt(role, out, trigger, { amount: say(amount), clientOrderKey: key });
      books.protect({
        key,
        symbol,
        side: out,
        px: millionths(f(leg.price)),
        builder,
        role,
        at: millionths(trigger),
        size: amount,
        entry: null,
      });
      await sends(`${role} ${say(amount)} ${c.coin} at ${trigger}`, leg, 'done');
    };
    const id = (o: HandOrder) => ({ symbol, venueClientOrderId: clientId(String(o.key)) });
    const changes = async (): Promise<void> => {
      const o = d.pick(mine);
      const own = String(o.key);
      if (d.next() < 0.45) {
        books.cancel(own);
        return does(`cancel ${o.side} ${say(o.px)}`, { kind: 'cancel_order', symbol, clientOrderKey: own }, 'done');
      }
      if (o.waits) {
        const { role } = o.waits;
        const entry = o.entry?.open ? books.orders.get(o.entry.key) : undefined;
        const from = entry ? Number(entry.px) / 1e6 / at.get(c.coin)! - 1 : 0;
        const by = 0.002 + d.next() * 0.02;
        const to = price(c, from + ((role === 'take_profit') === (o.side === 'sell') ? by : -by));
        o.waits.at = millionths(to);
        return does(`${role} to ${to}`, { kind: 'move_trigger', ...id(o), triggerPrice: a(to), price: a(say(o.px)) }, 'done');
      }
      if (o.closesOnly || size > 0n || Number(o.left) * at.get(c.coin)! < 12e6) return;
      const px = away(o.side, 0.0005 + d.next() * 0.01);
      const amount = o.left;
      const next = { key, symbol, side: o.side, px: millionths(px), size: amount, how: 'rest', closesOnly: false, builder } as const;
      const answer = books.whole(() => {
        books.cancel(own);
        return books.place(next);
      });
      const sent = order(o.side, { symbol, amount: say(amount), price: px, clientOrderKey: key, ...fee });
      return does(`move ${o.side} to ${px}`, { kind: 'replace_order', ...id(o), order: sent }, answer);
    };
    const takesOut = async (): Promise<void> => {
      const may = books.leaves();
      if (!books.flat || books.orders.size > 0) {
        const amount = BigInt(Math.floor(worth * 0.01)) * ONE + 7n;
        if (amount < 2n * ONE) return;
        if (amount <= may) books.move(-amount);
        return does(`take out ${say(amount)}`, takes(amount, key), amount <= may ? 'done' : 'insufficient_balance');
      }
      if (may < 2n * ONE) return;
      // Not a millionth more than what is free, and then all of it: an hour that is owed stays behind.
      await does('take out a millionth too much', takes(may + 1n, `${key}:more`), 'insufficient_balance');
      add('emptied');
      if (books.owed.length > 0) add('emptiedOwing');
      books.move(-may);
      return does(`take out all, ${say(may)}`, takes(may, key), 'done');
    };
    const takes = (amount: bigint, withdrawalKey: string): VenueIntent => ({
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount: a(say(amount)),
      destination: OUT,
      withdrawalKey,
    });

    const margins = async (): Promise<void> => {
      const changesBy = (direction: 'add' | 'remove', amount: bigint, changeKey: string): VenueIntent => ({
        kind: 'update_isolated_margin',
        symbol,
        direction,
        amount: a(say(amount)),
        changeKey,
      });
      const may = books.removable(symbol);
      if (may === 0n || d.next() < 0.5) {
        const amount = BigInt(Math.floor(worth * 0.01)) * ONE + 3n;
        const has = amount * FINE <= books.free();
        if (has) books.give(symbol, amount);
        return does(
          `${say(amount)} more margin for ${c.coin}`,
          changesBy('add', amount, key),
          has || amount === 0n ? 'done' : 'insufficient_balance',
        );
      }
      await does('a millionth too much out of a margin', changesBy('remove', may + 1n, `${key}:more`), 'venue_rejected');
      books.give(symbol, -may);
      add('freed');
      return does(`${say(may)} out of the margin for ${c.coin}`, changesBy('remove', may, key), 'done');
    };

    if (t.kind === 'small' && t.moves === 1) {
      // Nearly everything leaves first, down to a hundredth or a tenth of it, and often to a twentieth or just beside it.
      const stays = d.next() < 0.4 ? 0.046 + d.next() * 0.009 : 0.01 + d.next() * 0.1;
      const amount = books.leaves() - BigInt(Math.floor(Number(start) * stays * 1e6));
      books.move(-amount);
      await does(`take out ${say(amount)} first`, takes(amount, key), 'done');
      return agree(t, 'little money left');
    }
    const roll = d.next();
    if (roll < 0.03) {
      const amount = BigInt(5 + d.up(Number(start) / 4)) * ONE + BigInt(d.up(1_000_000));
      const paid = { asset: 'USDC', amount: a(say(amount)), ref: `84532:${key}:0` };
      t.story.push(`put in ${say(amount)}`);
      books.move(amount);
      expect([w.venue.credit(who.account, paid), w.venue.credit(who.account, paid)], `${t.name}: one deposit, seen twice`).toEqual([
        true,
        false,
      ]);
    } else if (roll < 0.06 || (books.flat && books.owed.length > 0 && roll < 0.5)) await takesOut();
    else if (roll < 0.08) await places(d.pick(['buy', 'sell']), lots(c, 6), 'now', worst('buy'), false);
    else if (roll < 0.1 && size === 0n) await places(d.pick(['buy', 'sell']), lots(c, 50), 'now', price(c, 0), true);
    else if (roll < 0.32 && mine.length > 0) await changes();
    else if (size === 0n) await enters(d.pick(['buy', 'sell']));
    else if (roll < 0.5) await enters(other(out));
    else if (roll < 0.66) await protects();
    else if (roll < 0.76) await places(out, (size / BigInt(2 + d.up(3)) / c.lot) * c.lot + c.lot, 'now', worst(out), true);
    else if (roll < 0.82) await places(out, size, d.next() < 0.5 ? 'rest' : 'rest only', away(out, 0.001 + d.next() * 0.01), true);
    else if (roll < 0.86 && room > worth * 0.2 && worth > 0) await places(out, size + lots(c, room * 0.5), 'now', worst(out));
    else if (roll < 0.92 && !books.cross) await margins();
    // Whoever closes with more than is held closes what is held.
    else await places(out, d.next() < 0.25 ? size + lots(c, worth * 0.3) : size, 'now', worst(out), true);
    await agree(t, t.story.at(-1)!);
  };

  const pays = async (all: boolean): Promise<void> => {
    const coins = all ? COINS.map((c) => c.coin) : [d.pick(waiting).c.coin];
    for (const one of waiting.filter(({ c }) => coins.includes(c.coin as never))) {
      waiting.splice(waiting.indexOf(one), 1);
      published.push({ coin: one.c.coin, timeMs: one.hour + 36, rate: one.rate });
      for (const { books, story } of people) {
        if (books.owed.some((o) => o.symbol === one.c.symbol && o.hour === one.hour)) story.push(`${one.c.coin} hour ${one.rate}`);
        books.published(one.c.symbol, one.hour, { rate: rateOf(one.rate), open: millionths(one.open) });
      }
    }
    for (const { books } of people) books.cover();
    await w.venue.settleFunding();
    await w.venue.settleFunding();
    for (const t of people) await agree(t, `after the hours of ${coins.join()} were paid`);
  };
  /** An hour of every market that is owed from now on. Mostly it costs what the exchange expected, sometimes a little beside it, or the other way round. */
  const owes = (hour: number, open: (c: Coin) => string): void => {
    for (const c of COINS) {
      const [expected, roll] = [rates.get(c.coin)!, d.next()];
      const rate = roll < 0.5 ? expected : roll < 0.85 ? (Number(expected) * (0.9 + d.next() * 0.2)).toFixed(10) : d.pick(RATES);
      waiting.push({ c, hour, rate, open: open(c) });
    }
  };
  const counts = async (): Promise<void> => {
    w.venue.tick();
    for (const { books } of people) books.counts();
    await w.venue.settleFunding();
    await w.venue.settleFunding();
  };
  const strikes = async (): Promise<void> => {
    const hour = Math.floor(w.now / HOUR) * HOUR + HOUR;
    w.now = hour - 60;
    if (dear && d.next() < 0.4) {
      rates.set(d.pick(COINS).coin, DEAR);
      dear = false;
    }
    COINS.forEach((c) => show(c));
    w.now = hour;
    const seen = new Map(
      COINS.map((c) => [
        c.symbol,
        { oracle: millionths(price(c, 0.0001)), expected: rateOf(rates.get(c.coin)!), mark: millionths(price(c, 0)) },
      ]),
    );
    for (const { books } of people) books.strikes(hour, seen);
    owes(hour, (c) => price(c, 0));
    for (const c of COINS) rates.set(c.coin, d.pick(RATES));
    await counts();
  };
  const moves = (c: Coin, by: number): void => {
    at.set(c.coin, Math.min(c.from * 1.06, Math.max(c.from * 0.94, at.get(c.coin)! * (1 + by))));
  };
  /** The exchange is away while one or more hours strike, and back at other prices. Each hour then costs what its own candle opened at. */
  const missesHours = async (): Promise<void> => {
    const first = Math.floor(w.now / HOUR) * HOUR + HOUR;
    const hours = Array.from({ length: 1 + d.up(3) }, (_, n) => first + n * HOUR);
    for (const hour of hours) {
      for (const { books } of people) books.strikes(hour, null);
      owes(hour, (c) => {
        moves(c, (d.next() - 0.5) * 0.02);
        const open = price(c, 0);
        opened.push({ coin: c.coin, openMs: hour, open });
        return open;
      });
    }
    w.now = hours.at(-1)! + (10 + d.up(40)) * 60_000;
    w.restart();
    for (const { books } of people) books.restarts();
    COINS.forEach((c) => show(c, 'back'));
    add('away', hours.length);
    await counts();
  };

  for (let step = 0; step < DAY_STEPS; step++) {
    w.now += 1 + d.up(5_000);
    const roll = d.next();
    const c = d.pick(COINS);
    if (roll < 0.62) {
      moves(c, (d.next() - 0.5) * (d.next() < 0.06 ? 0.16 : 0.03));
      // Now and then the price stops right on somebody's stop or target.
      const near = people.flatMap(({ books }) =>
        [...books.orders.values()].flatMap((o) => (o.symbol === c.symbol && o.waits ? [o.waits.at] : [])),
      );
      const on = near.length > 0 && d.next() < 0.2 ? Number(d.pick(near)) / 1e6 : 0;
      if (on > c.from * 0.94 && on < c.from * 1.06) at.set(c.coin, on);
      show(c);
    } else if (roll < 0.76) {
      const [px, size, taker] = [
        price(c, (d.next() - 0.5) * 0.02),
        lots(c, Number(start) * d.next() * 2),
        d.pick(['buy', 'sell'] as const),
      ];
      // What trades at an own order's very price first serves whoever stood there before: that line has tests of its own.
      if (
        size > 0n &&
        !people.some(({ books }) => [...books.orders.values()].some((o) => o.symbol === c.symbol && o.px === millionths(px)))
      ) {
        w.trade(c.coin, { px, sz: say(size), takerSide: taker });
        for (const { books, story } of people) {
          if (books.orders.size > 0) story.push(`${c.coin} trades ${say(size)} at ${px}`);
          books.trade(c.symbol, { px: millionths(px), size, taker });
        }
      }
    } else if (roll < 0.94) await strikes();
    else if (d.next() < 0.5) await missesHours();
    else {
      w.restart();
      for (const { books } of people) books.restarts();
      COINS.forEach((one) => show(one, 'back'));
    }
    for (const out of d.next() < 0.3 ? w.venue.pendingWithdrawals() : []) {
      const how = d.next() < 0.85 ? 'done' : 'failed';
      expect(w.venue.settleWithdrawal(out.account, out.nonce, { outcome: how })).toBe(true);
      const { books, story } = people.find((t) => t.who.account.owner.toLowerCase() === out.account.owner.toLowerCase())!;
      if (how === 'failed') {
        books.move(millionths(f(out.withdrawal.amount)));
        story.push('what left comes back');
      }
    }
    for (const t of people) if (d.next() < 0.22) await act(t);
    if (waiting.length > 0 && d.next() < 0.3) await pays(d.next() < 0.5);
  }

  // Everybody closes, and every hour is paid.
  for (const t of people) {
    for (const [symbol, held] of t.books.held) {
      const c = COINS.find((one) => one.symbol === symbol)!;
      const [side, amount] = [held > 0n ? 'sell' : 'buy', held > 0n ? held : -held] as const;
      const [key, px] = [`case:${seed}:${people.indexOf(t)}:end:${c.coin}`, price(c, side === 'buy' ? 0.05 : -0.05)];
      t.books.place({ key, symbol, side, px: millionths(px), size: amount, how: 'now', closesOnly: true, builder: false });
      expect(
        await send(w, t.who, market(side, { symbol, amount: say(amount), price: px, reduceOnly: true, clientOrderKey: key })),
      ).toMatchObject({ accepted: true });
    }
  }
  await pays(true);
  expect(w.warnings).toEqual([]);

  for (const { who, books, name, story } of people) {
    expect([books.flat, books.owed.length], `${name}: nothing is open`).toEqual([true, 0]);
    const fills = (await w.venue.fills(who.account, new Date(0))).value;
    const told = (o: { key: string | null }) => (o.key === null ? null : clientId(o.key));
    expect(
      fills.map((o) => [
        o.venueClientOrderId,
        o.symbol,
        o.side,
        f(o.price),
        f(o.amount),
        o.role,
        f(o.venueFee),
        f(o.builderFee),
        f(o.positionBefore!),
        o.realisedPnl === null ? null : f(o.realisedPnl),
        o.realisedPnl === null ? null : f(o.settledPnl ?? o.realisedPnl),
      ]),
      `${name}: every fill`,
    ).toEqual(
      books.fills.map((o) => [
        told(o),
        o.symbol,
        o.side,
        say(o.px),
        say(o.size),
        o.role,
        say(o.fee),
        say(o.builderFee),
        say(o.before),
        o.told === null ? null : say(o.told),
        o.made === null ? null : say(o.made),
      ]),
    );
    const hours = (await w.venue.fundingPayments(who.account, new Date(0))).value.map(
      (p) => `${p.symbol} ${p.periodAt.getTime()} ${f(p.amount)}`,
    );
    expect(hours.sort(), `${name}: every hour`).toEqual(books.hours.map((h) => `${h.symbol} ${h.hour} ${say(h.amount)}`).sort());
    for (const [key, { status, filled }] of books.ended) {
      const o = (await w.venue.orderByClientId(who.account, clientId(key))).value;
      expect([o?.status, o && f(o.filled)], `${name}: how ${key} ended`).toEqual([status, say(filled)]);
    }
    const [dollars] = (await w.venue.balances(who.account)).value;
    expect(f(dollars!.total), `${name}: the dollars at the end`).toBe(sayFine(books.worth()));
    const forced = (await w.venue.liquidations(who.account, new Date(0))).value.flatMap((l) =>
      l.parts.map((part) => [part.partId, f(part.size)]),
    );
    expect(forced, `${name}: what the exchange closed itself`).toEqual(
      fills.filter((o) => o.venueClientOrderId === null).map((o) => [o.fillId, f(o.amount)]),
    );
    if (fills.length > 0) {
      add('cases');
      stories.add(createHash('sha256').update(story.join('; ')).digest('hex').slice(0, 24));
    }
    add('people');
    add('fills', fills.length);
    add('hours', hours.length);
    for (const [what, n] of Object.entries(books.seen)) add(what, n);
    add('makers', books.fills.filter((o) => o.role === 'maker').length);
    add('lowerFee', books.fills.length > 0 && start === '3000000' ? 1 : 0);
  }
  w.close();
}

const DAYS = Number(process.env.BOOKS_DAYS ?? 6);
const FIRST_DAY = Number(process.env.BOOKS_FIRST_DAY ?? 1);

// Catches: a fill, a fee, a stop, an hour of funding or a withdrawal that comes to anything but what the order, the price and the published rate
// say. The other random days compare the exchange with itself or with its own records; these books are kept from the outside.
describe('every account ends as books kept by hand say it must', () => {
  const total: Record<string, number> = {};
  const stories = new Set<string>();
  it.each(Array.from({ length: DAYS }, (_, i) => FIRST_DAY + i))('day %i', (seed) => day(seed, total, stories), 120_000);

  it('and the days held enough of each to prove it', () => {
    if (process.env.BOOKS_OUT) writeFileSync(process.env.BOOKS_OUT, JSON.stringify({ total, stories: [...stories] }));
    expect(stories.size, 'no case counts twice').toBe(total.cases);
    const few = { cases: 30, fills: 200, makers: 15, hours: 100, stops: 6, targets: 4, emptiedOwing: 1, away: 1 };
    // Trades by people with less than a twentieth of their start left, just below it and just above it, and orders they could not carry.
    const poor = { tradesBelowTwentieth: 5, tradesJustBelow: 2, tradesJustAbove: 2, refusedForMargin: 4 };
    for (const [what, least] of Object.entries({ ...few, ...poor })) expect(total[what] ?? 0, what).toBeGreaterThanOrEqual(least * DAYS);
    // Rarer, so one for the whole run: a position the exchange closed itself.
    if (DAYS > 5) expect(total.liquidated ?? 0, 'liquidated').toBeGreaterThan(0);
  });
});
