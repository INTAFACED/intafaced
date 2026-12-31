import { AT_ONCE_MS, within } from './history.js';
import type { Listed, Venue } from './venue.js';

/** The names of all markets there are, so that somebody can write any of them. A coin that was listed today is known minutes later. */
export class Coins {
  private known: readonly string[] = [];
  private widest: Listed['widestStops'] = {};
  private reading: Promise<void> | null = null;

  constructor(
    private readonly venue: Pick<Venue, 'coins'>,
    /** The names we have from before. */
    private readonly before: () => Promise<readonly string[]>,
    private readonly log: (message: string, detail: unknown) => void,
  ) {}

  /** Whoever wrote an idea does not wait for the exchange: it is the last list, or the names from before while there is none. */
  async listed(): Promise<readonly string[]> {
    if (this.known.length === 0) await within(AT_ONCE_MS, this.read());
    return this.known.length > 0 ? this.known : this.before();
  }

  /** In percent, for a market where a wider stop would come after the exchange has closed the trade by force. Null: any stop holds, or nobody has said. */
  widestStop(coin: string): string | null {
    return this.widest[coin] ?? null;
  }

  /** Asked again every few minutes. An empty list is that of an exchange that has just started. */
  async read(): Promise<void> {
    this.reading ??= this.venue
      .coins()
      .then(
        ({ coins, widestStops }) => {
          if (coins.length > 0) [this.known, this.widest] = [coins, widestStops];
        },
        (error: unknown) => this.log('the list of coins was not read', error instanceof Error ? error.message : String(error)),
      )
      .finally(() => (this.reading = null));
    return this.reading;
  }
}
