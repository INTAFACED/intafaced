/** The candles of one chart: the market's own ones, joined where the interval isn't one of the plug's, with their holes. */
import type { Candle, Known, MarketId, Plug, Time } from '../../../plug.ts';
import { type Interval, closes, isOwn, join, madeOf, opens, places } from './steps.ts';

// A refreshed history can correct one older candle while leaving its neighbours untouched.
// Only reuse the prefix when every bar before the live one is still the same object.
function sameHistory(old: readonly Candle[], next: readonly Candle[]): boolean {
  for (let i = old.length - 2; i >= 0; i--) if (old[i] !== next[i]) return false;
  return true;
}

export class Feed {
  readonly iv: Interval;
  list: Candle[] = [];
  state: Known<unknown>['is'] = 'loading';
  why = '';
  at: Time = 0;
  /** Counts changes to anything but the last candle. */
  whole = 0;
  /** Nothing older exists, or the market didn't answer. */
  begins = false;
  /** How many places are real, while the last price stands ahead of candles that are still on their way. */
  private real = -1;
  private raw: readonly Candle[] = [];
  private busy = false;
  private readonly source: ReturnType<Plug['candles']>;
  private readonly stop: () => void;
  private readonly tell: (whole: boolean) => void;
  constructor(plug: Pick<Plug, 'candles'>, market: MarketId, iv: Interval, tell: (whole: boolean) => void) {
    this.iv = iv;
    this.tell = tell;
    this.source = plug.candles(market, madeOf(iv), 'chart');
    this.stop = this.source.watch(() => this.take());
    this.take(false);
  }
  end(): void {
    this.stop();
  }
  private take(loud = true): void {
    const now = this.source.read();
    const was = this.state,
      reached = this.back();
    this.state = now.is;
    this.why = now.is === 'unknown' ? now.why : '';
    let whole = was !== now.is || reached;
    if (now.is === 'known' || now.is === 'old') {
      this.at = now.at;
      whole = this.join(now.value) || whole;
    }
    if (loud) this.tell(whole);
  }
  /**
   * The price is live and the candles are old: the last price stands at its own time, and the hours in between are an open gap
   * until the candles arrive. True when places were added.
   */
  ahead(price: number, now: Time): boolean {
    const last = this.list[(this.real < 0 ? this.list.length : this.real) - 1];
    if (!last || this.state !== 'old' || closes(last.t, this.iv) > now) return false;
    const t = opens(now, this.iv),
      tip = this.list.at(-1) as Candle;
    if (this.real >= 0 && tip.t === t) {
      if (tip.c !== price) this.list[this.list.length - 1] = { t, o: price, h: price, l: price, c: price, v: 0 };
      return false;
    }
    this.back();
    this.real = this.list.length;
    this.list.push(...places([last, { t, o: price, h: price, l: price, c: price, v: 0 }], this.iv).slice(1));
    this.whole++;
    return true;
  }
  /** Is the last place only the price, without a candle? */
  get waits(): boolean {
    return this.real >= 0;
  }
  private back(): boolean {
    if (this.real < 0) return false;
    this.list.length = this.real;
    this.real = -1;
    this.whole++;
    return true;
  }
  /** Only the tail when only the tail moved. True when more than the last candle changed. */
  private join(next: readonly Candle[]): boolean {
    const old = this.raw;
    this.raw = next;
    if (next === old) return false;
    const n = old.length;
    const grown = next.length - n;
    if (n > 1 && (grown === 0 || grown === 1) && this.list.length > 1 && sameHistory(old, next)) {
      const from = opens((old[n - 1] as Candle).t, this.iv);
      let cut = n - 1;
      while (cut > 0 && (next[cut - 1] as Candle).t >= from) cut--;
      let keep = this.list.length;
      while (keep > 0 && (this.list[keep - 1] as Candle).t >= from) keep--;
      if (keep > 0) {
        const before = this.list.length;
        const tail = join(next.slice(cut), this.iv, true);
        this.list.length = keep;
        this.list.push(...places([this.list[keep - 1] as Candle, ...tail], this.iv).slice(1));
        if (this.list.length !== before) this.whole++;
        return this.list.length !== before;
      }
    }
    this.list = places(join(next, this.iv), this.iv);
    this.whole++;
    return true;
  }
  /** `again`: somebody waits for them, and "nothing older" may only have been "not yet". */
  async older(again = false): Promise<void> {
    if (this.busy || (this.begins && !again) || !this.raw.length) return;
    this.busy = true;
    const more = await this.source.older().catch(() => false);
    this.busy = false;
    // Without an answer we ask again later; the beginning of a market looks the same, and costs one small question every minute.
    if (!more) {
      this.begins = true;
      setTimeout(() => (this.begins = false), 60_000);
    }
  }
  get own(): boolean {
    return !isOwn(this.iv);
  }
}
