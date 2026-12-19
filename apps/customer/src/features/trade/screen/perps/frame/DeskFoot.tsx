import { useVenueMarketStates } from '../../../../../data';
import { clockTime } from '../../../../../shared/time';
import type { VenueUp } from '../../../venue-api';
import { wingsCopy } from '../wings/wings-copy';

export function DeskFoot({ status, late }: { status: VenueUp; late: boolean }) {
  const { t } = wingsCopy.useCopy();
  const states = useVenueMarketStates();
  const asOf = states.status === 'ready' ? states.asOf : null;
  return (
    <footer className="dz-foot" data-testid="perps-foot">
      <span className="dz-live" data-late={late ? '' : undefined}>
        {late ? t('Status late') : t(asOf === null ? 'Status reading' : 'Status live')}
      </span>
      <span>{status.venue.displayName}</span>
      {status.test ? <span>{t('Test money')}</span> : null}
      <span className="dz-foot-end">
        {asOf === null ? null : t('Status read', { time: clockTime(asOf, undefined, { seconds: true }) })}
      </span>
    </footer>
  );
}
