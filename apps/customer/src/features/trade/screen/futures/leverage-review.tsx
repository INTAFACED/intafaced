import { displayAmount, parseAmount } from '../../../../shared/money';
import { leverageTimes, type VenueApi, type VenueMarginMode } from '../../venue-api';
import { SendReviewSheet } from '../desk/SendReviewSheet';
import { useSendReview } from '../../venue/use-send-review';
import { useVenueApi } from '../../venue/VenueKit';
import { marginReviewCopy } from './margin-review-copy';
import { ReviewRows, type ReviewRow } from './ProtectReview';

export interface LeverageAsk {
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
}
type Change = Extract<Awaited<ReturnType<VenueApi['leverageChange']>>, { ok: true }>['data'];
interface LeverageFacts {
  readonly ask: LeverageAsk;
  readonly change: Change | null;
}

const holdsNothing = (change: Change) => parseAmount(change.value.positionSize) === 0n;

export function useLeverageReview({
  owner,
  symbol,
  venueId,
  mayHold,
  alwaysAsks = false,
  refusal,
  sign,
}: {
  owner: string;
  symbol: string;
  venueId?: string;
  mayHold: boolean;
  alwaysAsks?: boolean;
  refusal?: (read: { readonly code?: string; readonly message: string }) => string;
  sign: (ask: LeverageAsk) => Promise<void>;
}) {
  const { t } = marginReviewCopy.useCopy();
  const venue = useVenueApi();
  const changeOf = async (ask: LeverageAsk): Promise<{ change: Change | null } | { why: string }> => {
    const read = await venue.leverageChange(owner, { symbol, ...ask, ...(venueId ? { venueId } : {}) });
    if (read.ok) return { change: read.data };
    if (refusal) return { why: refusal(read) };
    return read.code === 'trade.venue.not_offered' ? { change: null } : { why: t('Leverage unread') };
  };
  const review = useSendReview<LeverageAsk, LeverageFacts>({
    scope: `leverage:${owner}:${venueId ?? ''}:${symbol}`,
    read: async (ask) => {
      const now = await changeOf(ask);
      if ('why' in now) return { ok: false, why: now.why };
      if (!alwaysAsks && (now.change ? holdsNothing(now.change) : !mayHold)) {
        await sign(ask);
        return { ok: true, value: null };
      }
      return { ok: true, value: { ask, change: now.change } };
    },
    check: async (was) => {
      const now = await changeOf(was.ask);
      if ('why' in now) return now;
      return now.change?.value.positionSize === was.change?.value.positionSize ? 'same' : 'changed';
    },
    send: ({ ask }) => sign(ask),
    noAnswer: t('Leverage unread'),
  });
  const facts = review.shown;
  const rows = ({ ask, change }: LeverageFacts): ReviewRow[] => [
    [
      'setting',
      t('Leverage setting'),
      t('Leverage value', { times: String(leverageTimes(ask.leverageBps)), mode: t(`mode_${ask.marginMode}`) }),
      String(ask.leverageBps),
    ],
    ...(change
      ? ([
          ['position', t('Leverage position'), displayAmount(change.value.positionSize), change.value.positionSize],
          ['margin-now', t('Leverage now'), displayAmount(change.value.marginNow), change.value.marginNow],
          ['margin-after', t('Leverage after'), displayAmount(change.value.marginAfter), change.value.marginAfter],
        ] as const)
      : []),
  ];
  const moved = (change: Change) => {
    const difference = parseAmount(change.value.difference);
    if (difference === 0n) return t('Leverage same');
    return difference < 0n
      ? t('Leverage releases', { amount: displayAmount(change.value.difference.replace('-', '')) })
      : t('Leverage posts', { amount: displayAmount(change.value.difference) });
  };
  return {
    ask: (ask: LeverageAsk) => void review.open(ask),
    busy: review.stage !== 'idle',
    problem: facts ? null : review.problem,
    sheet: facts ? (
      <SendReviewSheet
        review={review}
        testId="leverage-review"
        title={t('Leverage title', { symbol })}
        confirmLabel={t('Leverage confirm')}
        asOf={facts.change?.asOf ?? null}
      >
        <ReviewRows rows={rows(facts)} />
        <p data-testid="leverage-review-moves">{facts.change ? moved(facts.change) : t('Leverage unstated')}</p>
      </SendReviewSheet>
    ) : null,
  };
}
