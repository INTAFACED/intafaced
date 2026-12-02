import type { ReactNode } from 'react';
import { WalletProvider, usePolled } from '../../protocol';
import type { VenueMode } from '../use-venue-mode';
import { outcomeText, useAsOfText, useVenueApi, word, type ActionResult } from '../venue/VenueKit';
import { VENUE_POLL_MS } from '../venue/poll';
import { venueCopy } from '../venue/venue-copy';

/**
 * The venue parts Trading permissions shows, drawn from the kit: the same words, test ids and roles as their
 * VenueKit namesakes, which the venue desks still use until they move onto the kit.
 */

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

export function AsOfLine({ asOf }: { asOf: string | null }) {
  const text = useAsOfText();
  if (!asOf) return null;
  return (
    <p className="lt-hint" data-testid="venue-as-of">
      {text(asOf)}
    </p>
  );
}

/** The person's wallet on the network the venue signs on (its status names it; the app's own chain otherwise). */
export function VenueFrame({ mode, children }: { mode: Extract<VenueMode, { mode: 'on' }>; children: ReactNode }) {
  const status = mode.status;
  const chainId = status.available && status.chainId ? status.chainId : undefined;
  return (
    <WalletProvider chainId={chainId} scope="venue-desk">
      {children}
    </WalletProvider>
  );
}

/** An order the venue has not answered for yet, read back from the venue by its client order id. */
function ReadBack({ owner, clientOrderId, venueId }: { owner: string; clientOrderId: string; venueId?: string }) {
  const { t } = venueCopy.useCopy();
  const venue = useVenueApi();
  const read = usePolled(
    (signal) =>
      venueId ? venue.ordersByClientIdOn(venueId, owner, clientOrderId, signal) : venue.orderByClientId(owner, clientOrderId, signal),
    `rb:${venueId ?? ''}:${owner}:${clientOrderId}`,
    VENUE_POLL_MS,
  );
  const order = read.data?.value ?? null;
  if (!read.data) return <p className="lt-hint">{t('Checking venue')}</p>;
  return (
    <p data-testid="venue-read-back">{order ? t('Read back', { status: word(t, 'status', order.status) }) : t('Read back missing')}</p>
  );
}

export function OutcomeLine({ result, owner, venueId }: { result: ActionResult | null; owner: string | null; venueId?: string }) {
  const { t } = venueCopy.useCopy();
  if (!result) return null;
  return (
    <div role="status" data-testid="venue-outcome">
      <p>{outcomeText(t, result)}</p>
      {result.kind === 'unknown' && result.clientOrderId && owner ? (
        <ReadBack owner={owner} clientOrderId={result.clientOrderId} {...(venueId ? { venueId } : {})} />
      ) : null}
    </div>
  );
}
