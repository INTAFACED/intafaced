import { useMemo } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { marketName } from '../../../../data';
import { useWhenSet } from '../../../../shared/outside';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { heldKeys, useVenueAccount, useVenueActions } from '../../venue/VenueKit';
import { closeAllCopy } from './close-all-copy';
import type { CloseAllAsk } from './close-all-scope';
import { closeWorstPrice } from './close-prices';
import { FlattenLegs, FlattenVerdictLine } from './FlattenResult';
import { FlattenReviewSheet } from './FlattenReviewSheet';
import { useFlatten } from './use-flatten';

export function CloseAllAsked({
  ask,
  perps,
  status,
  owner,
  onClose,
}: {
  ask: CloseAllAsk;
  perps: readonly VenueMarket[];
  status: VenueUp;
  owner: string;
  onClose: () => void;
}) {
  const { t } = closeAllCopy.useCopy();
  const account = useVenueAccount(owner, { positions: true });
  const { run } = useVenueActions(owner);
  const held = useMemo(() => heldKeys(owner), [owner]);
  const closeSlippageBps = status.closeSlippageBps ?? null;
  const venueName = status.venue.displayName;
  const { review, legs, verdict, busy, scoped, sessionSigns, retry } = useFlatten({
    positions: null,
    orders: [],
    markets: perps,
    owner,
    run,
    closeSlippageBps,
    closeWorst: closeWorstPrice,
    cancelsPerAction: status.cancelsPerAction ?? null,
    heldKey: (id) => held.get(id),
    venueName,
    onSettled: account.reload,
  });
  useWhenSet(true, () => void review.open({ only: null, retry: null, typed: ask }));
  const { shown } = review;
  const scope = shown?.ask.only ?? scoped;
  const keep = scope !== null && typeof scope === 'object' ? scope.keep : [];
  const kept = keep.map(marketName).join(', ');
  const title = ask.only ? t(`Title ${ask.only}`) : kept ? t('Title except', { kept }) : t('Title');
  if (shown) {
    const again = shown.ask.retry !== null;
    const back = () => {
      review.close();
      if (!again) onClose();
    };
    return (
      <FlattenReviewSheet
        review={{ ...review, close: back }}
        shown={shown}
        markets={perps}
        sessionSigns={sessionSigns}
        venueName={venueName}
        words={again ? undefined : { title, confirm: t('Confirm'), back: t('Back') }}
      >
        {again ? null : (
          <div className="lt-stack-tight" data-testid="close-all-scope">
            {kept ? (
              <p className="lt-callout" data-testid="close-all-kept">
                {t('Kept back', { kept })}
              </p>
            ) : null}
            <p className="lt-hint">{t(ask.only ? 'Orders of closed' : 'Orders all')}</p>
            {ask.only === 'winners' || ask.only === 'losers' ? <p className="lt-hint">{t('By result')}</p> : null}
          </div>
        )}
      </FlattenReviewSheet>
    );
  }
  const working = busy || review.stage === 'sending';
  const close = () => {
    if (working) return;
    review.close();
    onClose();
  };
  return (
    <Sheet
      open
      title={title}
      onClose={close}
      closeButton={false}
      testId="venue-close-all"
      footer={
        <Button tone="secondary" data-autofocus="" disabled={working} onClick={close}>
          {t(legs.length > 0 ? 'Done' : 'Back')}
        </Button>
      }
    >
      <div className="lt-stack">
        {review.problem ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="close-all-problem">
            {review.problem}
          </p>
        ) : legs.length === 0 ? (
          <p className="lt-quiet" role="status">
            {t('Reading')}
          </p>
        ) : null}
        {working && legs.length > 0 ? (
          <p className="lt-quiet" role="status">
            {t('Sending')}
          </p>
        ) : null}
        <FlattenVerdictLine verdict={verdict} legs={legs} scoped={scoped} venueName={venueName} />
        <FlattenLegs
          legs={legs}
          markets={perps}
          pct={closeSlippageBps === null ? null : String(closeSlippageBps / 100)}
          busy={working}
          retry={retry}
        />
      </div>
    </Sheet>
  );
}
