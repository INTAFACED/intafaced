import { num } from '../../../../data/figures';
import type { ProtectionRequest, ProtectionView, VenueMarket, VenuePosition } from '../../venue-api';
import { SendReviewSheet } from '../desk/SendReviewSheet';
import type { SendReview } from '../../venue/use-send-review';
import { lateStop } from './exit-figures';
import { LateStop } from './late-stop';
import { LostStops } from './LostStops';
import type { CancelTerms, StopLost } from './stop-cover';
import { venueProtectCopy } from './venue-protect-copy';
import { coverage, stopStandsAt } from './venue-protect-logic';
import { deskName } from '../../venue/desk-name';

export type ReviewRow = readonly [line: string, label: string, value: string, data?: string];

export interface ArmFacts {
  readonly request: ProtectionRequest;
  readonly where: 'venue' | 'engine';
  readonly position: VenuePosition | null;
  readonly readAt: string;
  /** The stops this one takes the place of. Each is cancelled once it rests. */
  readonly goes?: readonly ProtectionView[];
  /** The one asked for rests already, so only `goes` are left to cancel. */
  readonly stands?: boolean;
  /** The venue's client id of the one that rests already. */
  readonly standsAs?: string | null;
  /** The prices of the stops that were placed somewhere else and rest beside this one. */
  readonly stays?: readonly string[];
  readonly beside?: boolean;
}

export interface MoveFacts {
  readonly protection: ProtectionView;
  readonly request: ProtectionRequest & { readonly triggerPrice: string };
  readonly position: VenuePosition | null;
  readonly readAt: string;
}

export interface DropFacts {
  readonly protection: ProtectionView;
  readonly position: VenuePosition | null;
  readonly lost: readonly StopLost[];
  readonly terms: CancelTerms;
  readonly readAt: string;
}

export interface RevokeFacts {
  /** How much on their coins signs with this permission: it ends too. */
  readonly others: number;
  /** Stops and targets of entries that haven't filled: nobody sets them without it. */
  readonly waiting: number;
  readonly ends: readonly ProtectionView[];
  readonly lost: readonly StopLost[];
  readonly readAt: string;
}

export function ReviewRows({ rows }: { rows: readonly ReviewRow[] }) {
  return (
    <dl className="lt-kv">
      {rows.map(([line, label, value, data]) => (
        <div key={line}>
          <dt>{label}</dt>
          <dd className="lt-num" data-line={line} data-value={data}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

type PT = ReturnType<typeof venueProtectCopy.useCopy>['t'];

export type ReviewedMarket = Pick<VenueMarket, 'symbol' | 'baseAsset' | 'quoteAsset'> & Partial<Pick<VenueMarket, 'tickSize'>>;

function useWords(market: ReviewedMarket) {
  const { t } = venueProtectCopy.useCopy();
  const price = (value: string) => `${num.exact(value)} ${market.quoteAsset}`.trim();
  const size = (value: string) => `${num.exact(value)} ${deskName(market.baseAsset)}`;
  const order = (side: 'buy' | 'sell', quantity: string) =>
    t('Review order value', { side: t(`order_side_${side}`), size: size(quantity) });
  const held = (position: VenuePosition | null): ReviewRow =>
    position
      ? ['position', t('Review position'), `${sideWords(t, position.side)} ${size(position.size)}`, position.size]
      : ['position', t('Review position'), t('Review no position'), ''];
  const mark = (position: VenuePosition | null): ReviewRow[] =>
    position ? [['mark', t('Review mark'), price(position.markPrice), position.markPrice]] : [];
  return { t, price, size, order, held, mark };
}

const sideWords = (t: PT, side: 'long' | 'short') => t(`side_${side}`);
const signerWhere = (rests: 'venue' | 'engine') => (rests === 'venue' ? 'trading session' : 'wallet or engine');

export function ArmReview<A>({
  review,
  shown,
  market,
  note,
}: {
  review: SendReview<A, ArmFacts>;
  shown: ArmFacts;
  market: ReviewedMarket;
  note?: string;
}) {
  const { t, price, size, order, held, mark } = useWords(market);
  const { request, position, where, goes = [], stands = false, stays = [] } = shown;
  const stop = stopStandsAt(request, position);
  const covers = position ? coverage(request.quantity, position.size) : null;
  const rows: ReviewRow[] = [
    ['kind', t('Review kind'), t(`kind_${request.kind}`), request.kind],
    ['order', t('Review order'), order(request.side, request.quantity), request.quantity],
    ...(request.triggerPrice ? [['trigger', t('Trigger price'), price(request.triggerPrice), request.triggerPrice] as const] : []),
    ...(request.limitPrice ? [['limit', t('Limit price'), price(request.limitPrice), request.limitPrice] as const] : []),
    ...(request.trailingDistance
      ? [['trailing', t('Trailing distance'), price(request.trailingDistance), request.trailingDistance] as const]
      : []),
    ['judged', t('Trigger source'), t(`judged_${request.triggerSource}`), request.triggerSource],
    ['rests', t('Review rests'), t(`where_${where}`), where],
    held(position),
    ...(covers
      ? [
          [
            'covers',
            t('Review covers'),
            covers.whole ? t('Covers whole') : t('Covers part', { covers: covers.covers, of: covers.of, rest: covers.rest }),
            covers.whole ? 'whole' : 'part',
          ] as const,
        ]
      : []),
    ...goes.map((old): ReviewRow => {
      const at = old.triggerPrice ?? old.currentTrigger;
      const words = { size: size(old.quantity), price: at ? price(at) : t(`kind_${old.kind}`).toLowerCase() };
      return [`goes:${old.id}`, t('Review goes'), t(at ? 'Review goes value' : 'Review goes other', words), at ?? ''];
    }),
    ...(stays.length > 0
      ? [['stays', t('Review stays'), t('Review stays value', { prices: stays.map(price).join(', ') }), stays.join()] as const]
      : []),
    ...mark(position),
  ];
  const moves = goes.length > 0;
  const words = { kind: t(`kind_${request.kind}`), symbol: deskName(market.symbol) };
  return (
    <SendReviewSheet
      review={review}
      testId="protect-arm-review"
      title={t(moves ? 'Move review title' : 'Arm review title', words)}
      confirmLabel={t(moves ? 'Move confirm' : 'Arm confirm')}
      asOf={shown.readAt}
      note={moves ? t(stands ? 'Stands review note' : 'Move review note', { count: goes.length }) : note}
      signedBy={signerWhere(where)}
      warned={position !== null && lateStop(position, stop)}
    >
      <LateStop held={position} stop={stop} tick={market.tickSize} />
      <ReviewRows rows={rows} />
    </SendReviewSheet>
  );
}

export function MoveReview<A>({ review, shown, market }: { review: SendReview<A, MoveFacts>; shown: MoveFacts; market: VenueMarket }) {
  const { t, price, order, held, mark } = useWords(market);
  const { protection: p, request, position } = shown;
  const { triggerPrice: to, limitPrice: limit, quantity: size } = request;
  const rows: ReviewRow[] = [
    ['kind', t('Review kind'), t(`kind_${p.kind}`), p.kind],
    ...(p.triggerPrice ? [['from', t('Review trigger now'), price(p.triggerPrice), p.triggerPrice] as const] : []),
    ['to', t('Move to'), price(to), to],
    ...(limit ? [['limit', t('Review new limit'), price(limit), limit] as const] : []),
    ['order', t('Review order'), order(p.side, size), size],
    ['judged', t('Trigger source'), t(`judged_${p.triggerSource}`), p.triggerSource],
    held(position),
    ...mark(position),
  ];
  return (
    <SendReviewSheet
      review={review}
      testId="protect-move-review"
      title={t('Move review title', { kind: t(`kind_${p.kind}`), symbol: deskName(market.symbol) })}
      confirmLabel={t('Move confirm')}
      asOf={shown.readAt}
      note={t('Move review note', { count: 1 })}
    >
      <LateStop held={position} stop={stopStandsAt(request, position)} tick={market.tickSize} />
      <ReviewRows rows={rows} />
    </SendReviewSheet>
  );
}

export function DropReview<A>({ review, shown, market }: { review: SendReview<A, DropFacts>; shown: DropFacts; market: ReviewedMarket }) {
  const { t, price, order, held, mark } = useWords(market);
  const { protection: p, position, lost } = shown;
  const trigger = p.currentTrigger ?? p.triggerPrice;
  const rows: ReviewRow[] = [
    ['kind', t('Review kind'), t(`kind_${p.kind}`), p.kind],
    ...(trigger ? [['trigger', t('Review trigger now'), price(trigger), trigger] as const] : []),
    ['order', t('Review order'), order(p.side, p.quantity), p.quantity],
    held(position),
    ...mark(position),
  ];
  return (
    <SendReviewSheet
      review={review}
      testId="protect-cancel-review"
      title={t('Cancel review title', { kind: t(`kind_${p.kind}`).toLowerCase(), symbol: deskName(market.symbol) })}
      backLabel={t('Keep order')}
      confirmLabel={t('Cancel confirm')}
      asOf={shown.readAt}
      signedBy={signerWhere(p.restsOn)}
    >
      <LostStops lost={lost} unitOf={() => deskName(market.baseAsset)} />
      <ReviewRows rows={rows} />
    </SendReviewSheet>
  );
}

export function RevokeReview<A>({ review, shown }: { review: SendReview<A, RevokeFacts>; shown: RevokeFacts }) {
  const { t } = venueProtectCopy.useCopy();
  return (
    <SendReviewSheet
      review={review}
      testId="protect-revoke-review"
      title={t('Revoke review title')}
      confirmLabel={t('Revoke confirm')}
      asOf={shown.readAt}
      signedBy="wallet or engine"
    >
      <p>{shown.ends.length === 0 ? t('Revoke review none') : t('Revoke review orders', { count: shown.ends.length })}</p>
      {shown.others > 0 ? <p>{t('Revoke review others', { count: shown.others })}</p> : null}
      {shown.waiting > 0 ? <p>{t('Revoke review waiting', { count: shown.waiting })}</p> : null}
      <LostStops lost={shown.lost} />
      <ReviewRows
        rows={shown.ends.map((p) => [
          p.id,
          `${t(`kind_${p.kind}`)} ${deskName(p.symbol)}`,
          t('Review order value', { side: t(`order_side_${p.side}`), size: num.exact(p.quantity) }),
          p.quantity,
        ])}
      />
    </SendReviewSheet>
  );
}
