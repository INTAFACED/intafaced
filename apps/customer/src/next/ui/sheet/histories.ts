/**
 * The candles of the whole wall, asked for calmly: what is large and yours first, never more than a few at a time. What is yours stays on the
 * line. Of the others the history is read once, and from then on the price itself carries it on, so that a hundred charts cost one message.
 */
import type { Candle, MarketId, Plug, Step } from '../../plug.ts';

export interface Want {
  market: MarketId;
  step: Step;
  stays: boolean;
  /** Only when the exchange has nothing in this finer step. */ behind?: Step;
  /** What the picture shows begins here: a history that starts later is asked for once more. */ from?: number;
  /** Not on the wall yet. */ absent?: true;
}
export interface Past {
  list: Candle[];
  state: 'live' | 'old' | 'waits' | 'none';
}
const MS: Record<Step, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};
const AT_ONCE = 4;
/** So many steps may lie between a history and now, and the price of now still goes on with it: asked at once, a whole wall would use up what the exchange allows a house. */
const NEAR = 3;
interface Line extends Past {
  market: MarketId;
  step: Step;
  off: (() => void) | null;
  asks: boolean;
  /** The exchange itself answered, so there is no more of it. */ whole: boolean;
  tries: number;
  late: ReturnType<typeof setTimeout> | null;
}

export class Histories {
  private readonly lines = new Map<string, Line>();
  private wants: readonly Want[] = [];
  private readonly plug: Plug;
  private readonly changed: (market: MarketId) => void;
  constructor(plug: Plug, changed: (market: MarketId) => void) {
    this.plug = plug;
    this.changed = changed;
  }

  private line(market: MarketId, step: Step): Line {
    const key = `${market}|${step}`;
    let l = this.lines.get(key);
    if (!l) {
      const now = this.plug.candles(market, step).read(),
        list = 'value' in now ? now.value.slice(-520) : [],
        last = list.at(-1);
      const fresh = !!last && Date.now() - last.t < NEAR * MS[step];
      this.lines.set(
        key,
        (l = {
          market,
          step,
          list,
          state: fresh ? 'live' : list.length ? 'old' : 'waits',
          off: null,
          asks: false,
          whole: false,
          tries: 0,
          late: null,
        }),
      );
    }
    return l;
  }
  of(market: MarketId, step: Step): Past {
    return this.line(market, step);
  }

  want(wants: readonly Want[]): void {
    this.wants = wants;
    const keep = new Set(wants.map((w) => `${w.market}|${w.step}`));
    for (const [key, l] of this.lines)
      if (!keep.has(key) && l.off) {
        l.off();
        l.off = null;
        l.asks = false;
        if (l.state === 'live') l.state = 'old';
      }
    this.go();
  }
  private go(): void {
    let asking = 0;
    for (const l of this.lines.values()) if (l.asks) asking++;
    for (const w of this.wants) {
      if (asking >= AT_ONCE) return;
      if (w.behind && this.line(w.market, w.behind).state !== 'none') continue;
      const l = this.line(w.market, w.step);
      if (
        l.off ||
        (l.state === 'live' && !w.stays && (l.whole || w.from === undefined || (l.list[0]?.t ?? 0) <= w.from + 2 * MS[w.step])) ||
        l.state === 'none' ||
        l.tries > 2
      )
        continue;
      this.ask(l, w.stays, w.from);
      asking++;
    }
  }
  private ask(l: Line, stays: boolean, from?: number): void {
    const feed = this.plug.candles(l.market, l.step);
    l.asks = true;
    l.tries++;
    // No answer at all: it makes room for the next one, and what was known stays.
    if (l.late) clearTimeout(l.late);
    l.late = setTimeout(() => {
      if (!l.asks) return;
      l.asks = false;
      if (!stays) {
        l.off?.();
        l.off = null;
      }
      this.go();
    }, 40_000);
    let deeper = false;
    const look = (): void => {
      const now = feed.read();
      if (now.is === 'known' && !l.whole && !deeper && from !== undefined && (now.value[0]?.t ?? 0) > from + 2 * MS[l.step]) {
        // What was at hand reaches less far back than the picture: the part before it is asked for as well.
        deeper = true;
        l.list = now.value.slice(-520);
        l.state = 'live';
        void feed.older().finally(() => {
          l.whole = true;
          look();
        });
        this.changed(l.market);
        return;
      }
      if (deeper && !l.whole) {
        if ('value' in now) l.list = now.value.slice(-520);
        this.changed(l.market);
        return;
      }
      if (now.is === 'known') {
        l.list = now.value.slice(-520);
        l.state = 'live';
        l.whole = true;
        l.tries = 0;
        if (l.asks) {
          l.asks = false;
          if (!stays) {
            l.off?.();
            l.off = null;
          }
          this.go();
        }
      } else if (now.is === 'old' && now.value.length) {
        l.list = now.value.slice(-520);
        if (l.state !== 'live') l.state = 'old';
      } else if (now.is === 'unknown') {
        l.state = l.list.length ? 'old' : 'none';
        if (l.asks) {
          l.asks = false;
          l.off?.();
          l.off = null;
          if (l.state === 'old') l.state = 'live';
          this.go();
        }
      }
      this.changed(l.market);
    };
    l.off = feed.watch(look);
    if (feed.read().is === 'known' || feed.read().is === 'unknown') queueMicrotask(look);
  }
  /** The price of now goes on with a history that was read once. A longer hole is asked for again. */
  tick(market: MarketId, step: Step, mark: number, now: number): void {
    const l = this.lines.get(`${market}|${step}`);
    if (!l || l.off || l.state !== 'live' || !mark) return;
    const ms = MS[step],
      t = Math.floor(now / ms) * ms,
      last = l.list.at(-1);
    if (!last) return;
    if (t - last.t > NEAR * ms) {
      l.state = 'old';
      this.go();
      return;
    }
    if (last.t === t) l.list[l.list.length - 1] = { ...last, c: mark, h: Math.max(last.h, mark), l: Math.min(last.l, mark) };
    else l.list.push({ t, o: last.c, h: Math.max(last.c, mark), l: Math.min(last.c, mark), c: mark, v: 0 });
  }
  waiting(): number {
    let n = 0;
    for (const w of this.wants) {
      if (w.absent || (w.behind && this.line(w.market, w.behind).state !== 'none')) continue;
      const s = this.line(w.market, w.step).state;
      if (s === 'waits' || s === 'old') n++;
    }
    return n;
  }
  close(): void {
    for (const l of this.lines.values()) {
      l.off?.();
      if (l.late) clearTimeout(l.late);
    }
    this.lines.clear();
    this.wants = [];
  }
}
export { MS };
