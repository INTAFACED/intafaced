import { useId, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, Menu, PortalContainer, SearchField, type MenuItemSpec } from '@intafaced/ui/lit';
import { TableViewsProvider, type TableViews } from '../../../features/trade/venue/table-view';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { perpsCopy } from './copy';
import { DeskIcon } from './desk-icons';
import type { ResetState } from './layouts';
import { PanelMarketProvider } from './panel-market';

/** What a panel's header acts on: the market it shows and how a market chosen in it travels, and the frame for its menu. */
export type PanelHead = {
  market: VenueMarket;
  perps: readonly VenueMarket[];
  /** Every market the venue lists, spot too, for the chart's search; absent, its perpetuals. */
  listing?: readonly VenueMarket[];
  choose: (symbol: string) => void;
  restore: () => void;
  /** Whether Reset layout can put the layout back as its preset, or why not (`resetStateOf`); absent, it can. */
  reset?: ResetState;
  /** What drags the panel by its name; absent, it stays where it is. */
  grip?: React.HTMLAttributes<HTMLElement>;
  /** The room's root inside the palette scope, where the menu's list is drawn so it keeps Lime A. */
  layer: React.RefObject<HTMLDivElement | null>;
  /** The panel's link group: its square's number (`none` when in no group) and spoken name; absent, group 1. */
  link?: { group: string; label: string };
  /** The menu's own items, before Reset layout (joining a link group). */
  items?: readonly MenuItemSpec[];
  /** What the link square's own menu offers: the groups to join, and leaving one; absent or empty, the square is a mark. */
  linkItems?: readonly MenuItemSpec[];
};

/** How far, in CSS pixels, a press on the link key moves before it drags the panel instead of opening the groups. */
const DRAG_FROM_KEY = 4;

/**
 * The head's first cell: the link group's square. Where the panel can change its group, the square is the redesign's key
 * (a 44 by 43 cell, its fill changing under the pointer and while pressed) opening the groups to join; otherwise it only
 * shows the group. The square stays part of the row that drags the panel: the cell holds the press (so the menu, which
 * would open on the press itself, opens on the click), and a press that moves past `DRAG_FROM_KEY` drags the panel, as a
 * press on the rest of the row does; one that doesn't is a click and opens the groups.
 */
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
        // What drags the panel: the row itself, or on the chart its name's grip.
        const rowOf = e.currentTarget.closest('.pd-panel-head');
        const row = rowOf?.matches('[data-grip]') ? rowOf : rowOf?.querySelector('[data-grip]');
        const from = { x: e.clientX, y: e.clientY };
        const stop = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', stop);
          window.removeEventListener('pointercancel', stop);
        };
        // Moved far enough: the press becomes the row's own, which drags the panel and holds the pointer from here on.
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

/** What every panel's menu holds: the panel's own items, then Reset layout, saying why when there is nothing to reset. */
export function usePanelItems(head: PanelHead): MenuItemSpec[] {
  const { t } = perpsCopy.useCopy();
  const reset = head.reset ?? 'can';
  return [...(head.items ?? []), { key: 'restore', label: t(RESET_LABEL[reset]), disabled: reset !== 'can', onSelect: head.restore }];
}

/**
 * One panel in the redesign's chrome: a thin row with its link group's square and the market it follows behind a search
 * key, each in a cell of its own closed by a divider, then its own keys and a ⋮ menu, then its title; its body scrolls. The row drags the panel.
 */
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
  children,
}: {
  name: string;
  head: PanelHead;
  testId: string;
  /** The layout's panel type (`chart`, `watchlist` ...), for the styles every panel of a type shares. */
  type?: string;
  /** Where the panel's tables keep how the person arranged them; absent, the panel has none. */
  views?: TableViews;
  /** The title under the row; absent, the panel's body brings its own. */
  title?: string;
  /** The TEST mark of what the panel lists, on the title's line. */
  mark?: React.ReactNode;
  /** A panel on the whole account: no market to search or link. */
  account?: boolean;
  /** What sits right after the market's search field. */
  figures?: React.ReactNode;
  /** The panel's own keys, before the ⋮ menu. */
  tools?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = perpsCopy.useCopy();
  const items = usePanelItems(head);
  const grip = head.grip;
  const [narrowed, setNarrowed] = useState<VenueMarket | null>(null);
  const narrows = type === 'positions' || type === 'orders';
  const lists = narrowed ? { symbol: narrowed.symbol, asset: narrowed.baseAsset } : null;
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
        {figures}
        <span className="chrome-actions">
          {tools}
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
      {title ? (
        <h2 className="widget-title">
          {title} {mark}
        </h2>
      ) : null}
      <div className="pd-panel-body">
        <PanelMarketProvider value={lists}>
          {views ? (
            <TableViewsProvider value={views}>
              <PortalContainer container={head.layer}>{children}</PortalContainer>
            </TableViewsProvider>
          ) : (
            children
          )}
        </PanelMarketProvider>
      </div>
    </section>
  );
}

/**
 * The header's search key: pressing the magnifier opens its field. It shows the market; a symbol or coin typed into it
 * (any case) and Enter moves the desk to that market, or, in a list panel (`narrow`), narrows that panel alone to it. A
 * name no market has is marked and changes nothing, and Escape or leaving the field puts the market back. Its list of
 * markets is drawn while the field has focus, the only time the browser offers it, so a desk at rest holds one market
 * list (the chart's), not one per panel; the field names its role, a combobox, as it would with its list always drawn.
 */
function MarketSearch({ head, narrow }: { head: PanelHead; narrow?: (market: VenueMarket) => void }) {
  const { t } = perpsCopy.useCopy();
  const list = useId();
  const field = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const missing = draft !== null && draft.trim() !== '' && chooseTyped(head.perps, draft) === null;
  return (
    <>
      <SearchField
        className="pd-panel-search"
        label={t('Search markets')}
        id={field}
        icon={
          <label htmlFor={field}>
            <Search aria-hidden="true" />
          </label>
        }
        role="combobox"
        list={list}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? head.market.symbol}
        aria-invalid={missing || undefined}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => {
          setSearching(true);
          e.currentTarget.select();
        }}
        onBlur={() => {
          setSearching(false);
          setDraft(null);
        }}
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
      {searching ? (
        <datalist id={list}>
          {head.perps.map((m) => (
            <option key={m.symbol} value={m.symbol} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}

/** The market a typed name means: its symbol, else its coin, else the first symbol it starts; any case. */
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
