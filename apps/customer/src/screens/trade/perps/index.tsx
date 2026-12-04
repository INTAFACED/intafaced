import { DeskTemplate, Skeleton } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../app/screen-types';
import { useSession } from '../../../features/session/session';
import { useVenueMode, type VenueMode } from '../../../features/trade/use-venue-mode';
import { VenueFuturesDesk } from '../futures/VenueFuturesDesk';
import { DeskViewProvider } from '../futures/desk-view';
import { usePreferences } from '../../../shared/preferences';
import { useMemo, useState } from 'react';
import { ChartLookContext, chartLookOf } from '../../charts/chart-look';
import { TableSortsProvider } from '../../../features/trade/venue/table-sort';
import { DeskSettingsProvider, keptSettings, tableSortsOf, useDeskSettings } from './desk-settings';
import { deskSounds } from './desk-sounds';
import { PerpLayoutsProvider, usePerpLayouts } from './layouts-book';
import { deviceChartSettings } from './PerpsChart';
import { PerpsFrame } from './PerpsFrame';
import { perpsCopy, presetNames } from './copy';
import './frame.css';
import './perps.css';
import './blotter.css';
import './ticket.css';
import './pnl.css';

/**
 * The perp desk /trade/futures opens with the venue on, built around the futures widgets in Desk 1's docked columns and
 * Lime A's colours, which its root scopes (`data-palette='lime-a'`). /trade/perps opens it too, hidden from the beta build
 * and from the menus. Venue gating as /trade/futures: while the venue door is read, a skeleton that takes
 * no order, as while the account's layouts are; on, the venue desk; off, an honest refusal. There is no house desk here. The desk's settings (DeskSettings.tsx)
 * reach the venue widgets through `DeskViewProvider`: privacy mode masks their balances, and the account's perpetual
 * order defaults set the ticket's time in force and size unit; the tables' sorting is kept there too. Accessible colours re-value the loss colour (desk-settings.css).
 */
export default function PerpsScreen({ search, venue: readByOpener }: ScreenProps & { venue?: VenueMode }) {
  const ownRead = useVenueMode(readByOpener !== undefined);
  const venue = readByOpener ?? ownRead;
  const { hideBalances, accessibleColours } = usePreferences();
  const settings = useDeskSettings();
  const { t } = perpsCopy.useCopy();
  const layouts = usePerpLayouts(presetNames(t), deviceChartSettings);
  const kept = settings.record.status === 'ready' ? settings.record.value : null;
  const orders = keptSettings(settings.record).orders?.perpetual ?? {};
  const [events] = useState(() => deskSounds());
  const look = useMemo(() => chartLookOf(kept ?? {}), [kept]);
  return (
    <div
      data-screen="perps"
      data-palette="lime-a"
      data-lit-segmented="fold"
      data-lit-react="layer"
      data-lit-down="dark"
      className="pd"
      data-accessible-colours={accessibleColours ? 'on' : undefined}
    >
      <DeskSettingsProvider value={settings}>
        <ChartLookContext.Provider value={look}>
          <TableSortsProvider value={tableSortsOf(settings)}>
            <DeskViewProvider value={{ hideBalances, orders, perpDeskTicketBeforeCutover: true, events }}>
              {venue.mode === 'checking' || (venue.mode === 'on' && layouts.waiting) ? (
                <div role="status" aria-busy="true">
                  <Skeleton shape="chart" />
                </div>
              ) : venue.mode === 'on' ? (
                <PerpLayoutsProvider value={layouts}>
                  <VenueFuturesDesk mode={venue} symbol={new URLSearchParams(search).get('symbol') ?? layouts.opening} frame={PerpsFrame} />
                </PerpLayoutsProvider>
              ) : (
                <Off />
              )}
            </DeskViewProvider>
          </TableSortsProvider>
        </ChartLookContext.Provider>
      </DeskSettingsProvider>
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
              action: { label: t('Sign in'), href: `/login?redirect=${encodeURIComponent(location.pathname + location.search)}` },
            },
      }}
    />
  );
}
