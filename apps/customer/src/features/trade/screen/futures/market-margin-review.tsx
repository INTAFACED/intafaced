import { displayAmount, parseAmount } from '../../../../shared/money';
import { SendReviewSheet } from '../desk/SendReviewSheet';
import { useSendReview } from '../../venue/use-send-review';
import { useVenueApi } from '../../venue/VenueKit';
import { marginReviewCopy } from './margin-review-copy';
import { ReviewRows } from './ProtectReview';

export interface MarketMarginMove {
  readonly direction: 'into_market' | 'out_of_market';
  readonly amount: string;
}
interface MoveFacts {
  readonly move: MarketMarginMove;
  readonly free: string;
  readonly asOf: string;
}

export function useMarketMarginReview({
  owner,
  symbol,
  name,
  asset,
  send,
}: {
  owner: string;
  symbol: string;
  name: string;
  asset: string;
  send: (move: MarketMarginMove) => Promise<void>;
}) {
  const { t } = marginReviewCopy.useCopy();
  const venue = useVenueApi();
  const factsOf = async (move: MarketMarginMove): Promise<MoveFacts | { why: string }> => {
    const read = await venue.marketMargin(owner, symbol);
    if (!read.ok) return { why: t('Move unread') };
    const { free } = read.data.value;
    if (move.direction === 'out_of_market' && parseAmount(move.amount) > parseAmount(free))
      return { why: t('Move above free', { free: displayAmount(free), asset, name }) };
    return { move, free, asOf: read.data.asOf };
  };
  const review = useSendReview<MarketMarginMove, MoveFacts>({
    scope: `market-margin:${owner}:${symbol}`,
    read: async (move) => {
      const facts = await factsOf(move);
      return 'why' in facts ? { ok: false, why: facts.why } : { ok: true, value: facts };
    },
    check: async (was) => {
      const now = await factsOf(was.move);
      return 'why' in now ? now : 'same';
    },
    send: ({ move }) => send(move),
    noAnswer: t('Move unread'),
  });
  const facts = review.shown;
  const into = facts?.move.direction === 'into_market';
  return {
    ask: (move: MarketMarginMove) => void review.open(move),
    busy: review.stage !== 'idle',
    problem: facts ? null : review.problem,
    sheet: facts ? (
      <SendReviewSheet
        review={review}
        testId="market-margin-review"
        title={t(into ? 'Move title in' : 'Move title out', { asset, name })}
        about="change"
        confirmLabel={t('Move confirm')}
        asOf={facts.asOf}
        signedBy="wallet or engine"
      >
        <ReviewRows
          rows={[
            ['amount', t('Move amount'), `${displayAmount(facts.move.amount)} ${asset}`, facts.move.amount],
            ['from', t('Move from'), into ? t('Main account') : name, facts.move.direction],
            ['to', t('Move to'), into ? name : t('Main account'), facts.move.direction],
            ['free', t('Move free', { name }), `${displayAmount(facts.free)} ${asset}`, facts.free],
          ]}
        />
      </SendReviewSheet>
    ) : null,
  };
}
