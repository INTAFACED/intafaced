import { displayAmount, parseAmount } from '../../../shared/money';
import { SendReviewSheet } from '../screen/desk/SendReviewSheet';
import { ReviewRows } from '../screen/futures/ProtectReview';
import type { VenuePosition, VenuePositionMode } from '../venue-api';
import { useSendReview } from '../venue/use-send-review';
import { knownText, useVenueApi } from '../venue/VenueKit';
import { venueCopy } from '../venue/venue-copy';
import { positionsCopy } from './positions-copy';
import { deskName } from '../venue/desk-name';

interface OnVenue {
  readonly owner: string;
  readonly venue: { readonly id: string; readonly name: string };
}

export interface PositionMove {
  readonly symbol: string;
  readonly subAccount: string;
  readonly name: string;
  readonly direction: 'into_sub_account' | 'out_of_sub_account';
}
interface MoveFacts {
  readonly move: PositionMove;
  readonly position: VenuePosition;
  readonly asOf: string;
}

export function usePositionMoveReview({ owner, venue: on, send }: OnVenue & { send: (move: PositionMove) => Promise<void> }) {
  const { t } = positionsCopy.useCopy();
  const { t: v } = venueCopy.useCopy();
  const venue = useVenueApi();
  const factsOf = async (move: PositionMove): Promise<MoveFacts | { why: string }> => {
    const from = move.direction === 'out_of_sub_account' ? { subAccount: move.subAccount } : {};
    const read = await venue.positions(owner, undefined, { venueId: on.id, ...from });
    if (!read.ok) return { why: t('closeNoAnswer') };
    const position = read.data.value.find((one) => one.symbol === move.symbol && parseAmount(one.size) > 0n);
    return position ? { move, position, asOf: read.data.asOf } : { why: t('positionMoveEmpty') };
  };
  const review = useSendReview<PositionMove, MoveFacts>({
    scope: `position-move:${owner}:${on.id}`,
    read: async (move) => {
      const facts = await factsOf(move);
      return 'why' in facts ? { ok: false, why: facts.why } : { ok: true, value: facts };
    },
    check: async (was) => {
      const now = await factsOf(was.move);
      if ('why' in now) return now;
      return now.position.side === was.position.side && parseAmount(now.position.size) === parseAmount(was.position.size)
        ? 'same'
        : 'changed';
    },
    send: ({ move }) => send(move),
    noAnswer: t('closeNoAnswer'),
  });
  const facts = review.shown;
  const sidesOf = ({ direction, name }: PositionMove) =>
    direction === 'into_sub_account' ? [t('mainAccount'), name] : [name, t('mainAccount')];
  return {
    ask: (move: PositionMove) => void review.open(move),
    busy: review.stage !== 'idle',
    problem: facts ? null : review.problem,
    sheet: facts ? (
      <SendReviewSheet
        review={review}
        testId="position-move-review"
        title={t('positionMoveReview', { symbol: deskName(facts.move.symbol), venue: on.name })}
        confirmLabel={t('moveConfirm')}
        asOf={facts.asOf}
      >
        <ReviewRows
          rows={[
            [
              'position',
              t('positionMovePick'),
              `${t(`side_${facts.position.side}`)} ${displayAmount(facts.position.size)} ${deskName(facts.position.symbol)}`,
              facts.position.size,
            ],
            ['margin', t('positionMoveMargin'), displayAmount(facts.position.margin), facts.position.margin],
            ['liquidation-now', t('marginLiquidation'), knownText(v, facts.position.liquidationPrice)],
            ['from', t('moveFrom'), sidesOf(facts.move)[0]!],
            ['to', t('moveTo'), sidesOf(facts.move)[1]!],
          ]}
        />
        <p data-testid="position-move-exits">{t('positionMoveExits', { venue: on.name })}</p>
      </SendReviewSheet>
    ) : null,
  };
}

export interface ModeChange {
  readonly symbol: string;
  readonly mode: VenuePositionMode;
}
interface ModeFacts {
  readonly change: ModeChange;
  readonly now: VenuePositionMode;
  readonly asOf: string;
}

export function usePositionModeReview({ owner, venue: on, send }: OnVenue & { send: (change: ModeChange) => Promise<void> }) {
  const { t } = positionsCopy.useCopy();
  const venue = useVenueApi();
  const nameOf = (mode: VenuePositionMode) => t(mode === 'hedge' ? 'modeHedge' : 'modeOneWay');
  const factsOf = async (change: ModeChange): Promise<ModeFacts | { why: string }> => {
    const read = await venue.positionMode(owner, { symbol: change.symbol, venueId: on.id });
    if (!read.ok) return { why: t('modeNotKnown', { venue: on.name, detail: read.message }) };
    if (read.data.value === change.mode)
      return { why: `${t('modeNow', { symbol: deskName(change.symbol), venue: on.name })} ${nameOf(change.mode)}` };
    return { change, now: read.data.value, asOf: read.data.asOf };
  };
  const review = useSendReview<ModeChange, ModeFacts>({
    scope: `position-mode:${owner}:${on.id}`,
    read: async (change) => {
      const facts = await factsOf(change);
      return 'why' in facts ? { ok: false, why: facts.why } : { ok: true, value: facts };
    },
    check: async (was) => {
      const now = await factsOf(was.change);
      return 'why' in now ? now : 'same';
    },
    send: ({ change }) => send(change),
    noAnswer: t('modeNotKnown', { venue: on.name, detail: '' }),
  });
  const facts = review.shown;
  return {
    ask: (change: ModeChange) => void review.open(change),
    busy: review.stage !== 'idle',
    problem: facts ? null : review.problem,
    sheet: facts ? (
      <SendReviewSheet
        review={review}
        testId="position-mode-review"
        title={t('modeReview', { symbol: deskName(facts.change.symbol), venue: on.name })}
        confirmLabel={t('modeConfirm')}
        asOf={facts.asOf}
      >
        <ReviewRows
          rows={[
            ['mode-now', t('modeReviewNow'), nameOf(facts.now), facts.now],
            ['mode-after', t('modeReviewAfter'), nameOf(facts.change.mode), facts.change.mode],
          ]}
        />
        <p className="lt-hint">{t('modeHedgeNote', { venue: on.name })}</p>
      </SendReviewSheet>
    ) : null,
  };
}
