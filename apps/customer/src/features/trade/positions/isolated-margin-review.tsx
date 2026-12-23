import { coinName } from '@intafaced/contracts/coin-name';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { SendReviewSheet } from '../screen/desk/SendReviewSheet';
import { ReviewRows, type ReviewRow } from '../screen/futures/ProtectReview';
import type { VenueIsolatedMargin } from '../venue-api';
import { useSendReview } from '../venue/use-send-review';
import { knownText, useVenueApi } from '../venue/VenueKit';
import { venueCopy } from '../venue/venue-copy';
import { positionsCopy } from './positions-copy';
import { deskName } from '../venue/desk-name';

export interface MarginChange {
  readonly direction: 'add' | 'remove';
  readonly amount: string;
}
interface MarginFacts {
  readonly change: MarginChange;
  readonly now: VenueIsolatedMargin;
  readonly asOf: string;
}

export function useIsolatedMarginReview({
  owner,
  symbol,
  venue: on,
  send,
}: {
  owner: string;
  symbol: string;
  venue: { readonly id: string; readonly name: string };
  send: (change: MarginChange) => Promise<void>;
}) {
  const { t } = positionsCopy.useCopy();
  const { t: v } = venueCopy.useCopy();
  const venue = useVenueApi();
  const factsOf = async (change: MarginChange): Promise<MarginFacts | { why: string }> => {
    const read = await venue.isolatedMargin(owner, { symbol, venueId: on.id });
    if (!read.ok) return { why: t('marginReviewUnread', { venue: on.name }) };
    const now = read.data.value;
    const most = change.direction === 'add' ? now.free : now.removable;
    if (parseAmount(change.amount) > parseAmount(most))
      return {
        why: t(change.direction === 'add' ? 'marginAboveFree' : 'marginAboveRemovable', {
          venue: on.name,
          most: displayAmount(most),
          asset: coinName(now.asset),
        }),
      };
    return { change, now, asOf: read.data.asOf };
  };
  const review = useSendReview<MarginChange, MarginFacts>({
    scope: `isolated-margin:${owner}:${on.id}:${symbol}`,
    read: async (change) => {
      const facts = await factsOf(change);
      return 'why' in facts ? { ok: false, why: facts.why } : { ok: true, value: facts };
    },
    check: async (was) => {
      const now = await factsOf(was.change);
      return 'why' in now ? now : 'same';
    },
    send: ({ change }) => send(change),
    noAnswer: t('marginReviewUnread', { venue: on.name }),
  });
  const facts = review.shown;
  const rowsOf = ({ change, now }: MarginFacts): ReviewRow[] => {
    const signed = change.direction === 'add' ? parseAmount(change.amount) : -parseAmount(change.amount);
    const after = formatAmount(parseAmount(now.margin) + signed);
    const free = formatAmount(parseAmount(now.free) - signed);
    const figure = (value: string) => `${displayAmount(value)} ${coinName(now.asset)}`;
    return [
      ['change', t(change.direction === 'add' ? 'marginAdd' : 'marginRemove'), figure(change.amount), change.amount],
      ['margin-now', t('marginNow'), figure(now.margin), now.margin],
      ['margin-after', t('marginReviewAfter'), figure(after), after],
      ['free-after', t('marginReviewFree'), figure(free), free],
      ['liquidation-now', t('marginLiquidation'), knownText(v, now.liquidationPrice)],
    ];
  };
  return {
    ask: (change: MarginChange) => void review.open(change),
    busy: review.stage !== 'idle',
    problem: facts ? null : review.problem,
    sheet: facts ? (
      <SendReviewSheet
        review={review}
        testId="isolated-margin-review"
        title={t(facts.change.direction === 'add' ? 'marginReviewAdd' : 'marginReviewRemove', {
          symbol: deskName(symbol),
          venue: on.name,
        })}
        confirmLabel={t(facts.change.direction === 'add' ? 'marginConfirmAdd' : 'marginConfirmRemove')}
        asOf={facts.asOf}
      >
        <ReviewRows rows={rowsOf(facts)} />
        <p data-testid="isolated-margin-moves">{t(facts.change.direction === 'add' ? 'marginAddMoves' : 'marginRemoveMoves')}</p>
      </SendReviewSheet>
    ) : null,
  };
}
