import { Skeleton } from '@intafaced/ui/lit/templates';
import { useMemo, useState, type ReactNode } from 'react';
import { usePreferences } from '../../../shared/preferences';
import { TableSortsProvider } from '../../../features/trade/venue/table-sort';
import { ChartLookContext, chartLookOf } from '../../charts/chart-look';
import { DeskViewProvider } from '../futures/desk-view';
import { DeskSettingsProvider, keptSettings, tableSortsOf, useDeskSettings } from './desk-settings';
import { deskSounds } from './desk-sounds';
import { PerpLayoutsProvider, usePerpLayouts, type LayoutsList } from './layouts-book';
import { deviceChartSettings } from './PerpsChart';
import { perpsCopy, presetNames } from './copy';
import './frame.css';
import './perps.css';
import './blotter.css';
import './ticket.css';
import './pnl.css';

/**
 * The new desk's outer shell, one for Futures (/trade/futures, /trade/perps) and Spot (/trade/spot/:pair with the venue
 * on): Lime A's colours, which its root scopes (`data-palette='lime-a'`); the account's desk settings and the chart look
 * they set; the tables' sorting; the desk's view (privacy mode masks balances; the perpetual order defaults and the
 * desk's sounds reach Futures alone); and the person's layouts for `list`, each desk naming only its own list, so opening Spot never writes Futures'
 * layouts. While `checking` or while the account's layouts are read, a skeleton that takes no order; `off`, when given, is
 * drawn at once in their place; else `children`, given the market the layouts open on.
 */
export function DeskShell({
  list,
  checking = false,
  off,
  children,
}: {
  list: LayoutsList;
  checking?: boolean;
  off?: ReactNode;
  children: (opening: string | null) => ReactNode;
}) {
  const { hideBalances, accessibleColours } = usePreferences();
  const settings = useDeskSettings();
  const { t } = perpsCopy.useCopy();
  const layouts = usePerpLayouts(presetNames(t), deviceChartSettings, list);
  const kept = settings.record.status === 'ready' ? settings.record.value : null;
  const orders = keptSettings(settings.record).orders?.perpetual ?? {};
  const [events] = useState(() => deskSounds());
  const look = useMemo(() => chartLookOf(kept ?? {}), [kept]);
  const view = list === 'perps' ? { hideBalances, orders, perpDeskTicketBeforeCutover: true, events } : { hideBalances };
  return (
    <div
      data-screen={list}
      data-palette="lime-a"
      data-lit-segmented="fold"
      data-lit-down="dark"
      className="pd"
      data-accessible-colours={accessibleColours ? 'on' : undefined}
    >
      <DeskSettingsProvider value={settings}>
        <ChartLookContext.Provider value={look}>
          <TableSortsProvider value={tableSortsOf(settings)}>
            <DeskViewProvider value={view}>
              {checking || (off === undefined && layouts.waiting) ? (
                <div role="status" aria-busy="true">
                  <Skeleton shape="chart" />
                </div>
              ) : off !== undefined ? (
                off
              ) : (
                <PerpLayoutsProvider value={layouts}>{children(layouts.opening)}</PerpLayoutsProvider>
              )}
            </DeskViewProvider>
          </TableSortsProvider>
        </ChartLookContext.Provider>
      </DeskSettingsProvider>
    </div>
  );
}
