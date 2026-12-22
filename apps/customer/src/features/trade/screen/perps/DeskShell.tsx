import { Skeleton } from '@intafaced/ui/lit/templates';
import { useAppProduct } from '@intafaced/ui/product';
import { useMemo, useState, type ReactNode } from 'react';
import { usePreferences } from '../../../../shared/preferences';
import { ChartLookContext, DEFAULT_CHART_SETTINGS, chartLookOf, DESKTOP_CHART_LOOK } from '../../../charts';
import { DeskViewProvider } from '../futures/desk-view';
import { DeskSettingsProvider, holdsToClose, keptSettings, useDeskSettings } from './desk-settings';
import { deskSounds } from './desk-sounds';
import { TicketDefaultsProvider, useTicketDefaults } from './ticket-defaults';
import { PerpLayoutsProvider, usePerpLayouts, type LayoutsList } from './layouts-book';
import { deviceChartSettings } from './PerpsChart';
import { perpsCopy, presetNames } from './copy';
import './frame.css';
import './perps.css';
import './blotter.css';
import './ticket.css';
import './review.css';
import './pnl.css';
import './touch.css';

const SUMMIT_CHART_SETTINGS = { ...DEFAULT_CHART_SETTINGS, gridLines: false };

export function DeskShell({
  list,
  checking = false,
  off,
  waiting,
  children,
}: {
  list: LayoutsList;
  checking?: boolean;
  off?: ReactNode;
  waiting?: ReactNode;
  children: (opening: string | null) => ReactNode;
}) {
  const { hideBalances, accessibleColours } = usePreferences();
  const settings = useDeskSettings();
  const tickets = useTicketDefaults();
  const desktop = useAppProduct() === 'desktop';
  const { t } = perpsCopy.useCopy();
  const layouts = usePerpLayouts(presetNames(t), deviceChartSettings, list);
  const kept = settings.record.status === 'ready' ? settings.record.value : null;
  const orders = keptSettings(settings.record).orders?.perpetual ?? {};
  const [events] = useState(() => deskSounds());
  const look = useMemo(() => chartLookOf(kept ?? {}, desktop ? DESKTOP_CHART_LOOK : undefined), [kept, desktop]);
  const holdToClose = holdsToClose(settings.record);
  const view = list === 'perps' ? { hideBalances, orders, holdToClose, events } : { hideBalances, holdToClose };
  return (
    <div
      data-screen={list}
      data-summit-surface={desktop ? list : undefined}
      data-palette="lime-a"
      data-lit-segmented="fold"
      data-lit-choices={desktop ? 'control' : undefined}
      data-lit-react="layer"
      data-lit-down="dark"
      data-lit-order-keys={desktop ? 'tinted' : undefined}
      data-lit-secondary="filled"
      className="pd"
      data-accessible-colours={accessibleColours ? 'on' : undefined}
    >
      <DeskSettingsProvider value={desktop ? { ...settings, chartDefaults: SUMMIT_CHART_SETTINGS } : settings}>
        <ChartLookContext.Provider value={look}>
          <DeskViewProvider value={view}>
            <TicketDefaultsProvider value={tickets}>
              {checking || (off === undefined && layouts.waiting) ? (
                <>
                  <div role="status" aria-busy="true">
                    <Skeleton shape="chart" />
                  </div>
                  {waiting}
                </>
              ) : off !== undefined ? (
                off
              ) : (
                <PerpLayoutsProvider value={layouts}>{children(layouts.opening)}</PerpLayoutsProvider>
              )}
            </TicketDefaultsProvider>
          </DeskViewProvider>
        </ChartLookContext.Provider>
      </DeskSettingsProvider>
    </div>
  );
}
