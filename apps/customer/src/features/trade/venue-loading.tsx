import type { RoomState } from '@intafaced/ui/lit/templates';
import type { VenueMode } from './use-venue-mode';
import { venueCopy } from './venue/venue-copy';

export function useVenueLoading(mode: VenueMode): Extract<RoomState, { kind: 'loading' }> {
  const { t } = venueCopy.useCopy();
  return mode.mode === 'checking' && mode.retrying ? { kind: 'loading', note: t('Reconnecting') } : { kind: 'loading' };
}

export function VenueReconnecting({ mode }: { mode: VenueMode }) {
  const { t } = venueCopy.useCopy();
  if (mode.mode === 'off' || !mode.retrying) return null;
  return (
    <p className="lt-hint" role="status" data-venue-reconnecting>
      {t('Reconnecting')}
    </p>
  );
}
