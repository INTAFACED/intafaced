import { useCallback, useState, useSyncExternalStore } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { Minimize } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { barSlot } from '../../../../../shared/bar-slots';
import type { DeskParts } from '../../futures/VenueFuturesDesk';
import { perpsCopy } from '../copy';
import { DeskSettingsKey } from '../DeskSettings';
import { DeskAlertsBell } from '../DeskAlertsBell';
import { DeskNews } from '../DeskNews';
import { useNewsUnseen } from '../desk-news';
import { DeskIcon } from '../desk-icons';
import type { KeyMarket } from '../desk-keys';
import { usePopover } from '../popover';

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
  keyMarketKind,
}: {
  keyMarket: KeyMarket;
  keyMarketKind?: DeskParts['kind'];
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
  const wide = useAppProduct() === 'desktop';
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
          <span>{t('Venue live', { venue: parts.status.venue.displayName })}</span>
        </p>
        <div className="topbar-right">
          {gallery}
          <DeskAlertsBell bell={bell} open={alertsOpen} toggle={toggleAlerts} />
          <DeskNews open={newsOpen} setOpen={setNewsOpen} />
          <span className="topbar-place" ref={barSlot.notices} data-notices-under="" />
          <DeskSettingsKey
            container={layer}
            owner={parts.owner}
            keyMarket={keyMarket}
            keyMarketKind={keyMarketKind}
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
