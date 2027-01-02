/**
 * The practice account of a replay: a few positions and orders in this page alone. No part of it knows an account, a wallet or an exchange.
 *
 * It is never luckier than a candle can prove. A candle says how far the price went and not in which order, so the stop comes before the target, a
 * candle that fills an entry can't also pay its target, and a price that jumped over a stop fills it where the candle opened.
 */
import { price as written } from '../../../base/format.ts';
import { moved } from '../../../base/at-price.ts';
import { abs, add, cmp, div, isZero, max, min, mul, sub, toStep } from '../../../base/dec.ts';
import type { Dec, Fill, MarketId, Side, Time, Trade } from '../../../plug.ts';
import type { PastCandle } from '../../../plug/past.ts';
import type { ReplayDecision, ReplayOrder, ReplayPosition } from '../../../plug/replay.ts';

/** What everybody starts with. Round, so that nobody takes it for their own money. */
export const START: Dec = '10000';

/** In basis points, with our own part in it. */
export interface Costs {
  readonly maker: Dec;
  readonly taker: Dec;
}
export interface Terms {
  readonly maxLeverage: number;
  readonly lot: Dec;
  readonly costs: Costs;
}
interface Held {
  side: Side;
  size: Dec;
  entry: Dec;
  leverage: number;
  openedAt: Time;
  /** What its fills have brought since it opened, and the fees they took. */
  made: Dec;
  fees: Dec;
  /** The largest it was, and everything that was ever bought into it. */
  most: Dec;
}
/** An order that rests. An entry carries the exits it brings with it. */
interface Rests extends ReplayOrder {
  readonly market: MarketId;
  readonly at: Time;
  readonly leverage?: number;
  readonly stop?: Dec | null;
  readonly target?: Dec | null;
}
type Ended = Trade['ended'];

const fee = (value: Dec, maker: boolean, costs: Costs): Dec => {
  const bps = maker ? costs.maker : costs.taker;
  return toStep(div(mul(value, bps, 'half-up'), '10000', 'half-up'), '0.000001', cmp(bps, '0') < 0 ? 'ceil' : 'floor');
};
const against = (side: Side): 'buy' | 'sell' => (side === 'long' ? 'sell' : 'buy');
const sideOf = (way: 'buy' | 'sell'): Side => (way === 'buy' ? 'long' : 'short');
/** Half of what the largest leverage asks for, as the exchange does. */
const keeps = (terms: Terms): Dec => div('1', String(terms.maxLeverage * 2), 'ceil');

export class PastAccount {
  cash: Dec = START;
  orders: readonly Rests[] = [];
  fills: readonly Fill[] = [];
  trades: readonly Trade[] = [];
  /** The last thing that happened by itself, in words. */
  said: { readonly words: string; readonly at: Time } | null = null;
  private readonly held = new Map<MarketId, Held>();
  private readonly prices = new Map<MarketId, Dec>();
  private readonly terms: (market: MarketId) => Terms;
  private made = 0;
  constructor(terms: (market: MarketId) => Terms) {
    this.terms = terms;
  }

  /** The same account, to see what an order would do to it. */
  copy(): PastAccount {
    const other = new PastAccount(this.terms);
    other.cash = this.cash;
    other.orders = this.orders;
    for (const [market, it] of this.held) other.held.set(market, { ...it });
    for (const [market, price] of this.prices) other.prices.set(market, price);
    return other;
  }
  /** The price of a market at the moment. */
  sees(market: MarketId, price: Dec): void {
    this.prices.set(market, price);
  }
  private price(market: MarketId): Dec {
    return this.prices.get(market) ?? this.held.get(market)?.entry ?? '0';
  }
  private open(market: MarketId, it: Held): Dec {
    return moved(it.side, it.size, it.entry, this.price(market));
  }
  private margin(market: MarketId, it: Held): Dec {
    return div(mul(it.size, this.price(market), 'ceil'), String(it.leverage), 'ceil');
  }
  get profit(): Dec {
    return [...this.held].reduce<Dec>((sum, [m, it]) => add(sum, this.open(m, it)), '0');
  }
  get equity(): Dec {
    return add(this.cash, this.profit);
  }
  get used(): Dec {
    return [...this.held].reduce<Dec>((sum, [m, it]) => add(sum, this.margin(m, it)), '0');
  }
  get free(): Dec {
    return max('0', sub(this.equity, this.used));
  }
  /** Where the exchange would end it, with everything else standing still. Null: no price does. */
  private ends(market: MarketId, it: Held): Dec | null {
    const keep = keeps(this.terms(market));
    let others: Dec = this.cash;
    for (const [m, one] of this.held)
      if (m !== market)
        others = sub(add(others, this.open(m, one)), mul(mul(one.size, this.price(m), 'ceil'), keeps(this.terms(m)), 'ceil'));
    const value = mul(it.size, it.entry, 'half-up'),
      at =
        it.side === 'long'
          ? div(sub(value, others), mul(it.size, sub('1', keep), 'floor'), 'ceil')
          : div(add(value, others), mul(it.size, add('1', keep), 'ceil'), 'floor');
    return cmp(at, '0') > 0 ? at : null;
  }
  get positions(): readonly ReplayPosition[] {
    return [...this.held].map(([symbol, it]) => {
      const liquidationPrice = this.ends(symbol, it);
      return {
        symbol,
        side: it.side,
        size: it.size,
        entryPrice: it.entry,
        markPrice: this.price(symbol),
        margin: this.margin(symbol, it),
        leverage: it.leverage,
        marginMode: 'cross',
        unrealisedPnl: this.open(symbol, it),
        liquidationPrice,
        ...(liquidationPrice === null ? { noLiquidation: true as const } : {}),
      };
    });
  }
  openedAt(market: MarketId): Time | null {
    return this.held.get(market)?.openedAt ?? null;
  }

  // ---------------------------------------------------------------- what happens to it

  private id(what: string): string {
    return `past-${what}-${++this.made}`;
  }
  private rest(one: Omit<Rests, 'id' | 'symbol'>): void {
    this.orders = [...this.orders, { ...one, id: this.id(one.kind), symbol: one.market }];
  }
  private drop(gone: (one: Rests) => boolean): void {
    this.orders = this.orders.filter((one) => !gone(one));
  }
  /** One fill: it opens, adds, takes off or turns, and what it closed is money. */
  private fill(
    market: MarketId,
    way: 'buy' | 'sell',
    size: Dec,
    price: Dec,
    at: Time,
    how: { maker?: boolean; leverage?: number; ended?: Ended },
  ): void {
    const took = fee(mul(size, price, 'half-up'), !!how.maker, this.terms(market).costs),
      it = this.held.get(market),
      closing = it && it.side !== sideOf(way) ? min(it.size, size) : '0',
      share = (part: Dec): Dec =>
        cmp(part, size) === 0 ? took : toStep(div(mul(took, part, 'half-up'), size, 'half-up'), '0.000001', 'floor');
    let profit: Dec | null = null;
    this.cash = sub(this.cash, took);
    if (it && !isZero(closing)) {
      profit = moved(it.side, closing, it.entry, price);
      this.cash = add(this.cash, profit);
      it.made = add(it.made, profit);
      it.fees = add(it.fees, share(closing));
      it.size = sub(it.size, closing);
    }
    const id = this.id('fill'),
      left = sub(size, closing);
    this.fills = [
      {
        id,
        market,
        side: way,
        size,
        price,
        fee: took,
        profit,
        ...(profit === null ? {} : { brings: sub(profit, took) }),
        ...(how.ended === 'liquidation' ? { liquidation: true as const } : {}),
        at,
      },
      ...this.fills,
    ];
    if (it && isZero(it.size)) {
      this.held.delete(market);
      this.drop((one) => one.market === market && one.reduceOnly);
      this.trades = [
        {
          id: this.id('trade'),
          market,
          side: it.side,
          size: it.most,
          entry: it.entry,
          exit: price,
          openedAt: it.openedAt,
          closedAt: at,
          closingFillId: id,
          result: sub(it.made, it.fees),
          costs: { fees: sub('0', it.fees), funding: '0' },
          ended: how.ended ?? 'by hand',
        },
        ...this.trades,
      ];
    }
    if (isZero(left)) return;
    const now = this.held.get(market),
      paid = sub(took, isZero(closing) ? '0' : share(closing));
    if (now) {
      const all = add(now.size, left);
      now.entry = div(add(mul(now.size, now.entry, 'half-up'), mul(left, price, 'half-up')), all, 'half-up');
      now.size = all;
      now.most = max(now.most, all);
      now.fees = add(now.fees, paid);
      if (how.leverage) now.leverage = how.leverage;
    } else
      this.held.set(market, {
        side: sideOf(way),
        size: left,
        entry: price,
        leverage: how.leverage ?? Math.min(10, this.terms(market).maxLeverage),
        openedAt: at,
        made: '0',
        fees: paid,
        most: left,
      });
  }
  private guard(market: MarketId, size: Dec, stop: Dec | null | undefined, target: Dec | null | undefined, at: Time): void {
    const it = this.held.get(market);
    if (!it) return;
    for (const [kind, price] of [
      ['stop', stop],
      ['target', target],
    ] as const)
      if (price) this.rest({ market, side: against(it.side), kind, price, triggerPrice: price, size, reduceOnly: true, at });
  }

  /** What they decided at the review. Words: why not. */
  decide(d: NonNullable<ReplayDecision>, at: Time): string | null {
    if (d.kind === 'cancel') {
      this.drop((one) => (d.orderIds === 'all' ? !d.symbol || one.market === d.symbol : d.orderIds.includes(one.id)));
      return null;
    }
    if (d.kind === 'close_all') {
      for (const [market, it] of [...this.held]) this.fill(market, against(it.side), it.size, this.price(market), at, {});
      return null;
    }
    if (d.kind === 'margin') return 'A replay keeps one margin for everything.';
    const market = d.symbol,
      it = this.held.get(market),
      price = this.price(market);
    if (d.kind === 'open') {
      const way = d.side === 'long' ? 'buy' : 'sell',
        opens = !it || it.side === d.side;
      if (d.reduceOnly && opens) return 'There is nothing to reduce.';
      const size = d.reduceOnly && it ? min(d.size, it.size) : d.size,
        leverage = d.leverage ?? it?.leverage;
      if (d.orderType === 'limit' && d.price && (d.side === 'long' ? cmp(d.price, price) < 0 : cmp(d.price, price) > 0)) {
        this.rest({
          market,
          side: way,
          kind: 'limit',
          price: d.price,
          triggerPrice: null,
          size,
          reduceOnly: d.reduceOnly,
          at,
          stop: d.stopPrice,
          target: d.targetPrice,
          ...(leverage ? { leverage } : {}),
        });
        return null;
      }
      const before = it && !opens ? it.size : '0';
      this.fill(market, way, size, price, at, leverage ? { leverage } : {});
      const now = this.held.get(market);
      if (now?.side === d.side) this.guard(market, sub(size, before), d.stopPrice, d.targetPrice, at);
      return null;
    }
    if (!it) return 'There is no position in this market.';
    if (d.kind === 'leverage') {
      if (cmp(div(mul(it.size, price, 'ceil'), String(d.leverage), 'ceil'), add(this.free, this.margin(market, it))) > 0)
        return 'That leverage needs more margin than is free.';
      it.leverage = d.leverage;
      return null;
    }
    if (d.kind === 'flip') {
      this.fill(market, against(it.side), add(it.size, it.size), price, at, { leverage: it.leverage });
      return null;
    }
    if (d.kind === 'protect') {
      for (const [kind, action, to] of [
        ['stop', d.stopAction, d.stopPrice],
        ['target', d.targetAction, d.targetPrice],
      ] as const) {
        if (action === 'keep') continue;
        this.drop((one) => one.market === market && one.kind === kind && one.reduceOnly);
        const at_ = action === 'entry' ? it.entry : action === 'set' ? to : null;
        if (at_) this.guard(market, it.size, kind === 'stop' ? at_ : null, kind === 'target' ? at_ : null, at);
      }
      return null;
    }
    // Close: all of it or a part, now or at a price.
    const lot = this.terms(market).lot,
      size = cmp(d.share, '1') >= 0 ? it.size : max(lot, toStep(mul(it.size, d.share, 'floor'), lot, 'floor')),
      better = d.orderType === 'limit' && d.price && (it.side === 'long' ? cmp(d.price, price) > 0 : cmp(d.price, price) < 0);
    if (better) {
      this.rest({ market, side: against(it.side), kind: 'limit', price: d.price!, triggerPrice: null, size, reduceOnly: true, at });
      return null;
    }
    this.fill(market, against(it.side), size, price, at, {});
    return this.held.has(market) && (d.stopAction === 'set' || d.stopAction === 'entry' || d.targetAction === 'set')
      ? this.decide(
          {
            kind: 'protect',
            symbol: market,
            stopAction: d.stopAction ?? 'keep',
            stopPrice: d.stopPrice ?? null,
            targetAction: d.targetAction ?? 'keep',
            targetPrice: d.targetPrice ?? null,
          },
          at,
        )
      : null;
  }

  /** One more candle has closed: what it reached is done. */
  meets(market: MarketId, c: PastCandle, at: Time): void {
    const fresh = new Set<string>();
    let entered = false;
    this.exits(market, c, at, null);
    for (const one of this.orders) {
      // What a fill before it in this candle took away is gone.
      if (!this.orders.includes(one)) continue;
      if (one.market !== market || one.kind !== 'limit' || (one.side === 'buy' ? cmp(c.l, one.price) > 0 : cmp(c.h, one.price) < 0))
        continue;
      const it = this.held.get(market),
        size = one.reduceOnly ? (it && against(it.side) === one.side ? min(one.size, it.size) : '0') : one.size,
        jumped = one.side === 'buy' ? cmp(c.o, one.price) < 0 : cmp(c.o, one.price) > 0,
        price = jumped ? c.o : one.price,
        before = it && against(it.side) === one.side ? it.size : '0';
      this.drop((x) => x.id === one.id);
      if (isZero(size)) continue;
      this.fill(market, one.side, size, price, at, { maker: true, ...(one.leverage ? { leverage: one.leverage } : {}) });
      this.say(market, `${one.side === 'buy' ? 'Buy' : 'Sell'} limit filled at`, price, at);
      const known = new Set(this.orders.map((x) => x.id));
      if (this.held.get(market)?.side === sideOf(one.side) && cmp(size, before) > 0) {
        entered = true;
        this.guard(market, sub(size, before), one.stop, one.target, at);
      }
      for (const x of this.orders) if (!known.has(x.id)) fresh.add(x.id);
    }
    if (entered) this.exits(market, c, at, fresh);
    this.sees(market, c.c);
  }
  /**
   * `fresh`: after an entry in this very candle. Only the stops that came with it, and the liquidation: when their price was met isn't known, so they
   * count, and a target doesn't.
   */
  private exits(market: MarketId, c: PastCandle, at: Time, fresh: ReadonlySet<string> | null): void {
    for (;;) {
      const it = this.held.get(market);
      if (!it) return;
      const long = it.side === 'long',
        worst = long ? c.l : c.h,
        best = long ? c.h : c.l,
        under = (a: Dec, b: Dec): boolean => (long ? cmp(a, b) <= 0 : cmp(a, b) >= 0),
        end = this.ends(market, it),
        mine = this.orders.filter(
          (o) => o.market === market && o.reduceOnly && o.triggerPrice && (!fresh || (o.kind === 'stop' && fresh.has(o.id))),
        ),
        // The nearest one is met first.
        stop = mine
          .filter((o) => o.kind === 'stop' && under(worst, o.triggerPrice!))
          .sort((a, b) => (long ? 1 : -1) * cmp(b.triggerPrice!, a.triggerPrice!))[0];
      if (end && under(worst, end) && (!stop || !under(end, stop.triggerPrice!) || cmp(end, stop.triggerPrice!) === 0)) {
        const price = under(c.o, end) ? c.o : end;
        this.fill(market, against(it.side), it.size, price, at, { ended: 'liquidation' });
        this.say(market, 'Liquidated at', price, at);
        continue;
      }
      const one =
        stop ??
        mine
          .filter((o) => o.kind === 'target' && under(o.triggerPrice!, best))
          .sort((a, b) => (long ? 1 : -1) * cmp(a.triggerPrice!, b.triggerPrice!))[0];
      if (!one) return;
      const trigger = one.triggerPrice!,
        jumped = one.kind === 'stop' ? under(c.o, trigger) : under(trigger, c.o),
        price = jumped ? c.o : trigger;
      this.drop((x) => x.id === one.id);
      this.fill(market, one.side, min(one.size, it.size), price, at, { ended: one.kind === 'stop' ? 'stop' : 'target' });
      this.say(market, one.kind === 'stop' ? 'Stop filled at' : 'Take profit filled at', price, at);
    }
  }
  private say(market: MarketId, words: string, price: Dec, at: Time): void {
    this.said = { words: `${market.replace(/-PERP$/, '')} ${words} ${written(price, price)}`, at };
  }
  /** What everything made since the start, after fees. */
  get result(): Dec {
    return sub(this.equity, START);
  }
  get touched(): boolean {
    return this.fills.length > 0 || this.orders.length > 0 || !isZero(abs(this.result));
  }
}
