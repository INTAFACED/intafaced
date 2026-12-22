import { TIMEFRAME_MS } from '@intafaced/exchange-contract/schemas';
import { intervalMs } from '../../../../shared/chart-intervals';
import { stamp } from '../../../../shared/time';
import { fractionDigits } from '../../../../data/decimal';
import type { Candle, Loadable } from '../../../../data/types';
import { toSeconds } from '../../../trade';
import type { ChartInterval } from '../../../trade';
import { RATING_SIGNALS, weightKey, type InkToken, type PaletteToken } from './catalogue';
import type { Bar, Maybe } from './bars';
import { barReader } from './bars';
import {
  countSignals,
  cumulative,
  formatAt,
  higherTimeframeSma,
  ratingScore,
  roundToDecimals,
  tapeCoveredFrom,
  volumeDelta,
  volumeProfile,
  type Print,
  type RatingSignal,
} from './math';
import type { StudyInstance } from './model';
import type { FundingFeed } from './data';
import { planOf, ratingReader, readPeriod, readSource, type Fact, type LinePlan, type Planned, type StudyPlan } from './plans';

type Reason =
  | 'enterPeriod'
  | 'enterValue'
  | 'enterInterval'
  | 'badInput'
  | 'needsBars'
  | 'noBars'
  | 'noVolume'
  | 'noTape'
  | 'tapeWindow'
  | 'tapeDepth'
  | 'feedError'
  | 'feedRefused'
  | 'notServed'
  | 'weightsBlank'
  | 'needsDaily'
  | 'noPriorDay'
  | 'htfNotCoarser'
  | 'noHigherBars'
  | 'noTickSize'
  | 'percentOverlay'
  | 'weightsZero';

export interface Refusal {
  reason: Reason;
  params: Record<string, string>;
}

interface SeriesPoint {
  time: number;
  value: number | null;
  text: string | null;
  tone: 'up' | 'down' | null;
}

export interface SeriesOut {
  key: string;
  name: string;
  pane: 'overlay' | 'sub';
  style: 'line' | 'histogram' | 'dots';
  color: InkToken;
  dash?: boolean;
  points: SeriesPoint[];
}

interface TableRow {
  label: string;
  buy: string;
  sell: string;
  share: number;
  poc: boolean;
}

export type StudyResult =
  | { status: 'loading' }
  | ({ status: 'refused' } & Refusal)
  | {
      status: 'ready';
      series: SeriesOut[];
      facts: Fact[];
      notes: Array<{ label: string } & Refusal>;
      table: TableRow[] | null;
    };

export interface StudyContext {
  symbol: string;
  interval: ChartInterval;
  bars: readonly Candle[];
  tickSize: string | null;
  lotSize: string | null;
  higher: Record<string, Loadable<Candle[]> | undefined>;
  tape: Loadable<Print[]> | undefined;
  funding?: Loadable<FundingFeed> | undefined;
  percent?: boolean;
  replayEnd?: number;
  held?: HeldStudies;
}

const PERCENT_DIGITS = 2;
const WEIGHT = /^\d+(\.\d+)?$/;

const readWeight = (text: string | undefined): number | null => {
  const t = (text ?? '').trim();
  return WEIGHT.test(t) ? Number(t) : null;
};

const readInterval = (text: string | undefined): ChartInterval | null =>
  text !== undefined && (Object.keys(TIMEFRAME_MS) as string[]).includes(text) ? (text as ChartInterval) : null;

const refuse = (reason: Reason, params: Record<string, string> = {}): StudyResult => ({ status: 'refused', reason, params });
const ready = (
  series: SeriesOut[],
  facts: Fact[] = [],
  notes: Array<{ label: string } & Refusal> = [],
  table: TableRow[] | null = null,
): StudyResult => ({
  status: 'ready',
  series,
  facts,
  notes,
  table,
});

type Feed<T> = { ok: true; data: T } | { ok: false; result: StudyResult };

function feedOf<T>(loadable: Loadable<T> | undefined, emptyReason: Reason): Feed<T> {
  if (loadable === undefined || loadable.status === 'loading') return { ok: false, result: { status: 'loading' } };
  if (loadable.status === 'error') return { ok: false, result: refuse('feedError') };
  if (loadable.status === 'refused') return { ok: false, result: refuse('feedRefused', { code: loadable.code }) };
  if (loadable.status === 'empty') return { ok: false, result: refuse(emptyReason) };
  if (Array.isArray(loadable.data) && loadable.data.length === 0) return { ok: false, result: refuse(emptyReason) };
  return { ok: true, data: loadable.data };
}

interface TrackOptions {
  key: string;
  name: string;
  pane: 'overlay' | 'sub';
  style?: SeriesOut['style'];
  color: PaletteToken;
  digits: number;
  stepSec: number;
  shift?: number;
  tone?: 'sign' | 'candle';
}

interface HeldTrack {
  readonly drawnAs: string;
  readonly points: readonly SeriesPoint[];
  readonly raw: readonly Maybe[];
}

export interface HeldStudies {
  readonly bars: (candles: readonly Candle[]) => readonly Bar[];
  readonly rating: ReturnType<typeof ratingReader>;
  readonly plans: Map<string, { readonly asked: string; readonly planned: Planned | null }>;
  readonly tracks: Map<string, HeldTrack>;
}

export const holdStudies = (): HeldStudies => ({ bars: barReader(), rating: ratingReader(), plans: new Map(), tracks: new Map() });

interface Traced {
  readonly bars: readonly Bar[];
  readonly tracks: HeldStudies['tracks'];
}

const candleTone = (bar: Bar): SeriesPoint['tone'] => (bar.c >= bar.o ? 'up' : 'down');

function pointOf(raw: Maybe, bar: Bar, o: TrackOptions): SeriesPoint {
  const time = toSeconds(bar.t) + (o.shift ?? 0) * o.stepSec;
  if (raw === null) return { time, value: null, text: null, tone: null };
  const text = formatAt(raw, o.digits);
  const value = roundToDecimals(Number(text), o.digits);
  const tone = o.tone === 'candle' ? candleTone(bar) : o.tone === 'sign' ? (value >= 0 ? 'up' : 'down') : null;
  return { time, value, text, tone };
}

function track({ bars, tracks }: Traced, valueAt: (at: number) => Maybe | undefined, o: TrackOptions): SeriesOut {
  const drawnAs = JSON.stringify([o.digits, o.stepSec, o.shift, o.tone]);
  const before = tracks.get(o.key);
  const held = before?.drawnAs === drawnAs ? before : undefined;
  const points: SeriesPoint[] = [];
  const kept: Maybe[] = [];
  for (let at = Math.max(0, -(o.shift ?? 0)); at < bars.length; at += 1) {
    const [bar, value] = [bars[at]!, valueAt(at) ?? null];
    const raw = value !== null && Number.isFinite(value) ? value : null;
    const was = held?.points[points.length];
    const unchanged =
      was !== undefined &&
      held?.raw[points.length] === raw &&
      was.time === toSeconds(bar.t) + (o.shift ?? 0) * o.stepSec &&
      (o.tone !== 'candle' || raw === null || was.tone === candleTone(bar));
    points.push(unchanged ? was : steady(was, pointOf(raw, bar, o)));
    kept.push(raw);
  }
  tracks.set(o.key, { drawnAs, points, raw: kept });
  return { key: o.key, name: o.name, pane: o.pane, style: o.style ?? 'line', color: o.color, points };
}

const steady = (was: SeriesPoint | undefined, now: SeriesPoint): SeriesPoint =>
  was && was.time === now.time && was.text === now.text && was.tone === now.tone ? was : now;

const signalWord = (value: RatingSignal['value']): string =>
  value === null ? 'No value' : value === 1 ? 'Buy' : value === -1 ? 'Sell' : 'Neutral';

const visiblePrints = (prints: readonly Print[], replayEnd: number | undefined): readonly Print[] =>
  replayEnd === undefined ? prints : prints.filter((p) => p.t < replayEnd);

const FUNDING_NOT_PUBLISHED = new Set(['trade.venue.not_offered', 'trade.venue.unknown_market', 'trade.user_venue_off']);

const fractionOf = (text: string): number => (text.split('.')[1] ?? '').length;

function fundingStudy(study: StudyInstance, ctx: StudyContext, traced: Traced): StudyResult {
  if (ctx.bars.length === 0) return refuse('noBars');
  const loadable = ctx.funding;
  if (loadable?.status === 'refused' && FUNDING_NOT_PUBLISHED.has(loadable.code))
    return refuse('notServed', { series: 'Funding rate', symbol: ctx.symbol });
  const feed = feedOf(loadable, 'notServed');
  if (!feed.ok)
    return feed.result.status === 'refused' && feed.result.reason === 'notServed'
      ? refuse('notServed', { series: 'Funding rate', symbol: ctx.symbol })
      : feed.result;
  const { rows, perpetual, intervalSeconds } = feed.data;
  if (rows.length === 0) return refuse('notServed', { series: 'Funding rate', symbol: ctx.symbol });
  const stepMs = intervalMs(ctx.interval);
  const digits = Math.max(2, Math.max(...rows.map((r) => fractionOf(r.rate))) - 2);
  const closedBy = ctx.replayEnd ?? Number.POSITIVE_INFINITY;
  const values: Maybe[] = ctx.bars.map((bar) => {
    const end = Math.min(bar.t + stepMs, closedBy);
    let rate: string | null = null;
    for (const row of rows) {
      if (row.t > end) break;
      rate = row.rate;
    }
    return rate === null ? null : Number(rate) * 100;
  });
  const per = intervalSeconds === null ? '' : ` per ${intervalSeconds % 3600 === 0 ? `${intervalSeconds / 3600}h` : `${intervalSeconds}s`}`;
  const name = `Funding rate ${perpetual} (%${per})`;
  const latest = rows.filter((r) => r.t <= closedBy).at(-1);
  const facts: Fact[] = [
    { name: 'Perpetual', text: perpetual },
    { name: 'Settled rates read', text: String(rows.filter((r) => r.t <= closedBy).length) },
  ];
  if (latest)
    facts.push({
      name: 'Latest settled',
      text: `${formatAt(Number(latest.rate) * 100, digits)}% at ${stamp(latest.t)}`,
    });
  const line: TrackOptions = { key: study.id, name, pane: 'sub', color: study.color, digits, stepSec: stepMs / 1000 };
  return ready([track(traced, (at) => values[at], line)], facts);
}

export function computeStudy(study: StudyInstance, ctx: StudyContext): StudyResult {
  const result = computeOn(study, ctx);
  if (ctx.percent && result.status === 'ready' && result.series.some((s) => s.pane === 'overlay')) return refuse('percentOverlay');
  return result;
}

function heldPlan(held: HeldStudies, study: StudyInstance, stepMs: number): Planned | null {
  const asked = JSON.stringify([study.kind, stepMs, study.inputs]);
  const known = held.plans.get(study.id);
  if (known?.asked === asked) return known.planned;
  const planned = planOf(study, stepMs);
  held.plans.set(study.id, { asked, planned });
  return planned;
}

interface Digits {
  readonly price: number;
  readonly lot: number;
  readonly percent: number;
}

function plannedStudy(
  plan: StudyPlan,
  traced: Traced,
  base: { id: string; color: PaletteToken; stepSec: number; digits: Digits },
): StudyResult {
  const { bars } = traced;
  if (plan.readsVolume && bars.every((bar) => bar.v === null)) return refuse('noVolume');
  if (plan.needs !== undefined && bars.length < plan.needs) return refuse('needsBars', { count: String(plan.needs) });
  const rows = plan.run.read(bars);
  const known = (line: LinePlan) => line.needs === undefined || bars.length >= line.needs;
  if (plan.blank && rows.every(([first]) => first === null)) return refuse(plan.blank);
  const series = plan.lines.filter(known).map((line) =>
    track(traced, (at) => rows[at]?.[line.column], {
      key: line.key ? `${base.id}:${line.key}` : base.id,
      name: line.name,
      pane: plan.pane,
      style: line.style,
      color: line.color ?? base.color,
      digits: base.digits[line.digits ?? 'price'],
      stepSec: base.stepSec,
      shift: line.shift,
      tone: line.tone,
    }),
  );
  const waiting = plan.lines.filter((line) => !known(line));
  return ready(
    series,
    plan.facts?.(rows, bars, base.digits.price) ?? [],
    waiting.map((line) => ({ label: line.name, reason: 'needsBars', params: { count: String(line.needs) } })),
  );
}

function computeOn(study: StudyInstance, ctx: StudyContext): StudyResult {
  const { bars, interval, held = holdStudies() } = ctx;
  const i = study.inputs;
  if (study.kind === 'open-interest' || study.kind === 'on-chain') {
    return refuse('notServed', { series: study.kind === 'open-interest' ? 'Open interest' : 'On-chain series', symbol: ctx.symbol });
  }
  const traced: Traced = { bars: held.bars(bars), tracks: held.tracks };
  if (study.kind === 'funding') return fundingStudy(study, ctx, traced);
  if (bars.length === 0 && (study.kind === 'volume-delta' || study.kind === 'volume-profile')) {
    const feed = feedOf(ctx.tape, 'noTape');
    if (!feed.ok && feed.result.status !== 'loading') return feed.result;
  }
  if (bars.length === 0 && study.kind === 'volume') return refuse('noVolume');
  if (bars.length === 0) return refuse('noBars');
  const stepMs = intervalMs(interval);
  const stepSec = stepMs / 1000;
  const digits = fractionDigits(ctx.tickSize);
  const lotDigits = fractionDigits(ctx.lotSize);
  if (digits === null || lotDigits === null) return refuse('noTickSize');
  const base = { color: study.color, stepSec };
  const planned = heldPlan(held, study, stepMs);
  if (planned && 'refused' in planned) return refuse(planned.refused, planned.field ? { field: planned.field } : {});
  if (planned)
    return plannedStudy(planned, traced, { ...base, id: study.id, digits: { price: digits, lot: lotDigits, percent: PERCENT_DIGITS } });

  switch (study.kind) {
    case 'volume-delta': {
      const feed = feedOf(ctx.tape, 'noTape');
      if (!feed.ok) return feed.result;
      const prints = visiblePrints(feed.data, ctx.replayEnd);
      const delta = volumeDelta(bars, prints, stepMs);
      const values = delta.map((d) => (d === null ? null : d.delta));
      if (values.every((v) => v === null)) return refuse('tapeWindow', { count: String(prints.length) });
      const totals = cumulative(values);
      const coveredFrom = tapeCoveredFrom(prints, stepMs);
      const covered = coveredFrom === null ? 0 : bars.filter((b) => b.t >= coveredFrom).length;
      return ready(
        [
          track(traced, (at) => values[at], {
            ...base,
            key: `${study.id}:d`,
            name: 'Delta',
            pane: 'sub',
            style: 'histogram',
            digits: lotDigits,
            tone: 'sign',
          }),
          track(traced, (at) => totals[at], {
            ...base,
            key: `${study.id}:c`,
            name: 'Cumulative delta',
            pane: 'sub',
            digits: lotDigits,
            color: 'ma-2',
          }),
        ],
        [
          { name: 'Public trades read', text: String(prints.length) },
          { name: 'Bars covered by the trades', text: String(covered) },
        ],
        [{ label: 'Trades', reason: 'tapeDepth', params: { count: String(prints.length) } }],
      );
    }

    case 'volume-profile': {
      const count = readPeriod(i.bins);
      if (count === null) return refuse('enterPeriod');
      const feed = feedOf(ctx.tape, 'noTape');
      if (!feed.ok) return feed.result;
      const prints = visiblePrints(feed.data, ctx.replayEnd);
      if (prints.length === 0) return refuse(ctx.replayEnd === undefined ? 'noTape' : 'tapeWindow', { count: String(feed.data.length) });
      const profile = volumeProfile(prints, count);
      if (profile === null) return refuse('noTape');
      const top = Math.max(...profile.bins.map((b) => b.buy + b.sell));
      const table: TableRow[] = profile.bins.map((bin, n) => ({
        label: `${formatAt(bin.low, digits)} to ${formatAt(bin.high, digits)}`,
        buy: formatAt(bin.buy, lotDigits),
        sell: formatAt(bin.sell, lotDigits),
        share: top > 0 ? Math.round(((bin.buy + bin.sell) / top) * 100) : 0,
        poc: profile.poc === n,
      }));
      const poc = profile.poc === null ? null : table[profile.poc]!;
      return ready(
        [],
        [
          { name: 'Point of control', text: poc ? poc.label : '—' },
          { name: 'Public trades read', text: String(prints.length) },
        ],
        [{ label: 'Profile', reason: 'tapeDepth', params: { count: String(prints.length) } }],
        table,
      );
    }

    case 'candle-profile': {
      if (readPeriod(i.rows) === null) return refuse('enterPeriod');
      return traced.bars.every((bar) => bar.v === null) ? refuse('noVolume') : ready([]);
    }

    case 'rating': {
      const signals = held.rating(traced.bars);
      const counts = countSignals(signals);
      const weights: Record<string, number | null> = {};
      for (const s of RATING_SIGNALS) weights[s.id] = readWeight(i[weightKey(s.id)]);
      const score = ratingScore(signals, weights);
      const facts: Fact[] = signals.map((s) => ({ name: s.label, text: signalWord(s.value) }));
      facts.push(
        { name: 'Buy', text: String(counts.buy) },
        { name: 'Neutral', text: String(counts.neutral) },
        { name: 'Sell', text: String(counts.sell) },
        { name: 'No value', text: String(counts.missing) },
      );
      const notes: Array<{ label: string } & Refusal> = [];
      const weightList = RATING_SIGNALS.map((s) => weights[s.id] ?? null);
      if (weightList.some((w) => w === null)) notes.push({ label: 'Rating', reason: 'weightsBlank', params: {} });
      else if (score === null && weightList.every((w) => w === 0)) notes.push({ label: 'Rating', reason: 'weightsZero', params: {} });
      if (score !== null) facts.push({ name: 'Score', text: formatAt(score, PERCENT_DIGITS) });
      return ready([], facts, notes);
    }

    case 'htf-sma': {
      const p = readPeriod(i.period);
      if (p === null) return refuse('enterPeriod');
      const src = readSource(i.source);
      if (src === null) return refuse('badInput', { field: 'source' });
      const htf = readInterval(i.interval);
      if (htf === null) return refuse('enterInterval');
      const htfStep = intervalMs(htf);
      if (htfStep <= stepMs) return refuse('htfNotCoarser', { interval: htf });
      const feed = feedOf(ctx.higher[study.id], 'noHigherBars');
      if (!feed.ok) return feed.result;
      if (feed.data.length < p) return refuse('needsBars', { count: String(p), interval: htf });
      const values = higherTimeframeSma(bars, feed.data, p, src, stepMs, htfStep);
      const closedBy = bars.length > 0 ? bars[bars.length - 1]!.t + stepMs : 0;
      const read = feed.data.filter((h) => h.t + htfStep <= closedBy).length;
      return ready(
        [track(traced, (at) => values[at], { ...base, key: study.id, name: `${htf} SMA ${p}`, pane: 'overlay', digits })],
        [{ name: 'Higher bars read', text: String(read) }],
      );
    }
  }
  return refuse('badInput', { field: 'kind' });
}
