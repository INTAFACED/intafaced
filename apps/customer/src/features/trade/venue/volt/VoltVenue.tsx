import { useReveal } from '../../../../shared/reveal';
import { useSyncExternalStore, type ReactNode } from 'react';
import { displayAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import { WalletProvider, usePolled } from '../../../protocol';
import type { LiquidationPrice, MaybeKnown, VenueOrder } from '../../venue-api';
import type { VenueMode } from '../../use-venue-mode';
import { venueCopy } from '../venue-copy';
import { VENUE_POLL_MS } from '../poll';
import { SETTLED_STATUSES, outcomeText, unknownText, useAsOfText, useVenueApi, word } from '../venue-words';
import type { ActionResult } from '../send-action';
import { arrivedNowhere, watchNeverArrived } from '../never-arrived';
import { shownOnDesk } from '../send-memory';
import { SessionStartHere } from '../VenueSession';

export function Known({
  value,
  render = (v) => displayAmount(v),
}: {
  value: MaybeKnown<string> | LiquidationPrice;
  render?: (v: string) => ReactNode;
}) {
  const { t } = venueCopy.useCopy();
  return <>{value.known ? render(value.value) : unknownText(t, value)}</>;
}

export function AsOfLine({ asOf }: { asOf: string | null }) {
  const text = useAsOfText();
  if (!asOf) return null;
  return (
    <p className="lt-hint" data-testid="venue-as-of">
      {text(asOf)}
    </p>
  );
}

export function VenueFrame({ mode, children }: { mode: Extract<VenueMode, { mode: 'on' }>; children: ReactNode }) {
  const status = mode.status;
  const chainId = status.available && status.chainId ? status.chainId : undefined;
  return (
    <WalletProvider chainId={chainId} scope="venue-desk">
      {children}
    </WalletProvider>
  );
}

export function ReadBack({
  owner,
  clientOrderId,
  onSettled,
  venueId,
  inView = false,
}: {
  owner: string;
  clientOrderId: string;
  onSettled?: (order: VenueOrder) => void;
  venueId?: string;
  /** Brings each new answer into view, for a line that can end below the edge of its panel. */
  inView?: boolean;
}) {
  const { t } = venueCopy.useCopy();
  const venue = useVenueApi();
  const read = usePolled(
    (signal) =>
      venueId ? venue.ordersByClientIdOn(venueId, owner, clientOrderId, signal) : venue.orderByClientId(owner, clientOrderId, signal),
    `rb:${venueId ?? ''}:${owner}:${clientOrderId}`,
    VENUE_POLL_MS,
  );
  const order = read.data?.value ?? null;
  const settled = order && SETTLED_STATUSES.includes(order.status) ? order : null;
  useWhenSet(settled, (order) => onSettled?.(order));
  useWhenSet(order, () => shownOnDesk(owner, clientOrderId));
  const reveal = useReveal<HTMLParagraphElement>(order?.status ?? (read.data ? 'missing' : 'checking'), { onMount: true });
  const line = inView ? reveal : undefined;
  if (!read.data)
    return (
      <p className="lt-hint" ref={line}>
        {t('Checking venue')}
      </p>
    );
  return (
    <p data-testid="venue-read-back" ref={line}>
      {order ? t('Read back', { status: word(t, 'status', order.status) }) : t('Read back missing')}
    </p>
  );
}

export function OutcomeLine({
  result,
  owner,
  venueId,
  approval,
  onSession,
}: {
  result: ActionResult | null;
  owner: string | null;
  venueId?: string;
  approval?: { confirm?: string };
  onSession?: () => void;
}) {
  const { t } = venueCopy.useCopy();
  const never = useSyncExternalStore(
    watchNeverArrived,
    () => result?.kind === 'unknown' && arrivedNowhere(result.clientOrderId),
    () => false,
  );
  if (!result) return null;
  return (
    <div role="status" data-testid="venue-outcome" data-code={result.kind === 'refused' ? (result.code ?? '') : undefined}>
      <p>{never ? t('Never arrived') : outcomeText(t, result, approval)}</p>
      {result.kind === 'unknown' && result.clientOrderId && owner && !never ? (
        <ReadBack owner={owner} clientOrderId={result.clientOrderId} {...(venueId ? { venueId } : {})} />
      ) : null}
      <SessionStartHere code={result.kind === 'refused' ? result.code : undefined} onLive={onSession} />
    </div>
  );
}
