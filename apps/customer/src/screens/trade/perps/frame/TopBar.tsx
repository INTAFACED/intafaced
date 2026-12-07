import { useCallback, useState, useSyncExternalStore } from 'react';
import { Minimize } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { TestMark } from '../../../../features/trade/venue/VenueKit';
import { barSlot } from '../../../../shared/bar-slots';
import { useMediaQuery } from '../../../../shared/outside';
import type { DeskParts } from '../../futures/VenueFuturesDesk';
import { perpsCopy } from '../copy';
import { DeskSettingsKey } from '../DeskSettings';
import { DeskNews } from '../DeskNews';
import { useNewsUnseen } from '../desk-news';
import { DeskIcon } from '../desk-icons';
import { usePopover } from '../popover';
import { WIDE } from './frame-fit';

/**
 * The desk's top bar, the redesign's: the logo with the app's links behind it, the layout tabs, the venue and its network
 * in the middle (the venue's own name, TEST on a test stack), and at the end Add panel, the price alerts, what's new (DeskNews.tsx), the
 * app's notifications, the settings (DeskSettings.tsx), full screen and the account. On a phone all but the links and the
 * layouts is in the bar's menu, whose key carries what's new's dot until the list is opened.
 */
export function TopBar({
  parts,
  alertsOpen,
  galleryOpen,
  toggleAlerts,
  bell,
  tabs,
  gallery,
  layer,
  keyMarket,
}: {
  /** The market the trading keys act on now, which the shortcuts sheet names. */
  keyMarket: string;
  /** What the bar reads of the desk: the venue's state and the connected wallet. */
  parts: Pick<DeskParts, 'status' | 'owner'>;
  alertsOpen: boolean;
  galleryOpen: boolean;
  toggleAlerts: () => void;
  bell: React.RefObject<HTMLButtonElement | null>;
  tabs: React.ReactNode;
  gallery: React.ReactNode;
  layer: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = perpsCopy.useCopy();
  const wide = useMediaQuery(WIDE);
  const [more, setMore] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const newsUnseen = useNewsUnseen();
  const partOverMenu = alertsOpen || galleryOpen || newsOpen;
  const { id: menu, key: menuKey } = usePopover(more && !partOverMenu, () => setMore(false), '[role="menu"]');
  const full = useSyncExternalStore(onFullscreen, isFullscreen, () => false);
  const toggle = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.();
  }, []);
  return (
    <header className="topbar" data-testid="perps-bar">
      <div className="topbar-left">
        <span className="topbar-place" ref={barSlot.links} />
        {tabs}
      </div>
      {wide ? null : (
        <Button
          ref={menuKey}
          tone="bare"
          className={newsUnseen ? 'topbar-icon topbar-more has-dot' : 'topbar-icon topbar-more'}
          aria-label={t('Desk menu')}
          title={t('Desk menu')}
          aria-expanded={more}
          aria-controls={menu}
          onClick={() => setMore(!more)}
          data-testid="perps-bar-more"
        >
          <DeskIcon name="kebab" size={18} />
        </Button>
      )}
      <div className="topbar-rest" id={menu} hidden={!wide && !more}>
        <p className="market-closed" role="status" aria-label={t('Market status')} data-testid="perps-market-status">
          <DeskIcon name="market" />
          <span>{t('Venue live', { venue: parts.status.venue.displayName })}</span> <TestMark test={parts.status.test} />
        </p>
        <div className="topbar-right">
          {gallery}
          <Button
            ref={bell}
            tone="bare"
            className="topbar-icon"
            aria-label={t('Alerts')}
            title={t('Alerts')}
            aria-expanded={alertsOpen}
            aria-pressed={alertsOpen}
            onClick={toggleAlerts}
            data-testid="perps-alerts-bell"
          >
            <DeskIcon name="bell" size={18} />
          </Button>
          <DeskNews open={newsOpen} setOpen={setNewsOpen} />
          <span className="topbar-place" ref={barSlot.notices} />
          <DeskSettingsKey
            container={layer}
            owner={parts.owner}
            keyMarket={keyMarket}
            folded={wide ? undefined : { close: () => setMore(false), key: () => menuKey.current }}
          />
          <Button
            tone="bare"
            className="topbar-icon"
            aria-label={full ? t('Leave full screen') : t('Full screen')}
            title={full ? t('Leave full screen') : t('Full screen')}
            onClick={toggle}
          >
            {full ? <Minimize aria-hidden="true" /> : <DeskIcon name="fullscreen" size={18} />}
          </Button>
          <span className="topbar-place topbar-account" ref={barSlot.account} />
        </div>
      </div>
    </header>
  );
}

const onFullscreen = (change: () => void) => {
  if (typeof document === 'undefined') return () => undefined;
  document.addEventListener('fullscreenchange', change);
  return () => document.removeEventListener('fullscreenchange', change);
};
const isFullscreen = () =>
  typeof document !== 'undefined' && document.fullscreenElement !== null && document.fullscreenElement !== undefined;
