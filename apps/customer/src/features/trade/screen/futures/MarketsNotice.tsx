import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@intafaced/ui/lit';
import { isVerifyFirst } from '../../../../shared/api';
import { ReadProblem } from '../../venue/VenueKit';
import { OutageSlotContext } from '../../venue/venue-outage';
import type { LiveListing } from '../../venue/live-listing';
import { useSaidForTheDesk } from '../perps/read-problem';
import { futuresVenueCopy } from './venue-copy';

export function MarketsNotice({
  markets,
  venueName,
}: {
  markets: Pick<LiveListing, 'data' | 'kept' | 'failure' | 'reload'>;
  venueName: string;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const slot = useContext(OutageSlotContext);
  const { failure, kept, reload } = markets;
  const saidAbove = useSaidForTheDesk(failure);
  if (!failure) return null;
  const degraded = !markets.data && !kept && !isVerifyFirst(failure);
  const unread =
    !isVerifyFirst(failure) && (degraded || !saidAbove) ? (
      <div className="lt-row" role="status" data-testid="venue-markets-unread">
        <p className="lt-quiet">{t(degraded ? 'Markets unread degraded' : 'Markets unread kept')}</p>
        <Button tone="secondary" size={slot ? 'sm' : undefined} onClick={reload} data-testid="venue-markets-retry">
          {t('Markets try again')}
        </Button>
      </div>
    ) : null;
  if (slot && kept && unread) return createPortal(unread, slot);
  return (
    <>
      <ReadProblem failure={failure} venueName={venueName} kept={slot !== null && kept !== null} />
      {unread}
    </>
  );
}
