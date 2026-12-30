import { Refusal } from '../errors.js';

/** Counts requests that cost something at the node or at CoW, for one person and for everybody, minute by minute. */
export class Limits {
  private minute = 0;
  private all = 0;
  private readonly people = new Map<string, number>();

  constructor(
    private readonly each: number,
    private readonly together: number,
    private readonly clock: () => number = Date.now,
  ) {}

  spend(person: string): void {
    const minute = Math.floor(this.clock() / 60_000);
    if (minute !== this.minute) {
      this.minute = minute;
      this.all = 0;
      this.people.clear();
    }
    const mine = this.people.get(person) ?? 0;
    if (mine >= this.each || this.all >= this.together)
      throw new Refusal('onchain_desk.too_many_requests', 'Too many requests. Wait a minute and try again.');
    this.people.set(person, mine + 1);
    this.all++;
  }
}
