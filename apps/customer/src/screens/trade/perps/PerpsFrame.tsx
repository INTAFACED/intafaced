import { useCallback, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Bell, BellPlus, EllipsisVertical, LayoutTemplate, Maximize, Minimize, Plus, Search, Settings, UserRound } from 'lucide-react';
import { Button, ButtonLink, Field, Menu, SearchField, SplitBorder, SplitCell, SplitGrid } from '@intafaced/ui/lit';
import { Dialog, RoomFrame } from '@intafaced/ui/lit/templates';
import {
  DESK_LINK_COLOURS,
  type DeskLinkColour,
  type DeskLinkContext,
  type DeskPanel,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { TestMark } from '../../../features/trade/venue/VenueKit';
import { useDeviceStored } from '../../../shared/device-stored';
import { useEventListener } from '../../../shared/outside';
import type { DeskParts } from '../futures/VenueFuturesDesk';
import { perpsCopy } from './copy';
import { DeskAlerts, type AlertDialogState } from './DeskAlerts';
import {
  activeLayout,
  chooseIn,
  createLayout,
  cycle,
  deleteLayout,
  DESK_PERP_PRESET_IDS,
  firstLayouts,
  joinColour,
  jump,
  LAYOUT_NAME_MAX,
  marketOf,
  MIN_CELLS,
  moveBorder,
  orderColour,
  readLayouts,
  renameLayout,
  resetBorder,
  resetBorders,
  sharesOf,
  startFrom,
  switchTo,
  treeOf,
  unlink,
  withDesk,
  type DeskPerpPresetId,
  type LinkChange,
  type Markets,
  type PerpLayout,
  type PerpLayouts,
  type Refusal,
  type Tree,
} from './layouts';

/** Where this device keeps the perp desk's layouts. */
export const LAYOUTS_KEY = 'intafaced.trade.perps.layouts';

/**
 * The new perp desk's frame (Desk 1's arrangement, the redesign's chrome): the top bar with the layout tabs, the totals
 * strip, then the shown layout's panels in docked columns (`layouts.ts`). The three presets are Trade (markets, the
 * chart over the positions, the order ticket a full-height column), Chart focus (no markets column, a taller chart) and
 * Two charts (a second chart in its own link group). Every border between panels is dragged (or moved with the arrow
 * keys) a grid step at a time; a double click puts it back where the layout's preset has it. Each change is kept on this
 * device. The frame fills the window below the app's bar, each panel scrolling on its own, so the page itself never
 * scrolls on a computer. On a phone the panels stack in the page.
 */
export function PerpsFrame(parts: DeskParts) {
  const { t } = perpsCopy.useCopy();
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertDialog, setAlertDialog] = useState<AlertDialogState | null>(null);
  const [unkept, setUnkept] = useState(false);
  const deskMarket: DeskLinkContext = { symbol: parts.market.symbol, venue: parts.status.venue.id, kind: 'perpetual' };
  const other = parts.perps.find((m) => m.symbol !== parts.market.symbol) ?? parts.market;
  const markets: Markets = { desk: deskMarket, other: { ...deskMarket, symbol: other.symbol } };
  const presetNames: Record<DeskPerpPresetId, string> = {
    trade: t('Preset trade'),
    'chart-focus': t('Preset chart focus'),
    'two-charts': t('Preset two charts'),
  };
  const [state, setState] = useDeviceStored<PerpLayouts>(
    LAYOUTS_KEY,
    () => readLayouts(kept(LAYOUTS_KEY), () => firstLayouts(presetNames, markets)),
    () => setUnkept(true),
  );
  const layout = activeLayout(state);
  const desk = layout.desk;
  const setDesk = (next: DeskWorkspaceV2) => setState((held) => withDesk(held, next));
  const applyLink = (change: LinkChange) => {
    setDesk(change.desk);
    if (change.order && change.order.symbol !== parts.market.symbol) parts.choose(change.order.symbol);
  };
  const [adding, setAdding] = useState(false);
  const layer = useRef<HTMLDivElement | null>(null);
  const fit = useCallback((el: HTMLDivElement | null) => {
    layer.current = el;
    return fitToWindow(el);
  }, []);
  const create = (from: DeskPerpPresetId | 'scratch') => {
    setAdding(false);
    setState((held) => {
      const next = createLayout(held, from, from === 'scratch' ? t('New layout') : presetNames[from], markets);
      return typeof next === 'string' ? held : next;
    });
  };
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) => layoutKey(e, setState, setAdding));
  const tree = treeOf(desk);
  const panelProps = {
    parts,
    desk,
    deskMarket,
    layer,
    setDesk,
    applyLink,
    openAlert: () => setAlertDialog({ mode: 'create' }),
  };
  return (
    <RoomFrame
      template="desk"
      mode="pro"
      title={t('Perpetuals')}
      state={{ kind: 'ready' }}
      bar={
        <TopBar
          parts={parts}
          alertsOpen={alertsOpen}
          toggleAlerts={() => setAlertsOpen((open) => !open)}
          tabs={
            <LayoutTabs
              state={state}
              setState={setState}
              adding={adding}
              setAdding={setAdding}
              create={create}
              names={presetNames}
              markets={markets}
              layer={layer}
            />
          }
        />
      }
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
        {unkept ? (
          <p className="pd-unkept" role="status" data-testid="perps-layouts-unkept">
            {t('Layouts not kept')}
          </p>
        ) : null}
        <div className="pd-totals" data-testid="perps-totals">
          {parts.totals}
        </div>
        {tree ? <Node tree={tree} root panel={panelProps} desk={desk} setDesk={setDesk} /> : <p role="alert">{t('Layout not drawable')}</p>}
      </div>
    </RoomFrame>
  );
}

/** What this device keeps under `key`; null when nothing is, or storage can't be read. */
function kept(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * The layout keys (S08): Option or Alt with ← and → for the previous and next layout, 1 to 8 to jump to one, N for a
 * new one. Not while the person is typing in a field.
 */
function layoutKey(e: KeyboardEvent, setState: (update: (held: PerpLayouts) => PerpLayouts) => void, setAdding: (open: boolean) => void) {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || typing(e.target)) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    setState((held) => cycle(held, e.key === 'ArrowRight' ? 1 : -1));
    return;
  }
  const digit = /^Digit([1-8])$/.exec(e.code);
  if (digit) {
    e.preventDefault();
    setState((held) => jump(held, Number(digit[1])));
    return;
  }
  if (e.code === 'KeyN') {
    e.preventDefault();
    setAdding(true);
  }
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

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

/**
 * The layout tabs at the start of the top bar (S10): one per layout, the shown one lit, each with its own menu (rename,
 * delete); then + opens the new-layout popover: start from scratch, or from one of the three presets.
 */
function LayoutTabs({
  state,
  setState,
  adding,
  setAdding,
  create,
  names,
  markets,
  layer,
}: {
  state: PerpLayouts;
  setState: (update: PerpLayouts | ((held: PerpLayouts) => PerpLayouts)) => void;
  adding: boolean;
  setAdding: (open: boolean) => void;
  create: (from: DeskPerpPresetId | 'scratch') => void;
  names: Record<DeskPerpPresetId, string>;
  markets: Markets;
  layer: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = perpsCopy.useCopy();
  const [renaming, setRenaming] = useState<PerpLayout | null>(null);
  const [deleting, setDeleting] = useState<PerpLayout | null>(null);
  const popover = useId();
  return (
    <nav className="pd-tabs" aria-label={t('Layouts')} data-testid="perps-layouts">
      {state.layouts.map((one, i) => {
        const shown = one.id === state.active;
        return (
          <div key={one.id} className="pd-tab" data-active={shown || undefined} data-testid={`perps-layout-${one.id}`}>
            <Button
              tone="quiet"
              size="sm"
              className="pd-tab-main"
              aria-current={shown ? 'true' : undefined}
              title={i < 8 ? t('Layout key', { n: i + 1 }) : undefined}
              onClick={() => setState((held) => switchTo(held, one.id))}
            >
              {one.name}
            </Button>
            <Menu
              tone="quiet"
              size="sm"
              align="start"
              triggerLabel={t('Layout menu', { name: one.name })}
              label={<LayoutTemplate aria-hidden="true" />}
              container={layer}
              items={[
                { key: 'rename', label: t('Rename layout'), onSelect: () => setRenaming(one), testId: `perps-rename-${one.id}` },
                {
                  key: 'delete',
                  label: state.layouts.length > 1 ? t('Delete layout') : t('Delete layout last'),
                  disabled: state.layouts.length === 1,
                  onSelect: () => setDeleting(one),
                  testId: `perps-delete-${one.id}`,
                },
              ]}
            />
          </div>
        );
      })}
      <div className="pd-add">
        <Button
          tone="quiet"
          size="sm"
          aria-label={t('New layout key')}
          title={t('New layout key')}
          aria-expanded={adding}
          aria-controls={adding ? popover : undefined}
          onClick={() => setAdding(!adding)}
          data-testid="perps-layout-add"
        >
          <Plus aria-hidden="true" />
        </Button>
        {adding ? (
          <div
            id={popover}
            className="pd-presets"
            role="dialog"
            aria-label={t('New layout')}
            data-testid="perps-presets"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setAdding(false);
            }}
          >
            <Button tone="quiet" className="pd-preset" onClick={() => create('scratch')} data-testid="perps-preset-scratch">
              <span className="pd-preset-title">{t('Start from scratch')}</span>
              <PresetArt desk={startFrom('scratch', markets)} />
            </Button>
            <p className="pd-presets-head">{t('Start from a template')}</p>
            {DESK_PERP_PRESET_IDS.map((preset) => (
              <Button key={preset} tone="quiet" className="pd-preset" onClick={() => create(preset)} data-testid={`perps-preset-${preset}`}>
                <span className="pd-preset-title">{names[preset]}</span>
                <PresetArt desk={startFrom(preset, markets)} />
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      {renaming ? (
        <RenameDialog
          layout={renaming}
          close={() => setRenaming(null)}
          rename={(name) => {
            const next = renameLayout(state, renaming.id, name);
            if (typeof next === 'string') return next;
            setState(next);
            setRenaming(null);
            return null;
          }}
        />
      ) : null}
      {deleting ? (
        <Dialog title={t('Delete title', { name: deleting.name })} closeLabel={t('Close')} alert onClose={() => setDeleting(null)}>
          <p>{t('Delete body')}</p>
          <div className="pd-dialog-keys">
            <Button tone="secondary" onClick={() => setDeleting(null)}>
              {t('Cancel')}
            </Button>
            <Button
              tone="down"
              onClick={() => {
                const next = deleteLayout(state, deleting.id);
                if (typeof next !== 'string') setState(next);
                setDeleting(null);
              }}
              data-testid="perps-delete-confirm"
            >
              {t('Delete')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </nav>
  );
}

const REFUSAL_WORDS: Record<Exclude<Refusal, 'too-many' | 'last'>, 'Name blank' | 'Name too long' | 'Name taken'> = {
  blank: 'Name blank',
  'too-long': 'Name too long',
  taken: 'Name taken',
};

/** Rename: one field, its refusal said under it; nothing changes until it is accepted. */
function RenameDialog({ layout, close, rename }: { layout: PerpLayout; close: () => void; rename: (name: string) => Refusal | null }) {
  const { t } = perpsCopy.useCopy();
  const [name, setName] = useState(layout.name);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const words =
    refused && refused in REFUSAL_WORDS ? t(REFUSAL_WORDS[refused as keyof typeof REFUSAL_WORDS], { max: LAYOUT_NAME_MAX }) : undefined;
  return (
    <Dialog title={t('Rename title', { name: layout.name })} closeLabel={t('Close')} onClose={close} data-testid="perps-rename">
      <form
        className="pd-rename"
        onSubmit={(e) => {
          e.preventDefault();
          setRefused(rename(name));
        }}
      >
        <Field
          label={t('Layout name')}
          value={name}
          autoComplete="off"
          error={words}
          onChange={(e) => {
            setName(e.target.value);
            setRefused(null);
          }}
        />
        <div className="pd-dialog-keys">
          <Button tone="secondary" onClick={close}>
            {t('Cancel')}
          </Button>
          <Button tone="primary" type="submit">
            {t('Save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A small drawing of a layout's panels, from its own grid: the chart panels marked, the rest plain. */
function PresetArt({ desk }: { desk: DeskWorkspaceV2 }) {
  return (
    <span className="pd-preset-art" aria-hidden="true">
      {desk.panels.map((panel) => (
        <span
          key={panel.id}
          data-type={panel.type}
          style={{
            gridColumn: `${panel.grid.x + 1} / span ${panel.grid.w}`,
            gridRow: `${panel.grid.y + 1} / span ${panel.grid.h}`,
          }}
        />
      ))}
    </span>
  );
}

type PanelProps = {
  parts: DeskParts;
  desk: DeskWorkspaceV2;
  deskMarket: DeskLinkContext;
  /** The room's root inside the palette scope, where the menus' lists are drawn so they keep Lime A. */
  layer: React.RefObject<HTMLDivElement | null>;
  setDesk: (next: DeskWorkspaceV2) => void;
  applyLink: (change: LinkChange) => void;
  openAlert: () => void;
};

/** One part of the tree: a panel, or two parts with the border between them. */
function Node({
  tree,
  root = false,
  panel,
  desk,
  setDesk,
}: {
  tree: Tree;
  root?: boolean;
  panel: PanelProps;
  desk: DeskWorkspaceV2;
  setDesk: (next: DeskWorkspaceV2) => void;
}) {
  if (tree.kind === 'panel') return <Panel {...panel} panel={tree.panel} />;
  const shares = sharesOf(tree);
  const cols = tree.axis === 'cols';
  return (
    <SplitGrid
      className={root ? 'pd-frame' : 'pd-split'}
      cols={cols ? shares : [1]}
      rows={cols ? [1] : shares}
      data-testid={root ? 'perps-frame' : undefined}
    >
      <SplitCell col={0} row={0}>
        <Node tree={tree.a} panel={panel} desk={desk} setDesk={setDesk} />
      </SplitCell>
      <Border split={tree} desk={desk} setDesk={setDesk} />
      <SplitCell col={cols ? 1 : 0} row={cols ? 0 : 1}>
        <Node tree={tree.b} panel={panel} desk={desk} setDesk={setDesk} />
      </SplitCell>
    </SplitGrid>
  );
}

const PANEL_WORDS = {
  watchlist: { name: 'Markets', testId: 'perps-markets' },
  chart: { name: 'Chart', testId: 'perps-chart' },
  positions: { name: 'Positions and orders', testId: 'perps-blotter' },
  'order-entry': { name: 'Order', testId: 'perps-ticket' },
} as const;

const wordsOf = (panel: DeskPanel) => PANEL_WORDS[panel.type as keyof typeof PANEL_WORDS];

/** The panel's spoken name: its type's, numbered when the desk has two of that type. */
function usePanelName(desk: DeskWorkspaceV2, panel: DeskPanel): string {
  const { t } = perpsCopy.useCopy();
  const same = desk.panels.filter((one) => one.type === panel.type);
  const base = t(wordsOf(panel).name);
  return same.length > 1 ? t('Panel numbered', { name: base, n: same.indexOf(panel) + 1 }) : base;
}

/** The colours' spoken names: the link colours by number, as the squares draw them from the kit's link roles. */
const COLOUR_NUMBER: Record<DeskLinkColour, 1 | 2 | 3 | 4> = { green: 1, blue: 2, amber: 3, red: 4 };

/**
 * One flat panel: a thin header row with its link group's square, its name, a search field showing the market it shows,
 * its own keys (the chart's alert key) and a ⋮ menu (its link group, and putting the borders back); its body scrolls.
 */
function Panel({ parts, desk, deskMarket, layer, setDesk, applyLink, openAlert, panel }: PanelProps & { panel: DeskPanel }) {
  const { t } = perpsCopy.useCopy();
  const name = usePanelName(desk, panel);
  const shownContext = marketOf(desk, panel, deskMarket);
  const shown = parts.perps.find((m) => m.symbol === shownContext.symbol) ?? parts.market;
  const onDesk = shown.symbol === parts.market.symbol;
  const colour = desk.links?.members[panel.id];
  const words = wordsOf(panel);
  const isChart = panel.type === 'chart';
  const testId = isChart && desk.panels.find((one) => one.type === 'chart') !== panel ? `perps-${panel.id}` : words.testId;
  const choose = (symbol: string) => {
    const result = chooseIn(desk, panel.id, { ...deskMarket, symbol }, deskMarket);
    applyLink(result);
  };
  const linkItems = DESK_LINK_COLOURS.map((each) => ({
    key: `link-${each}`,
    label: t(each === colour ? 'Link group in use' : 'Link group join', { n: COLOUR_NUMBER[each] }),
    disabled: each === colour,
    onSelect: () => applyLink(joinColour(desk, panel.id, each, deskMarket)),
    testId: `${testId}-link-${each}`,
  }));
  const unlinkItem =
    isChart && colour !== undefined
      ? [
          {
            key: 'unlink',
            label: t('Unlink panel'),
            onSelect: () => setDesk(unlink(desk, panel.id, deskMarket)),
            testId: `${testId}-unlink`,
          },
        ]
      : [];
  const body =
    panel.type === 'watchlist' ? (
      <>
        {parts.markets}
        {parts.header}
      </>
    ) : panel.type === 'chart' ? (
      desk.panels.filter((one) => one.type === 'chart').length > 1 ? (
        parts.chartOf(shown, { bookTapeOpen: false })
      ) : onDesk ? (
        parts.chart
      ) : (
        parts.chartOf(shown)
      )
    ) : panel.type === 'positions' ? (
      <>
        {parts.blotter}
        {parts.specs}
      </>
    ) : (
      parts.ticket
    );
  return (
    <section className="pd-panel" aria-label={name} data-testid={testId} data-type={panel.type} data-panel={panel.id}>
      <header className="pd-panel-head">
        {colour ? (
          <span
            className="pd-link"
            role="img"
            aria-label={t('Link group', { symbol: shown.symbol, n: COLOUR_NUMBER[colour] })}
            data-group={COLOUR_NUMBER[colour]}
            data-order={colour === orderColour(desk) || undefined}
          />
        ) : (
          <span className="pd-link" role="img" aria-label={t('Not linked', { symbol: shown.symbol })} data-group="none" />
        )}
        <span className="pd-panel-name">{name}</span>
        <MarketSearch current={shown.symbol} perps={parts.perps} choose={choose} />
        {isChart && onDesk ? (
          <Button
            tone="quiet"
            size="sm"
            aria-label={t('Chart alert', { symbol: shown.symbol })}
            title={t('Chart alert', { symbol: shown.symbol })}
            onClick={openAlert}
            data-testid="perps-chart-alert"
          >
            <BellPlus aria-hidden="true" />
          </Button>
        ) : null}
        <Menu
          tone="quiet"
          size="sm"
          align="end"
          triggerLabel={t('Panel menu')}
          label={<EllipsisVertical aria-hidden="true" />}
          container={layer}
          items={[
            ...linkItems,
            ...unlinkItem,
            { key: 'restore', label: t('Put the borders back'), onSelect: () => setDesk(resetBorders(desk)) },
          ]}
        />
      </header>
      <div className="pd-panel-body">{body}</div>
    </section>
  );
}

/**
 * The header's search field: it shows the panel's market; a symbol or coin typed into it (any case) and Enter moves the
 * panel, and every panel in its link group, to that market; a name no market has is marked and changes nothing, and
 * Escape or leaving the field puts the market back.
 */
function MarketSearch({ current, perps, choose }: { current: string; perps: readonly VenueMarket[]; choose: (symbol: string) => void }) {
  const { t } = perpsCopy.useCopy();
  const list = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const missing = draft !== null && draft.trim() !== '' && pick(perps, draft) === null;
  return (
    <>
      <SearchField
        className="pd-panel-search"
        label={t('Search markets')}
        icon={<Search aria-hidden="true" />}
        list={list}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? current}
        aria-invalid={missing || undefined}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setDraft(null);
          if (e.key !== 'Enter' || draft === null) return;
          const found = pick(perps, draft);
          if (!found) return;
          choose(found.symbol);
          setDraft(null);
        }}
      />
      <datalist id={list}>
        {perps.map((m) => (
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

/** The border's spoken name: the order column, the markets column, the chart over the positions, else its two panels'. */
function useBorderLabel(desk: DeskWorkspaceV2, split: Extract<Tree, { kind: 'split' }>): string {
  const { t } = perpsCopy.useCopy();
  const first = (tree: Tree, end: boolean): DeskPanel => (tree.kind === 'panel' ? tree.panel : first(end ? tree.b : tree.a, end));
  const before = first(split.a, true);
  const after = first(split.b, false);
  const nameBefore = usePanelName(desk, before);
  const nameAfter = usePanelName(desk, after);
  if (split.axis === 'cols' && split.b.kind === 'panel' && after.type === 'order-entry') return t('Ticket border');
  if (split.axis === 'cols' && split.a.kind === 'panel' && before.type === 'watchlist') return t('Markets border');
  if (split.axis === 'rows' && before.type === 'chart' && after.type === 'positions' && split.a.kind === 'panel') return t('Chart border');
  return t('Border between', { before: nameBefore, after: nameAfter });
}

/**
 * A border between two parts: dragged with the pointer or moved with the arrow keys, a grid step at a time, as far as
 * each panel keeps its least size; a double click puts it back where the layout's preset has it.
 */
function Border({
  split,
  desk,
  setDesk,
}: {
  split: Extract<Tree, { kind: 'split' }>;
  desk: DeskWorkspaceV2;
  setDesk: (next: DeskWorkspaceV2) => void;
}) {
  const label = useBorderLabel(desk, split);
  const [drag, setDrag] = useState<{ from: number; at: number; size: number } | null>(null);
  const axis = split.axis;
  const along = (e: React.PointerEvent) => (axis === 'cols' ? e.clientX : e.clientY);
  const [a, b] = sharesOf(split);
  const span = a + b;
  return (
    <SplitBorder
      axis={axis}
      aria-label={label}
      aria-valuenow={Math.round((a / span) * 100)}
      aria-valuemin={Math.round((MIN_CELLS / span) * 100)}
      aria-valuemax={Math.round(((span - MIN_CELLS) / span) * 100)}
      tabIndex={0}
      data-path={split.path}
      onPointerDown={(e) => {
        const box = e.currentTarget.parentElement?.getBoundingClientRect();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDrag({ from: along(e), at: split.at, size: box ? (axis === 'cols' ? box.width : box.height) : 0 });
      }}
      onPointerMove={(e) => {
        if (!drag || !(drag.size > 0)) return;
        setDesk(moveBorder(desk, split.path, drag.at + ((along(e) - drag.from) / drag.size) * span));
      }}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={() => setDesk(resetBorder(desk, split.path))}
      onKeyDown={(e) => {
        const back = axis === 'cols' ? 'ArrowLeft' : 'ArrowUp';
        const on = axis === 'cols' ? 'ArrowRight' : 'ArrowDown';
        if (e.key !== back && e.key !== on) return;
        e.preventDefault();
        setDesk(moveBorder(desk, split.path, split.at + (e.key === on ? 1 : -1)));
      }}
    />
  );
}

/**
 * The desk's top bar: the layout tabs, the market status in the middle, and at the right the alerts panel's bell, the
 * settings, full screen and the account.
 */
function TopBar({
  parts,
  alertsOpen,
  toggleAlerts,
  tabs,
}: {
  parts: DeskParts;
  alertsOpen: boolean;
  toggleAlerts: () => void;
  tabs: React.ReactNode;
}) {
  const { t } = perpsCopy.useCopy();
  const full = useSyncExternalStore(onFullscreen, isFullscreen, () => false);
  const toggle = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.();
  }, []);
  return (
    <div className="pd-bar" data-testid="perps-bar">
      {tabs}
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
        <ButtonLink tone="quiet" size="sm" href="/uc/account" aria-label={t('Account')} title={t('Account')}>
          <UserRound aria-hidden="true" />
        </ButtonLink>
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
