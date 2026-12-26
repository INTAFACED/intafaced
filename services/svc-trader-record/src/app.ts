import { ticks } from './clock.js';
import type { Pace } from './domain/pace.js';
import type { Settings } from './env.js';
import type { Signer } from './files/sign.js';
import type { Sql } from './store/db.js';
import type { Reader, VenueClient } from './venue/client.js';
import { Markets } from './venue/markets.js';
import type { DayPrices } from './venue/proofs.js';

export interface Log {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

export interface App {
  readonly sql: Sql;
  readonly venue: VenueClient;
  readonly pace: Pace;
  readonly settings: Settings;
  readonly signer: Signer | null;
  /** Where people reach this service, without a trailing slash. The files name it. */
  readonly publicUrl: string;
  readonly log: Log;
  /** `beyond`: this list lacked something, so one that is kept from before will not do. */
  markets(venue: Reader, beyond?: Markets): Promise<Markets>;
  readonly prices: DayPrices;
}

/**
 * New markets appear all the time, so the list is read again every ten minutes, and when somebody has traded one that is not in it. A server
 * that is behind has a shorter one. That never takes the place of a longer one we know.
 */
export function marketsReader(): App['markets'] {
  let known: { readonly at: number; readonly markets: Promise<Markets>; list?: Markets } | undefined;
  let longest: Markets | undefined;
  return (venue, beyond) => {
    if (known === undefined || ticks() - known.at > 600_000 || (beyond !== undefined && known.list === beyond)) {
      const markets = Markets.read(venue).then((read) => (longest === undefined || read.size >= longest.size ? (longest = read) : longest));
      const mine: NonNullable<typeof known> = { at: ticks(), markets };
      known = mine;
      markets.then(
        (list) => (mine.list = list),
        // Nothing is kept of an answer that was not whole.
        () => (known = known === mine ? undefined : known),
      );
    }
    return known.markets;
  };
}
