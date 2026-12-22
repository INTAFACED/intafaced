import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import type { VenueMarket } from '../../venue-api';
import { priceAtTick } from '../../venue/own-step';
import { orderPrice } from '../../venue/VenueKit';
import { closeAllCopy } from './close-all-copy';
import type { FlattenLeg, FlattenOnly, FlattenVerdict } from './flatten-logic';
import { futuresVenueCopy } from './venue-copy';

export function FlattenVerdictLine({
  verdict,
  legs,
  scoped,
  venueName,
}: {
  verdict: FlattenVerdict | null;
  legs: readonly FlattenLeg[];
  scoped: FlattenOnly;
  venueName: string;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const c = closeAllCopy.useCopy().t;
  const { timeZone } = usePreferences();
  return (
    <>
      {verdict && verdict.kind !== 'running' ? (
        <p role="status" data-testid="venue-flatten-verdict" data-verdict={verdict.kind}>
          {verdict.kind === 'clear' ? (
            <>
              {scoped === null
                ? t('All clear', { venue: venueName })
                : typeof scoped === 'string'
                  ? t('All clear on', { venue: venueName, symbol: scoped })
                  : c('All of it closed')}{' '}
              <time dateTime={verdict.readAt}>{stamp(verdict.readAt, timeZone)}</time>
            </>
          ) : verdict.readFailed ? (
            t('Not all clear read failed', { venue: venueName, detail: verdict.readFailed })
          ) : (
            <>
              {t('Not all clear', {
                markets: verdict.open
                  .map((symbol) => {
                    const why = legs.find((l) => l.symbol === symbol && l.state !== 'done' && l.reason)?.reason;
                    return why ? t('Still open why', { symbol, reason: why }) : symbol;
                  })
                  .join('; '),
                venue: venueName,
              })}{' '}
              {verdict.readAt ? <time dateTime={verdict.readAt}>{stamp(verdict.readAt, timeZone)}</time> : null}
            </>
          )}
        </p>
      ) : null}
    </>
  );
}

export function FlattenLegs({
  legs,
  markets,
  pct,
  busy,
  retry,
}: {
  legs: readonly FlattenLeg[];
  markets: readonly VenueMarket[];
  pct: string | null;
  busy: boolean;
  retry: (leg: FlattenLeg) => unknown;
}) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <>
      {legs.length > 0 ? (
        <ol className="xd-risk-note" data-testid="venue-flatten-legs" aria-label={t('Flatten legs')}>
          {legs.map((leg) => (
            <li key={leg.id} data-leg={leg.kind} data-symbol={leg.symbol} data-state={leg.state}>
              {leg.kind === 'cancel'
                ? t('Flatten cancel line', {
                    symbol: leg.symbol,
                    side: leg.order.side,
                    amount: displayAmount(leg.order.remaining),
                    price: displayAmount(orderPrice(leg.order)),
                  })
                : pct === null
                  ? t('Flatten close without limit', {
                      symbol: leg.symbol,
                      side: leg.position.side,
                      size: displayAmount(leg.position.size),
                    })
                  : t('Flatten close line', {
                      symbol: leg.symbol,
                      side: leg.position.side,
                      size: displayAmount(leg.position.size),
                      worst: displayAmount(leg.worst),
                      pct,
                      mark: priceAtTick(leg.position.markPrice, markets.find((m) => m.symbol === leg.symbol)?.tickSize),
                    })}{' '}
              <span data-testid="venue-flatten-leg-state">{t(`Flatten state ${leg.state}`)}</span>
              {leg.reason ? <span data-testid="venue-flatten-leg-reason">{t('Flatten reason', { reason: leg.reason })}</span> : null}
              {leg.state === 'failed' && !busy ? (
                <Button tone="secondary" size="sm" onClick={() => void retry(leg)}>
                  {t('Flatten retry', { symbol: leg.symbol })}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}
