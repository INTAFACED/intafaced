import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { bookFee } from './builder-fee-poster.js';
import type { BuilderFeeReconLine, BuilderFeeReconVenue } from './builder-fee-recon.js';
import type { BuilderFeeStore } from './builder-fee-store.js';

const amountOf = (line: BuilderFeeReconLine): Amount => parseAmount(line.venueAmount ?? '0');
const sum = (lines: readonly BuilderFeeReconLine[]): Amount => lines.reduce((total, one) => total + amountOf(one), 0n);

/**
 * The fees that the exchange charged on orders a restored database has forgotten. Nobody here knows those orders any more, and the exchange
 * doesn't say which app sent one. But it says what it owes us in all. Only when the unknown fees of one coin, each without what a leader got
 * of it, come to exactly what our books lack in it are they ours. By any other figure nothing is booked, and the difference stays a break that a person is told of.
 */
function forgotten(venue: ReadVenue, late: readonly BuilderFeeReconLine[], cameBackAt: Date): BuilderFeeReconLine[] {
  if (venue.venueTotals.state !== 'known') return [];
  return venue.venueTotals.rows.flatMap(({ assetId, venueEarned, ledgerEarned }) => {
    const of = (lines: readonly BuilderFeeReconLine[]) => lines.filter((one) => one.assetId === assetId);
    const unknown = of(venue.lines).filter((one) => one.status === 'not_our_order' && new Date(one.filledAt) < cameBackAt);
    const missing = parseAmount(venueEarned) - parseAmount(ledgerEarned) - sum(of(late));
    return missing > 0n && sum(unknown) === missing ? unknown : [];
  });
}

type ReadVenue = Extract<BuilderFeeReconVenue, { state: 'read' }>;

/**
 * Books what the comparison with the exchange found missing: a fee on an order of ours that was listed too late for the poster, which reads
 * on from its last fill, and after a comeback those on orders we have forgotten. Each goes under its fill's own key, so once.
 */
export async function bookFoundFees(
  deps: { readonly ledger: RecipePoster; readonly store: BuilderFeeStore; readonly now: () => Date; readonly cameBackAt: Date | null },
  venue: ReadVenue,
): Promise<{ readonly late: number; readonly forgotten: number }> {
  const late = venue.lines.filter((one) => one.status === 'not_in_ledger');
  const { cameBackAt } = deps;
  const lost = cameBackAt === null ? [] : forgotten(venue, late, cameBackAt);
  const booked = async (lines: readonly BuilderFeeReconLine[]) => {
    let count = 0;
    for (const line of lines) {
      const { fillId, assetId, userId } = line;
      if (userId === null) continue;
      const [owner = '', subAccount = null] = line.venueAccount.split('/');
      const account = { venueId: venue.venueId, owner, subAccount };
      const fee = { venueId: venue.venueId, fillId, userId, account, assetId, amount: amountOf(line), filledAt: new Date(line.filledAt) };
      if ((await bookFee(deps, fee)) === 'posted') count += 1;
    }
    return count;
  };
  return { late: await booked(late), forgotten: await booked(lost) };
}
