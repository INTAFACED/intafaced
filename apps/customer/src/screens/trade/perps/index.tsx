import { DeskTemplate } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../app/screen-types';
import { useSession } from '../../../features/session/session';
import { useVenueMode, type VenueMode } from '../../../features/trade/use-venue-mode';
import { VenueReconnecting } from '../../../features/trade/venue-loading';
import type { VenueMarketStates } from '../../../data';
import { SignedOutVenueDesk, VenueFuturesDesk } from '../futures/VenueFuturesDesk';
// The frame first, so the shell's touch.css comes after every sheet the frame loads and its phone press areas win.
import { PerpsFrame } from './PerpsFrame';
import { DeskShell } from './DeskShell';
import { perpsCopy } from './copy';

/**
 * The perp desk /trade/futures opens with the venue on, built around the futures widgets in Desk 1's docked columns and
 * Lime A's colours, which its root scopes (`data-palette='lime-a'`). /trade/perps forwards there. Venue gating as /trade/futures: while the venue door is read, a skeleton that takes
 * no order, as while the account's layouts are; on, the venue desk; off, an honest refusal. There is no house desk here. The desk's settings (DeskSettings.tsx)
 * reach the venue widgets through `DeskViewProvider` (DeskShell.tsx, the shell Spot shares): privacy mode masks their balances, and the account's perpetual
 * order defaults set the ticket's time in force and size unit; each table's columns, sort and filters are kept with the layout (table-views.ts). Accessible colours re-value the loss colour (desk-settings.css).
 * `signedOut`: a person who is not signed in, given the venue's public market list: the same desk, drawn from it.
 */
export default function PerpsScreen({
  search,
  venue: readByOpener,
  signedOut,
}: ScreenProps & { venue?: VenueMode; signedOut?: VenueMarketStates }) {
  const ownRead = useVenueMode(readByOpener !== undefined || signedOut !== undefined);
  const symbol = new URLSearchParams(search).get('symbol');
  if (signedOut)
    return (
      <DeskShell list="perps">
        {(opening) => <SignedOutVenueDesk states={signedOut} requested={symbol ?? opening} frame={PerpsFrame} />}
      </DeskShell>
    );
  const venue = readByOpener ?? ownRead;
  return (
    <DeskShell
      list="perps"
      checking={venue.mode === 'checking'}
      off={venue.mode === 'off' ? <Off /> : undefined}
      waiting={<VenueReconnecting mode={venue} />}
    >
      {(opening) => (venue.mode === 'on' ? <VenueFuturesDesk mode={venue} symbol={symbol ?? opening} frame={PerpsFrame} /> : null)}
    </DeskShell>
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
              action: { label: t('Sign in'), href: `/login?redirect=${encodeURIComponent(location.pathname + location.search)}` },
            },
      }}
    />
  );
}
