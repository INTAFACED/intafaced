import type { RoomState } from '@intafaced/ui/lit/templates';
import type { VenueMode } from './use-venue-mode';
import { venueCopy } from './venue/venue-copy';

/**
 * A venue room's loading state while venue mode is still being read. While the status read is retrying after a
 * transient failure, the state carries the reconnecting words, which the room's template shows in its state slot, so a
 * tester never watches a bare skeleton with no word on what is happening.
 */
export function useVenueLoading(mode: VenueMode): Extract<RoomState, { kind: 'loading' }> {
  const { t } = venueCopy.useCopy();
  return mode.mode === 'checking' && mode.retrying ? { kind: 'loading', note: t('Reconnecting') } : { kind: 'loading' };
}

/**
 * The same words for a part with no room template of its own (a tab, a panel): drawn only while the read is retrying,
 * whether still checking or across a `reload()` that keeps the last `on` status.
 */
export function VenueReconnecting({ mode }: { mode: VenueMode }) {
  const { t } = venueCopy.useCopy();
  if (mode.mode === 'off' || !mode.retrying) return null;
  return (
    <p className="lt-hint" role="status" data-venue-reconnecting>
      {t('Reconnecting')}
    </p>
  );
}
