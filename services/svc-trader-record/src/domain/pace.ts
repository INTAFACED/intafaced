/**
 * How long a record still takes. Nearly all of that is waiting for our share of the exchange's limit, so what is counted here is points: what
 * a record will still have to spend, as far as that is known by now.
 *
 * What a whole record cost at the real exchange: 592 points with 22 trades and one transfer, 1,887 with 240 trades, coins and funding.
 */
export const TYPICAL = { small: 600, middle: 1_900 } as const;
/** Taking the figures of the venue once more, with everything that is new since the last time. */
export const LOOK = 300;
/** So much of a share is used: a read that no longer fits into a minute waits for the next one. */
const USED = 0.8;
/** Reading what is new of an address that is followed. */
export const FOLLOWED = 85;

export class Pace {
  private readonly ahead = new Map<string, number>();
  constructor(private readonly perMinute: number | null) {}

  /** From here on it takes about so many points more. */
  expects(id: string, points: number): void {
    this.ahead.set(id, points);
  }
  paid(id: string, points: number): void {
    const left = this.ahead.get(id);
    if (left !== undefined) this.ahead.set(id, Math.max(0, left - points));
  }
  done(id: string): void {
    this.ahead.delete(id);
  }

  /** Whatever was counted for this address. */
  forget(address: string): void {
    for (const id of this.ahead.keys()) if (id === address || id.startsWith(`${address} `)) this.ahead.delete(id);
  }

  /**
   * Minutes until something that costs `points` is done, beside all that is going on. Whoever used the least goes first, so of others only
   * as much counts as they use meanwhile.
   */
  minutesFor(points: number, id?: string): number | null {
    if (this.perMinute === null) return null;
    const others = [...this.ahead].reduce((sum, [other, left]) => (other === id ? sum : sum + Math.min(left, points)), 0);
    return Math.max(1, Math.ceil((points + others) / (this.perMinute * USED)));
  }
  /** Whether another record is being made. What we read by ourselves for addresses that are followed goes by the address alone. */
  hasOthers(id: string): boolean {
    return [...this.ahead.keys()].some((other) => other !== id && other.includes(' '));
  }
  minutesLeft(id: string): number | null {
    return this.minutesFor(this.ahead.get(id) ?? TYPICAL.small, id);
  }
}
