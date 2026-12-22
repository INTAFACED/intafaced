import { useSummit } from '../summit/summit-context';
import { useId, useRef, useState } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { Search } from 'lucide-react';
import { Button, Menu, PortalContainer, SearchField, type MenuItemSpec } from '@intafaced/ui/lit';
import { TableKeyAtProvider, TableViewsProvider, type TableViews } from '../../venue/table-view';
import type { VenueMarket } from '../../venue-api';
import { perpsCopy } from './copy';
import { DeskIcon } from './desk-icons';
import type { ResetState } from './layouts';
import { PanelMarketProvider, PanelRowsProvider, pickListed, type PanelRows } from './panel-market';
import { RowScopeSwitch, type RowScopeHead } from './link-rows';

export type PanelHead = {
  market: VenueMarket;
  perps: readonly VenueMarket[];
  listing?: readonly VenueMarket[];
  choose: (symbol: string) => void;
  restore: () => void;
  reset?: ResetState;
  grip?: React.HTMLAttributes<HTMLElement>;
  moves?: Partial<Record<PanelSide, () => void>>;
  lift?: () => void;
  layer: React.RefObject<HTMLDivElement | null>;
  link?: { group: string; label: string };
  items?: readonly MenuItemSpec[];
  linkItems?: readonly MenuItemSpec[];
  rows?: RowScopeHead;
};

type PanelSide = 'start' | 'end' | 'top' | 'bottom';

const ARROW_SIDE: Record<string, PanelSide> = { ArrowUp: 'top', ArrowDown: 'bottom', ArrowLeft: 'start', ArrowRight: 'end' };
const FLIPPED: Partial<Record<PanelSide, PanelSide>> = { start: 'end', end: 'start' };

export function PanelGrip({ head, name, held = false }: { head: PanelHead; name: string; held?: boolean }) {
  const { t } = perpsCopy.useCopy();
  const hint = useId();
  if (!head.grip) return null;
  return (
    <span
      className="pd-panel-grip"
      role="button"
      tabIndex={0}
      aria-roledescription="draggable"
      aria-describedby={hint}
      {...(held ? { title: head.grip.title } : { 'data-grip': '', ...head.grip })}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && head.lift) {
          e.preventDefault();
          return head.lift();
        }
        const arrow = ARROW_SIDE[e.key];
        if (!arrow) return;
        e.preventDefault();
        const side = getComputedStyle(e.currentTarget).direction === 'rtl' ? (FLIPPED[arrow] ?? arrow) : arrow;
        head.moves?.[side]?.();
      }}
    >
      <span className="sr-only">{t('Move panel', { name })}</span>
      <span id={hint} hidden>
        {t('Move panel hint')}
      </span>
    </span>
  );
}

const DRAG_FROM_KEY = 4;

export function LinkKey({ head, className = 'color-chip' }: { head: PanelHead; className?: string }) {
  const { t } = perpsCopy.useCopy();
  const label = head.link?.label ?? t('Link group', { symbol: head.market.symbol, n: 1 });
  const chip = <span className={className} role="img" aria-label={label} data-group={head.link?.group ?? '1'} />;
  if (!head.linkItems?.length) return <span className="pd-head-cell pd-head-link">{chip}</span>;
  return (
    <span
      className="pd-head-cell pd-head-link"
      data-key=""
      onPointerDownCapture={(e) => {
        if (e.button !== 0 || !head.grip) return;
        e.stopPropagation();
        const rowOf = e.currentTarget.closest('.pd-panel-head');
        const row = rowOf?.matches('[data-grip]') ? rowOf : rowOf?.querySelector('[data-grip]');
        const from = { x: e.clientX, y: e.clientY };
        const stop = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', stop);
          window.removeEventListener('pointercancel', stop);
        };
        const move = (ev: PointerEvent) => {
          if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < DRAG_FROM_KEY) return;
          stop();
          row?.dispatchEvent(
            new PointerEvent('pointerdown', {
              bubbles: true,
              pointerId: ev.pointerId,
              pointerType: ev.pointerType,
              button: 0,
              buttons: 1,
              clientX: ev.clientX,
              clientY: ev.clientY,
            }),
          );
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', stop);
        window.addEventListener('pointercancel', stop);
      }}
      onMouseDownCapture={(e) => {
        if (e.button === 0 && head.grip) e.stopPropagation();
      }}
    >
      <Menu
        tone="bare"
        className="pd-link-key"
        align="start"
        triggerLabel={label}
        label={chip}
        container={head.layer}
        items={head.linkItems}
      />
    </span>
  );
}

const RESET_LABEL = { can: 'Reset layout', 'at-preset': 'Reset layout at preset', scratch: 'Reset layout scratch' } as const;

export function usePanelItems(head: PanelHead): MenuItemSpec[] {
  const { t } = perpsCopy.useCopy();
  const reset = head.reset ?? 'can';
  return [...(head.items ?? []), { key: 'restore', label: t(RESET_LABEL[reset]), disabled: reset !== 'can', onSelect: head.restore }];
}

export function Panel({
  name,
  head,
  testId,
  type,
  views,
  title,
  mark,
  account = false,
  figures,
  tools,
  strip,
  children,
}: {
  name: string;
  head: PanelHead;
  testId: string;
  type?: string;
  views?: TableViews;
  title?: string;
  mark?: React.ReactNode;
  account?: boolean;
  figures?: React.ReactNode;
  tools?: React.ReactNode;
  strip?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = perpsCopy.useCopy();
  const compact = useSummit() && (type === 'order-entry' || type === 'depth' || type === 'tape');
  const items = usePanelItems(head);
  const grip = head.grip;
  const [narrowed, setNarrowed] = useState<VenueMarket | null>(null);
  const narrows = type === 'positions' || type === 'orders';
  const wide = useAppProduct() === 'desktop';
  const scope = narrows && wide ? head.rows : undefined;
  const lists = narrowed
    ? { symbol: narrowed.symbol, asset: narrowed.baseAsset }
    : scope?.value === 'market'
      ? { symbol: head.market.symbol, asset: head.market.baseAsset }
      : null;
  const rows: PanelRows = {
    market: head.market.symbol,
    pick: wide ? pickListed(head.perps, head.choose) : null,
    showAll: () => {
      setNarrowed(null);
      scope?.set('all');
    },
  };
  const keyInHead = narrows || type === 'watchlist';
  const [tableKey, setTableKey] = useState<HTMLElement | null>(null);
  return (
    <section
      className="pd-panel"
      aria-label={name}
      data-testid={testId}
      data-type={type}
      data-lit-ticket={type === 'order-entry' ? 'dense' : undefined}
    >
      <header
        className="pd-panel-head widget-chrome"
        data-lit-keys="head"
        data-grip={grip ? '' : undefined}
        {...grip}
        onPointerDown={(e) => {
          if (!(e.target instanceof Element)) return;
          const inOpenMenu = !e.currentTarget.contains(e.target);
          if (!inOpenMenu && !e.target.closest('button, input, a, label')) grip?.onPointerDown?.(e);
        }}
      >
        <PanelGrip head={head} name={name} held />
        {account ? null : <LinkKey head={head} />}
        {account || type === 'watchlist' || type === 'scanner' ? null : (
          <span className="pd-head-cell pd-head-search">
            <MarketSearch head={head} narrow={narrows ? setNarrowed : undefined} />
            {narrowed ? (
              <Button
                tone="bare"
                size="sm"
                className="pd-narrowed"
                aria-label={t('Narrowed to market', { asset: narrowed.baseAsset })}
                onClick={() => setNarrowed(null)}
              >
                {narrowed.baseAsset} ×
              </Button>
            ) : null}
          </span>
        )}
        {scope ? <RowScopeSwitch head={scope} market={head.market} narrowed={narrowed !== null} onPick={() => setNarrowed(null)} /> : null}
        {compact ? (
          <h2 className="sm-heading" data-panel-title="">
            {title ?? name} {mark}
          </h2>
        ) : null}
        {figures}
        <span className="chrome-actions">
          {type === 'watchlist' ? <span className="pd-head-table-key" ref={setTableKey} /> : null}
          {tools}
          {narrows ? <span className="pd-head-table-key" ref={setTableKey} /> : null}
          <Menu
            tone="bare"
            className="chrome-btn"
            align="end"
            triggerLabel={t('Panel menu')}
            label={<DeskIcon name="kebab" />}
            container={head.layer}
            items={items}
          />
        </span>
      </header>
      {title && !compact ? (
        <h2 className="widget-title" data-panel-title="">
          {title} {mark}
        </h2>
      ) : null}
      {strip ? <div className="pd-panel-strip">{strip}</div> : null}
      <div className="pd-panel-body">
        <PanelMarketProvider value={lists}>
          <PanelRowsProvider value={rows}>
            <TableKeyAtProvider value={keyInHead ? tableKey : undefined}>
              {views ? (
                <TableViewsProvider value={views}>
                  <PortalContainer container={head.layer}>{children}</PortalContainer>
                </TableViewsProvider>
              ) : (
                children
              )}
            </TableKeyAtProvider>
          </PanelRowsProvider>
        </PanelMarketProvider>
      </div>
    </section>
  );
}

function MarketSearch({ head, narrow }: { head: PanelHead; narrow?: (market: VenueMarket) => void }) {
  const { t } = perpsCopy.useCopy();
  const list = useId();
  const field = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const missing = draft !== null && draft.trim() !== '' && chooseTyped(head.perps, draft) === null;
  return (
    <div className="pd-head-search-wrap" ref={wrap}>
      <Button
        tone="bare"
        className="pd-head-search-key"
        data-part="before"
        data-testid="perps-market-search-open"
        aria-label={t('Search markets')}
        onClick={() => wrap.current?.querySelector('input')?.focus()}
      >
        <Search aria-hidden="true" />
      </Button>
      <SearchField
        className="pd-panel-search"
        label={t('Search markets')}
        id={field}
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
          const found = chooseTyped(head.perps, draft);
          if (!found) return;
          setDraft(null);
          if (!narrow) return head.choose(found.symbol);
          narrow(found);
          e.currentTarget.blur();
        }}
      />
      <datalist id={list}>
        {head.perps.map((m) => (
          <option key={m.symbol} value={m.symbol} />
        ))}
      </datalist>
    </div>
  );
}

function chooseTyped(perps: readonly VenueMarket[], typed: string): VenueMarket | null {
  const q = typed.trim().toUpperCase();
  if (!q) return null;
  return (
    perps.find((m) => m.symbol.toUpperCase() === q) ??
    perps.find((m) => m.baseAsset.toUpperCase() === q) ??
    perps.find((m) => m.symbol.toUpperCase().startsWith(q)) ??
    null
  );
}
