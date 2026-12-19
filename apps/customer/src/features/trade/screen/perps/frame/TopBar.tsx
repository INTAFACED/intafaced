import { useCallback, useState, useSyncExternalStore } from 'react';
import { ChevronLeft, ChevronRight, Minimize, Search } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { barSlot } from '../../../../../shared/bar-slots';
import type { DeskParts } from '../../futures/VenueFuturesDesk';
import { perpsCopy } from '../copy';
import { DeskSettingsKey } from '../DeskSettings';
import { DeskNews } from '../DeskNews';
import { useNewsUnseen } from '../desk-news';
import { DeskIcon } from '../desk-icons';
import { usePopover } from '../popover';
import { focusSearch } from '../trading-keys';
import { wingsCopy } from '../wings/wings-copy';
import { BarTicker } from './BarTicker';
import type { DeskMode } from './desk-fold';
import type { Wings } from './desk-wings';
import type { WingSide } from './DeskZones';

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
  mode,
  late,
  wings,
}: {
  keyMarket: string;
  mode: DeskMode;
  late: boolean;
  wings: Wings | null;
  parts: Pick<DeskParts, 'status' | 'owner' | 'perps' | 'choose'>;
  alertsOpen: boolean;
  galleryOpen: boolean;
  toggleAlerts: () => void;
  bell: React.RefObject<HTMLButtonElement | null>;
  tabs: React.ReactNode;
  gallery: React.ReactNode;
  layer: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = perpsCopy.useCopy();
  const w = wingsCopy.useCopy().t;
  const wide = mode !== 'phone';
  const drawers = wings !== null && (mode === 'half' || mode === 'laptop') ? wings : null;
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
        {drawers ? <DrawerKey side="start" wings={drawers} /> : null}
      </div>
      {wide ? (
        <div className="dz-bar-middle">
          {drawers ? <BarTicker perps={parts.perps} choose={parts.choose} /> : null}
          <SearchKey layer={layer} />
        </div>
      ) : (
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
        <p
          className="market-closed"
          role="status"
          aria-label={t('Market status')}
          data-testid="perps-market-status"
          data-late={late ? '' : undefined}
        >
          <DeskIcon name="market" />
          <span>{wide && late ? w('Status late') : t('Venue live', { venue: parts.status.venue.displayName })}</span>
        </p>
        <div className="topbar-right">
          {drawers ? <DrawerKey side="end" wings={drawers} /> : null}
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

const DRAWER_WORD = { start: 'Market wing', end: 'You wing' } as const satisfies Record<WingSide, string>;

function DrawerKey({ side, wings }: { side: WingSide; wings: Wings }) {
  const { t } = wingsCopy.useCopy();
  const start = side === 'start';
  return (
    <Button
      ref={wings.keys[side]}
      tone="bare"
      className="dz-drawer-key"
      aria-expanded={wings.open === side}
      onClick={() => wings.toggle(side)}
      data-testid={`perps-drawer-key-${side}`}
    >
      {start ? <ChevronLeft aria-hidden="true" /> : null}
      {t(DRAWER_WORD[side])}
      {start ? null : <ChevronRight aria-hidden="true" />}
    </Button>
  );
}

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);

function SearchKey({ layer }: { layer: React.RefObject<HTMLDivElement | null> }) {
  const { t } = wingsCopy.useCopy();
  return (
    <Button tone="bare" className="dz-search" onClick={() => focusSearch(layer.current)} data-testid="perps-bar-search">
      <Search aria-hidden="true" />
      <span>{t('Search key')}</span>
      <kbd>{isMac ? '⌘' : 'Ctrl'}</kbd>
      <kbd>K</kbd>
    </Button>
  );
}

const onFullscreen = (change: () => void) => {
  if (typeof document === 'undefined') return () => undefined;
  document.addEventListener('fullscreenchange', change);
  return () => document.removeEventListener('fullscreenchange', change);
};
const isFullscreen = () =>
  typeof document !== 'undefined' && document.fullscreenElement !== null && document.fullscreenElement !== undefined;
