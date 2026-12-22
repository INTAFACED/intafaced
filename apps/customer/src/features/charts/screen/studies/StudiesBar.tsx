import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { intervalMs } from '../../../../shared/chart-intervals';
import { useChartMoves } from '../../../../shared/chart-moves';
import { useWhenSet } from '../../../../shared/outside';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { createPortal } from 'react-dom';
import type { Candle, Loadable } from '../../../../data/types';
import { useSession } from '../../../session';
import { useDeviceSetting } from '../../../trade';
import type { DeskMarket } from '../../../trade';
import { useChartCandles, type ChartInterval } from '../../../trade';
import { Button, Checkbox } from '../deps';
import type { ChartHost } from '../chart-host';
import { pendingCommand, type GroupCommand } from '../group-commands';
import { ALL_INTERVALS, intervalLabel } from '../workbench';
import { colourVar, studyDef, type StudyKind } from './catalogue';
import { computeStudy, holdStudies, type Refusal, type SeriesOut, type StudyContext, type StudyResult } from './compute';
import {
  FRESH_STORE,
  addStudy,
  currentKeys,
  isStudyStore,
  removeStudy,
  shownOn,
  storeKey,
  updateStudy,
  movePane,
  panesOf,
  PANE_SIZE_MAX,
  PANE_SIZE_MIN,
  resizePane,
  setPaneSizes,
  toggleCollapsed,
  toggleMaximised,
  toggleOnMain,
  type StudyInstance,
  type StudyStore,
} from './model';
import { useFunding, useTape, type FundingFeed } from './data';
import { IndicatorDialog, StudySettings, type StudyChanges } from './StudyDialogs';
import { useStudyDraw } from './useStudyDraw';
import { chipText, studyValues } from './study-names';
import { useWords, type StudiesWords } from './words';
import type { Print } from './math';
import { barsWanted, readPeriod } from './plans';
import { formatAt } from './math';
import { CandleProfileDrawn, USUAL_PROFILE } from './CandleProfile';
import { CloudShade } from './CloudShade';
import { displayAmount } from '../../../../shared/money';
import type { CandleProfile } from './candle-profile';
import { fractionDigits } from '../../../../data/decimal';
import { PaneLabels, type PaneLabel } from './PaneLabels';
import './studies.css';

export interface StudiesBarProps {
  host: ChartHost | null;
  market: DeskMarket;
  interval: ChartInterval;
  bars: readonly Candle[] | null;
  workbench?: string;
  percent?: boolean;
  replaying?: boolean;
  group?: StudyGroupLink;
  treeSlot?: HTMLElement | null;
  account?: AccountStudies;
  read?: (store: StudyStore) => StudyStore;
  leftOut?: readonly StudyKind[];
  needsFrom?: (time: number) => void;
  menu?: {
    managing: boolean;
    rows: (studies: readonly StudyMenuRow[], add: () => void) => ReactNode;
    legend?: {
      keys: (study: StudyMenuRow) => ReactNode;
      more: (count: number) => string;
      values: (count: number) => string;
      also: readonly PaneLabel[];
    };
  };
}

export interface StudyMenuRow {
  id: string;
  name: string;
  title: string;
  params: string;
  note: string | null;
  shown: boolean;
  open: () => void;
  toggle: () => void;
  remove: () => void;
}

export interface AccountStudies {
  store: StudyStore;
  change: (update: (now: StudyStore) => StudyStore) => void;
}

export interface StudyGroupLink {
  size: number;
  command: GroupCommand | null;
  appliedNonce: () => number;
  onApplied: (nonce: number) => void;
  onApplyToGroup: (kind: StudyKind) => void;
}

interface FeedState {
  key: string;
  higher: Record<string, Loadable<Candle[]>>;
  tape?: Loadable<Print[]>;
  funding?: Loadable<FundingFeed>;
}
const NO_HIGHER: Record<string, Loadable<Candle[]>> = {};

type Words = StudiesWords;

function reasonText(r: Refusal, t: Words['t'], word: Words['word']): string {
  const p = r.params;
  switch (r.reason) {
    case 'enterPeriod':
      return t('Enter a period');
    case 'enterValue':
      return t('Enter a value');
    case 'enterInterval':
      return t('Choose an interval');
    case 'badInput':
      return t('That input is not one this study reads.');
    case 'needsBars':
      return p.interval
        ? t('Needs {count} bars at {interval}', { count: p.count ?? '', interval: p.interval })
        : t('Needs {count} bars', { count: p.count ?? '' });
    case 'noBars':
      return t('No bars are loaded for this market.');
    case 'noVolume':
      return t('This market has no volume in the loaded bars.');
    case 'noTape':
      return t('No public trades for this market.');
    case 'tapeWindow':
      return t('The public trades do not reach the loaded bars.');
    case 'tapeDepth':
      return t('Covers the last {count} public trades.', { count: p.count ?? '' });
    case 'feedError':
      return t('The data for this study could not be read. Try again later.');
    case 'feedRefused':
      return t('The data for this study was refused.');
    case 'notServed':
      return t('{series} is not published for {symbol}.', { series: word(p.series ?? ''), symbol: p.symbol ?? '' });
    case 'weightsBlank':
      return t('Enter every rating weight to see a score.');
    case 'needsDaily':
      return t('Pivot levels need a daily or finer interval.');
    case 'noPriorDay':
      return t('The prior day is not whole in the loaded bars.');
    case 'htfNotCoarser':
      return t('Choose an interval coarser than this chart.');
    case 'noHigherBars':
      return t('No higher-timeframe bars for this market.');
    case 'noTickSize':
      return t('The market has no tick or lot size, so no value is shown.');
    case 'percentOverlay':
      return t('Studies on price are off in percent mode. Switch the scale back to price.');
    case 'weightsZero':
      return t('The rating weights are all zero, so there is no score to show.');
  }
}

const LEGEND_NAMES: Partial<Record<StudyKind, string>> = { vwap: 'Session VWAP', 'candle-profile': 'Volume profile (est.)' };
const PROFILE_SPREAD = "Each visible candle's volume is spread evenly between its low and high.";
const LEGEND_LINES: Readonly<Record<string, Pick<SeriesOut, 'color' | 'dash'>>> = {
  t: { color: 'link-2' },
  k: { color: 'link-1' },
  l: { color: 'fg-2', dash: true },
  a: { color: 'cloud-up' },
  b: { color: 'cloud-down' },
};
const lineOf = (series: Pick<SeriesOut, 'key'>) => series.key.split(':')[1] ?? '';

function inLegendInks(study: StudyInstance, result: StudyResult): StudyResult {
  if (study.kind !== 'ichimoku' || result.status !== 'ready') return result;
  return { ...result, series: result.series.map((one) => ({ ...one, ...LEGEND_LINES[lineOf(one)] })) };
}

function valueAt(series: SeriesOut, time: number): string | null {
  const point = series.points.findLast((p) => p.time === time);
  return point?.text ?? null;
}

function HigherFeed({
  id,
  feedKey,
  symbol,
  interval,
  onData,
}: {
  id: string;
  feedKey: string;
  symbol: string;
  interval: ChartInterval;
  onData: (key: string, id: string, data: Loadable<Candle[]>) => void;
}) {
  const data = useChartCandles(symbol, interval);
  useWhenSet(data, (answer) => onData(feedKey, id, answer));
  return null;
}

function TapeFeed({
  feedKey,
  symbol,
  onData,
}: {
  feedKey: string;
  symbol: string;
  onData: (key: string, data: Loadable<Print[]>) => void;
}) {
  const data = useTape(symbol);
  useWhenSet(data, (answer) => onData(feedKey, answer));
  return null;
}

function FundingFeedReader({
  feedKey,
  base,
  onData,
}: {
  feedKey: string;
  base: string;
  onData: (key: string, data: Loadable<FundingFeed>) => void;
}) {
  const data = useFunding(base);
  useWhenSet(data, (answer) => onData(feedKey, answer));
  return null;
}

function StudyRow({
  study,
  result,
  cursor,
  words,
  controls,
}: {
  study: StudyInstance;
  result: StudyResult | null;
  cursor: number | null;
  words: Words;
  controls?: ReactNode;
}) {
  const { t, word } = words;
  const def = studyDef(study.kind);
  let body: ReactNode = null;
  if (result === null || result.status === 'loading') body = <span className="lt-muted">{t('Loading')}</span>;
  else if (result.status === 'refused')
    body = (
      <span className="lt-muted" role="status" data-code={result.reason === 'notServed' ? 'trade.study.series_unpublished' : undefined}>
        {reasonText(result, t, word)}
      </span>
    );
  else {
    body = (
      <>
        {cursor !== null && (
          <span className="st-row-values">
            {result.series.map((s) => (
              <span key={s.key} className="st-value" data-series={s.name}>
                <span className="st-value-name">{word(s.name)}</span> <span className="st-value-text">{valueAt(s, cursor) ?? '—'}</span>
              </span>
            ))}
          </span>
        )}
        {result.facts.map((f) => (
          <span key={f.name} className="st-fact">
            {word(f.name)}: {word(f.text)}
          </span>
        ))}
        {result.notes.map((n) => (
          <span key={`${n.label}:${n.reason}`} className="lt-muted" role="status">
            {word(n.label)}: {reasonText(n, t, word)}
          </span>
        ))}
        {result.table && (
          <table className="st-table" aria-label={t('Study table')}>
            <thead>
              <tr>
                <th scope="col">{t('Price bin')}</th>
                <th scope="col">{t('Buy volume')}</th>
                <th scope="col">{t('Sell volume')}</th>
                <th scope="col">{t('Share')}</th>
              </tr>
            </thead>
            <tbody>
              {result.table.map((row, n) => (
                <tr key={n} data-poc={row.poc || undefined}>
                  <td>{row.label}</td>
                  <td>{row.buy}</td>
                  <td>{row.sell}</td>
                  <td>{row.share}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </>
    );
  }
  return (
    <div
      className="st-row"
      data-study={study.id}
      data-pane={result?.status === 'ready' ? (result.series.some((x) => x.pane === 'sub') ? 'sub' : 'overlay') : undefined}
    >
      <span className="st-row-name">{word(def.name)}</span>
      {result?.status === 'ready' && result.series[0] && (
        <>
          {' '}
          <span className="st-row-formula">{word(result.series[0].name)}</span>
        </>
      )}
      {controls}
      {body}
      {def.about ? <span className="st-fact">{word(def.about)}</span> : null}
    </div>
  );
}

const asKept = (store: StudyStore): StudyStore => store;

export function StudiesBar({
  host,
  market,
  interval,
  bars,
  workbench = 'main',
  percent = false,
  replaying = false,
  group,
  treeSlot = null,
  account,
  read = asKept,
  menu,
  leftOut,
  needsFrom,
}: StudiesBarProps) {
  const words = useWords();
  const { t, word } = words;
  const { userId } = useSession();
  const { timeZone } = usePreferences();
  const [deviceStore, setDeviceStore] = useDeviceSetting<StudyStore>(storeKey(userId, workbench), FRESH_STORE, isStudyStore);
  const deviceCurrent = useMemo(() => read(currentKeys(deviceStore)), [read, deviceStore]);
  const store = account?.store ?? deviceCurrent;
  const changeDevice = useCallback(
    (update: (now: StudyStore) => StudyStore) => setDeviceStore((now) => update(read(currentKeys(now)))),
    [read, setDeviceStore],
  );
  const setStore = account?.change ?? changeDevice;
  const named = menu?.legend !== undefined;
  const [adding, setAdding] = useState(false);
  const owed = group ? pendingCommand(group.command, group.appliedNonce()) : null;
  useWhenSet(owed?.nonce ?? null, () => {
    const pending = group ? pendingCommand(group.command, group.appliedNonce()) : null;
    if (!group || !pending) return;
    group.onApplied(pending.nonce);
    setStore((now) => addStudy(now, pending.kind));
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [showWindow, setShowWindow] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [profileRead, setProfileRead] = useState<Record<string, { poc: string; area: string }>>({});
  const feedKey = `${market.symbol}|${interval}`;
  const [feedState, setFeedState] = useState<FeedState>({ key: feedKey, higher: NO_HIGHER });
  const feeds: FeedState | null = feedState.key === feedKey ? feedState : null;

  const offered = useCallback((s: StudyInstance) => !(leftOut ?? []).includes(s.kind), [leftOut]);
  const shown = useMemo(() => store.studies.filter((s) => shownOn(s, interval) && offered(s)), [store.studies, interval, offered]);
  const hiddenHere = useMemo(() => store.studies.filter((s) => !shownOn(s, interval)), [store.studies, interval]);
  const needsTape = shown.some((s) => studyDef(s.kind).needs === 'tape');
  const needsFunding = shown.some((s) => studyDef(s.kind).needs === 'funding');
  const htfTargets = useMemo(
    () =>
      shown.flatMap((s) => {
        if (s.kind !== 'htf-sma') return [];
        const wanted = (ALL_INTERVALS as readonly string[]).includes(s.inputs.interval ?? '') ? (s.inputs.interval as ChartInterval) : null;
        return wanted !== null && intervalMs(wanted) > intervalMs(interval) ? [{ id: s.id, interval: wanted }] : [];
      }),
    [shown, interval],
  );

  const onFeed = useCallback((key: string, id: string, data: Loadable<Candle[]>) => {
    setFeedState((prev) => {
      const base: FeedState = prev.key === key ? prev : { key, higher: NO_HIGHER };
      return base.higher[id] === data && base === prev ? prev : { ...base, higher: { ...base.higher, [id]: data } };
    });
  }, []);
  const onTape = useCallback((key: string, data: Loadable<Print[]>) => {
    setFeedState((prev) => {
      const base: FeedState = prev.key === key ? prev : { key, higher: NO_HIGHER };
      return base.tape === data && base === prev ? prev : { ...base, tape: data };
    });
  }, []);
  const onFunding = useCallback((key: string, data: Loadable<FundingFeed>) => {
    setFeedState((prev) => {
      const base: FeedState = prev.key === key ? prev : { key, higher: NO_HIGHER };
      return base.funding === data && base === prev ? prev : { ...base, funding: data };
    });
  }, []);

  const step = intervalMs(interval);
  const wanted = useMemo(() => Math.max(0, ...shown.map((study) => barsWanted(study, step))), [shown, step]);
  const [first, short] = [bars?.[0]?.t, (bars?.length ?? wanted) < wanted];
  const missing = useMemo(() => (first !== undefined && short ? { first, wanted } : null), [first, short, wanted]);
  useWhenSet(missing, () => {
    const last = bars?.at(-1)?.t;
    if (last !== undefined) needsFrom?.(last - (wanted - 1) * step);
  });

  const [held] = useState(holdStudies);
  const results = useMemo<Array<{ study: StudyInstance; result: StudyResult }> | null>(() => {
    if (bars === null) return null;
    const ctx: StudyContext = {
      symbol: market.symbol,
      interval,
      bars,
      tickSize: market.tickSize,
      lotSize: market.lotSize,
      higher: feeds?.higher ?? NO_HIGHER,
      tape: needsTape ? feeds?.tape : undefined,
      funding: needsFunding ? feeds?.funding : undefined,
      percent,
      replayEnd: replaying && bars.length > 0 ? bars[bars.length - 1]!.t + intervalMs(interval) : undefined,
      held,
    };
    return shown.map((study) => {
      const result = computeStudy(study, ctx);
      return { study, result: named ? inLegendInks(study, result) : result };
    });
  }, [
    named,
    bars,
    market.symbol,
    market.tickSize,
    market.lotSize,
    interval,
    feeds,
    needsTape,
    needsFunding,
    shown,
    percent,
    replaying,
    held,
  ]);

  const drawn = useMemo<SeriesOut[]>(() => (results ?? []).flatMap((r) => (r.result.status === 'ready' ? r.result.series : [])), [results]);
  const layout = panesOf(store);
  const onSizes = useCallback((sizes: Record<string, number>) => setStore((now) => setPaneSizes(now, sizes)), [setStore]);
  useStudyDraw(host, drawn, market.tickSize, layout, onSizes);
  const subIds = (results ?? [])
    .filter((r) => r.result.status === 'ready' && r.result.series.some((x) => x.pane === 'sub'))
    .map((r) => r.study.id);
  const paneOrder = subIds.filter((id) => !layout.onMain.includes(id));

  useChartMoves([host?.chart ?? null], {
    onCrosshair: (_chart, param) => setHover(typeof param.time === 'number' ? param.time : null),
  });
  const lastTime = bars && bars.length > 0 ? Math.floor(bars[bars.length - 1]!.t / 1000) : null;
  const cursor = hover ?? (store.legendAlways ? lastTime : null);
  const barAt = cursor === null || bars === null ? undefined : bars.findLast((b) => Math.floor(b.t / 1000) === cursor);

  const editingStudy = editing === null ? undefined : store.studies.find((s) => s.id === editing);
  const resultFor = (id: string): StudyResult | null => results?.find((r) => r.study.id === id)?.result ?? null;

  const apply = (id: string, changes: StudyChanges) => {
    setStore((now) => updateStudy(now, id, changes));
    setEditing(null);
  };
  const remove = (id: string) => {
    setStore((now) => removeStudy(now, id));
    setEditing(null);
  };

  const noteOf = (s: StudyInstance): string | null => {
    if (!offered(s)) return t('Not offered on this chart: its market has no such data.');
    if (!shownOn(s, interval)) return word('Hidden on this interval');
    const result = resultFor(s.id);
    return result?.status === 'refused' ? reasonText(result, t, word) : null;
  };
  const nameOf = (s: StudyInstance) => [word(studyDef(s.kind).name), studyValues(s)].filter((v) => v !== '').join(' ');
  const toggleHere = (id: string) =>
    setStore((now) => {
      const s = now.studies.find((x) => x.id === id);
      if (!s) return now;
      return updateStudy(now, id, {
        hiddenOn: shownOn(s, interval) ? [...s.hiddenOn, interval] : s.hiddenOn.filter((v) => v !== interval),
      });
    });

  const menuRow = (s: StudyInstance): StudyMenuRow => ({
    id: s.id,
    name: nameOf(s),
    title: word(studyDef(s.kind).name),
    params: studyValues(s),
    note: noteOf(s),
    shown: shownOn(s, interval),
    open: () => setEditing(s.id),
    toggle: () => toggleHere(s.id),
    remove: () => remove(s.id),
  });
  const legend = menu?.legend;
  const keyed = (s: StudyInstance) =>
    legend
      ? {
          name: word(LEGEND_NAMES[s.kind] ?? studyDef(s.kind).short),
          params: s.kind === 'candle-profile' ? '' : studyValues(s),
          keys: legend.keys(menuRow(s)),
        }
      : { name: chipText(s, word) };
  const folded = (values: PaneLabel['values'], note?: string): Pick<PaneLabel, 'values' | 'fold'> =>
    legend && values.length > 1
      ? { values: values.slice(0, 1), fold: { words: legend.values(values.length - 1), values: values.slice(1), note } }
      : { values };
  const profiles = shown.filter((s) => s.kind === 'candle-profile' && resultFor(s.id)?.status === 'ready');
  const keepProfile = (id: string, profile: CandleProfile | null) => {
    const digits = fractionDigits(market.tickSize);
    if (profile === null || digits === null) return;
    const at = (row: number) => {
      const price = formatAt(profile.low + row * profile.step, digits);
      return named ? displayAmount(price) : price;
    };
    const [from, to] = profile.area;
    const next = { poc: at(profile.control + 0.5), area: `${at(from)} to ${at(to + 1)}` };
    setProfileRead((now) => (now[id]?.poc === next.poc && now[id].area === next.area ? now : { ...now, [id]: next }));
  };

  const labelOf = (id: string, pane: 'price' | 'own'): PaneLabel[] => {
    const study = store.studies.find((x) => x.id === id);
    const result = resultFor(id);
    if (study && legend && pane === 'price' && offered(study) && !shownOn(study, interval))
      return [{ id, ...keyed(study), color: `var(${colourVar(study.color)})`, values: [], off: true }];
    if (!study || result?.status !== 'ready') return [];
    if (study.kind === 'candle-profile') {
      const read = pane === 'price' ? profileRead[id] : undefined;
      if (!read) return [];
      const values = [
        { name: word('POC'), text: read.poc },
        { name: word('Value area'), text: read.area },
      ];
      return [{ id, ...keyed(study), color: `var(${colourVar(study.color)})`, ...folded(values, word(PROFILE_SPREAD)) }];
    }
    const at = cursor ?? lastTime;
    const lines = result.series
      .filter((x) => (x.pane === 'sub' && !layout.onMain.includes(id) ? 'own' : 'price') === pane)
      .map((x) => ({
        key: lineOf(x),
        price: x.pane !== 'sub',
        name: word(x.name),
        text: at === null ? null : valueAt(x, at),
        color: x.style !== 'histogram' ? `var(${colourVar(x.color)})` : undefined,
      }));
    if (lines.length === 0) return [];
    const said = (line: (typeof lines)[number]) => ({
      name: line.name,
      text: line.text === null ? '—' : legend && line.price ? displayAmount(line.text) : line.text,
      color: line.color,
    });
    if (!legend || pane === 'own') return [{ id, ...keyed(study), color: lines[0]!.color, values: lines.map(said) }];
    const known = lines.filter((line) => line.text !== null);
    const main = known.find((line) => line.key === 'm') ?? known[0] ?? lines[0]!;
    const values = [main, ...known.filter((line) => line !== main)].map(said);
    return [{ id, ...keyed(study), color: main.color, ...folded(values) }];
  };

  const paneControls = (s: StudyInstance) => {
    const name = nameOf(s);
    const onMain = layout.onMain.includes(s.id);
    const at = paneOrder.indexOf(s.id);
    const collapsed = layout.collapsed.includes(s.id);
    const maximised = layout.maximised === s.id;
    const other = layout.maximised !== null && layout.maximised !== s.id && paneOrder.includes(layout.maximised);
    const orderIn = (now: StudyStore) =>
      now.studies.map((x) => x.id).filter((id) => subIds.includes(id) && !panesOf(now).onMain.includes(id));
    const button = (label: string, onClick: () => void, disabled = false) => (
      <Button tone="bare" type="button" className="st-pane-button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
        {label}
      </Button>
    );
    return (
      <span
        className="st-pane"
        role="group"
        aria-label={t('{name} pane', { name })}
        data-pane-state={onMain ? 'main' : collapsed ? 'collapsed' : maximised ? 'maximised' : 'open'}
      >
        {!onMain && (
          <>
            {button(t('Move {name} pane up', { name }), () => setStore((now) => movePane(now, s.id, -1, orderIn(now))), at <= 0)}
            {button(
              t('Move {name} pane down', { name }),
              () => setStore((now) => movePane(now, s.id, 1, orderIn(now))),
              at < 0 || at >= paneOrder.length - 1,
            )}
            {button(
              t(collapsed ? 'Expand {name} pane' : 'Collapse {name} pane', { name }),
              () => setStore((now) => toggleCollapsed(now, s.id)),
              other,
            )}
            {button(
              t('Make {name} pane taller', { name }),
              () => setStore((now) => resizePane(now, s.id, 1.5)),
              collapsed || maximised || other || (layout.sizes[s.id] ?? 1) >= PANE_SIZE_MAX,
            )}
            {button(
              t('Make {name} pane shorter', { name }),
              () => setStore((now) => resizePane(now, s.id, 1 / 1.5)),
              collapsed || maximised || other || (layout.sizes[s.id] ?? 1) <= PANE_SIZE_MIN,
            )}
            {button(t(maximised ? 'Restore the panes' : 'Maximise {name} pane', { name }), () =>
              setStore((now) => toggleMaximised(now, s.id)),
            )}
          </>
        )}
        {button(t(onMain ? 'Move {name} to its own pane' : 'Move {name} to the main pane', { name }), () =>
          setStore((now) => toggleOnMain(now, s.id)),
        )}
      </span>
    );
  };

  const parts = (
    <>
      <div className="st-bar">
        {menu ? null : (
          <Button type="button" tone="secondary" onClick={() => setAdding(true)}>
            {t('Indicators')}
          </Button>
        )}
        <div className="lt-actions" role="group" aria-label={t('Studies on this chart')}>
          {store.studies.map((s) => (
            <Button
              tone="bare"
              key={s.id}
              type="button"
              className="st-chip"
              data-hidden-here={shownOn(s, interval) ? undefined : true}
              aria-label={t('Settings for {name}', { name: nameOf(s) })}
              onClick={() => setEditing(s.id)}
            >
              {chipText(s, word)}
            </Button>
          ))}
        </div>
        <Checkbox
          className="st-check"
          checked={store.legendAlways}
          onCheckedChange={(legendAlways) => setStore((now) => ({ ...now, legendAlways }))}
        >
          {t('Legend always shown')}
        </Checkbox>
        <Button tone="bare" type="button" className="st-toggle" aria-pressed={showWindow} onClick={() => setShowWindow((now) => !now)}>
          {t('Data window')}
        </Button>
      </div>

      <div className="st-legend" data-testid="study-legend">
        {shown.map((study) => (
          <StudyRow
            key={study.id}
            study={study}
            result={resultFor(study.id)}
            cursor={cursor}
            words={words}
            controls={subIds.includes(study.id) ? paneControls(study) : undefined}
          />
        ))}
        {hiddenHere.map((study) => (
          <div key={study.id} className="st-row" data-study={study.id} data-hidden-here="true">
            <span className="st-row-name">{word(studyDef(study.kind).name)}</span>
            <span className="lt-muted">{word('Hidden on this interval')}</span>
          </div>
        ))}
      </div>

      {showWindow && (
        <section
          className="st-window"
          aria-label={t('Data window')}
          data-testid="data-window"
          data-cursor={cursor === null ? undefined : String(cursor)}
        >
          {cursor === null || barAt === undefined ? (
            <p className="st-note">{t('Move the pointer over the chart to read its values.')}</p>
          ) : (
            <>
              <p className="st-window-time">{t('Values at {time}', { time: stamp(cursor * 1000, timeZone) })}</p>
              <dl className="st-ohlc">
                <dt>{t('Open')}</dt>
                <dd>{barAt.o}</dd>
                <dt>{t('High')}</dt>
                <dd>{barAt.h}</dd>
                <dt>{t('Low')}</dt>
                <dd>{barAt.l}</dd>
                <dt>{t('Close')}</dt>
                <dd>{barAt.c}</dd>
              </dl>
              <ul className="st-window-list">
                {(results ?? [])
                  .filter((r) => r.result.status === 'ready')
                  .flatMap((r) => (r.result.status === 'ready' ? r.result.series : []))
                  .map((s) => (
                    <li key={s.key}>
                      <span>{word(s.name)}</span> <span>{valueAt(s, cursor) ?? '—'}</span>
                    </li>
                  ))}
              </ul>
            </>
          )}
        </section>
      )}
    </>
  );

  return (
    <section className="st" aria-label={t('Studies on this chart')} data-testid="studies">
      {treeSlot &&
        createPortal(
          <div className="st-tree" data-testid="tree-indicators">
            <h3 className="dw-tree-title" id={`st-tree-${workbench}`}>
              {t('Indicators on this chart')}
            </h3>
            {store.studies.length === 0 ? <p className="dw-note">{t('No indicators on this chart')}</p> : null}
            <ul className="dw-rows" aria-labelledby={`st-tree-${workbench}`}>
              {store.studies.map((s) => {
                const here = shownOn(s, interval);
                return (
                  <li key={s.id} className="dw-row" data-study-id={s.id} data-study-kind={s.kind} data-shown-here={here}>
                    <span className="dw-row-name">
                      {nameOf(s)}
                      {!here ? (
                        <>
                          {' '}
                          <span className="lt-muted">{word('Hidden on this interval')}</span>
                        </>
                      ) : null}
                    </span>
                    <div className="dw-row-actions">
                      <Button tone="bare" type="button" className="dw-link" onClick={() => toggleHere(s.id)}>
                        {here
                          ? t('Hide on {interval}', { interval: intervalLabel(interval) })
                          : t('Show on {interval}', { interval: intervalLabel(interval) })}
                      </Button>
                      <Button tone="bare" type="button" className="dw-link" onClick={() => setEditing(s.id)}>
                        {t('Edit {name}', { name: nameOf(s) })}
                      </Button>
                      <Button tone="bare" type="button" className="dw-link" onClick={() => remove(s.id)}>
                        {t('Remove {name}', { name: nameOf(s) })}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>,
          treeSlot,
        )}
      {menu && host ? (
        <PaneLabels
          element={host.element}
          heights={() => host.chart.panes().map((pane) => pane.getHeight())}
          labels={paneOrder.flatMap((id) => labelOf(id, 'own'))}
          onPrice={[...(legend ? store.studies : shown).flatMap((s) => labelOf(s.id, 'price')), ...(legend?.also ?? [])]}
          more={legend?.more}
        />
      ) : null}
      {menu?.rows(store.studies.map(menuRow), () => setAdding(true))}
      {menu ? (
        <div className="st-managed" hidden={!menu.managing}>
          {parts}
        </div>
      ) : (
        parts
      )}

      <IndicatorDialog
        open={adding}
        leftOut={leftOut}
        onOpenChange={setAdding}
        groupSize={group?.size ?? 0}
        onAdd={(kind: StudyKind, toGroup: boolean) =>
          toGroup && group
            ? group.onApplyToGroup(kind)
            : setStore((now) => addStudy(now, kind, named && kind === 'candle-profile' ? USUAL_PROFILE : undefined))
        }
      />
      {editingStudy && (
        <StudySettings
          key={editingStudy.id}
          study={editingStudy}
          onApply={(changes) => apply(editingStudy.id, changes)}
          onRemove={() => remove(editingStudy.id)}
          onClose={() => setEditing(null)}
        />
      )}
      {htfTargets.map((target) => (
        <HigherFeed
          key={`${feedKey}|${target.id}`}
          id={target.id}
          feedKey={feedKey}
          symbol={market.symbol}
          interval={target.interval}
          onData={onFeed}
        />
      ))}
      {host &&
        profiles.map((s) => (
          <CandleProfileDrawn
            key={`${s.id}:${feedKey}`}
            host={host}
            bars={held.bars(bars ?? [])}
            rows={readPeriod(s.inputs.rows) ?? 1}
            color={s.color}
            look={named ? 'legend' : 'bar'}
            onRead={(profile) => keepProfile(s.id, profile)}
          />
        ))}
      {host &&
        shown.map((s) => {
          const result = s.kind === 'ichimoku' ? resultFor(s.id) : null;
          if (result?.status !== 'ready') return null;
          const [a, b] = ['a', 'b'].map((line) => result.series.find((one) => one.key === `${s.id}:${line}`)?.points);
          return a && b ? <CloudShade key={s.id} host={host} a={a} b={b} look={named ? 'legend' : 'bar'} /> : null;
        })}
      {needsTape && <TapeFeed key={feedKey} feedKey={feedKey} symbol={market.symbol} onData={onTape} />}
      {needsFunding && <FundingFeedReader key={feedKey} feedKey={feedKey} base={market.base} onData={onFunding} />}
    </section>
  );
}
