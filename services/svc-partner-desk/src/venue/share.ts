/** Something that was booked. Its weight can be corrected once it is known what it did cost. */
export interface Booked {
  weight: number;
}
export type Taken = { readonly id: string } | { readonly retryInMs: number };

/** The one count of all points that this service uses, whichever copy of it asks. In the database: see `take_points`. */
export interface Count {
  /** Takes the points if they fit into the share, or says in how many milliseconds they do. Written down before anything of it is used. */
  take(points: number, perMinute: number): Promise<Taken>;
  /** What it did cost in the end, now that its answer is there. */
  answered(id: string, points: number): Promise<unknown>;
}

/** So long after it was taken a question may still leave. A question can be on its way for ten seconds, and after 75 it counts no longer. */
const LEAVES_WITHIN_MS = 4_000;

/**
 * This service's share of what one address may ask in a minute. Others ask from the same address, so it is a promise to them: everything
 * counts into it, whoever it is asked for, and it is never passed, also not across a crash and not while two copies run side by side.
 */
export class Share {
  constructor(
    readonly perMinute: number,
    private readonly count: Count,
    private readonly now: () => number = () => performance.now(),
  ) {}

  async take(points: number): Promise<{ ok: true; booked: Booked } | { ok: false; retryInMs: number }> {
    const began = this.now();
    const taken = await this.count.take(points, this.perMinute);
    if ('retryInMs' in taken) return { ok: false, retryInMs: taken.retryInMs };
    // It took too long to be written down. What was taken is lost, which is not too much but too little.
    if (this.now() - began > LEAVES_WITHIN_MS) return { ok: false, retryInMs: 1_000 };
    const { count } = this;
    let weight = points;
    return {
      ok: true,
      booked: {
        get weight() {
          return weight;
        },
        set weight(cost: number) {
          weight = cost;
          // If that fails, the most it can have cost goes on counting.
          void count.answered(taken.id, cost).catch(() => undefined);
        },
      },
    };
  }
}

/** Only in this process: for tests, and as long as nobody gives another one. */
export function countHere(now: () => number = () => performance.now()): Count {
  let rows: { id: string; at: number; points: number }[] = [];
  let ids = 0;
  return {
    take: async (points, perMinute) => {
      rows = rows.filter((r) => r.at > now() - 61_000);
      let over = rows.reduce((sum, r) => sum + r.points, 0) + points - perMinute;
      if (over <= 0) {
        rows.push({ id: String((ids += 1)), at: now(), points });
        return { id: String(ids) };
      }
      for (const r of rows) if ((over -= r.points) <= 0) return { retryInMs: Math.max(1, r.at + 61_000 - now()) };
      return { retryInMs: 61_000 };
    },
    answered: async (id, points) => {
      const row = rows.find((r) => r.id === id);
      if (row) row.points = points;
    },
  };
}
