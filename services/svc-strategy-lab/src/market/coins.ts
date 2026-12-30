import type { Venue } from './venue.js';

const FRESH_MS = 300_000;

/** The names of all markets there are, so that somebody can write any of them. A coin that was listed today is known minutes later. */
export class Coins {
  private known: readonly string[] = [];
  private readAt = 0;
  private reading: Promise<void> | null = null;

  constructor(
    private readonly venue: Pick<Venue, 'coins'>,
    private readonly log: (message: string, detail: unknown) => void,
  ) {}

  /** When the list cannot be read, the last one, or none: the reader of words knows the biggest coins by itself. */
  async listed(): Promise<readonly string[]> {
    if (Date.now() - this.readAt < FRESH_MS) return this.known;
    this.reading ??= this.venue
      .coins()
      .then(
        (coins) => {
          this.known = coins;
          this.readAt = Date.now();
        },
        (error: unknown) => this.log('the list of coins was not read', error instanceof Error ? error.message : String(error)),
      )
      .finally(() => (this.reading = null));
    await this.reading;
    return this.known;
  }
}
