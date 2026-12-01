import { useCallback, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Bell, BellPlus, EllipsisVertical, Maximize, Minimize, Search, Settings } from 'lucide-react';
import { Button, ButtonLink, Menu, SearchField, SplitBorder, SplitCell, SplitGrid } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { RoomFrame, Tabs } from '@intafaced/ui/lit/templates';
import { TestMark } from '../../../features/trade/venue/VenueKit';
import type { DeskParts } from '../futures/VenueFuturesDesk';
import { perpsCopy } from './copy';
import { DeskAlerts, type AlertDialogState } from './DeskAlerts';
import { AccountChip, HotkeysEntry } from './DeskAccount';
import { DeskMarkets } from './DeskMarkets';
import { moved, stepped, type Shares } from './split';

/**
 * The new perp desk's frame (Desk 1's arrangement, the redesign's chrome): the top bar, the totals strip, then markets on
 * the left, the chart in the centre with the positions, orders and history tabs under it, and the order ticket a
 * full-height column on the right. Every border between them is dragged (or moved with the arrow keys) to resize; a
 * double click puts it back. The frame fills the window below the app's bar, each panel scrolling on its own, so the
 * page itself never scrolls on a computer. On a phone the panels stack in the page.
 */
export function PerpsFrame(parts: DeskParts) {
  const { t } = perpsCopy.useCopy();
  const [side, setSide] = useState<Shares>(SIDE);
  const [centre, setCentre] = useState<Shares>(CENTRE);
  const [under, setUnder] = useState<Shares>(UNDER);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertDialog, setAlertDialog] = useState<AlertDialogState | null>(null);
  const symbol = parts.market.symbol;
  const layer = useRef<HTMLDivElement | null>(null);
  const fit = useCallback((el: HTMLDivElement | null) => {
    layer.current = el;
    return fitToWindow(el);
  }, []);
  const restore = useCallback(() => {
    setSide(SIDE);
    setCentre(CENTRE);
    setUnder(UNDER);
  }, []);
  const head = { market: parts.market, perps: parts.perps, choose: parts.choose, restore, layer };
  return (
    <RoomFrame
      template="desk"
      mode="pro"
      title={t('Perpetuals')}
      state={{ kind: 'ready' }}
      bar={<TopBar parts={parts} alertsOpen={alertsOpen} toggleAlerts={() => setAlertsOpen((open) => !open)} />}
    >
      <div className="pd-room" ref={fit}>
        <DeskAlerts
          market={parts.market}
          panel={alertsOpen}
          closePanel={() => setAlertsOpen(false)}
          dialog={alertDialog}
          setDialog={setAlertDialog}
        />
        {parts.alerts}
        <div className="pd-totals" data-testid="perps-totals">
          {parts.totals}
        </div>
        <SplitGrid className="pd-frame" cols={centre} rows={[1]} data-testid="perps-frame">
          <SplitCell col={0} row={0}>
            <SplitGrid className="pd-main" cols={side} rows={[1]}>
              <SplitCell col={0} row={0}>
                <Panel name={t('Markets')} head={head} testId="perps-markets">
                  <DeskMarkets
                    status={parts.status}
                    listing={parts.listing}
                    perps={parts.perps}
                    market={parts.market}
                    choose={parts.choose}
                  />
                  {parts.header}
                </Panel>
              </SplitCell>
              <Border axis="cols" label={t('Markets border')} shares={side} set={setSide} reset={SIDE} />
              <SplitCell col={1} row={0}>
                <SplitGrid className="pd-centre" cols={[1]} rows={under}>
                  <SplitCell col={0} row={0}>
                    <Panel
                      name={t('Chart')}
                      head={head}
                      testId="perps-chart"
                      tools={
                        <Button
                          tone="quiet"
                          size="sm"
                          aria-label={t('Chart alert', { symbol })}
                          title={t('Chart alert', { symbol })}
                          onClick={() => setAlertDialog({ mode: 'create' })}
                          data-testid="perps-chart-alert"
                        >
                          <BellPlus aria-hidden="true" />
                        </Button>
                      }
                    >
                      {parts.chart}
                    </Panel>
                  </SplitCell>
                  <Border axis="rows" label={t('Chart border')} shares={under} set={setUnder} reset={UNDER} />
                  <SplitCell col={0} row={1}>
                    <Panel name={t('Positions and orders')} head={head} testId="perps-blotter">
                      {parts.blotter}
                      {parts.specs}
                    </Panel>
                  </SplitCell>
                </SplitGrid>
              </SplitCell>
            </SplitGrid>
          </SplitCell>
          <Border axis="cols" label={t('Ticket border')} shares={centre} set={setCentre} reset={CENTRE} />
          <SplitCell col={1} row={0}>
            <Panel name={t('Order')} head={head} testId="perps-ticket">
              {parts.ticket}
            </Panel>
          </SplitCell>
        </SplitGrid>
      </div>
    </RoomFrame>
  );
}

/** Markets beside the centre, as Desk 1 measures them at 1440 wide. */
const SIDE: Shares = [1, 3.6];
/** The desk beside the ticket column. */
const CENTRE: Shares = [3.4, 1];
/** The chart over the positions. */
const UNDER: Shares = [2, 1];

/**
 * Sets the room's own height to the window below the point it starts at, less the space the page keeps under the room
 * (the desk template's gutter, inside the app's main), so the frame fills the screen and the page doesn't scroll; on a
 * phone the stylesheet lets it grow with its panels instead.
 */
function fitToWindow(el: HTMLDivElement | null) {
  if (!el || typeof window === 'undefined') return;
  const fit = () => {
    const box = el.getBoundingClientRect();
    const end = el.closest('main')?.getBoundingClientRect().bottom ?? box.bottom;
    el.style.setProperty('--pd-top', `${Math.max(0, box.top + window.scrollY)}px`);
    el.style.setProperty('--pd-below', `${Math.max(0, end - box.bottom)}px`);
  };
  fit();
  if (typeof ResizeObserver === 'undefined') return;
  const watch = new ResizeObserver(fit);
  watch.observe(document.documentElement);
  return () => watch.disconnect();
}

/** What every panel's header acts on: the one market they all follow (link group a), and the whole frame for its menu. */
type PanelHead = {
  market: VenueMarket;
  perps: readonly VenueMarket[];
  choose: (symbol: string) => void;
  restore: () => void;
  /** The room's root inside the palette scope, where the menu's list is drawn so it keeps Lime A. */
  layer: React.RefObject<HTMLDivElement | null>;
};

/**
 * One flat panel: a thin header row with its link group's square, its name, a search field showing the market it
 * follows, its own keys (the chart's alert key) and a ⋮ menu; its body scrolls.
 */
function Panel({
  name,
  head,
  testId,
  tools,
  children,
}: {
  name: string;
  head: PanelHead;
  testId: string;
  /** Keys after the market's search field (the chart's alert key). */
  tools?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = perpsCopy.useCopy();
  const symbol = head.market.symbol;
  return (
    <section className="pd-panel" aria-label={name} data-testid={testId}>
      <header className="pd-panel-head">
        <span className="pd-link" role="img" aria-label={t('Link group', { symbol })} data-group="a" />
        <span className="pd-panel-name">{name}</span>
        <MarketSearch head={head} />
        {tools}
        <Menu
          tone="quiet"
          size="sm"
          align="end"
          triggerLabel={t('Panel menu')}
          label={<EllipsisVertical aria-hidden="true" />}
          container={head.layer}
          items={[{ key: 'restore', label: t('Put the borders back'), onSelect: head.restore }]}
        />
      </header>
      <div className="pd-panel-body">{children}</div>
    </section>
  );
}

/**
 * The header's search field: it shows the market; a symbol or coin typed into it (any case) and Enter moves the desk to
 * that market, a name no market has is marked and changes nothing, and Escape or leaving the field puts the market back.
 */
function MarketSearch({ head }: { head: PanelHead }) {
  const { t } = perpsCopy.useCopy();
  const list = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const missing = draft !== null && draft.trim() !== '' && pick(head.perps, draft) === null;
  return (
    <>
      <SearchField
        className="pd-panel-search"
        label={t('Search markets')}
        icon={<Search aria-hidden="true" />}
        list={list}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? head.market.symbol}
        aria-invalid={missing || undefined}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setDraft(null);
          if (e.key !== 'Enter' || draft === null) return;
          const found = pick(head.perps, draft);
          if (!found) return;
          head.choose(found.symbol);
          setDraft(null);
        }}
      />
      <datalist id={list}>
        {head.perps.map((m) => (
          <option key={m.symbol} value={m.symbol} />
        ))}
      </datalist>
    </>
  );
}

/** The market a typed name means: its symbol, else its coin, else the first symbol it starts; any case. */
function pick(perps: readonly VenueMarket[], typed: string): VenueMarket | null {
  const q = typed.trim().toUpperCase();
  if (!q) return null;
  return (
    perps.find((m) => m.symbol.toUpperCase() === q) ??
    perps.find((m) => m.baseAsset.toUpperCase() === q) ??
    perps.find((m) => m.symbol.toUpperCase().startsWith(q)) ??
    null
  );
}

/** A border between two panels: dragged with the pointer or moved with the arrow keys; a double click puts it back. */
function Border({
  axis,
  label,
  shares,
  set,
  reset,
}: {
  axis: 'cols' | 'rows';
  label: string;
  shares: Shares;
  set: (next: Shares) => void;
  reset: Shares;
}) {
  const [drag, setDrag] = useState<{ from: number; start: Shares; size: number } | null>(null);
  const along = (e: React.PointerEvent) => (axis === 'cols' ? e.clientX : e.clientY);
  const before = shares[0] / (shares[0] + shares[1]);
  return (
    <SplitBorder
      axis={axis}
      aria-label={label}
      aria-valuenow={Math.round(before * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      onPointerDown={(e) => {
        const box = e.currentTarget.parentElement?.getBoundingClientRect();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDrag({ from: along(e), start: shares, size: box ? (axis === 'cols' ? box.width : box.height) : 0 });
      }}
      onPointerMove={(e) => {
        if (drag) set(moved(drag.start, along(e) - drag.from, drag.size));
      }}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={() => set(reset)}
      onKeyDown={(e) => {
        const back = axis === 'cols' ? 'ArrowLeft' : 'ArrowUp';
        const on = axis === 'cols' ? 'ArrowRight' : 'ArrowDown';
        if (e.key !== back && e.key !== on) return;
        e.preventDefault();
        set(stepped(shares, e.key === on ? 1 : -1));
      }}
    />
  );
}

/**
 * The desk's top bar: the layout tabs (one preset today), the venue and its network in the middle (the venue's own name,
 * TEST on a test stack), and at the end the alerts panel's bell, the Hotkeys entry, the settings, full screen and the
 * account chip.
 */
function TopBar({ parts, alertsOpen, toggleAlerts }: { parts: DeskParts; alertsOpen: boolean; toggleAlerts: () => void }) {
  const { t } = perpsCopy.useCopy();
  const full = useSyncExternalStore(onFullscreen, isFullscreen, () => false);
  const toggle = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.();
  }, []);
  return (
    <div className="pd-bar" data-testid="perps-bar">
      <Tabs label={t('Layouts')} items={[{ href: '/trade/perps', label: t('Layout desk') }]} current="/trade/perps" />
      <p className="pd-status" role="status" aria-label={t('Market status')} data-testid="perps-market-status">
        <span className="pd-dot" aria-hidden="true" />
        {t('Venue live', { venue: parts.status.venue.displayName })} <TestMark test={parts.status.test} />
      </p>
      <div className="pd-keys">
        <Button
          tone="quiet"
          size="sm"
          aria-label={t('Alerts')}
          title={t('Alerts')}
          aria-expanded={alertsOpen}
          aria-pressed={alertsOpen}
          onClick={toggleAlerts}
          data-testid="perps-alerts-bell"
        >
          <Bell aria-hidden="true" />
        </Button>
        <HotkeysEntry />
        <ButtonLink tone="quiet" size="sm" href="/view" aria-label={t('Settings')} title={t('Settings')}>
          <Settings aria-hidden="true" />
        </ButtonLink>
        <Button
          tone="quiet"
          size="sm"
          aria-label={full ? t('Leave full screen') : t('Full screen')}
          title={full ? t('Leave full screen') : t('Full screen')}
          onClick={toggle}
        >
          {full ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
        </Button>
        <AccountChip status={parts.status} owner={parts.owner} />
      </div>
    </div>
  );
}

const onFullscreen = (change: () => void) => {
  if (typeof document === 'undefined') return () => undefined;
  document.addEventListener('fullscreenchange', change);
  return () => document.removeEventListener('fullscreenchange', change);
};
const isFullscreen = () =>
  typeof document !== 'undefined' && document.fullscreenElement !== null && document.fullscreenElement !== undefined;
