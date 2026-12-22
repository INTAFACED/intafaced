import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@intafaced/ui/lit';
import { useOffline } from '../../../../data/feed-link';
import { useWhenSet } from '../../../../shared/outside';
import { READ_STALE, READS_HELD } from '../../venue/poll';
import { readProblemCopy } from './read-problem-copy';
import { OutageSlotContext, useVenueOutageLine } from '../../venue/venue-outage';
import { StripStatus, usePricesStopped } from './strip-status';
import { perpStripCopy } from './strip-copy';
import { venueCopy } from '../../venue/venue-copy';
import './read-problem.css';

const VENUE_DOWN = 'trade.venue.venue_down';

export type ReadFailure = {
  readonly message: string;
  readonly reason?: string;
  readonly code?: string;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
};

type Kind = 'held' | 'offline' | 'silent' | 'down' | 'stale' | 'failed';

function readProblemKind(failure: ReadFailure, offline: boolean): Kind {
  if (offline && (failure.reason === 'unreachable' || failure.code === VENUE_DOWN)) return 'offline';
  if (failure.code === READS_HELD || failure.status === 429) return 'held';
  if (failure.code === VENUE_DOWN && failure.retryAfterSeconds !== undefined) return 'held';
  if (failure.code === VENUE_DOWN) return 'down';
  if (failure.code === READ_STALE) return 'stale';
  if (failure.reason === 'unreachable' && failure.status === undefined && failure.code === undefined) return 'silent';
  return 'failed';
}

const SAID_ONCE: ReadonlySet<Kind | null> = new Set<Kind>(['offline', 'silent', 'down', 'stale']);

export function useSaidForTheDesk(failure: ReadFailure | null): boolean {
  const offline = useOffline();
  return failure !== null && SAID_ONCE.has(readProblemKind(failure, offline));
}

export function ReadProblem({
  retry,
  fallback,
  failure,
  venueName,
  kept = false,
}: {
  retry?: () => void;
  fallback?: ReactNode;
  failure: ReadFailure | null;
  venueName: string;
  kept?: boolean;
}) {
  const { t } = venueCopy.useCopy();
  const slot = useContext(OutageSlotContext);
  const p = readProblemCopy.useCopy().t;
  const s = perpStripCopy.useCopy().t;
  const pricesStopped = usePricesStopped();
  const offline = useOffline();
  const kind = failure === null ? null : readProblemKind(failure, offline);
  const outage = useVenueOutageLine(SAID_ONCE.has(kind));
  useWhenSet(kind === 'down' && outage.shown && failure ? failure.message : null, (detail) =>
    outage.log(`venue ${venueName} down: ${detail}`),
  );
  if (!failure || kind === null) return null;
  if (kind === 'held' && kept) return null;
  if (kind === 'held')
    return (
      <p className="lt-quiet" role="status" data-testid="venue-read-held">
        {t('Read held')}
      </p>
    );
  const here = kept ? (
    <span ref={outage.place} />
  ) : (
    <p className="lt-quiet vr-missing" data-testid="venue-read-missing" ref={outage.place}>
      {t('Not read')}
    </p>
  );
  if (SAID_ONCE.has(kind) && !outage.shown) return here;
  if (kind !== 'failed') {
    const said = {
      down: () => t('Venue down', { venue: venueName }),
      stale: () => t('Read stale'),
      offline: () => p('Offline'),
      silent: () => p('Silent'),
    };
    const again = (
      <Button tone="secondary" size="sm" onClick={outage.retry} data-testid="venue-read-retry">
        {t('Try again')}
      </Button>
    );
    if (slot) {
      const short = kind === 'offline' ? s('Offline') : s('Not answering', { who: kind === 'silent' ? 'INTAFACED' : venueName });
      return (
        <>
          {here}
          {createPortal(
            <div className="vr-problem sm-status" role="alert" data-testid="venue-read-problem" data-kind={kind}>
              <StripStatus said={kind === 'offline' ? short : (pricesStopped ?? short)} detail={said[kind]()}>
                {kind === 'offline' ? null : again}
              </StripStatus>
            </div>,
            slot,
          )}
        </>
      );
    }
    return (
      <div className="vr-problem lt-note lt-note-warn" role="alert" data-testid="venue-read-problem" data-kind={kind} ref={outage.place}>
        <p>{said[kind]()}</p>
        {kind === 'offline' || kind === 'stale' ? null : again}
      </div>
    );
  }
  if (fallback) return <>{fallback}</>;
  if (retry)
    return (
      <div className="vr-problem pdc-read" role="status" data-testid="venue-read-problem">
        <details>
          <summary>{t('Data unavailable')}</summary>
          {failure.message}
        </details>
        <Button tone="bare" size="sm" onClick={retry}>
          {t('Try again')}
        </Button>
      </div>
    );
  return (
    <p className="vr-problem lt-note lt-note-bad" role="alert" data-testid="venue-read-problem">
      {t('Read failed', { detail: failure.message })}
    </p>
  );
}
