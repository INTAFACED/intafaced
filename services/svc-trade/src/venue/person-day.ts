import { add, isNegative, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { hasSubAccountReads, type UserVenue, type UserVenueAccount } from '@intafaced/venue-contracts';
import { DayCounter, DayUnreadError, type DayPosition } from './daily-loss.js';

const lossOf = (result: Amount): Amount => (isNegative(result) ? sub(ZERO, result) : ZERO);

/**
 * A day of the whole person: the account they trade by hand and every one beside it, where strategies trade. A daily limit is one number for
 * everything that is theirs, so whichever account is asked about, this is the answer. What moves between their accounts is no result on any of
 * them. One account that can't be read leaves the sum unknown, and this throws.
 */
export class PersonDayCounter extends DayCounter {
  override async count(venue: UserVenue, account: UserVenueAccount, read: Parameters<DayCounter['count']>[2]) {
    if (!hasSubAccountReads(venue)) return super.count(venue, account, read);
    const main: UserVenueAccount = { ...account, subAccount: null };
    const accounts = async () => (await venue.subAccounts(main)).value.map((one) => one.subAccount);
    const beside = await accounts();
    const { practicePositions, ...plain } = read;
    // Positions that were read before belong to the account they were read from. The others are read here.
    const isHere = (subAccount: string | null) => subAccount?.toLowerCase() === account.subAccount?.toLowerCase();
    const one = (subAccount: string | null) =>
      super.count(venue, { ...main, subAccount }, practicePositions && isHere(subAccount) ? read : plain);
    const [here, ...others] = await Promise.all([account.subAccount, ...[null, ...beside].filter((id) => !isHere(id))].map(one));
    // An account opened in between may have traded already.
    if (!here || (await accounts()).length !== beside.length)
      throw new DayUnreadError('unread', 'an account was opened while the day was read');
    const elsewhere = others.reduce((sum, { result }) => add(sum, result), ZERO);
    const result = add(here.result, elsewhere);
    const { resultAt, lossAt: _lossAt, ...rest } = here;
    return {
      ...rest,
      result,
      loss: lossOf(result),
      alone: others.length === 0,
      asOf: new Date(Math.min(here.asOf.getTime(), ...others.map(({ asOf }) => asOf.getTime()))),
      // Positions of one account say nothing about what the others lose by then, so with others beside it nobody counts on from this one.
      ...(resultAt && others.length === 0 && { resultAt, lossAt: (positions: readonly DayPosition[]) => lossOf(resultAt(positions)) }),
    };
  }
}
