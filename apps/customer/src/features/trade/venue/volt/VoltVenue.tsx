/**
 * The venue parts the trade rooms on the kit share (intafaced issue 9564): the TEST label, a figure the venue may not
 * publish, the "as of" line, the wallet bar, and an action's outcome with its read-back. The same words and test ids as
 * `../VenueKit.tsx`, drawn only from the kit; the words and the logic are VenueKit's own, imported from it.
 */
import type { ReactNode } from 'react';
import { displayAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import { WalletProvider, usePolled } from '../../../protocol';
import type { LiquidationPrice, MaybeKnown, VenueOrder } from '../../venue-api';
import type { VenueMode } from '../../use-venue-mode';
import { venueCopy } from '../venue-copy';
import { VENUE_POLL_MS } from '../poll';
import { SETTLED_STATUSES, outcomeText, unknownText, useAsOfText, useVenueApi, word } from '../venue-words';
import type { ActionResult } from '../VenueKit';

/** The TEST label every venue figure carries while the venue is a TEST one. */
export function TestMark({ test }: { test: boolean }) {
  const { t } = venueCopy.useCopy();
  if (!test) return null;
  return (
    <span className="lt-test" data-testid="venue-test" title={t('Venue TEST note')}>
      {t('TEST')}
    </span>
  );
}

/**
 * A figure the venue may not publish: its value, or "not known", never 0; a liquidation price the venue gives none of
 * says so in words (`unknownText`, as VenueKit's `Known`).
 */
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

/** The wallet on the network the venue signs on (its status names it; the app's own chain otherwise). */
export function VenueFrame({ mode, children }: { mode: Extract<VenueMode, { mode: 'on' }>; children: ReactNode }) {
  const status = mode.status;
  const chainId = status.available && status.chainId ? status.chainId : undefined;
  return (
    <WalletProvider chainId={chainId} scope="venue-desk">
      {children}
    </WalletProvider>
  );
}

/**
 * Reads an order back by its client id until the venue names it, for an answer that was not definite. An order not found
 * yet is only that: it keeps being read, and nothing is sent again. `onSettled` hears the venue's own settled record.
 */
export function ReadBack({
  owner,
  clientOrderId,
  onSettled,
  venueId,
}: {
  owner: string;
  clientOrderId: string;
  onSettled?: (order: VenueOrder) => void;
  /** The venue the order was sent to (J-derivatives-28 routing); none is the primary venue. */
  venueId?: string;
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
  if (!read.data) return <p className="lt-hint">{t('Checking venue')}</p>;
  return (
    <p data-testid="venue-read-back">{order ? t('Read back', { status: word(t, 'status', order.status) }) : t('Read back missing')}</p>
  );
}

export function OutcomeLine({
  result,
  owner,
  venueId,
  approval,
}: {
  result: ActionResult | null;
  owner: string | null;
  venueId?: string;
  /** The result is the builder fee approval asked before an order, whose `confirm` button sends it. */
  approval?: { confirm?: string };
}) {
  const { t } = venueCopy.useCopy();
  if (!result) return null;
  return (
    <div role="status" data-testid="venue-outcome" data-code={result.kind === 'refused' ? (result.code ?? '') : undefined}>
      <p>{outcomeText(t, result, approval)}</p>
      {result.kind === 'unknown' && result.clientOrderId && owner ? (
        <ReadBack owner={owner} clientOrderId={result.clientOrderId} {...(venueId ? { venueId } : {})} />
      ) : null}
    </div>
  );
}
