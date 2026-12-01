import { DeskTemplate, Skeleton } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../app/screen-types';
import { useSession } from '../../../features/session/session';
import { useVenueMode } from '../../../features/trade/use-venue-mode';
import { VenueFuturesDesk } from '../futures/VenueFuturesDesk';
import { PerpsFrame } from './PerpsFrame';
import { perpsCopy } from './copy';
import './perps.css';
import './blotter.css';
import './ticket.css';

/**
 * The new perp desk (/trade/perps), built around today's futures widgets in Desk 1's docked columns and Lime A's
 * colours, which its root scopes (`data-palette='lime-a'`). Hidden from the beta build and from the menus until
 * /trade/futures is pointed at it. Venue gating as /trade/futures: while the venue door is read, a skeleton that takes
 * no order; on, the venue desk; off, an honest refusal. There is no house desk here.
 */
export default function PerpsScreen({ search }: ScreenProps) {
  const venue = useVenueMode();
  return (
    <div data-screen="perps" data-palette="lime-a" data-lit-segmented="fold" data-lit-down="dark" className="pd">
      {venue.mode === 'checking' ? (
        <div role="status" aria-busy="true">
          <Skeleton shape="chart" />
        </div>
      ) : venue.mode === 'on' ? (
        <VenueFuturesDesk mode={venue} symbol={new URLSearchParams(search).get('symbol')} frame={PerpsFrame} />
      ) : (
        <Off />
      )}
    </div>
  );
}

function Off() {
  const { t } = perpsCopy.useCopy();
  const { userId } = useSession();
  return (
    <DeskTemplate
      title={t('Perpetuals')}
      mode="pro"
      instrument={null}
      chart={null}
      ticket={null}
      state={{
        kind: 'refused',
        refusal: userId
          ? { variant: 'refused', title: t('Off title'), body: t('Off body') }
          : {
              variant: 'refused',
              title: t('Off title'),
              body: t('Off body signed out'),
              action: { label: t('Sign in'), href: `/login?redirect=${encodeURIComponent('/trade/perps')}` },
            },
      }}
    />
  );
}
