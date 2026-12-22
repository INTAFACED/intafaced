import { Fragment, useCallback, useContext, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAppProduct } from '@intafaced/ui/product';
import { Button, DateOrInput, PortalContainer } from '@intafaced/ui/lit';
import { useEventListener, useWhenSet } from '../../../../shared/outside';
import { displayAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import type { Candle } from '../../../../data/types';
import { useSession } from '../../../session';
import type { ChartHost } from '../../../charts';
import { CompareTools, type ComparedMarket } from '../../../charts';
import { DrawingsLayer } from '../../../charts';
import { DrawingToolbar } from '../../../charts';
import { ObjectTree } from '../../../charts';
import { roomDrawings } from '../../../charts';
import { drawingsCopy, type drawingsMessages } from '../../../charts';
import type { DrawingLimits } from '../../../charts';
import { TOOL_GROUPS, type ToolId } from '../../../charts';
import type { DrawingsApi } from '../../../charts';
import { FEATURESETS } from '../../../charts';
import { ownerValue, useChartOwnerCounts } from '../../../charts';
import { StudiesBar, type PaneLabel, type StudyMenuRow, type StudyStore } from '../../../charts';
import { storeKey } from '../../../charts';
import { TemplatesMenu } from '../../../charts';
import { planTemplate, readStudies, type ChartTemplate, type TemplateRefusal } from '../../../charts';
import { ChartLookContext, withChartLook } from '../../../charts';
import { DESK_CHART_MODES } from '@intafaced/contracts/desk-settings-preferences';
import { templatesCopy } from '../../../charts';
import type { ChartInterval } from '../chart/candles';
import type { DeskMarket } from '../desk/market';
import { perpsChartCopy } from './chart-copy';
import { chartTagsCopy } from './chart-tags-copy';
import {
  comparisonsOf,
  deskStudies,
  drawingsOf,
  studiesOf,
  withComparisons,
  withDrawings,
  withDrawingSnap,
  withStudies,
  type ChartOwn,
} from './desk-chart-record';
import { keptSettings, useDeskSettingsRecord, type DeskSettingsValue } from './desk-settings';
import { withStart } from './indicator-sets';
import { IndicatorSets } from './IndicatorSets';
import { useDeskStudies } from './desk-studies';
import { deskKeysOn, useBoundKeys } from './desk-keys';
import { DeskIcon } from './desk-icons';
import { DeskDrawingBar } from './DeskDrawingBar';
import { drawingToolOf, QUICK_TOOLS, quickKeyWords, slowTools } from './drawing-keys';
import { useLeaving } from './leaving';
import { RdMark } from './redesign/icons';
import { SwitchRow } from './overlay-parts';
import { DeskPriceLineRows, DeskPriceLinesDrawn, useDeskPriceLines } from './DeskPriceLines';
import { sharedDrawingsOf, useSharedDrawingsTurn, withSharedDrawings } from './desk-drawing-share';
import { ViewExtremes } from './ViewExtremes';
import { stepThroughMenu } from './chart-menu-arrows';

export const PERP_DESK = FEATURESETS['perp-desk'];
const STUDIES_AT = 'perp-desk';

export type DeskChartMenu = 'drawings' | 'studies' | 'compare';
export const MENU_WIDTH_REM: Record<DeskChartMenu, number> = { drawings: 10.875, studies: 22, compare: 22 };
const FOUND_MAX = 8;
const ALONE: readonly string[] = [];
const NO_AVERAGES: readonly PaneLabel[] = [];

type Applied =
  { name: string; count: number; placed: number; keptFor: string | null; kept: number } | { refused: TemplateRefusal | 'Not saved' };

export function revealPhonePlot(host: ChartHost | null) {
  const plot = host?.element;
  if (plot?.closest('.pd-phone-part')) plot.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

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
  small = false,
  needsFrom,
}: {
  idPrefix: string;
  root: React.RefObject<HTMLDivElement | null>;
  host: ChartHost | null;
  bars: readonly Candle[];
  market: DeskMarket;
  markets: readonly DeskMarket[];
  interval: ChartInterval;
  open: { id: DeskChartMenu; at: CSSProperties } | null;
  onClose: (refocus?: boolean) => void;
  own?: ChartOwn;
  small?: boolean;
  needsFrom?: (time: number) => void;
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
  const desktop = useAppProduct() === 'desktop';
  const { t: tags } = chartTagsCopy.useCopy();
  const boundKeys = useBoundKeys();
  const [percent, setPercent] = useState(false);
  const [averages, setAverages] = useState(NO_AVERAGES);
  const studiesKey = storeKey(userId, STUDIES_AT);
  const kept = record.status === 'ready' ? record.value : null;
  const { account: studies, refused: studiesRefused } = useDeskStudies(studiesKey, own);
  const ownId = own?.id ?? null;
  const fromRoom = useMemo(() => roomDrawings(userId, symbol), [userId, symbol]);
  const peers = own?.shares ?? ALONE;
  const drawnHere = (value: DeskSettingsValue) =>
    peers.length ? sharedDrawingsOf(value, symbol, ownId, peers, fromRoom) : drawingsOf(value, symbol, ownId, fromRoom);
  const fromRoomRef = useRef(fromRoom);
  fromRoomRef.current = fromRoom;
  const ownRef = useRef(own);
  ownRef.current = own;
  const {
    turn: sharedTurn,
    saving: savingShared,
    unsaved: unsavedShared,
  } = useSharedDrawingsTurn(kept ? drawnHere(kept) : null, peers.length > 0);
  const priceLines = useDeskPriceLines(symbol);

  const saveDrawings = useCallback(
    async (doc: Parameters<typeof withDrawings>[2]) => {
      const chart = ownRef.current?.claim();
      const sharing = ownRef.current?.shares ?? ALONE;
      if (sharing.length) savingShared(doc);
      const written = await change((value) => withSharedDrawings(value, symbol, doc, chart, sharing, fromRoomRef.current));
      if (!written.ok) unsavedShared(doc);
      return written.ok;
    },
    [change, symbol, savingShared, unsavedShared],
  );
  const setCompared = async (next: string[]) => {
    const chart = own?.claim();
    const written = await change((value) => withComparisons(value, symbol, next, chart));
    setCompareNote(written.ok ? null : t('Comparisons not saved'));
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
      return doc ? withSharedDrawings(styled, symbol, doc, chart, peers, fromRoom) : styled;
    });
    if (!written.ok) return setApplied({ refused: 'Not saved' });
    setNonce((n) => n + 1);
    setApplied({ name: template.name, count: plan.count, placed: plan.placing?.placed ?? 0, keptFor: plan.keptFor, kept: plan.kept });
  };

  const start = useMemo(() => studiesOf(kept ?? {}, readStudies(studiesKey)), [kept, studiesKey]);
  const startWith = async (start: StudyStore | null) => {
    const chart = own?.claim();
    return (await change((value) => withStart(value, start, readStudies(studiesKey), chart))).ok;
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
      onKeyDown: desktop ? stepThroughMenu : undefined,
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
          {head(t('Indicators title'), t(desktop ? 'Manage panes' : 'Manage indicators'), 'folder', managing, () =>
            setManaging((now) => !now),
          )}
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
                needsFrom={needsFrom}
                menu={{
                  managing,
                  legend: desktop
                    ? {
                        keys: (study) => <LegendKeys study={study} interval={interval} />,
                        more: (count) => tags('Indicators more', { count }),
                        values: (count) => tags('Values more', { count }),
                        also: kept ? averages : NO_AVERAGES,
                      }
                    : undefined,
                  rows: (studies, add) => (
                    <>
                      {studies.map((study) => {
                        const row = (
                          <Button key={study.id} tone="bare" className="lo-fly-row lo-fly-row--plain" onClick={study.open}>
                            <span className="lo-fly-label">
                              {study.title}
                              {study.params ? (
                                <>
                                  {' '}
                                  <span className="is-params">{study.params}</span>
                                </>
                              ) : null}
                            </span>
                            {study.note ? (
                              <span className="lt-muted" role="status" data-testid="perps-study-note">
                                {study.note}
                              </span>
                            ) : null}
                          </Button>
                        );
                        return desktop ? <StudyRow key={study.id} study={study} row={row} interval={interval} /> : row;
                      })}
                      <Button tone="bare" className="lo-fly-row" data-action="add-indicator" onClick={add}>
                        <RdMark name="plus" size={14} />
                        <span className="lo-fly-label">{t('Add indicator')}</span>
                      </Button>
                    </>
                  ),
                }}
              />
            ) : null}
            {desktop && studies ? (
              <IndicatorSets
                open={open?.id === 'studies'}
                studies={studies.store}
                start={start}
                onChart={studies.change}
                onStart={own && kept ? startWith : undefined}
              />
            ) : null}
            {PERP_DESK.templates && !desktop ? (
              <div className="pdc-fly-more" hidden={!managing}>
                <TemplatesMenu
                  symbol={symbol}
                  limits={limits}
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
                {t('Indicators not saved')}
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

        <div {...fly('drawings', t('Drawing tools title'), 'lo-drawing-menu')} data-drawing-keys="">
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
                key={`drawings:${symbol}:${nonce}:${sharedTurn}`}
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
                toolKeys={desktop ? (e) => drawingToolOf(e, boundKeys) : undefined}
                needsFrom={needsFrom}
                averagesNamed={desktop}
              >
                {(api) => (
                  <>
                    <DrawingRows api={api} host={host} quick={desktop} />
                    {desktop ? <DeskDrawingBar api={api} host={host} /> : null}
                    {desktop ? <AveragesNamed api={api} onNamed={setAverages} /> : null}
                  </>
                )}
              </DrawingsLayer>
            </div>
          ) : null}
          <DeskPriceLineRows key={symbol} lines={priceLines.lines} tickSize={market.tickSize} onChange={priceLines.change} />
        </div>
        <DeskPriceLinesDrawn host={host} lines={priceLines.lines} />
        {desktop && !small && kept?.chart?.highLow !== false ? <ViewExtremes host={host} bars={bars} /> : null}
      </div>
    </PortalContainer>
  );
}

const TONE_INK = { accent: 'var(--lit-link-2)', up: 'var(--market-up)', down: 'var(--market-down)', text: 'var(--lit-text-2)' } as const;

function AveragesNamed({ api, onNamed }: { api: DrawingsApi; onNamed: (rows: readonly PaneLabel[]) => void }) {
  const { t } = chartTagsCopy.useCopy();
  const { t: d } = drawingsCopy.useCopy();
  const { timeZone } = usePreferences();
  const rows = api.averages.map(({ id, price, time, tone }): PaneLabel => {
    const on = api.selectedId === id;
    return {
      id,
      name: d('Kind anchoredVwap'),
      color: TONE_INK[tone],
      values: price === null ? [] : [{ name: id, text: displayAmount(price) }],
      pick: {
        on,
        since: t('Average since', { time: stamp(time * 1000, timeZone) }),
        press: () => api.select(on ? null : id),
        point: (over) => api.point(over ? id : null),
      },
    };
  });
  useWhenSet(JSON.stringify(rows), () => onNamed(rows));
  return null;
}

function StudyKeys({ study, interval }: { study: StudyMenuRow; interval: ChartInterval }) {
  const { t } = perpsChartCopy.useCopy();
  const flip = t(study.shown ? 'Hide indicator' : 'Show indicator', { name: study.name, interval });
  const off = t('Remove indicator', { name: study.name });
  const remove = (event: MouseEvent<HTMLElement>) => {
    const row = event.currentTarget.closest('[data-study]');
    (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector('button')?.focus();
    study.remove();
  };
  return (
    <>
      <Button tone="bare" className="icon-btn" aria-label={flip} title={flip} data-flip="" onClick={study.toggle}>
        {study.shown ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
      </Button>
      <Button tone="bare" className="icon-btn" aria-label={off} title={off} onClick={remove}>
        <RdMark name="remove" size={14} />
      </Button>
    </>
  );
}

function LegendKeys({ study, interval }: { study: StudyMenuRow; interval: ChartInterval }) {
  const { t } = chartTagsCopy.useCopy();
  const words = t('Indicator settings', { name: study.name });
  return (
    <>
      <Button tone="bare" className="icon-btn" aria-label={words} title={words} onClick={study.open}>
        <DeskIcon name="gear" />
      </Button>
      <StudyKeys study={study} interval={interval} />
    </>
  );
}

function StudyRow({ study, row, interval }: { study: StudyMenuRow; row: ReactNode; interval: ChartInterval }) {
  return (
    <div className="is-study">
      {row}
      <StudyKeys study={study} interval={interval} />
    </div>
  );
}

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

const DRAW_ROWS = [
  { id: 'Lines', mark: 'lines', groups: ['lines', 'channels'] },
  { id: 'Shapes', mark: 'shapes', groups: ['shapes', 'brush'] },
  { id: 'Advanced', mark: 'advanced', groups: ['gann', 'patterns', 'positions', 'measure', 'cursors'] },
  { id: 'Annotations', mark: 'annotations', groups: ['annotation'] },
] as const;

function DrawingRows({ api, host, quick }: { api: DrawingsApi; host: ChartHost | null; quick: boolean }) {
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
  const quickKeys = quick && deskKeysOn();
  return (
    <>
      <div role="toolbar" aria-label={t('Drawing tools')} aria-orientation="vertical">
        {quick
          ? QUICK_TOOLS.map(({ tool, code }) => (
              <Button
                key={tool}
                tone="bare"
                className="lo-draw-row"
                data-draw-tool={tool}
                aria-label={d(`Tool ${tool}`)}
                aria-keyshortcuts={quickKeys ? `Alt+${code.replace('Key', '')}` : undefined}
                aria-pressed={api.tool === tool}
                onClick={() => api.setTool(tool)}
              >
                <span className="lo-draw-label">{d(`Tool ${tool}`)}</span>
                {quickKeys ? <kbd className="db-hot">{quickKeyWords(code)}</kbd> : null}
              </Button>
            ))
          : null}
        {quick ? <div className="lo-menu-sep" /> : null}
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
                  (quick ? slowTools(one.tools) : one.tools).map((tool) => (
                    <Button
                      key={tool}
                      tone="bare"
                      className="lo-draw-row pdc-draw-tool"
                      aria-pressed={api.tool === tool}
                      onClick={() => {
                        api.setTool(tool);
                        revealPhonePlot(host);
                      }}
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
          <DrawingToolbar api={api} picked barred={quick} />
          <ObjectTree api={api} />
        </div>
      ) : null}
    </>
  );
}
