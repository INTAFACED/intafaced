/**
 * How a group's leader trades, for its page. From what the exchange lists of the leader's own wallet and by the sums of the trade journal: every trade that
 * closed in the last 90 days counts, whoever asks can't choose the days, and what stands outside the count is said beside it.
 */
import { GROUP_RESULTS_DAYS, GROUP_RESULTS_LISTED, type GroupResults } from '@intafaced/contracts/trade-group-page';
import { add, compare, formatAmount, isZero, max, min, sub, sum, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenue, UserVenueAccount } from '@intafaced/venue-contracts';
import { fundingFor, fundingInDollars, fundingOrUnknown, resultOf, tradesOfAccount } from '../venue/trade-journal.js';

const DAY_MS = 86_400_000;
/** External: Hyperliquid, "userFillsByTime": only the 10,000 most recent fills are available. What is older is then missing without a word. */
const FILLS_LISTED = 10_000;

export type ResultsVenue = Pick<UserVenue, 'venue' | 'markets' | 'fills' | 'positions' | 'fundingPayments'>;

export async function readGroupResults(venue: ResultsVenue, account: UserVenueAccount, now: Date): Promise<GroupResults> {
  // Whole days in UTC, today among them: a day's funding comes as one sum too.
  const first = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS - (GROUP_RESULTS_DAYS - 1) * DAY_MS);
  const [markets, fills, positions, paid] = await Promise.all([
    venue.markets(null),
    venue.fills(account, first),
    venue.positions(account),
    fundingOrUnknown(venue.fundingPayments?.bind(venue), account, first),
  ]);
  const earliest = fills.value.reduce((at, f) => Math.min(at, f.filledAt.getTime()), now.getTime());
  const from = fills.value.length >= FILLS_LISTED ? new Date(earliest) : first;
  const { perps, done, windows, rest } = tradesOfAccount(markets.value, fills.value, positions.value);
  const funding = paid?.value.filter((f) => perps.has(f.symbol) && f.periodAt.getTime() >= from.getTime()) ?? null;

  const trades = done
    .map((trip) => {
      const own = fundingFor(
        trip,
        funding,
        windows.filter((w) => w.symbol === trip.symbol && w.id !== trip.tradeId),
      ).amount;
      const { beforeFunding } = resultOf(trip.parts);
      return { trip, funding: own, net: beforeFunding === null || own === null ? null : add(beforeFunding, own) };
    })
    .sort((a, b) => b.trip.closedAt.getTime() - a.trip.closedAt.getTime());
  const nets = trades.flatMap((t) => (t.net === null ? [] : [t.net]));
  const [gains, losses] = [nets.filter((n) => compare(n, ZERO) > 0), nets.filter((n) => compare(n, ZERO) < 0)];

  const days = new Map<string, { closed: number; unknown: number; net: Amount }>();
  for (const { trip, net } of trades.toReversed()) {
    const day = trip.closedAt.toISOString().slice(0, 10);
    const so = days.get(day) ?? { closed: 0, unknown: 0, net: ZERO };
    days.set(day, { closed: so.closed + 1, unknown: so.unknown + (net === null ? 1 : 0), net: add(so.net, net ?? ZERO) });
  }

  const open = positions.value.filter((p) => perps.has(p.symbol) && !isZero(p.size));
  // All funding of this time but what the counted trades paid. In another coin than dollars, or where a day's sum can't be shared out, nobody can say.
  const allFunding = funding === null ? null : fundingInDollars(funding);
  const theirs = trades.some((t) => t.funding === null) ? null : sum(trades.map((t) => t.funding ?? ZERO));
  const restBefore = resultOf(rest).beforeFunding;
  const taken = restBefore === null || allFunding === null || theirs === null ? null : add(restBefore, sub(allFunding, theirs));

  return {
    venue: venue.venue.displayName,
    from: from.toISOString(),
    asOf: fills.asOf.toISOString(),
    closed: trades.length,
    won: gains.length,
    lost: losses.length,
    even: nets.length - gains.length - losses.length,
    unknown: trades.length - nets.length,
    net: formatAmount(sum(nets)),
    gains: formatAmount(sum(gains)),
    losses: formatAmount(sum(losses)),
    best: nets.length === 0 ? null : formatAmount(nets.reduce(max)),
    worst: nets.length === 0 ? null : formatAmount(nets.reduce(min)),
    rest: {
      open: open.length,
      earlier: windows.filter((w) => w.id === null && Number.isFinite(w.closedAt)).length,
      taken: taken === null ? null : formatAmount(taken),
      running: formatAmount(sum(open.map((p) => p.unrealisedPnl))),
    },
    days: [...days].map(([day, { closed, unknown, net }]) => ({ day, closed, unknown, net: formatAmount(net) })),
    trades: trades.slice(0, GROUP_RESULTS_LISTED).map(({ trip, net }) => ({
      market: trip.symbol,
      side: trip.side,
      openedAt: trip.openedAt.toISOString(),
      closedAt: trip.closedAt.toISOString(),
      net: net === null ? null : formatAmount(net),
    })),
  };
}
