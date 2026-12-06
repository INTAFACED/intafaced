import { Fragment, useCallback, useContext, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Button, DateOrInput, PortalContainer } from '@intafaced/ui/lit';
import { useEventListener } from '../../../shared/outside';
import type { Candle } from '../../../data/types';
import { useSession } from '../../../features/session/session';
import type { ChartHost } from '../../charts/chart-host';
import { CompareTools, type ComparedMarket } from '../../charts/CompareTools';
import { DrawingsLayer } from '../../charts/drawings/DrawingsLayer';
import { DrawingToolbar } from '../../charts/drawings/DrawingToolbar';
import { ObjectTree } from '../../charts/drawings/ObjectTree';
import { roomDrawings } from '../../charts/drawings/store';
import { drawingsCopy, type drawingsMessages } from '../../charts/drawings/copy';
import type { DrawingLimits } from '../../charts/drawings/model';
import { TOOL_GROUPS, type ToolId } from '../../charts/drawings/tools';
import type { DrawingsApi } from '../../charts/drawings/useDrawings';
import { FEATURESETS } from '../../charts/featureset';
import { ownerValue, useChartOwnerCounts } from '../../charts/owner-values';
import { StudiesBar } from '../../charts/studies/StudiesBar';
import { storeKey } from '../../charts/studies/model';
import { TemplatesMenu } from '../../charts/TemplatesMenu';
import { planTemplate, readStudies, type ChartTemplate, type TemplateRefusal } from '../../charts/templates';
import { ChartLookContext, withChartLook } from '../../charts/chart-look';
import { DESK_CHART_MODES } from '@intafaced/contracts/desk-settings-preferences';
import { templatesCopy } from '../../charts/templates-copy';
import type { ChartInterval } from '../chart/candles';
import type { DeskMarket } from '../desk/market';
import { perpsChartCopy } from './chart-copy';
import {
  comparisonsOf,
  deskStudies,
  drawingsOf,
  withComparisons,
  withDrawings,
  withDrawingSnap,
  withStudies,
  type ChartOwn,
} from './desk-chart-record';
import { keptSettings, useDeskSettingsRecord, type DeskSettingsValue } from './desk-settings';
import { useDeskStudies } from './desk-studies';
import { useLeaving } from './leaving';
import { RdMark } from './redesign/icons';
import { SwitchRow } from './overlay-parts';
import { DeskPriceLineRows, DeskPriceLinesDrawn, useDeskPriceLines } from './DeskPriceLines';

/** The perp desk's chart parts: the workbench's studies, drawings and templates, on candles (charts-desk-embed-feed-ops-018). */
export const PERP_DESK = FEATURESETS['perp-desk'];
/** The key the desk's studies are kept under on this device (signed out), beside the workbenches' own. */
const STUDIES_AT = 'perp-desk';

export type DeskChartMenu = 'drawings' | 'studies' | 'compare';
/** Each menu's width, as `redesign/chart-menus.css` draws it. */
export const MENU_WIDTH_REM: Record<DeskChartMenu, number> = { drawings: 12.428571429, studies: 25.142857143, compare: 25.142857143 };
/** How many markets the comparisons search lists at once. */
const FOUND_MAX = 8;

type Applied =
  { name: string; count: number; placed: number; keptFor: string | null; kept: number } | { refused: TemplateRefusal | 'Not saved' };

/**
 * What the perp desk's chart draws from the chart workbench, each in the redesign's menu opened from the panel's head: the indicators
 * (the workbench's studies bar and chart templates), the comparisons (the workbench's compare tools, the
 * compared markets kept with the account) and the drawing tools with undo (the drawings kept with the account). Every part
 * stays mounted while its menu is closed, so what it draws stays on the chart; a closed menu is only folded away. Escape
 * and a press outside close a menu; the drawing menu stays open over its own chart, where drawing is pressing.
 */
export function DeskChartTools({
  idPrefix,
  root,
  host,
  bars,
  market,
  markets,
  interval,
  open,
  onClose,
  own,
}: {
  /** Each menu's id starts with this (the panel's own `useId`), so two chart panels on one desk never repeat one. */
  idPrefix: string;
  /** The menus' own layer inside the chart panel, where their lists and the footer's interval list are drawn too. */
  root: React.RefObject<HTMLDivElement | null>;
  host: ChartHost | null;
  bars: readonly Candle[];
  market: DeskMarket;
  markets: readonly DeskMarket[];
  interval: ChartInterval;
  /** The open menu and where it stands. */
  open: { id: DeskChartMenu; at: CSSProperties } | null;
  /** Closes it; focus goes back to its key unless told not to (a press elsewhere). */
  onClose: (refocus?: boolean) => void;
  /**
   * The chart's own place in the record: its indicators, comparisons and drawings are its own, so two charts of one market
   * differ. Absent, they are the desk's shared ones, as before each chart kept its own.
   */
  own?: ChartOwn;
}) {
  const { t } = perpsChartCopy.useCopy();
  const { t: tt } = templatesCopy.useCopy();
  const { userId } = useSession();
  const symbol = market.symbol;
  const { record, change } = useDeskSettingsRecord();
  const { mode } = useContext(ChartLookContext);
  const owner = useChartOwnerCounts();
  const drawingCap = ownerValue(owner, 'drawingCap');
  const brushCap = ownerValue(owner, 'brushPointCap');
  const limits: DrawingLimits = {
    drawingCap: drawingCap.ok ? drawingCap.value : null,
    drawingWhy: drawingCap.ok ? undefined : drawingCap.why,
    brushPointCap: brushCap.ok ? brushCap.value : null,
    brushWhy: brushCap.ok ? undefined : brushCap.why,
  };
  const [nonce, setNonce] = useState(0);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [compareNote, setCompareNote] = useState<string | null>(null);
  // Percent mode, as the Charts room's Percent box: for this chart while it is drawn, kept across its markets.
  const [percent, setPercent] = useState(false);
  const studiesKey = storeKey(userId, STUDIES_AT);
  const kept = record.status === 'ready' ? record.value : null;
  const { account: studies, refused: studiesRefused } = useDeskStudies(studiesKey, own);
  const ownId = own?.id ?? null;
  // The drawings this person made on this market in the Charts room show here until the account keeps a set for it.
  const fromRoom = useMemo(() => roomDrawings(userId, symbol), [userId, symbol]);
  const drawnHere = (value: DeskSettingsValue) => drawingsOf(value, symbol, ownId, fromRoom);
  const fromRoomRef = useRef(fromRoom);
  fromRoomRef.current = fromRoom;
  const ownRef = useRef(own);
  ownRef.current = own;
  const priceLines = useDeskPriceLines(symbol);

  const saveDrawings = useCallback(
    async (doc: Parameters<typeof withDrawings>[2]) => {
      const chart = ownRef.current?.claim();
      return (await change((value) => withDrawings(value, symbol, doc, chart, fromRoomRef.current))).ok;
    },
    [change, symbol],
  );
  const setCompared = async (next: string[]) => {
    const chart = own?.claim();
    const written = await change((value) => withComparisons(value, symbol, next, chart));
    setCompareNote(written.ok ? null : t('Comparisons not saved', { code: written.code }));
  };

  const applyTemplate = async (template: ChartTemplate) => {
    if (!kept || !studies) return setApplied({ refused: 'Not saved' });
    const plan = planTemplate(template, {
      features: PERP_DESK,
      studies: studies.store,
      symbol,
      drawings: drawnHere(kept),
      drawingCap: limits.drawingCap,
    });
    if ('refused' in plan) return setApplied({ refused: plan.refused });
    const doc = plan.placing?.doc;
    const drawn = DESK_CHART_MODES.find((one) => one === plan.style.mode) ?? mode;
    const chart = own?.claim();
    const written = await change((value) => {
      const styled = withStudies(drawn === mode ? value : withChartLook(value, { mode: drawn }), plan.studies, chart);
      return doc ? withDrawings(styled, symbol, doc, chart, fromRoom) : styled;
    });
    if (!written.ok) return setApplied({ refused: 'Not saved' });
    setNonce((n) => n + 1);
    setApplied({ name: template.name, count: plan.count, placed: plan.placing?.placed ?? 0, keptFor: plan.keptFor, kept: plan.kept });
  };

  const within = useRef<Event | null>(null);
  const [managing, setManaging] = useState(false);
  const [sharing, setSharing] = useState(false);
  const scrollToManaged = useCallback(
    (list: HTMLDivElement | null) => {
      const section = managing ? list?.querySelector('.st-managed') : null;
      if (list && section) list.scrollTop += section.getBoundingClientRect().top - list.getBoundingClientRect().top;
    },
    [managing],
  );
  useEventListener<KeyboardEvent>(open ? window : null, 'keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest('dialog, .lt-layer, .lt-menu-layer')) return;
    event.preventDefault();
    onClose();
  });
  useEventListener<PointerEvent>(open ? window : null, 'pointerdown', (event) => {
    const pressed = event.target instanceof Element ? event.target : null;
    if (within.current === event || !pressed) return;
    const panel = root.current?.closest('.chart-panel');
    if (panel?.contains(pressed) && (open?.id === 'drawings' || pressed.closest('.chart-tools'))) return;
    onClose(false);
  });
  const last = useLeaving(open);
  const fly = (menu: DeskChartMenu, label: string, look: string) => {
    const shown = open?.id === menu;
    const leaving = last.leaving && last.shown?.id === menu;
    return {
      id: `${idPrefix}-${menu}`,
      className: `lo-panel lo-menu ${look}`,
      role: shown ? 'dialog' : undefined,
      'aria-label': shown ? label : undefined,
      'data-testid': `perps-fly-${menu}`,
      tabIndex: -1,
      hidden: !shown && !leaving,
      style: shown ? open.at : leaving ? last.shown?.at : undefined,
      ...(leaving ? { ref: last.ref, ...last.marks } : {}),
    };
  };
  const head = (title: string, words: string, mark: 'folder' | 'share', on: boolean, press: () => void) => (
    <>
      <header className="lo-fly-head">
        <h2 className="lo-fly-title">{title}</h2>
        <Button tone="bare" className="lo-fly-icon" aria-label={words} title={words} aria-expanded={on} onClick={press}>
          <RdMark name={mark} size={16} />
        </Button>
      </header>
      <div className="lo-fly-divider" />
    </>
  );

  return (
    <PortalContainer container={root}>
      <div
        className="lo-root"
        ref={root}
        onPointerDown={(event) => {
          within.current = event.nativeEvent;
        }}
      >
        <div {...fly('studies', t('Indicators title'), 'lo-flyover lo-indicators')}>
          {head(t('Indicators title'), t('Manage indicators'), 'folder', managing, () => setManaging((now) => !now))}
          <div className="lo-fly-list" ref={scrollToManaged}>
            {PERP_DESK.studies ? (
              <StudiesBar
                key={`studies:${nonce}`}
                host={host}
                market={market}
                interval={interval}
                bars={bars}
                workbench={STUDIES_AT}
                account={studies}
                read={deskStudies}
                leftOut={PERP_DESK.studiesLeftOut}
                menu={{
                  managing,
                  rows: (studies, add) => (
                    <>
                      {studies.map((study) => (
                        <Button key={study.id} tone="bare" className="lo-fly-row lo-fly-row--plain" onClick={study.open}>
                          <span className="lo-fly-label">{study.name}</span>
                          {study.note ? (
                            <span className="lt-muted" role="status" data-testid="perps-study-note">
                              {study.note}
                            </span>
                          ) : null}
                        </Button>
                      ))}
                      <Button tone="bare" className="lo-fly-row" data-action="add-indicator" onClick={add}>
                        <RdMark name="plus" size={14} />
                        <span className="lo-fly-label">{t('Add indicator')}</span>
                      </Button>
                    </>
                  ),
                }}
              />
            ) : null}
            {PERP_DESK.templates ? (
              <div className="pdc-fly-more" hidden={!managing}>
                <TemplatesMenu
                  current={() => ({
                    studies: studies?.store ?? deskStudies(readStudies(studiesKey)),
                    style: mode,
                    scheme: 'standard',
                    drawings: kept ? { symbol, doc: drawnHere(kept) } : undefined,
                  })}
                  onApply={(template) => void applyTemplate(template)}
                />
              </div>
            ) : null}
            {studiesRefused ? (
              <p role="status" className="lt-note pdc-fly-more" data-testid="perps-studies-not-saved">
                {t('Indicators not saved', { code: studiesRefused })}
              </p>
            ) : null}
            {applied ? (
              <p
                role="status"
                className="lt-note pdc-fly-more"
                data-testid="perps-template"
                data-why={'refused' in applied ? applied.refused : undefined}
              >
                {'refused' in applied
                  ? applied.refused === 'Not saved'
                    ? t('Template not saved')
                    : applied.refused === 'Drawings over cap'
                      ? tt('Drawings over cap', { cap: String(limits.drawingCap ?? '') })
                      : tt(applied.refused)
                  : [
                      tt('Applied', { name: applied.name, count: applied.count }),
                      applied.placed > 0 ? tt('Drawings placed', { count: applied.placed }) : '',
                      applied.keptFor ? tt('Drawings kept for', { count: applied.kept, symbol: applied.keptFor }) : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
              </p>
            ) : null}
          </div>
        </div>

        <div {...fly('compare', t('Comparisons title'), 'lo-flyover lo-comparisons')}>
          {head(t('Comparisons title'), t('Share chart'), 'share', sharing, () => setSharing((now) => !now))}
          <div className="lo-fly-list">
            <CompareTools
              host={host}
              market={market}
              markets={markets}
              interval={interval}
              style={mode}
              bars={bars}
              percent={percent}
              compared={kept ? comparisonsOf(kept, symbol, ownId) : undefined}
              onCompared={kept ? (next) => void setCompared(next) : undefined}
              menu={{
                sharing,
                rows: (compared, others, add) => (
                  <>
                    <div className="cc-percent-row">
                      <SwitchRow
                        plain
                        label={t('Percent')}
                        help={t('Percent help')}
                        why={compared.length > 0 ? t('Percent while comparing') : undefined}
                        checked={percent || compared.length > 0}
                        disabled={compared.length > 0}
                        onChange={setPercent}
                        testId="perps-chart-percent"
                      />
                    </div>
                    <CompareRows compared={compared} others={others} add={add} />
                  </>
                ),
              }}
            />
            {compareNote ? (
              <p role="status" className="lt-note pdc-fly-more" data-testid="perps-compare-not-saved">
                {compareNote}
              </p>
            ) : null}
          </div>
        </div>

        <div {...fly('drawings', t('Drawing tools title'), 'lo-drawing-menu')}>
          {record.status === 'loading' ? (
            <p role="status" className="lt-note pdc-fly-more">
              {t('Reading your drawings')}
            </p>
          ) : record.status === 'failed' ? (
            <p role="status" className="lt-note pdc-fly-more" data-testid="perps-drawings-unread">
              {t('Drawings not read')}{' '}
              <Button tone="quiet" size="sm" onClick={record.reload}>
                {t('Try again')}
              </Button>
            </p>
          ) : PERP_DESK.drawings ? (
            <div data-testid="perps-drawing-tools">
              <DrawingsLayer
                key={`drawings:${symbol}:${nonce}`}
                host={host}
                bars={bars}
                workbench={STUDIES_AT}
                symbol={symbol}
                tickSize={market.tickSize}
                limits={limits}
                account={kept ? { doc: drawnHere(kept), save: saveDrawings } : undefined}
                snap={{
                  on: keptSettings(record).chart?.drawingSnap ?? false,
                  keep: (on) => void change((value) => withDrawingSnap(value, on)),
                }}
              >
                {(api) => <DrawingRows api={api} />}
              </DrawingsLayer>
            </div>
          ) : null}
          <DeskPriceLineRows key={symbol} lines={priceLines.lines} tickSize={market.tickSize} onChange={priceLines.change} />
        </div>
        <DeskPriceLinesDrawn host={host} lines={priceLines.lines} />
      </div>
    </PortalContainer>
  );
}

/** The compared markets, a press to take one off, then Add symbol with its search. */
function CompareRows({
  compared,
  others,
  add,
}: {
  compared: readonly ComparedMarket[];
  others: readonly DeskMarket[];
  add: (symbol: string) => void;
}) {
  const { t } = perpsChartCopy.useCopy();
  const [query, setQuery] = useState<string | null>(null);
  const needle = (query ?? '').trim().toUpperCase();
  const found = others.filter((one) => one.symbol.toUpperCase().includes(needle)).slice(0, FOUND_MAX);
  const pick = (symbol: string) => {
    add(symbol);
    setQuery(null);
  };
  return (
    <>
      {compared.map((one) => (
        <Button
          key={one.symbol}
          tone="bare"
          className="lo-fly-row cc-comp-row"
          aria-label={one.removeLabel}
          title={one.removeLabel}
          onClick={one.remove}
        >
          <span className="lo-fly-label">
            {one.symbol}
            {one.problem ? <span className="lt-note"> {one.problem}</span> : null}
          </span>
          <RdMark name="remove" size={12} className="lo-fly-chev" />
        </Button>
      ))}
      <Button
        tone="bare"
        className="lo-fly-row"
        data-action="add-symbol"
        aria-expanded={query !== null}
        onClick={() => setQuery((now) => (now === null ? '' : null))}
      >
        <RdMark name="plus" size={14} />
        <span className="lo-fly-label">{t('Add symbol')}</span>
      </Button>
      {query !== null ? (
        <div className="cc-comp-picker">
          <DateOrInput
            type="text"
            className="cc-comp-input"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            aria-label={t('Find a market')}
            placeholder={t('Find a market')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && found[0]) pick(found[0].symbol);
            }}
          />
          {found.map((one) => (
            <Button key={one.symbol} tone="bare" className="cc-comp-result" onClick={() => pick(one.symbol)}>
              {one.symbol}
            </Button>
          ))}
          {found.length === 0 && needle !== '' ? (
            <p className="lt-note" role="status">
              {t('No market found', { query: query.trim() })}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** The redesign's drawing rows, each opening its tools, and where every one of the workbench's tool groups sits. */
const DRAW_ROWS = [
  { id: 'Lines', mark: 'lines', groups: ['lines', 'channels'] },
  { id: 'Shapes', mark: 'shapes', groups: ['shapes', 'brush'] },
  { id: 'Advanced', mark: 'advanced', groups: ['gann', 'patterns', 'positions', 'measure', 'cursors'] },
  { id: 'Annotations', mark: 'annotations', groups: ['annotation'] },
] as const;

/** The drawing menu: the tools by group, the two switches, then, once a tool is picked or a drawing made, what acts on them. */
function DrawingRows({ api }: { api: DrawingsApi }) {
  const { t } = perpsChartCopy.useCopy();
  const { t: copyD } = drawingsCopy.useCopy();
  const d = copyD as (key: keyof typeof drawingsMessages | `Tool ${ToolId}`) => string;
  const [group, setGroup] = useState<(typeof DRAW_ROWS)[number]['id'] | null>(null);
  const working = api.tool !== 'cursor' || api.drawings.length > 0 || api.canUndo || api.canRedo || api.notice !== null || !api.saved;
  const flip = (
    id: 'Continuous draw' | 'Snap to data',
    mark: 'continuous' | 'snap',
    on: boolean,
    set: (on: boolean) => void,
    off?: string,
  ) => (
    <Button
      tone="bare"
      className="lo-draw-row"
      data-draw={id}
      aria-pressed={on}
      disabled={off !== undefined}
      title={off}
      onClick={() => set(!on)}
    >
      <RdMark name={mark} />
      <span className="lo-draw-label">{t(id)}</span>
    </Button>
  );
  return (
    <>
      <div role="toolbar" aria-label={t('Drawing tools')} aria-orientation="vertical">
        {DRAW_ROWS.map((row) => (
          <Fragment key={row.id}>
            <Button
              tone="bare"
              className="lo-draw-row"
              data-draw={row.id}
              aria-expanded={group === row.id}
              onClick={() => setGroup((now) => (now === row.id ? null : row.id))}
            >
              <RdMark name={row.mark} />
              <span className="lo-draw-label">{t(row.id)}</span>
              <RdMark name="chevron" size={12} className="lo-draw-chev" />
            </Button>
            {group === row.id
              ? TOOL_GROUPS.filter((one) => row.groups.some((id) => id === one.id)).flatMap((one) =>
                  one.tools.map((tool) => (
                    <Button
                      key={tool}
                      tone="bare"
                      className="lo-draw-row pdc-draw-tool"
                      aria-pressed={api.tool === tool}
                      onClick={() => api.setTool(tool)}
                    >
                      <span className="lo-draw-label">{d(`Tool ${tool}`)}</span>
                    </Button>
                  )),
                )
              : null}
          </Fragment>
        ))}
        <div className="lo-menu-sep" />
        {flip('Continuous draw', 'continuous', api.continuous, api.setContinuous)}
        {flip('Snap to data', 'snap', api.magnet, api.setMagnet, api.magnetAvailable ? undefined : d('Magnet blank'))}
      </div>
      {working ? (
        <div className="dw-layer">
          <DrawingToolbar api={api} picked />
          <ObjectTree api={api} />
        </div>
      ) : null}
    </>
  );
}
