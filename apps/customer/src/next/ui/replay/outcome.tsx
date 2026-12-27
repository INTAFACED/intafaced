/**
 * Synchronized 10-second twin-future race + dollar-by-dollar exact receipt,
 * built natively inside Home's Night liquid glass (`ui/glass`) and Phone (`ui/phone`).
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { abs, add, cmp, mul, places, round, sub } from '../../base/dec';
import type { Dec, Side } from '../../plug';
import { against } from '../../base/recorded';
import { stopCap, stopNoun } from '../../base/stop-words';
import { way } from '../../base/way';
import type { ReplayDecision, ReplayEvent, ReplayRunResult, ReplayScenarioPublic } from '../../plug/replay';
import { Face } from '../columns/kit';
import { Pane as GlassPane } from '../glass/pool';
import { Pane as PhonePane } from '../phone/pool';
import { carried } from '../phone/ten/carry';
import { TenOutcome } from '../phone/ten/outcome';
import { DualRaceChart, MiniCandleChart } from './charts';
import {
  coinOf,
  compactSignedUsd,
  decisionGerund,
  decisionLabel,
  deltaTone,
  plainEventWords,
  plainNames,
  px,
  quantity,
  sideIn,
  signedUsd,
  splitUsd,
  usd,
  clock,
  dateWindow,
  pastOf,
  verdictOf,
} from './format';
import { Happened } from './happened';
import { displayedChange, fillTotals, marketRows, receiptView, stepBreakdown, visibleStepMarkets } from './receipt';

/** The name of a decision in the middle of a sentence. The coin in it keeps its capitals. */
const midway = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

const DURATION_MS = 10_000;
const DESKTOP_VISIBLE_MARKETS = 7;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

interface GroupedActual {
  readonly atMs: number;
  readonly what: ReplayEvent['what'];
  readonly words: string;
  readonly realisedPnl: string | null;
}

/** Merges same-second partial fills on the same symbol/side/price so whale tapes stay readable. */
function groupActualFills(events: readonly ReplayEvent[]): readonly GroupedActual[] {
  const out: {
    atMs: number;
    sec: number;
    symbol: string;
    what: ReplayEvent['what'];
    side: 'buy' | 'sell' | null;
    price: string | null;
    size: string | null;
    pnl: string | null;
    count: number;
    words: string;
  }[] = [];

  for (const e of events) {
    const sec = Math.floor(e.atMs / 1000);
    const prev = out.at(-1);
    if (
      prev &&
      prev.sec === sec &&
      prev.symbol === e.symbol &&
      prev.what === e.what &&
      prev.side === e.side &&
      prev.price === e.price &&
      prev.size !== null &&
      e.size !== null
    ) {
      prev.size = add(prev.size, e.size);
      prev.pnl = prev.pnl !== null && e.realisedPnl !== null ? add(prev.pnl, e.realisedPnl) : (prev.pnl ?? e.realisedPnl);
      prev.count += 1;
    } else {
      out.push({
        atMs: e.atMs,
        sec,
        symbol: e.symbol,
        what: e.what,
        side: e.side,
        price: e.price,
        size: e.size,
        pnl: e.realisedPnl,
        count: 1,
        words: e.words,
      });
    }
  }

  return out.map((g) => {
    if ((g.what !== 'fill' && g.what !== 'liquidation') || g.size === null || g.price === null) {
      return { atMs: g.atMs, what: g.what, words: plainNames(g.words), realisedPnl: g.pnl };
    }
    const action = g.what === 'liquidation' ? 'Liquidated' : g.side === 'buy' ? 'Bought' : g.side === 'sell' ? 'Sold' : 'Filled';
    return {
      atMs: g.atMs,
      what: g.what,
      words: `${action} ${quantity(g.size)} ${coinOf(g.symbol)} at ${px(g.price)}${g.count > 1 ? ` (${g.count} fills)` : ''}`,
      realisedPnl: g.pnl,
    };
  });
}

function fillsFor(result: ReplayRunResult, symbol: string): string {
  return [result.changed, result.baseline]
    .flatMap((o) =>
      o.events
        .filter((e) => e.symbol === symbol && (e.what === 'stop' || e.what === 'fill' || e.what === 'target'))
        .map((e) => plainEventWords(e.words)),
    )
    .join(' · ');
}

function missedStop(result: ReplayRunResult, decision: ReplayDecision, scenario: ReplayScenarioPublic): string | null {
  if (!decision || decision.kind !== 'protect' || decision.stopAction !== 'set' || !decision.stopPrice || result.changed.refused)
    return null;
  const pos = scenario.positions.find((p) => p.symbol === decision.symbol);
  if (!pos || result.changed.events.some((e) => e.symbol === pos.symbol && e.what === 'stop')) return null;
  const long = pos.side === 'long';
  const extreme = result.stepMarks.reduce((v, step) => {
    const price = step.marks.find((m) => m.symbol === pos.symbol)?.markPrice;
    return price && (long ? cmp(price, v) < 0 : cmp(price, v) > 0) ? price : v;
  }, pos.markPrice);
  const distance = sub(extreme, decision.stopPrice);
  if ((long ? cmp(distance, '0') : cmp('0', distance)) <= 0) return null;
  return `The ${coinOf(pos.symbol)} ${stopNoun(pos.side)} at ${px(decision.stopPrice)} was never reached. The ${long ? 'low' : 'high'} was ${px(extreme)}, ${px(abs(distance))} away.`;
}

function rowLabel(key: string, fallback: string): string {
  if (key === 'price') return 'Price movement';
  if (key === 'fees') return 'Fees';
  if (key === 'liquidation') return 'Liquidation';
  if (key === 'funding') return 'Funding';
  if (key === 'rounding') return 'Rounding';
  return fallback;
}

function VerdictSentence({
  gerund,
  changedName,
  difference,
  identical,
  ownAccount,
  decided,
  theirs = false,
  side,
}: {
  readonly gerund: string;
  readonly changedName: string;
  readonly difference: string;
  readonly identical: boolean;
  readonly ownAccount: boolean;
  /** The past of an account that they only look at: it cost its trader, not them. */
  readonly theirs?: boolean;
  /** What they decided on the desk themselves. It speaks to them, and to what they did. */
  readonly decided?: ReplayDecision | undefined;
  readonly side: Side | undefined;
}) {
  if (decided !== undefined && !identical)
    return <Decided decision={decided} difference={difference} side={side} gerund={gerund} theirs={theirs} />;
  if (identical) {
    return <>Running {midway(changedName)} twice gave the exact same result.</>;
  }
  const who = ownAccount ? 'you' : 'this account';
  const c = cmp(round(difference, 2, 'half-up'), '0');
  if (c === 0) return <>{gerund} would have made no difference</>;
  const mag = splitUsd(usd(abs(difference)));
  if (c > 0) {
    return (
      <>
        {gerund} would have saved {who}{' '}
        <span className="up">
          {mag.head}
          <span className="rp-cents">{mag.cents}</span>
        </span>
      </>
    );
  }
  return (
    <>
      {gerund} would have cost {who}{' '}
      <span className="down">
        {mag.head}
        <span className="rp-cents">{mag.cents}</span> more
      </span>
    </>
  );
}

type Line = ReturnType<typeof receiptView>['rows'][number];
/** The engine keeps apart what a liquidation took, so beside it "price movement" said $0.00. With one market both are the same thing: what the price took. */
function oneLine(rows: readonly Line[], detail: string): readonly Line[] {
  const price = rows.find((x) => x.key === 'price'),
    taken = rows.find((x) => x.key === 'liquidation');
  if (!taken || taken.a === null || taken.b === null || (price && (price.a === null || price.b === null))) return rows;
  const both: Line = {
    ...taken,
    key: 'price',
    detail,
    a: add(price?.a ?? '0', taken.a),
    b: add(price?.b ?? '0', taken.b),
    cents: add(price?.cents ?? '0', taken.cents),
  };
  return [both, ...rows.filter((x) => x !== price && x !== taken)];
}
/** The ten minutes as a line with a bead on it, which goes where it is pulled. It stops just before the end: the receipt comes when they let it run out. */
function Scrub({
  ms,
  said,
  seek,
  hold,
  release,
}: {
  readonly ms: number;
  readonly said: string;
  readonly seek: (ms: number) => void;
  readonly hold: () => void;
  readonly release: () => void;
}) {
  const at = `${((ms / DURATION_MS) * 100).toFixed(2)}%`;
  return (
    <div className="rp-scrub-track">
      <div className="rp-scrub-fill" style={{ width: at }} />
      <div className="rp-scrub-bead" style={{ left: at }} />
      <input
        type="range"
        className="rp-scrub-hand"
        aria-label="Time"
        aria-valuetext={said}
        min={0}
        max={DURATION_MS - 100}
        step={100}
        value={Math.min(DURATION_MS - 100, Math.round(ms / 100) * 100)}
        onChange={(e) => seek(e.currentTarget.valueAsNumber)}
        onPointerDown={hold}
        onPointerUp={release}
        onPointerCancel={release}
      />
    </div>
  );
}
function Decided(props: {
  readonly decision: ReplayDecision;
  readonly difference: string;
  readonly side: Side | undefined;
  readonly gerund: string;
  readonly theirs: boolean;
}) {
  const { who, did, sum, good } = props.theirs
    ? pastOf(props.decision, props.difference, true, props.side)
    : verdictOf(props.decision, props.difference, props.side, props.gerund);
  if (sum === null)
    return (
      <>
        {who} {did}
      </>
    );
  const parts = splitUsd(usd(sum));
  return (
    <>
      {who} {did}{' '}
      <span className={good ? 'up' : 'down'}>
        {parts.head}
        <span className="rp-cents">{parts.cents}</span>
      </span>
    </>
  );
}

function Surface({ phone, className, children }: { readonly phone: boolean; readonly className: string; readonly children: ReactNode }) {
  return phone ? (
    <PhonePane className={className} r={14}>
      {children}
    </PhonePane>
  ) : (
    <GlassPane className={className} r={12}>
      {children}
    </GlassPane>
  );
}

/** Only show a fill after it happens, including when the race is scrubbed backwards. */
function priceLine(
  changed: ReplayRunResult['changed'],
  lastDecision: ReplayDecision,
  symbol: string,
  atMs: number,
  position: ReplayScenarioPublic['positions'][number] | null,
) {
  if (!changed.refused && lastDecision?.kind === 'protect' && lastDecision.symbol === symbol && lastDecision.stopPrice) {
    return { price: lastDecision.stopPrice, label: `${stopCap(position?.side)} ${px(lastDecision.stopPrice)}` };
  }
  const fill = changed.events.find(
    (e) => e.symbol === symbol && e.atMs <= atMs && (e.what === 'fill' || e.what === 'stop' || e.what === 'target') && e.price,
  );
  if (fill?.price) {
    let verb = 'Filled';
    if (fill.what === 'stop') verb = `${stopCap(fill.side === 'buy' ? 'short' : 'long')} filled`;
    else if (fill.what === 'target') verb = 'Target filled';
    else if (lastDecision?.kind === 'close_all' || (lastDecision?.kind === 'close' && lastDecision.symbol === symbol)) {
      verb = 'Closed';
    } else if (lastDecision?.kind === 'flip' && lastDecision.symbol === symbol) {
      verb = 'Reversed';
    } else if (lastDecision?.kind === 'open' && lastDecision.symbol === symbol) {
      verb = !position ? 'Opened' : position.side === lastDecision.side ? 'Added' : 'Filled';
    }
    return { price: fill.price, label: `${verb} ${px(fill.price)}` };
  }
  return null;
}

export function OutcomeView({
  phone,
  ownAccount,
  scenario,
  result,
  lastDecision: decided,
  running,
  recorded = false,
  settled = false,
  onOwn,
  onReal,
  onToday,
  onTryAgain,
}: {
  /** Somebody decided this on the desk, in the recorded hour. */
  readonly recorded?: boolean;
  /** It has run before their eyes already: it stands finished at once. */
  readonly settled?: boolean;
  /** Leads to their own trades. Not there when these are theirs. */
  readonly onOwn?: (() => void) | undefined;
  /** Leads whoever has no address at hand to an account that the app lends. */
  readonly onReal?: (() => void) | undefined;
  /** Leads back to the account that was lent, as it stands today. */
  readonly onToday?: (() => void) | undefined;
  readonly phone: boolean;
  readonly ownAccount: boolean;
  readonly scenario: ReplayScenarioPublic;
  readonly result: ReplayRunResult;
  readonly lastDecision: ReplayDecision;
  readonly running: boolean;
  readonly onTryAgain: () => void;
}) {
  // Whoever did nothing sees what closing would have been beside it.
  const told = recorded || (!decided && !result.identical),
    lastDecision = told ? against(decided, scenario.primaryMarket, scenario.positions.length) : decided,
    instant = (): boolean => settled || prefersReducedMotion();
  const totalSteps = Math.max(1, Math.min(result.baseline.frames.length, result.changed.frames.length));
  const [elapsedMs, setElapsedMs] = useState<number>(() => (instant() ? DURATION_MS : 0));
  const [playing, setPlaying] = useState<boolean>(() => !instant());
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [chartSymbol, setChartSymbol] = useState<string | null>(null);
  const [selectedReceiptMarket, setSelectedReceiptMarket] = useState<string>(scenario.primaryMarket);
  const [showAllActual, setShowAllActual] = useState<boolean>(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const rafRef = useRef<number | null>(null);
  const lastWallRef = useRef<number>(0);
  const offsetRef = useRef<number>(instant() ? DURATION_MS : 0);
  const speedRef = useRef<1 | 2>(1);
  /** It ran when they took hold of the bead, so it goes on when they let go. */
  const heldRef = useRef(false);
  speedRef.current = speed;

  useEffect(() => {
    const atOnce = settled || prefersReducedMotion();
    offsetRef.current = atOnce ? DURATION_MS : 0;
    setElapsedMs(atOnce ? DURATION_MS : 0);
    setPlaying(!atOnce);
    setSpeed(1);
    setChartSymbol(null);
    setSelectedReceiptMarket(scenario.primaryMarket);
    setShowAllActual(false);
  }, [result, scenario.primaryMarket, settled]);

  useEffect(() => {
    if (!playing) return;
    lastWallRef.current = performance.now();
    const tick = (now: number) => {
      // The two outcomes start once the desk has left the screen.
      const dt = way.runs || carried(now) ? 0 : Math.max(0, now - lastWallRef.current);
      lastWallRef.current = now;
      const next = Math.min(DURATION_MS, offsetRef.current + dt * speedRef.current);
      offsetRef.current = next;
      setElapsedMs(next);
      if (next < DURATION_MS) rafRef.current = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, replayNonce]);

  const progress = Math.min(1, elapsedMs / DURATION_MS);
  const finished = elapsedMs >= DURATION_MS;
  const stepIndex = Math.min(totalSteps - 1, Math.floor(progress * (totalSteps - 1)));

  const step = useMemo(() => stepBreakdown(result, scenario, stepIndex), [result, scenario, stepIndex]);
  /**
   * On the phone the amount counts with the price: a third of the way to the next recorded moment is a third of the difference, and both outcomes
   * and what lies between them always belong together. Whoever stops it, and the end, stand at a recorded moment to the cent.
   */
  const way01 = phone && playing && !finished ? progress * (totalSteps - 1) - stepIndex : 0;
  const goesOn = way01 > 0;
  const next = useMemo(() => (goesOn ? stepBreakdown(result, scenario, stepIndex + 1) : null), [goesOn, result, scenario, stepIndex]);
  const toward = (from: Dec, to: Dec | null | undefined, figures = 2): Dec =>
    next && to != null ? round(add(from, mul(sub(to, from), way01.toFixed(4), 'half-up')), figures, 'half-up') : from;
  const receipt = useMemo(() => receiptView(result), [result]);
  const markets = useMemo(() => marketRows(result), [result]);
  const namedMarkets = useMemo(() => (markets ?? []).filter((m) => m.symbol !== ''), [markets]);
  const roundingMarketRow = useMemo(() => (markets ?? []).find((m) => m.symbol === '') ?? null, [markets]);

  // Markets that mattered on phone (non-zero diff; fallback to non-zero baseline move when identical/zero-diff)
  const matteredReceiptMarkets = useMemo(() => {
    const nonZeroDiff = namedMarkets.filter((m) => cmp(m.diff, '0') !== 0);
    if (nonZeroDiff.length > 0) return nonZeroDiff;
    const nonZeroA = namedMarkets.filter((m) => cmp(m.a, '0') !== 0);
    return nonZeroA.length > 0 ? nonZeroA : namedMarkets.slice(0, 1);
  }, [namedMarkets]);

  useEffect(() => {
    const first = matteredReceiptMarkets[0]?.symbol;
    if (first && !matteredReceiptMarkets.some((m) => m.symbol === selectedReceiptMarket)) {
      setSelectedReceiptMarket(first);
    }
  }, [matteredReceiptMarkets, selectedReceiptMarket]);

  const groupedActual = useMemo(() => groupActualFills(result.actualEvents), [result.actualEvents]);
  const publicFills = useMemo(() => {
    if (!result.actualEvents.length || result.actualEvents.some((e) => e.fee === null)) return null;
    const gross = result.actualEvents.reduce((sum, e) => (e.realisedPnl === null ? sum : add(sum, e.realisedPnl)), '0');
    const fees = result.actualEvents.reduce((sum, e) => add(sum, e.fee ?? '0'), '0');
    return fillTotals(gross, fees);
  }, [result.actualEvents]);

  const side = sideIn(lastDecision, scenario.positions);
  const baselineName = result.identical ? decisionLabel(lastDecision, plainNames(result.baseline.label), side) : 'Do nothing';
  const changedName = decisionLabel(lastDecision, plainNames(result.changed.label), side);
  const changedGerund = decisionGerund(lastDecision, plainNames(result.changed.label), side);
  const shortChangedCol =
    changedName.length <= 16
      ? changedName
      : lastDecision?.kind === 'close_all'
        ? 'Close all'
        : lastDecision?.kind === 'protect' && lastDecision.stopAction === 'set' && lastDecision.stopPrice
          ? `${stopCap(side)} ${px(lastDecision.stopPrice)}`
          : `${changedName.slice(0, 14)}…`;

  const visibleMarkets = useMemo(() => visibleStepMarkets(step.markets, DESKTOP_VISIBLE_MARKETS), [step.markets]);

  // On the receipt it is the market that moved the difference most, the first of the list above it.
  // For a pair, keep both charts in place even when the bigger move changes hands.
  // With more markets follow the two biggest impacts so far, unless a row was picked.
  const followImpact = !phone && step.markets.length > 2;
  // The phone has one chart, and it stays with the market that was decided about.
  const decidedMarket = phone ? (chartSymbol ?? (lastDecision && 'symbol' in lastDecision ? lastDecision.symbol : null)) : null;
  const shownSymbol =
    decidedMarket ??
    (finished ? namedMarkets[0]?.symbol : undefined) ??
    chartSymbol ??
    (followImpact ? step.markets[0]?.symbol : undefined) ??
    scenario.primaryMarket;
  const activeRaceMarket = step.markets.find((m) => m.symbol === shownSymbol) ?? step.markets[0] ?? null;
  const activeRaceSymbol = activeRaceMarket?.symbol ?? shownSymbol;
  const leadForSymbol = useMemo(
    () => scenario.leadCandles.find((s) => s.symbol === activeRaceSymbol)?.candles ?? [],
    [scenario.leadCandles, activeRaceSymbol],
  );
  const revealedForSymbol = useMemo(
    () => result.revealedCandles.find((s) => s.symbol === activeRaceSymbol)?.candles ?? [],
    [result.revealedCandles, activeRaceSymbol],
  );
  const posForSymbol = useMemo(
    () => scenario.positions.find((p) => p.symbol === activeRaceSymbol) ?? null,
    [scenario.positions, activeRaceSymbol],
  );

  const referenceLine = useMemo(
    () => priceLine(result.changed, lastDecision, activeRaceSymbol, step.atMs, posForSymbol),
    [result.changed, lastDecision, activeRaceSymbol, step.atMs, posForSymbol],
  );

  const miss = finished ? missedStop(result, lastDecision, scenario) : null;
  const topMarket = namedMarkets[0];
  const topFill = topMarket ? fillsFor(result, topMarket.symbol) : '';
  /** With one market a list by market has one line, and that line leaves out what a liquidation took. So the minutes themselves stand there. */
  const single = scenario.positions.length < 2 && namedMarkets.length < 2;
  const ends = single && posForSymbol?.liquidationPrice ? posForSymbol.liquidationPrice : null;
  const nothing = told && !decided;
  const rows = single ? oneLine(receipt.rows, `From the price at ${clock(result.startMs)} to where each one ended`) : receipt.rows;
  const priceDetail =
    topMarket && namedMarkets.length > 1
      ? cmp(topMarket.diff, '0') === 0
        ? 'Same price movement across open positions'
        : `${coinOf(topMarket.symbol)} drove ${usd(abs(topMarket.diff))} of the gap across ${namedMarkets.length} markets`
      : topFill || (topMarket ? `${coinOf(topMarket.symbol)} · held through the window` : '');

  const minuteNum = Math.min(10, Math.floor((step.atMs - result.startMs) / 60_000) + 1);
  const heroSplit = splitUsd(signedUsd(step.heroDiff));
  const heroTone = result.identical ? '' : deltaTone(step.heroDiff);

  const handleRestart = () => {
    offsetRef.current = 0;
    setElapsedMs(0);
    setPlaying(true);
    setReplayNonce((n) => n + 1);
  };
  const handleSkip = () => {
    offsetRef.current = DURATION_MS;
    setElapsedMs(DURATION_MS);
    setPlaying(false);
  };
  const handleTogglePlay = () => {
    if (finished) handleRestart();
    else setPlaying((p) => !p);
  };
  const handleToggleSpeed = () => setSpeed((s) => (s === 1 ? 2 : 1));

  // Extra step breakdown footer items (fees, liquidation, funding, rounding) so race screen adds up to the cent
  const stepAdjustments: { readonly label: string; readonly value: string }[] = [];
  if (cmp(step.liquidationDiff, '0') !== 0) stepAdjustments.push({ label: 'Liquidation', value: step.liquidationDiff });
  if (cmp(step.feesDiff, '0') !== 0) stepAdjustments.push({ label: 'Fees', value: step.feesDiff });
  if (cmp(step.fundingDiff, '0') !== 0) stepAdjustments.push({ label: 'Funding', value: step.fundingDiff });
  if (cmp(step.rounding, '0') !== 0) stepAdjustments.push({ label: 'Rounding', value: step.rounding });

  // =========================================================================
  // PHONE LAYOUT (ui/phone Night liquid glass)
  // =========================================================================
  if (phone) {
    const selectedMkt = matteredReceiptMarkets.find((m) => m.symbol === selectedReceiptMarket) ?? matteredReceiptMarkets[0] ?? null;
    const selectedFill = selectedMkt ? fillsFor(result, selectedMkt.symbol) : '';
    const dollars = (
      <Surface phone className="rp-ph-pane">
        <div className="rp-sec-head">
          <h2>Where every dollar came from</h2>
          <span className="dim">
            {clock(result.startMs)}–{clock(result.endMs)}
          </span>
        </div>

        {selectedMkt && matteredReceiptMarkets.length > 1 ? (
          <div className="rp-ph-line rp-ph-selected-mkt">
            <div className="rp-ph-line-top">
              <span className="rp-ph-mkt-id">
                <Face of={coinOf(selectedMkt.symbol)} />
                <b>{coinOf(selectedMkt.symbol)}</b>
              </span>
              <span className={`rp-ph-line-val ${deltaTone(selectedMkt.diff)}`}>{signedUsd(selectedMkt.diff)}</span>
            </div>
            {selectedFill ? <div className="rp-ph-line-sub rp-ph-fill-note">{selectedFill}</div> : null}
            <div className="rp-ph-line-sub">
              {baselineName} {signedUsd(selectedMkt.a)} · {changedName} {signedUsd(selectedMkt.b)}
            </div>
          </div>
        ) : null}

        {rows.map((line) => (
          <div key={line.key} className="rp-ph-line">
            <div className="rp-ph-line-top">
              <span className="rp-ph-line-name">
                {line.key === 'price' && namedMarkets.length > 1
                  ? `All ${namedMarkets.length} markets · price movement`
                  : rowLabel(line.key, line.label)}
              </span>
              <span className={`rp-ph-line-val ${deltaTone(line.cents)}`}>{signedUsd(line.cents)}</span>
            </div>
            <div className="rp-ph-line-sub">
              {line.a !== null && line.b !== null
                ? `${baselineName} ${signedUsd(line.a)} · ${changedName} ${signedUsd(line.b)}`
                : line.detail}
            </div>
          </div>
        ))}

        <div className="rp-ph-line rp-ph-tot">
          <div className="rp-ph-line-top">
            <span className="rp-ph-line-name">Total</span>
            <span className={`rp-ph-line-val ${deltaTone(receipt.difference)}`}>{signedUsd(receipt.difference)}</span>
          </div>
          <div className="rp-ph-line-sub">
            {result.traderChangeBeforeFunding != null
              ? `Trader’s estimated 10m change ${signedUsd(result.traderChangeBeforeFunding)}`
              : `${usd(result.changed.endEquity)} vs ${usd(result.baseline.endEquity)}`}
          </div>
        </div>

        {roundingMarketRow ? (
          <div className="rp-ph-line-sub" style={{ paddingTop: 6 }}>
            Market rounding: {signedUsd(roundingMarketRow.diff)} (each market rounds to the cent).
          </div>
        ) : null}
      </Surface>
    );
    const mattered =
      matteredReceiptMarkets.length > 1 ? (
        <div className="rp-ph-swipe" role="tablist" aria-label="Markets that mattered">
          {matteredReceiptMarkets.map((m) => (
            <button
              key={m.symbol}
              type="button"
              role="tab"
              className="rp-ph-chip"
              aria-selected={selectedMkt?.symbol === m.symbol}
              onClick={() => setSelectedReceiptMarket(m.symbol)}
            >
              <Face of={coinOf(m.symbol)} />
              <span className="rp-chip-sym">{coinOf(m.symbol)}</span>
              <span className={deltaTone(m.diff)}>{compactSignedUsd(m.diff)}</span>
            </button>
          ))}
        </div>
      ) : null;
    const actual =
      groupedActual.length > 0 ? (
        <Surface phone className="rp-ph-pane">
          <div className="rp-sec-head">
            <h2>What actually happened</h2>
            {groupedActual.length > 4 ? (
              <button type="button" className="rp-link-quiet" onClick={() => setShowAllActual((v) => !v)}>
                {showAllActual ? 'Show fewer' : `Show all ${groupedActual.length}`}
              </button>
            ) : null}
          </div>
          {publicFills ? (
            <div className="rp-ph-line-sub" style={{ marginBottom: 6 }}>
              Realized {signedUsd(publicFills.gross)} · {cmp(publicFills.paid, '0') < 0 ? 'Rebate' : 'Fees'}{' '}
              {signedUsd(sub('0', publicFills.paid))}
              {cmp(publicFills.adjustment, '0') !== 0 ? ` · Rounding ${signedUsd(publicFills.adjustment)}` : ''} · After fees{' '}
              {signedUsd(publicFills.net)}
            </div>
          ) : null}
          <div className="rp-actual-list">
            {(showAllActual ? groupedActual : groupedActual.slice(0, 4)).map((e, i) => (
              <div key={i} className="rp-fill-row">
                <span className="dim">{clock(e.atMs, true)}</span>
                <span>{e.words}</span>
                {e.realisedPnl ? <span className={`n ${deltaTone(e.realisedPnl)}`}>{signedUsd(e.realisedPnl)}</span> : <span />}
              </div>
            ))}
          </div>
        </Surface>
      ) : null;
    const scrub = (
      <div className="rp-scrubber">
        <span>{clock(result.startMs)}</span>
        <Scrub
          ms={elapsedMs}
          said={clock(step.atMs)}
          seek={(ms) => {
            offsetRef.current = ms;
            setElapsedMs(ms);
          }}
          hold={() => {
            heldRef.current = playing;
            setPlaying(false);
          }}
          release={() => {
            if (heldRef.current) setPlaying(true);
            heldRef.current = false;
          }}
        />
        <span className="rp-scrub-now">{(elapsedMs / 1000).toFixed(1)}s</span>
        <span>{clock(result.endMs)}</span>
      </div>
    );
    const verdict = (
      <VerdictSentence
        gerund={changedGerund}
        changedName={changedName}
        difference={receipt.difference}
        identical={result.identical}
        ownAccount={ownAccount}
        decided={told ? decided : undefined}
        theirs={!recorded && !ownAccount}
        side={side}
      />
    );
    const markNow = activeRaceMarket?.markPrice ?? null,
      markNext = next?.markets.find((m) => m.symbol === activeRaceSymbol)?.markPrice ?? null,
      head = next
        ? {
            atMs: Math.round(step.atMs + (next.atMs - step.atMs) * way01),
            a: toward(step.equityA, next.equityA),
            b: toward(step.equityB, next.equityB),
          }
        : null,
      // Whoever does nothing watches what that costs, not what closing would have made.
      ahead = head ? displayedChange(head.b, head.a) : step.heroDiff,
      racing = splitUsd(signedUsd(nothing ? sub('0', ahead) : ahead));
    const lost = result.baseline.events.find((e) => e.what === 'liquidation'),
      // What comes next stands bright under the thumb: a real account for whoever has no address at hand, and from that one its trades of today.
      onward = onReal ? { go: onReal, says: 'Look at a real account' } : onToday ? { go: onToday, says: 'This account today' } : null,
      on =
        onOwn || onward ? (
          <>
            {onOwn ? (
              <button type="button" className={onward ? 'press quiet rp-ph-own' : 'press rp-ph-own'} onClick={onOwn}>
                {onward ? 'My own trades' : 'Now with my own trades'}
              </button>
            ) : null}
            {onward ? (
              <button type="button" className="press rp-ph-own" onClick={onward.go}>
                {onward.says}
              </button>
            ) : null}
          </>
        ) : null;
    if (posForSymbol && leadForSymbol.length > 1)
      return (
        <TenOutcome
          hour={scenario}
          position={posForSymbol}
          finished={finished}
          head={
            finished ? (
              <>
                <h1 className="rp-ph-sent" tabIndex={-1}>
                  {verdict}
                </h1>
                <p>
                  {recorded ? 'You started with' : 'Started at'} {usd(result.startEquity)}. {miss}
                </p>
                {told && !miss && lost ? <p>Doing nothing ends in liquidation at {clock(lost.atMs, true)}.</p> : null}
                {!receipt.verified ? (
                  <p className="down" role="alert">
                    Receipt mismatch. Run again before using these figures.
                  </p>
                ) : null}
                {result.changed.refused ? (
                  <p className="down" role="status">
                    The simulation declined this decision at the start. {plainNames(result.changed.refused)}
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <div className="rp-eyebrow">
                  {clock(step.atMs)} · {minuteNum} of 10 min
                </div>
                <div className={`rp-ph-big ${nothing ? deltaTone(sub('0', ahead)) : heroTone}`}>
                  {racing.head}
                  <span className="rp-cents">{racing.cents}</span>
                </div>
                <p>{nothing ? 'Do nothing vs closing' : `${changedName} vs ${midway(baselineName)}`}</p>
              </>
            )
          }
          runs={{
            atMs: finished ? result.endMs : (head?.atMs ?? step.atMs),
            candles: revealedForSymbol,
            mark: markNow && markNext ? toward(markNow, markNext, Math.max(places(markNow), places(markNext))) : markNow,
            line: referenceLine
              ? { price: referenceLine.price, word: referenceLine.label.replace(px(referenceLine.price), '').trim() }
              : null,
          }}
          lines={
            <DualRaceChart
              baselineFrames={result.baseline.frames}
              changedFrames={result.changed.frames}
              stepIndex={finished ? totalSteps - 1 : stepIndex}
              startMs={result.startMs}
              endMs={result.endMs}
              baselineLabel={baselineName}
              changedLabel={changedName}
              identical={result.identical}
              compact
              head={head}
            />
          }
          pair={[
            {
              name: baselineName,
              holds: finished ? result.baseline.endEquity : (head?.a ?? step.equityA),
              made: finished ? receipt.totalA : head ? displayedChange(head.a, result.startEquity) : step.changeA,
              yours: nothing,
            },
            {
              name: changedName,
              holds: finished ? result.changed.endEquity : (head?.b ?? step.equityB),
              made: finished ? receipt.totalB : head ? displayedChange(head.b, result.startEquity) : step.changeB,
              yours: !nothing && !result.identical,
            },
          ]}
          did={<Happened result={result} names={[changedName, baselineName]} step={stepIndex} atMs={finished ? result.endMs : step.atMs} />}
          dollars={
            finished ? (
              <>
                {mattered}
                {dollars}
                {actual}
              </>
            ) : null
          }
          bar={
            // Each set is made anew: a "1×" that turned into "Now with my own trades" stayed a switch for a screen reader in Safari, and so without a name.
            finished ? (
              <Fragment key="over">
                <button type="button" className="press quiet" onClick={handleRestart}>
                  Replay
                </button>
                <button type="button" className={on ? 'press quiet' : 'press'} disabled={running} onClick={onTryAgain}>
                  Try another decision
                </button>
                {on}
              </Fragment>
            ) : (
              <Fragment key="runs">
                {scrub}
                <button type="button" className="press quiet" onClick={handleTogglePlay}>
                  {playing ? 'Pause' : 'Resume'}
                </button>
                <button type="button" className="press quiet tn-fast" aria-pressed={speed === 2} onClick={handleToggleSpeed}>
                  {speed}×
                </button>
                <button type="button" className="press quiet" onClick={handleSkip}>
                  Skip to receipt
                </button>
              </Fragment>
            )
          }
        />
      );
    if (!finished) {
      const phoneRaceMarkets = step.markets.filter((m) => cmp(m.diff, '0') !== 0 || cmp(m.a, '0') !== 0);
      const chips = phoneRaceMarkets.length > 0 ? phoneRaceMarkets : step.markets;
      return (
        <div className="rp-ph-stack">
          <Surface phone className="rp-ph-pane">
            <div className="rp-eyebrow">
              {dateWindow(result.startMs, result.endMs).split(',')[0]} · {clock(step.atMs)} · {minuteNum} of 10 min
            </div>
            <div className={`rp-ph-big ${heroTone}`}>
              {heroSplit.head}
              <span className="rp-cents">{heroSplit.cents}</span>
            </div>
            <div className="rp-ph-lead">
              {changedName} vs {midway(baselineName)}
            </div>
            <div className="rp-ph-chart-race">
              <DualRaceChart
                baselineFrames={result.baseline.frames}
                changedFrames={result.changed.frames}
                stepIndex={stepIndex}
                startMs={result.startMs}
                endMs={result.endMs}
                baselineLabel={baselineName}
                changedLabel={changedName}
                identical={result.identical}
                compact
              />
            </div>
            <div className="rp-ph-pair">
              <div>
                <div className="dim rp-sm">{baselineName}</div>
                <div className="rp-pair-val">{usd(step.equityA)}</div>
                <div className={`rp-sm ${deltaTone(step.changeA)}`}>{signedUsd(step.changeA)}</div>
              </div>
              <div>
                <div className="dim rp-sm">{changedName}</div>
                <div className="rp-pair-val">{usd(step.equityB)}</div>
                <div className={`rp-sm ${deltaTone(step.changeB)}`}>{signedUsd(step.changeB)}</div>
              </div>
            </div>
            {scrub}
            <div className="rp-ph-ctrls">
              <button type="button" className="press quiet" onClick={handleTogglePlay}>
                {playing ? 'Pause' : 'Resume'}
              </button>
              <button type="button" className="press quiet" aria-pressed={speed === 2} onClick={handleToggleSpeed}>
                {speed}×
              </button>
              <button type="button" className="press quiet" onClick={handleSkip}>
                Skip to receipt
              </button>
            </div>
          </Surface>

          {chips.length > 1 ? (
            <div className="rp-ph-swipe" role="tablist" aria-label="Markets moving">
              {chips.map((m) => (
                <button
                  key={m.symbol}
                  type="button"
                  role="tab"
                  className="rp-ph-chip"
                  aria-selected={activeRaceSymbol === m.symbol}
                  onClick={() => setChartSymbol(m.symbol)}
                >
                  <Face of={coinOf(m.symbol)} />
                  <span className="rp-chip-sym">{coinOf(m.symbol)}</span>
                  <span className={deltaTone(m.diff)}>{compactSignedUsd(m.diff)}</span>
                </button>
              ))}
            </div>
          ) : null}

          <Surface phone className="rp-ph-pane">
            <div className="rp-mini-head">
              <h2>{coinOf(activeRaceSymbol)} · 1m</h2>
              <span className="dim">
                {activeRaceMarket?.markPrice ? <b className="rp-w1">{px(activeRaceMarket.markPrice)}</b> : null}
                {posForSymbol ? ` · ${posForSymbol.side === 'long' ? 'Long' : 'Short'} ${quantity(posForSymbol.size)}` : ''}
              </span>
            </div>
            <div className="rp-ph-candle">
              <MiniCandleChart
                leadCandles={leadForSymbol}
                revealedCandles={revealedForSymbol}
                currentMs={step.atMs}
                startMs={result.startMs}
                endMs={result.endMs}
                liveMark={activeRaceMarket?.markPrice ?? null}
                referencePrice={referenceLine?.price ?? null}
                referenceLabel={referenceLine?.label ?? null}
              />
            </div>
            {stepAdjustments.length > 0 ? (
              <div className="rp-step-adj">
                {stepAdjustments.map((adj) => (
                  <span key={adj.label}>
                    {adj.label} <b className={deltaTone(adj.value)}>{signedUsd(adj.value)}</b>
                  </span>
                ))}
              </div>
            ) : null}
          </Surface>
        </div>
      );
    }

    // Phone Receipt (finished)
    return (
      <>
        <div className={`rp-ph-stack rp-ph-with-bar${on ? ' rp-ph-on' : ''}`}>
          <Surface phone className="rp-ph-pane">
            <h1 className="rp-ph-sent">{verdict}</h1>
            <div className="rp-ph-sub dim">Started at {usd(result.startEquity)}</div>
            {!receipt.verified ? (
              <p className="down rp-sm" role="alert">
                Receipt mismatch. Run again before using these figures.
              </p>
            ) : null}
            {miss ? (
              <p className="dim rp-sm" role="status">
                {miss}
              </p>
            ) : null}
            {result.changed.refused ? (
              <p className="down rp-sm" role="status">
                The simulation declined this decision at the start. {plainNames(result.changed.refused)}
              </p>
            ) : null}
            <div className="rp-ph-chart-done">
              <DualRaceChart
                baselineFrames={result.baseline.frames}
                changedFrames={result.changed.frames}
                stepIndex={totalSteps - 1}
                startMs={result.startMs}
                endMs={result.endMs}
                baselineLabel={baselineName}
                changedLabel={changedName}
                identical={result.identical}
                compact
              />
            </div>
            <div className="rp-ph-pair">
              <div>
                <div className="dim rp-sm">{baselineName}</div>
                <div className="rp-pair-val">{usd(result.baseline.endEquity)}</div>
                <div className={`rp-sm ${deltaTone(receipt.totalA)}`}>{signedUsd(receipt.totalA)}</div>
              </div>
              <div>
                <div className="dim rp-sm">{changedName}</div>
                <div className="rp-pair-val">{usd(result.changed.endEquity)}</div>
                <div className={`rp-sm ${deltaTone(receipt.totalB)}`}>{signedUsd(receipt.totalB)}</div>
              </div>
            </div>
          </Surface>

          {/* Markets as one swipeable line, only those that mattered — choosing a chip updates below without page jump */}
          {mattered}

          {dollars}

          {actual}
        </div>

        <div className="rp-ph-bar float">
          <button type="button" className="press quiet" onClick={handleRestart}>
            Replay
          </button>
          <button type="button" className={on ? 'press quiet' : 'press'} disabled={running} onClick={onTryAgain}>
            Try another decision
          </button>
          {on}
        </div>
      </>
    );
  }

  // =========================================================================
  // DESKTOP LAYOUT (inside Home's Night liquid glass `main`)
  // =========================================================================
  // The minutes of a market and what the two outcomes did. With one market they stand beside the two lines during the ten seconds too.
  const minutes = (
    <>
      <div className="title">
        <h2>{coinOf(activeRaceSymbol)} · 1m</h2>
        <span className="dim">
          {activeRaceMarket?.markPrice ? <b className="rp-w1">{px(activeRaceMarket.markPrice)}</b> : null} ·{' '}
          {clock(finished ? result.endMs : step.atMs)}
        </span>
      </div>
      <div className="rp-mini-body">
        <MiniCandleChart
          leadCandles={leadForSymbol}
          revealedCandles={revealedForSymbol}
          currentMs={step.atMs}
          startMs={result.startMs}
          endMs={result.endMs}
          liveMark={activeRaceMarket?.markPrice ?? null}
          referencePrice={referenceLine?.price ?? null}
          referenceLabel={referenceLine?.label ?? null}
          endsPrice={ends}
          endsLabel={ends ? `Liquidation ${px(ends)}` : null}
        />
      </div>
      <Happened result={result} names={[changedName, baselineName]} step={stepIndex} atMs={finished ? result.endMs : step.atMs} />
    </>
  );
  const beside = (
    <Surface phone={false} className="rp-minutes">
      {minutes}
    </Surface>
  );
  if (!finished) {
    const other = step.markets.find((m) => m.symbol !== activeRaceSymbol);
    const pair = activeRaceMarket && other ? [activeRaceMarket, other] : [activeRaceMarket];
    return (
      <div className={single ? 'rp-done-grid is-single' : 'rp-race-grid'}>
        <Surface phone={false} className="rp-race-hero">
          <div className="rp-race-head">
            <div className="rp-race-lead">
              <div className="rp-eyebrow">
                {nothing ? 'You did nothing. Closing would have changed' : `${changedName} vs ${midway(baselineName)}`} · {clock(step.atMs)}{' '}
                · {minuteNum} of 10 min
              </div>
              <div className={`rp-race-figure ${heroTone}`}>
                {heroSplit.head}
                <span className="rp-cents">{heroSplit.cents}</span>
              </div>
              <div className="rp-race-sub">
                <span>
                  {changedName} <strong>{usd(step.equityB)}</strong>{' '}
                  <span className={deltaTone(step.changeB)}>({signedUsd(step.changeB)})</span>
                </span>
                <span>
                  {baselineName} <strong>{usd(step.equityA)}</strong>{' '}
                  <span className={deltaTone(step.changeA)}>({signedUsd(step.changeA)})</span>
                </span>
              </div>
            </div>
            <div className="rp-race-ctrls">
              <button type="button" className="press quiet" onClick={handleTogglePlay}>
                {playing ? 'Pause' : 'Resume'}
              </button>
              <button type="button" className="press quiet" aria-pressed={speed === 2} onClick={handleToggleSpeed}>
                {speed}×
              </button>
              <button type="button" className="press quiet" onClick={handleSkip}>
                Skip to receipt
              </button>
            </div>
          </div>

          <div className="rp-race-chart-wrap">
            <DualRaceChart
              baselineFrames={result.baseline.frames}
              changedFrames={result.changed.frames}
              stepIndex={stepIndex}
              startMs={result.startMs}
              endMs={result.endMs}
              baselineLabel={baselineName}
              changedLabel={changedName}
              identical={result.identical}
            />
          </div>

          <div className="rp-scrubber">
            <span>{clock(result.startMs)}</span>
            <Scrub
              ms={elapsedMs}
              said={clock(step.atMs)}
              seek={(ms) => {
                offsetRef.current = ms;
                setElapsedMs(ms);
              }}
              hold={() => {
                heldRef.current = playing;
                setPlaying(false);
              }}
              release={() => {
                if (heldRef.current) setPlaying(true);
                heldRef.current = false;
              }}
            />
            <span className="rp-scrub-now">
              {clock(step.atMs)} · {(elapsedMs / 1000).toFixed(1)}s of 10s
            </span>
            <span>{clock(result.endMs)}</span>
          </div>
        </Surface>

        {single ? (
          beside
        ) : (
          <aside className="rp-race-side">
            {pair.map((market) => {
              const symbol = market?.symbol ?? activeRaceSymbol;
              const pos = scenario.positions.find((p) => p.symbol === symbol) ?? null;
              const line = priceLine(result.changed, lastDecision, symbol, step.atMs, pos);
              return (
                <Surface key={symbol} phone={false} className="rp-mini-pane">
                  <div className="title">
                    <h2>{coinOf(symbol)} · 1m</h2>
                    <span className="dim">
                      {market?.markPrice ? <b className="rp-w1">{px(market.markPrice)}</b> : null}
                      {pos ? ` · ${pos.side === 'long' ? 'Long' : 'Short'} ${quantity(pos.size)}` : ''}
                    </span>
                  </div>
                  <div className="rp-mini-body">
                    <MiniCandleChart
                      leadCandles={scenario.leadCandles.find((s) => s.symbol === symbol)?.candles ?? []}
                      revealedCandles={result.revealedCandles.find((s) => s.symbol === symbol)?.candles ?? []}
                      currentMs={step.atMs}
                      startMs={result.startMs}
                      endMs={result.endMs}
                      liveMark={market?.markPrice ?? null}
                      referencePrice={line?.price ?? null}
                      referenceLabel={line?.label ?? null}
                    />
                  </div>
                </Surface>
              );
            })}

            <Surface phone={false} className="rp-movers-pane">
              <div className="title">
                <h2>Markets moving</h2>
                <span className="dim">By impact so far</span>
              </div>
              <div className="rp-movers-list">
                {visibleMarkets.shown.map((m) => {
                  const pos = scenario.positions.find((p) => p.symbol === m.symbol);
                  return (
                    <button
                      key={m.symbol}
                      type="button"
                      className={`rp-m-row ${activeRaceSymbol === m.symbol ? 'is-on' : ''}`}
                      onClick={() => setChartSymbol(m.symbol)}
                    >
                      <Face of={coinOf(m.symbol)} />
                      <div className="rp-m-info">
                        <span className="rp-m-sym">{coinOf(m.symbol)}</span>
                        {pos ? (
                          <span className="rp-m-meta">
                            {pos.side === 'long' ? 'Long' : 'Short'} {pos.leverage}×
                          </span>
                        ) : null}
                      </div>
                      <span className="rp-m-mark n">{m.markPrice ? px(m.markPrice) : ''}</span>
                      <span className={`rp-m-delta n ${deltaTone(m.diff)}`}>{signedUsd(m.diff)}</span>
                    </button>
                  );
                })}
                {visibleMarkets.hiddenCount > 0 ? (
                  <div className="rp-m-row rp-m-more">
                    <span />
                    <div className="rp-m-info">
                      <span className="dim">
                        {visibleMarkets.hiddenCount} more {visibleMarkets.hiddenCount === 1 ? 'market' : 'markets'}
                      </span>
                    </div>
                    <span />
                    <span className={`rp-m-delta n ${deltaTone(visibleMarkets.hiddenDiff)}`}>{signedUsd(visibleMarkets.hiddenDiff)}</span>
                  </div>
                ) : null}
              </div>
              {stepAdjustments.length > 0 ? (
                <div className="rp-step-adj rp-step-adj-desk">
                  {stepAdjustments.map((adj) => (
                    <span key={adj.label}>
                      {adj.label} <b className={deltaTone(adj.value)}>{signedUsd(adj.value)}</b>
                    </span>
                  ))}
                </div>
              ) : null}
            </Surface>
          </aside>
        )}
      </div>
    );
  }

  // Desktop Receipt (finished)
  const defaultActualCount = 7;
  return (
    <div className={`rp-done-grid${single ? ' is-single' : ''}${groupedActual.length === 0 ? ' is-tall' : ''}`}>
      <div className="rp-done-left">
        <Surface phone={false} className="rp-done-hero">
          <div className="rp-done-hero-top">
            <h1 className="rp-done-sentence">
              <VerdictSentence
                gerund={changedGerund}
                changedName={changedName}
                difference={receipt.difference}
                identical={result.identical}
                ownAccount={ownAccount}
                decided={told ? decided : undefined}
                theirs={!recorded && !ownAccount}
                side={side}
              />
            </h1>
            <div className="rp-done-actions">
              <button type="button" className="press quiet" onClick={handleRestart}>
                Replay race
              </button>
              <button type="button" className={onOwn ? 'press quiet' : 'press'} disabled={running} onClick={onTryAgain}>
                Try another decision
              </button>
              {onReal ? (
                <button type="button" className="press quiet" onClick={onReal}>
                  Look at a real account
                </button>
              ) : null}
              {onOwn ? (
                <button type="button" className="press" onClick={onOwn}>
                  Now with my own trades
                </button>
              ) : null}
            </div>
          </div>

          <div className="rp-done-sub">
            {scenario.source === 'recorded' ? (
              <>
                <span>
                  Recorded prices, {dateWindow(result.startMs, result.endMs).split(',')[0]}. <b>Not your money.</b>
                </span>
                <span>·</span>
              </>
            ) : null}
            <span>
              Started at <b>{usd(result.startEquity)}</b>
            </span>
            <span>·</span>
            <span>
              {baselineName} <b>{usd(result.baseline.endEquity)}</b>
            </span>
            <span>·</span>
            <span>
              {changedName} <b>{usd(result.changed.endEquity)}</b>
            </span>
            {!receipt.verified ? (
              <span className="down" role="alert">
                · Receipt mismatch — run again
              </span>
            ) : null}
          </div>

          {miss ? (
            <p className="dim rp-sm" role="status">
              {miss}
            </p>
          ) : null}
          {result.changed.refused ? (
            <p className="down rp-sm" role="status">
              The simulation declined this decision at the start. {plainNames(result.changed.refused)}
            </p>
          ) : null}

          <div className="rp-done-chart">
            <DualRaceChart
              baselineFrames={result.baseline.frames}
              changedFrames={result.changed.frames}
              stepIndex={totalSteps - 1}
              startMs={result.startMs}
              endMs={result.endMs}
              baselineLabel={baselineName}
              changedLabel={changedName}
              identical={result.identical}
            />
          </div>
        </Surface>

        <Surface phone={false} className="rp-done-breakdown">
          <div className="title">
            <h2>Where every dollar came from</h2>
            <span className="dim">
              {clock(result.startMs)}–{clock(result.endMs)}
            </span>
          </div>

          <div className="rp-tbl-head">
            <span />
            <span className="n">{baselineName}</span>
            <span className="n">{shortChangedCol}</span>
            <span className="n">Difference</span>
          </div>

          {rows.map((line) => {
            const detail = (line.key === 'price' && priceDetail && !single ? priceDetail : line.detail)
              .split(' · ')
              .filter((part) => part !== 'A' && part !== 'B')
              .join(' · ');
            return (
              <div key={line.key} className="rp-tbl-row">
                <div>
                  <div className="rp-tbl-label">{rowLabel(line.key, line.label)}</div>
                  <div className="rp-tbl-detail">{detail}</div>
                </div>
                <span className="rp-tbl-val n">{line.a !== null ? signedUsd(line.a) : '—'}</span>
                <span className="rp-tbl-val n">{line.b !== null ? signedUsd(line.b) : '—'}</span>
                <span className={`rp-tbl-val n ${deltaTone(line.cents)}`}>{signedUsd(line.cents)}</span>
              </div>
            );
          })}

          <div className="rp-tbl-row is-total">
            <div>
              <div className="rp-tbl-label">Total</div>
              <div className="rp-tbl-detail">
                {usd(result.changed.endEquity)} vs {usd(result.baseline.endEquity)}
              </div>
            </div>
            <span className="rp-tbl-val n">{signedUsd(receipt.totalA)}</span>
            <span className="rp-tbl-val n">{signedUsd(receipt.totalB)}</span>
            <span className={`rp-tbl-val n ${deltaTone(receipt.difference)}`}>{signedUsd(receipt.difference)}</span>
          </div>

          {groupedActual.length > 0 ? (
            <div className="rp-actual-block">
              <div className="rp-actual-head">
                <h3>What actually happened on Hyperliquid</h3>
                {groupedActual.length > defaultActualCount ? (
                  <button type="button" className="rp-link-quiet" onClick={() => setShowAllActual((v) => !v)}>
                    {showAllActual ? 'Show fewer' : `Show all ${groupedActual.length} fills`}
                  </button>
                ) : null}
              </div>
              <div className="rp-actual-summary">
                {result.traderChangeBeforeFunding != null ? (
                  <>
                    Trader’s estimated 10-minute change <b>{signedUsd(result.traderChangeBeforeFunding)}</b> before funding
                    {publicFills ? ' · ' : ''}
                  </>
                ) : null}
                {publicFills ? (
                  <>
                    Realized <b>{signedUsd(publicFills.gross)}</b> · {cmp(publicFills.paid, '0') < 0 ? 'Rebate' : 'Fees'}{' '}
                    <b>{signedUsd(sub('0', publicFills.paid))}</b>
                    {cmp(publicFills.adjustment, '0') !== 0 ? (
                      <>
                        {' '}
                        · Rounding <b>{signedUsd(publicFills.adjustment)}</b>
                      </>
                    ) : null}{' '}
                    · After fees <b>{signedUsd(publicFills.net)}</b>
                  </>
                ) : null}
              </div>
              <div className="rp-actual-scroll">
                {(showAllActual ? groupedActual : groupedActual.slice(0, defaultActualCount)).map((e, i) => (
                  <div key={i} className="rp-fill-row">
                    <span className="dim">{clock(e.atMs, true)}</span>
                    <span>{e.words}</span>
                    {e.realisedPnl ? <span className={`n ${deltaTone(e.realisedPnl)}`}>{signedUsd(e.realisedPnl)}</span> : <span />}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </Surface>
      </div>

      {single ? (
        beside
      ) : (
        <Surface phone={false} className="rp-done-right rp-minutes">
          <div className="title">
            <h2>By market</h2>
            <span className="dim">
              Price movement · {namedMarkets.length} {namedMarkets.length === 1 ? 'market' : 'markets'}
            </span>
          </div>
          <div className="rp-mkt-head">
            <span>Market</span>
            <span className="n">{baselineName}</span>
            <span className="n">{shortChangedCol}</span>
            <span className="n">Difference</span>
          </div>
          <div className="rp-mkt-list">
            {namedMarkets.map((m) => {
              const note = fillsFor(result, m.symbol);
              return (
                <div key={m.symbol} className="rp-mkt-row">
                  <div className="rp-mkt-name">
                    <Face of={coinOf(m.symbol)} />
                    <div className="rp-mkt-text">
                      <div className="rp-mkt-sym">{coinOf(m.symbol)}</div>
                      {note ? <div className="rp-mkt-note">{note}</div> : null}
                    </div>
                  </div>
                  <span className="rp-mkt-val n">{signedUsd(m.a)}</span>
                  <span className="rp-mkt-val n">{signedUsd(m.b)}</span>
                  <span className={`rp-mkt-diff n ${deltaTone(m.diff)}`}>{signedUsd(m.diff)}</span>
                </div>
              );
            })}
            {roundingMarketRow ? (
              <div className="rp-mkt-row is-round">
                <div className="rp-mkt-name" style={{ paddingLeft: 27 }}>
                  <div className="rp-mkt-text">
                    <div className="rp-mkt-sym dim">Rounding</div>
                    <div className="rp-mkt-note">Each market rounds to the cent</div>
                  </div>
                </div>
                <span className="rp-mkt-val n dim">{signedUsd(roundingMarketRow.a)}</span>
                <span className="rp-mkt-val n dim">{signedUsd(roundingMarketRow.b)}</span>
                <span className={`rp-mkt-diff n ${deltaTone(roundingMarketRow.diff)}`}>{signedUsd(roundingMarketRow.diff)}</span>
              </div>
            ) : null}
          </div>
          {minutes}
        </Surface>
      )}
    </div>
  );
}
