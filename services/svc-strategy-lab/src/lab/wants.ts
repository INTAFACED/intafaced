import { parseAmount } from '@intafaced/money-math';
import { INTERVAL_MS, figureSchema, type Interval } from '@intafaced/strategy-lab-contract';
import { z } from 'zod';
import { starterOf } from '../engine/work-out.js';
import { targetReached } from '../engine/run.js';
import { checkedStrategy, warmUpOf } from '../format/check.js';
import { candleOf, iso, need, turns, type CandleRow } from '../fx.js';
import { refuseHoles } from '../market/history.js';
import { VENUE_KEEPS, type Venue } from '../market/venue.js';
import { Refusal } from '../refusal.js';
import { TEST_LIMITS, roomForCode } from '../signal/code.js';
import { decide, type Position } from '../signal/signal.js';

/** A candle that closed just now may still change over there (`SETTLED_MS` in src/market/history.ts), so the newest are read anew each time. */
const MAY_CHANGE_MS = 15 * 60_000;
/** Markets whose candles are kept at hand. */
const MOST_KEPT = 40;

const when = z.number().int().min(0);
const side = z.enum(['long', 'short', 'flat']);
export const wantsRequestSchema = z.strictObject({
  strategy: z.unknown(),
  /** The close it is asked about: the moment at which the last candle ended. */
  until: when,
  /** The close from which on it trades. Before that it held nothing. */
  since: when,
  /** What is really held at `until`, and what was paid for it. Null: nothing. */
  held: z.strictObject({ side: z.enum(['long', 'short']), price: figureSchema }).nullable(),
  /** What was held at the closes before, the oldest first: each holds until the next one. */
  before: z.array(z.strictObject({ at: when, is: side })).max(2_000),
});
export type WantsRequest = z.input<typeof wantsRequestSchema>;
export const wantsReplySchema = z.strictObject({
  until: when,
  /** What it wants to hold from here on. */
  want: side,
  why: z.enum(['signal', 'target', 'turned']).nullable(),
  /** It asked for long and short at once, so what is held stays. */
  both: z.boolean(),
});
export type WantsReply = z.infer<typeof wantsReplySchema>;

/**
 * What a strategy wants at the close of a candle that ended just now, for a run that trades it. It is worked out from the candles and from what
 * was held, and nothing is remembered here: the same question gets the same answer, also after a restart. The rules, the code's sandbox and the
 * step from a wish to a decision are the ones of the test, so the two can't differ.
 */
export class Wants {
  private readonly kept = new Map<string, Promise<readonly CandleRow[]>>();

  constructor(private readonly venue: Pick<Venue, 'market' | 'candles'>) {}

  async ask(asked: unknown): Promise<WantsReply> {
    const { strategy: given, until, since, held, before } = wantsRequestSchema.parse(asked);
    const strategy = checkedStrategy(given);
    const span = INTERVAL_MS[strategy.interval];
    if (until % span !== 0 || since % span !== 0 || since > until)
      throw new Refusal('lab.input_invalid', 'a run asks about the end of a candle, and not about one before it began');
    const from = Math.max(since - warmUpOf(strategy) * span, until - VENUE_KEEPS * span);
    const rows = await this.closed(strategy.coin, strategy.interval, { from, to: until });
    const play = async (): Promise<WantsReply> => {
      const starter = await starterOf(strategy, TEST_LIMITS);
      try {
        const signal = await starter.start();
        const turn = turns();
        let next = 0;
        let was: Position = 'flat';
        for (const row of rows.slice(0, -1)) {
          await turn();
          const close = row[0] + span;
          for (let one = before[next]; one !== undefined && one.at <= close; one = before[next]) {
            was = one.is;
            next += 1;
          }
          await signal.next(candleOf(row), was);
        }
        const last = candleOf(need(rows.at(-1)));
        const now = held?.side ?? 'flat';
        const wish = await signal.next(last, now);
        const percent = strategy.takeProfitPercent === undefined ? null : parseAmount(strategy.takeProfitPercent);
        const isThere = held !== null && targetReached({ long: held.side === 'long', price: parseAmount(held.price) }, last.c, percent);
        const { close, open, both } = decide(now, wish, isThere);
        return { until, want: open ?? (close === null ? now : 'flat'), why: close ?? (open === null ? null : 'signal'), both };
      } finally {
        starter.end();
      }
    };
    return strategy.signal.kind === 'code' ? roomForCode(play) : play();
  }

  /** Everybody who asks about the same market at the same close shares one reading. */
  private async closed(
    coin: string,
    interval: Interval,
    { from, to }: { readonly from: number; readonly to: number },
  ): Promise<readonly CandleRow[]> {
    const { time, network } = await this.venue.market(coin, { now: true });
    if (to > time) throw new Refusal('lab.input_invalid', `the candle that ends at ${iso(to)} is not over yet`);
    const key = `${network} ${coin} ${interval}`;
    const had = (await this.kept.get(key)?.catch(() => undefined)) ?? [];
    const has = had.length > 0 && need(had[0])[0] <= from && need(had.at(-1))[0] + INTERVAL_MS[interval] >= to;
    let all = had;
    if (!has) {
      const going = this.read(coin, interval, { had, from, to });
      this.kept.delete(key);
      this.kept.set(key, going);
      if (this.kept.size > MOST_KEPT) this.kept.delete(need([...this.kept.keys()][0]));
      try {
        all = await going;
      } catch (error) {
        if (this.kept.get(key) === going) this.kept.delete(key);
        throw error;
      }
    }
    return all.filter(([open]) => open >= from && open < to);
  }

  private async read(
    coin: string,
    interval: Interval,
    { had, from, to }: { readonly had: readonly CandleRow[]; readonly from: number; readonly to: number },
  ): Promise<readonly CandleRow[]> {
    const span = INTERVAL_MS[interval];
    const settled = had.filter(([open]) => open + span <= to - MAY_CHANGE_MS);
    const [first, last] = [settled[0], settled.at(-1)];
    const goesOn = first !== undefined && last !== undefined && first[0] <= from && last[0] + span >= to - VENUE_KEEPS * span;
    const start = goesOn ? last[0] + span : from;
    const rows = await this.venue.candles(coin, interval, { from: start, to, now: true });
    refuseHoles(rows, { from: start, to }, interval);
    return [...(goesOn ? settled : []), ...rows].slice(-2 * VENUE_KEEPS);
  }
}
