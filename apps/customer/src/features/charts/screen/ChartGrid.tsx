import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useChartMoves } from '../../../shared/chart-moves';
import { useEventListener } from '../../../shared/outside';
import { useSession } from '../../session';
import { useDeviceSetting } from '../../trade';
import type { ChartInterval } from '../../trade';
import { findMarket, pairOf, type DeskMarket } from '../../trade';
import type { ChartHost } from './chart-host';
import { CHART_STYLES, type ChartStyle, type ColourScheme } from './chart-style';
import { chartsCopy } from './copy';
import { Button, Checkbox, Dialog, navigate, Select, StateBlock } from './deps';
import {
  applyChange,
  cellsFor,
  chartCount,
  DEFAULT_GRID,
  EVEN_SIZES,
  followers,
  GROUPS,
  gridKey,
  isGridSetting,
  LAYOUT_IDS,
  LAYOUTS,
  limitedLayoutAfter,
  reasonFor,
  resize,
  withVisible,
  type CellSetting,
  type GridSetting,
  type Group,
  type LayoutId,
  type LimitRead,
  type SyncSet,
} from './grid';
import { MarketChartWidget, type AddonView, type WidgetProps } from './MarketChartWidget';
import { joinedNonce, type GroupCommands } from './group-commands';
import { StudiesBar } from './studies/StudiesBar';
import type { StudyKind } from './studies/catalogue';
import { OWNER_VALUE_UNSET, ownerValue, useChartOwnerCounts, useChartOwnerValues } from './owner-values';
import { useChartSource } from '../../trade';
import { chartsHref, type WorkbenchSetting } from './workbench';

const LAYOUT_LABEL = {
  single: 'Layout single',
  'two-across': 'Layout two across',
  'two-down': 'Layout two down',
  grid: 'Layout grid',
} as const;
const GROUP_LABEL = { blue: 'Group blue', green: 'Group green', orange: 'Group orange' } as const;
const SYNC_LABEL = { symbol: 'Sync symbol', interval: 'Sync interval', crosshair: 'Sync crosshair', range: 'Sync range' } as const;

const SHORTCUTS = [
  { keys: 'Alt+Enter', action: 'Key maximise' },
  { keys: 'Alt+1 … Alt+6', action: 'Key style' },
  { keys: 'Alt+R', action: 'Key replay' },
  { keys: 'Alt+G', action: 'Key layout' },
  { keys: 'Alt+T', action: 'Key trade' },
  { keys: '← →', action: 'Key pan' },
  { keys: '+ −', action: 'Key zoom' },
  { keys: 'Home', action: 'Key home' },
  { keys: '?', action: 'Key help' },
] as const;

interface GridProps {
  market: DeskMarket;
  markets: readonly DeskMarket[];
  workbench: string;
  setting: WorkbenchSetting;
  setInterval: (interval: ChartInterval) => void;
  setMode: (mode: ChartStyle) => void;
  setScheme: (scheme: ColourScheme) => void;
  openSocket?: WidgetProps['openSocket'];
  mainAddons?: WidgetProps['addons'];
  barDock?: HTMLElement | null;
  toolsDock?: HTMLElement | null;
}

const inField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function ChartGrid({
  market,
  markets,
  workbench,
  setting,
  setInterval,
  setMode,
  setScheme,
  openSocket,
  mainAddons,
  barDock = null,
  toolsDock = null,
}: GridProps) {
  const { t } = chartsCopy.useCopy();
  const { userId } = useSession();
  const [grid, setGrid] = useDeviceSetting<GridSetting>(gridKey(userId, workbench), DEFAULT_GRID, isGridSetting);
  const [treeSlot, setTreeSlot] = useState<HTMLElement | null>(null);
  const source = useChartSource();
  const engineOwner = useChartOwnerValues(market.symbol, source.kind === 'engine');
  const venueOwner = useChartOwnerCounts(source.kind === 'venue');
  const owner = source.kind === 'venue' ? venueOwner : engineOwner;
  const limit: LimitRead = ownerValue(owner, 'chartCountLimit');
  const limitKey = limit.ok ? String(limit.value) : limit.why;
  const [refused, setRefused] = useState<LayoutId | null>(null);
  const [maximised, setMaximised] = useState<number | null>(null);
  const [help, setHelp] = useState(false);
  const [commands, setCommands] = useState<Record<number, { kind: 'replay'; nonce: number }>>({});
  const [groupCommands, setGroupCommands] = useState<GroupCommands>({});
  const commandSeq = useRef(0);
  const applied = useRef<Record<number, number>>({});
  const applyToGroup = useCallback((group: Group, kind: StudyKind) => {
    commandSeq.current += 1;
    const nonce = commandSeq.current;
    setGroupCommands((now) => ({ ...now, [group]: { kind, nonce } }));
  }, []);
  const [firstTag, setFirstTag] = useDeviceSetting<Group | 'none'>(
    `${gridKey(userId, workbench)}:first`,
    'blue',
    (v): v is Group | 'none' => v === 'none' || (GROUPS as readonly unknown[]).includes(v),
  );
  const first: CellSetting = useMemo(
    () => ({ symbol: market.symbol, interval: setting.interval, mode: setting.mode, group: firstTag === 'none' ? null : firstTag }),
    [market.symbol, setting.interval, setting.mode, firstTag],
  );

  const layout: LayoutId = reasonFor(grid.layout, limit) === null ? grid.layout : 'single';
  const [refusedFor, setRefusedFor] = useState(limitKey);
  if (refusedFor !== limitKey) {
    setRefusedFor(limitKey);
    setRefused(null);
  }
  const cells = useMemo(() => cellsFor(layout, first, grid.cells), [layout, first, grid.cells]);

  const [joined, setJoined] = useState<ReadonlyArray<{ group: Group | null; nonce: number }>>([]);
  const slots =
    joined.length === cells.length && cells.every((cell, i) => joined[i]!.group === cell.group)
      ? joined
      : cells.map((cell, i) => {
          const before = joined[i];
          return before && before.group === cell.group ? before : { group: cell.group, nonce: joinedNonce(groupCommands, cell.group) };
        });
  if (slots !== joined) setJoined(slots);

  const chooseLayout = (next: LayoutId) => {
    if (reasonFor(next, limit) !== null) {
      setRefused(next);
      return;
    }
    setRefused(null);
    setMaximised(null);
    setGrid((now) => ({ ...now, layout: next, cells: cellsFor(next, first, now.cells).slice(1) }));
  };

  const change = useCallback(
    (index: number, patch: Partial<Pick<CellSetting, 'symbol' | 'interval' | 'mode'>>) => {
      const next = applyChange(cells, index, patch, grid.sync);
      const head = next[0]!;
      if (head.interval !== setting.interval) setInterval(head.interval);
      if (head.mode !== setting.mode) setMode(head.mode);
      const nextGrid = { ...grid, cells: withVisible(grid.cells, next.slice(1)) };
      setGrid(nextGrid);
      if (head.symbol !== market.symbol) {
        try {
          localStorage.setItem(gridKey(userId, workbench), JSON.stringify(nextGrid));
        } catch {}
        navigate(chartsHref(pairOf(head.symbol), { workbench }));
      }
    },
    [cells, grid, setting.interval, setting.mode, setInterval, setMode, setGrid, market.symbol, workbench, userId],
  );
  const setGroup = (index: number, group: Group | null) => {
    if (index === 0) setFirstTag(group ?? 'none');
    else
      setGrid((now) => ({
        ...now,
        cells: withVisible(
          now.cells,
          cellsFor(layout, first, now.cells)
            .slice(1)
            .map((c, i) => (i === index - 1 ? { ...c, group } : c)),
        ),
      }));
  };
  const setSync = (key: keyof SyncSet, on: boolean) => setGrid((now) => ({ ...now, sync: { ...now.sync, [key]: on } }));

  const [hosts, setHosts] = useState<ReadonlyArray<ChartHost | null>>([]);
  const cellEls = useRef<Array<HTMLDivElement | null>>([]);
  const onHost = useCallback((index: number, host: ChartHost | null) => {
    setHosts((now) => {
      if (now[index] === host) return now;
      const next = [...now];
      next[index] = host;
      return next;
    });
  }, []);
  const live = hosts.slice(0, cells.length);
  const syncing = useRef(false);
  const mark = (i: number, name: string, value: string) => {
    const el = cellEls.current[i];
    if (el) el.dataset[name] = value;
  };
  useChartMoves(
    Array.from(live, (host) => host?.chart ?? null),
    {
      onCrosshair: (i, param) => {
        const host = live[i];
        if (!host) return;
        mark(i, 'crosshair', param.time === undefined ? '' : String(param.time));
        const onPrice = param.paneIndex === undefined || param.paneIndex === host.main.getPane().paneIndex();
        const atPointer = param.point && onPrice ? host.main.coordinateToPrice(param.point.y) : null;
        mark(i, 'crosshairPrice', atPointer === null ? '' : String(atPointer));
        const paneIndex = param.paneIndex ?? 0;
        mark(i, 'crosshairPane', param.point ? String(paneIndex) : '');
        const paneSeries = !onPrice && param.point ? host.chart.panes?.()[paneIndex]?.getSeries?.()[0] : undefined;
        const atPane = paneSeries && param.point ? paneSeries.coordinateToPrice(param.point.y) : null;
        mark(i, 'crosshairPaneValue', atPane === null ? '' : String(atPane));
        if (syncing.current || !grid.sync.crosshair) return;
        syncing.current = true;
        try {
          for (const j of followers(cells, i)) {
            const other = live[j];
            if (!other) continue;
            if (param.time === undefined || !param.point) other.chart.clearCrosshairPosition();
            else {
              const price = other.main.coordinateToPrice(param.point.y);
              if (price !== null) other.chart.setCrosshairPosition(price, param.time, other.main);
            }
            cellEls.current[j]?.setAttribute('data-crosshair', param.time === undefined ? '' : String(param.time));
          }
        } finally {
          syncing.current = false;
        }
      },
      onRange: (i, range) => {
        if (!live[i]) return;
        if (range) mark(i, 'range', `${range.from}-${range.to}`);
        if (syncing.current || !grid.sync.range || !range) return;
        syncing.current = true;
        try {
          for (const j of followers(cells, i)) live[j]?.chart.timeScale().setVisibleRange(range);
        } finally {
          syncing.current = false;
        }
      },
    },
  );

  const area = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<{ axis: 'cols' | 'rows'; start: number; span: number; from: readonly number[] } | null>(null);
  const dragWindow = dragging && typeof window !== 'undefined' ? window : null;
  useEventListener<PointerEvent>(dragWindow, 'pointermove', (e) => {
    if (!dragging) return;
    const { axis, start, span, from } = dragging;
    const delta = ((axis === 'cols' ? e.clientX : e.clientY) - start) / span;
    setGrid((now) => ({ ...now, sizes: { ...now.sizes, [axis]: resize(from, delta) } }));
  });
  useEventListener(dragWindow, 'pointerup', () => setDragging(null));
  useEventListener(dragWindow, 'pointercancel', () => setDragging(null));
  const drag = (axis: 'cols' | 'rows') => (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = area.current?.getBoundingClientRect();
    const span = box ? (axis === 'cols' ? box.width : box.height) : 0;
    if (!box || !(span > 0)) return;
    event.preventDefault();
    setDragging({ axis, start: axis === 'cols' ? event.clientX : event.clientY, span, from: grid.sizes[axis] });
  };
  const even = (axis: 'cols' | 'rows') => () => setGrid((now) => ({ ...now, sizes: { ...now.sizes, [axis]: EVEN_SIZES[axis] } }));

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (help || inField(event.target)) return;
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-cell]');
    const index = cell ? Number(cell.dataset.cell) : 0;
    if (event.altKey && event.key === 'Enter') {
      event.preventDefault();
      setMaximised((now) => (now === null && cells.length > 1 ? index : null));
    } else if (event.altKey && /^Digit[1-6]$/.test(event.code)) {
      event.preventDefault();
      change(index, { mode: CHART_STYLES[Number(event.code.slice(5)) - 1]! });
    } else if (event.altKey && event.code === 'KeyR') {
      event.preventDefault();
      setCommands((now) => ({ ...now, [index]: { kind: 'replay', nonce: Date.now() } }));
    } else if (event.altKey && event.code === 'KeyG') {
      event.preventDefault();
      const next = limitedLayoutAfter(layout, limit);
      if (next !== null) chooseLayout(next);
    } else if (event.altKey && event.code === 'KeyT') {
      event.preventDefault();
      navigate(`/trade/spot/${pairOf(cells[index]?.symbol ?? market.symbol)}`);
    } else if (!event.altKey && !event.ctrlKey && !event.metaKey && event.key === '?') {
      event.preventDefault();
      setHelp(true);
    }
  };

  const noted = refused ?? (layout !== grid.layout ? grid.layout : null);
  const reason = noted === null ? null : reasonFor(noted, limit);
  const note: { code?: string; text: string } | null =
    noted === null || reason === null
      ? null
      : reason === 'over' && limit.ok
        ? {
            code: 'trade.chart.layout_over_limit',
            text: t('Layout over limit', { limit: String(limit.value), count: String(chartCount(noted)) }),
          }
        : reason === 'unset'
          ? { code: OWNER_VALUE_UNSET, text: t('Layout limit unset') }
          : reason === 'unavailable'
            ? { code: 'trade.chart.owner_value_unavailable', text: t('Layout limit unavailable') }
            : reason === 'loading'
              ? { text: t('Layout limit loading') }
              : null;

  const { cols, rows } = LAYOUTS[layout];
  const template = {
    gridTemplateColumns: cols === 2 ? `${grid.sizes.cols[0]}fr 8px ${grid.sizes.cols[1]}fr` : '1fr',
    gridTemplateRows: rows === 2 ? `${grid.sizes.rows[0]}fr 8px ${grid.sizes.rows[1]}fr` : '1fr',
  };
  const place = (i: number) => ({ gridColumn: (i % cols) * 2 + 1, gridRow: Math.floor(i / cols) * 2 + 1 });

  const bar = (
    <div className="cg-bar" role="toolbar" aria-label={t('Grid options')}>
      <Select
        className="cw-select cw-select--inline"
        label={t('Layout')}
        value={layout}
        disabled={!limit.ok && limit.why === 'loading'}
        onChange={(value) => chooseLayout(value as LayoutId)}
        options={LAYOUT_IDS.map((id) => ({ value: id, label: t(LAYOUT_LABEL[id]) }))}
      />
      {cells.length > 1 && (
        <fieldset className="cg-sync">
          <legend>{t('Sync in a group')}</legend>
          {(['symbol', 'interval', 'crosshair', 'range'] as const).map((key) => (
            <Checkbox key={key} className="cw-check" checked={grid.sync[key]} onCheckedChange={(checked) => setSync(key, checked)}>
              {t(SYNC_LABEL[key])}
            </Checkbox>
          ))}
        </fieldset>
      )}
      <Button tone="bare" type="button" className="cw-option" onClick={() => setHelp(true)}>
        {t('Shortcuts')}
      </Button>
    </div>
  );
  return (
    <div className="cg" onKeyDown={onKey}>
      {barDock ? createPortal(bar, barDock) : bar}
      {note && (
        <p className="cw-note cg-note" role="status" data-code={note.code}>
          {note.text}
        </p>
      )}
      <div ref={area} data-testid="cg-area" className="cg-area" style={template} data-layout={layout} data-maximised={maximised ?? ''}>
        {cells.map((cell, i) => {
          const cellMarket = findMarket(markets as DeskMarket[], cell.symbol);
          const hidden = maximised !== null && maximised !== i;
          return (
            <div
              key={i}
              ref={(el) => {
                cellEls.current[i] = el;
              }}
              className="cg-cell"
              data-cell={i}
              data-symbol={cell.symbol}
              data-interval={cell.interval}
              data-group={cell.group ?? ''}
              style={maximised === i ? { gridColumn: '1 / -1', gridRow: '1 / -1' } : { ...place(i), display: hidden ? 'none' : undefined }}
              aria-label={t('Chart number', { n: String(i + 1) })}
              role="region"
            >
              {cells.length > 1 && (
                <div className="cg-cell-bar">
                  <span>{t('Chart number', { n: String(i + 1) })}</span>
                  <Select
                    className="cw-select cw-select--inline"
                    label={t('Group')}
                    value={cell.group ?? 'none'}
                    onChange={(value) => setGroup(i, value === 'none' ? null : (value as Group))}
                    options={[{ value: 'none', label: t('Group none') }, ...GROUPS.map((g) => ({ value: g, label: t(GROUP_LABEL[g]) }))]}
                  />
                  {i > 0 && (
                    <Select
                      className="cw-select cw-select--inline"
                      label={t('Choose a market')}
                      value={cell.symbol}
                      onChange={(value) => change(i, { symbol: value })}
                      options={markets.map((m) => m.symbol)}
                    />
                  )}
                  <Button
                    tone="bare"
                    type="button"
                    className="cw-option"
                    aria-pressed={maximised === i}
                    onClick={() => setMaximised((now) => (now === i ? null : i))}
                  >
                    {maximised === i ? t('Restore') : t('Maximise')}
                  </Button>
                </div>
              )}
              {cellMarket ? (
                <MarketChartWidget
                  market={cellMarket}
                  interval={cell.interval}
                  mode={cell.mode}
                  onInterval={(interval) => change(i, { interval })}
                  onMode={(mode) => change(i, { mode })}
                  scheme={setting.scheme ?? 'standard'}
                  onScheme={i === 0 ? setScheme : undefined}
                  openSocket={openSocket}
                  onHost={(host) => onHost(i, host)}
                  command={commands[i] ?? null}
                  markets={markets}
                  toolsDock={i === 0 ? toolsDock : null}
                  emptyAddons={() => (
                    <StudiesBar
                      host={null}
                      market={cellMarket}
                      interval={cell.interval}
                      bars={[]}
                      workbench={i === 0 ? workbench : `${workbench}:${i}`}
                    />
                  )}
                  addons={(host, bars, view: AddonView) => (
                    <>
                      {i === 0 ? mainAddons?.(host, bars, { ...view, onTreeSlot: setTreeSlot }) : null}
                      <StudiesBar
                        host={host}
                        market={cellMarket}
                        interval={cell.interval}
                        bars={bars}
                        percent={view.percent}
                        replaying={view.replaying}
                        workbench={i === 0 ? workbench : `${workbench}:${i}`}
                        treeSlot={i === 0 ? treeSlot : null}
                        group={
                          cell.group
                            ? {
                                size: cells.filter((c) => c.group === cell.group).length,
                                command: groupCommands[cell.group] ?? null,
                                appliedNonce: () => Math.max(applied.current[i] ?? 0, slots[i]?.nonce ?? 0),
                                onApplied: (nonce) => {
                                  applied.current[i] = nonce;
                                },
                                onApplyToGroup: (kind) => applyToGroup(cell.group!, kind),
                              }
                            : undefined
                        }
                      />
                    </>
                  )}
                />
              ) : (
                <StateBlock kind="empty" title={t('Market not found title')} body={t('Market not found body')} />
              )}
            </div>
          );
        })}
        {cols === 2 && maximised === null && (
          <div
            className="cg-border cg-border--col"
            style={{ gridColumn: 2, gridRow: '1 / -1' }}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('Column border')}
            onPointerDown={drag('cols')}
            onDoubleClick={even('cols')}
          />
        )}
        {rows === 2 && maximised === null && (
          <div
            className="cg-border cg-border--row"
            style={{ gridRow: 2, gridColumn: '1 / -1' }}
            role="separator"
            aria-orientation="horizontal"
            aria-label={t('Row border')}
            onPointerDown={drag('rows')}
            onDoubleClick={even('rows')}
          />
        )}
      </div>
      {help ? (
        <Dialog title={t('Shortcuts')} closeLabel={t('Close shortcuts')} onClose={() => setHelp(false)}>
          <dl className="cg-keys" data-testid="shortcut-list">
            {SHORTCUTS.map((row) => (
              <div key={row.keys}>
                <dt>
                  <kbd>{row.keys}</kbd>
                </dt>
                <dd>{t(row.action)}</dd>
              </div>
            ))}
          </dl>
          <p className="cg-keys-note">{t('Keys note')}</p>
        </Dialog>
      ) : null}
    </div>
  );
}
