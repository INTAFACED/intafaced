/** The months that are over, as our service keeps them for this person and the account that stands here. */
import { KEPT_MONTHS_KEEP, KEPT_MONTHS_LIST, type KeptMonths } from '@intafaced/contracts/trade-kept-months-procedures';
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import * as account from '../account';
import { answered, api, owner, read, userId, venueStatus } from '../services';
import { derive, has, perKey, perLens, type Get, type Store } from '../store';
import { isUnconnected } from './copied';
import { NO_PINS, pinsOf, type Pins } from './months-shared';
import { isToldAgain } from './months-again';
import type { Months } from './months';

const EVERY_MS = 10 * 60_000;
/**
 * What is told the same way twice, this far apart, is kept, and then nothing changes it any more. Every list was read again in between (`MOVES_MS`), so one
 * that was late for the first look tells the second one something else.
 */
const TWICE_MS = 60_000;
const AGAIN_MS = 60_000;

/** Which of the person's accounts: another copy of an account is another one, and begins with months of its own. */
export const accountOf = (get: Get, address: string): string | null => {
  const { up } = get(venueStatus);
  const stands = get(account.standing(address));
  // only play money can have more than one behind an address, and its exchange says which with its first answer
  if (!up || (up.venue.practice && stands === null)) return null;
  return `${up.venue.id}:${address.toLowerCase()}:${stands ?? ''}`;
};
const readKey = (whose: string) => `next-months:${whose}`;
const lists = perKey((whose) =>
  read<{ value: KeptMonths; asOf: string }>(
    readKey(whose),
    async (signal) => {
      const page = await api.read().call(KEPT_MONTHS_LIST, { account: whose.slice(whose.indexOf(' ') + 1) }, { signal });
      return page.ok ? { ok: true, data: { value: page.data, asOf: new Date().toISOString() } } : page;
    },
    EVERY_MS,
    undefined,
    AGAIN_MS,
  ),
);

export interface Kept {
  /** The person and the account. */
  readonly whose: string;
  /** Null: our service doesn't answer, so nobody knows what it keeps. */
  readonly months: KeptMonths | null;
}
/** Null: nobody is signed in, or they have no wallet yet, or one that isn't connected for trading. */
export const keptMonths: Store<Kept | 'loading' | null> = derive((get) => {
  const [user, { address }] = [get(userId), get(owner)];
  if (user === null || address === null) return null;
  const one = accountOf(get, address);
  if (one === null) return isUnconnected(get) ? null : 'loading';
  const whose = `${user} ${one}`;
  const now = answered(get(lists(whose)));
  if (has(now)) return { whose, months: now.value };
  return now.missing === 'loading' ? 'loading' : { whose, months: null };
});

export const pins: Store<Pins | 'loading'> = derive((get) => {
  const now = get(keptMonths);
  return now === 'loading' ? now : now?.months ? pinsOf(now.months) : NO_PINS;
});

interface Told {
  readonly whose: string;
  readonly says: NonNullable<Months['next']>;
  readonly at: number;
}
const tolds = perLens((): { first: Told | null; busy: boolean } => ({ first: null, busy: false }));
/** Keeps what is over, once it was told the same way twice. What another device told first stands, and is read again from there. */
export function keep(whose: string, next: NonNullable<Months['next']>): void {
  const mine = tolds();
  if (mine.first?.whose !== whose || !isToldAgain(mine.first.says, next)) {
    mine.first = { whose, says: next, at: Date.now() };
    return;
  }
  if (mine.busy || Date.now() - mine.first.at < TWICE_MS) return;
  mine.busy = true;
  const input = { account: whose.slice(whose.indexOf(' ') + 1), opening: next.opening, months: next.months.slice(0, 24) };
  void api
    .read()
    .call(KEPT_MONTHS_KEEP, input)
    .catch(() => null)
    .then((done) => {
      mine.busy = false;
      // told anew after a while where it couldn't be kept
      mine.first = done?.ok ? null : { whose, says: next, at: Date.now() + AGAIN_MS };
      if (done?.ok) reloadVenueReads(readKey(whose));
    });
}
