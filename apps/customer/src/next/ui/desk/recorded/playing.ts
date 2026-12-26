/**
 * The plug of the recorded hour, and it can go on: `show` puts every box of the desk on one moment of the ten minutes. The desk keeps the same plug
 * all the way, so nothing on it is built anew. Nothing here can reach an account, and while the minutes run nothing can be decided.
 */
import type { Candle, Fill, Known, Live, MarketId, Plug, Quote, Step } from '../../../plug.ts';
import type { ReplayRunResult, ReplayScenarioPublic } from '../../../plug/replay.ts';
import type { ReplayPlugOptions } from '../../replay/replay-plug.ts';
import { cameOf } from './moments.ts';

interface Turning<T> extends Live<T> {
  turn(next: Live<T>): void;
}
/** One feed whose source can be another one from now on. Whoever listens hears it at once. */
function turning<T>(first: Live<T>): Turning<T> {
  const heard = new Set<() => void>(),
    tell = (): void => {
      for (const f of [...heard]) f();
    };
  let now = first,
    off: (() => void) | null = null;
  return {
    read: () => now.read(),
    watch(f) {
      heard.add(f);
      off ??= now.watch(tell);
      return () => {
        heard.delete(f);
        if (heard.size) return;
        off?.();
        off = null;
      };
    },
    turn(next) {
      off?.();
      now = next;
      off = heard.size ? next.watch(tell) : null;
      tell();
    },
  };
}
const known = <T>(value: T): Live<T> => {
  const it: Known<T> = { is: 'known', value, at: Date.now() };
  return { read: () => it, watch: () => () => undefined };
};
const same = (a: Candle, b: Candle): boolean => a.t === b.t && a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c && a.v === b.v;

export interface Playing {
  readonly plug: Plug;
  /** The desk as it stood at the moment `at` of this run. Null: back at the first minute, with the ten hidden again. */
  show(
    moment: {
      readonly session: ReplayScenarioPublic;
      readonly run: ReplayRunResult;
      readonly at: number;
      readonly fills: readonly Fill[];
    } | null,
  ): void;
}
const RUNS = { refused: 'replay.runs', words: 'The ten minutes are running. Nothing can be decided meanwhile.' } as const;

export function playing(make: (options: ReplayPlugOptions) => Plug, options: ReplayPlugOptions): Playing {
  const first = make({ ...options });
  let now = first,
    runs: { run: ReplayRunResult; at: number } | null = null;
  const quotes = turning(first.quotes),
    account = turning(first.account),
    positions = turning(first.positions),
    orders = turning(first.orders),
    holdings = turning(first.holdings),
    dangers = turning(first.dangers),
    fills = turning(first.fills),
    quote = new Map<MarketId, Turning<Quote>>(),
    candles = new Map<string, { market: MarketId; step: Step; live: Turning<readonly Candle[]> & { older(): Promise<boolean> } }>();
  /** The minutes from before stay the very same ones, so a chart takes only what is new. */
  const rows = (market: MarketId, step: Step): Live<readonly Candle[]> => {
    if (!runs || step !== '1m') return now.candles(market, step);
    const before = first.candles(market, step).read(),
      was = candles.get(`${market}:${step}`)?.live.read(),
      had = was && 'value' in was ? was.value : [],
      lead = 'value' in before ? before.value : [];
    return known([...lead, ...cameOf(runs.run, market, runs.at)].map((c, i) => (had[i] && same(had[i], c) ? had[i] : c)));
  };
  return {
    show(moment) {
      runs = moment && { run: moment.run, at: moment.at };
      now = moment ? make({ ...options, scenario: moment.session }) : first;
      for (const [id, live] of quote) live.turn(now.quote(id));
      quotes.turn(now.quotes);
      for (const one of candles.values()) one.live.turn(rows(one.market, one.step));
      positions.turn(now.positions);
      orders.turn(now.orders);
      account.turn(now.account);
      holdings.turn(now.holdings);
      dangers.turn(now.dangers);
      fills.turn(moment ? known(moment.fills) : now.fills);
    },
    plug: {
      ...first,
      replayAsks: options.scenario.primaryMarket,
      quotes,
      account,
      positions,
      orders,
      holdings,
      dangers,
      fills,
      quote(id) {
        const had = quote.get(id) ?? turning(now.quote(id));
        quote.set(id, had);
        return had;
      },
      candles(market, step) {
        const key = `${market}:${step}`,
          had = candles.get(key);
        if (had) return had.live;
        const live = { ...turning(rows(market, step)), older: async () => false };
        candles.set(key, { market, step, live });
        return live;
      },
      preview: (draft) => now.preview(draft),
      whatIf: (prices) => now.whatIf(prices),
      review: (draft) => (runs ? Promise.resolve(RUNS) : first.review(draft)),
    },
  };
}
