import { ApiError } from './api-error.js';
import type { VenueState } from './world.js';

/** The copy took what the exchange said about an account for older than it may be. With one clock for all of them that never happens. */
const TOO_OLD = 'position too old';
/** Why something was refused, in fixed words: a message can name a wallet, and what stands here goes into a public log. */
const REASONS: [RegExp, string][] = [
  [/only told us what your account held some time ago/, TOO_OLD],
  [/Too much is going on at once/, 'no room in the share'],
  [/more than your share this minute/, 'no room for this account'],
  [/Many new wallets are asking at once|all such wallets share a small part/, 'no room for strangers'],
  [/Something went wrong here before anything was asked/, 'the share could not be read'],
  [/asked us to wait/, 'the exchange asked to wait'],
  [/did not answer/, 'the exchange did not answer'],
  [/Your last requests were all refused/, 'failed too often'],
  [/not signed in time/, 'signed too late'],
];
const whyOf = (error: unknown): string => {
  if (!(error instanceof ApiError)) return 'the service gave no answer';
  return `${error.code}: ${REASONS.find(([words]) => words.test(error.message))?.[1] ?? 'something else'}`;
};

type Counts = Record<string, number>;
const add = (to: Counts, what: string, n = 1): void => void (to[what] = (to[what] ?? 0) + n);

/** What became of everything that was asked under load, share by share, as sums alone: no wallet, order or key is kept. */
export class LoadTally {
  private readonly windows: { from: number; outcomes: Counts }[] = [{ from: Date.now(), outcomes: {} }];
  /** From here on a new share is spent. */
  nextShare(): void {
    this.windows.push({ from: Date.now(), outcomes: {} });
  }
  /** Runs one step of an order for a copy, and counts how it ended in the share it ended in. */
  async step<T>(copy: string, stage: string, run: () => Promise<T>): Promise<T> {
    const count = (how: string): void => add(this.windows.at(-1)!.outcomes, `${copy} ${stage} ${how}`);
    try {
      const done = await run();
      count('ok');
      return done;
    } catch (error) {
      count(`refused, ${whyOf(error)}`);
      throw error;
    }
  }
  /** How many orders were refused because the clocks of this test did not go together. */
  get tooOld(): number {
    const all = this.windows.flatMap(({ outcomes }) => Object.entries(outcomes));
    return all.reduce((sum, [what, n]) => (what.endsWith(TOO_OLD) ? sum + n : sum), 0);
  }
  /** Beside it what the exchange got, by its own count. `names`: the first copy, and the one behind the gate. */
  against({ requests }: VenueState, names: readonly [string, string]): string {
    const shares = this.windows.map(({ from, outcomes }, n) => {
      const until = this.windows[n + 1]?.from ?? Number.POSITIVE_INFINITY;
      const [points, orders]: [Counts, Counts] = [{}, {}];
      for (const r of requests.filter((r) => !r.fromTest && r.at >= from && r.at < until)) {
        const copy = names[r.fromCopy ? 1 : 0];
        add(points, `${copy} ${r.type}`, r.points);
        if (r.type === 'exchange order') add(orders, copy);
      }
      const all = Object.values(points).reduce((a, b) => a + b, 0);
      return { share: n + 1, points: all, ordersAtTheExchange: orders, outcomes, pointsBy: points };
    });
    return JSON.stringify(shares, null, 1);
  }
}
