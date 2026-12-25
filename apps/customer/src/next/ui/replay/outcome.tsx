/**
 * Synchronized 10-second twin-future playback + exact dollar-by-dollar cent-reconciled receipt.
 * Works identically on Mac (1710x980) and Phone (393x852).
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { abs, add, cmp, round, sub } from '../../base/dec';
import type { ReplayDecision, ReplayEvent, ReplayFutureOutcome, ReplayRunResult, ReplayScenarioPublic } from '../../plug/replay';
import { DualEquityChart, LiveTapeChart } from './charts';
import { coinOf, deltaTone, px, quantity, signedUsd, usd, utcClock } from './format';

import { displayedChange, fillTotals, marketRows, receiptView } from './receipt';

function fillsFor(result: ReplayRunResult, symbol: string) {
  return [result.baseline, result.changed]
    .flatMap((o, i) =>
      o.events
        .filter((e) => e.symbol === symbol && (e.what === 'stop' || e.what === 'fill' || e.what === 'target'))
        .map((e) => `${i === 0 ? 'A' : 'B'} · ${e.words}`),
    )
    .join(' · ');
}

const DURATION_MS = 10_000;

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
      return { atMs: g.atMs, what: g.what, words: g.words, realisedPnl: g.pnl };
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

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function FutureCard({
  tag,
  outcome,
  stepIndex,
  accent,
}: {
  readonly tag: 'A' | 'B';
  readonly outcome: ReplayFutureOutcome;
  readonly stepIndex: number;
  readonly accent: string;
}) {
  const frame = outcome.frames[Math.min(stepIndex, outcome.frames.length - 1)] ?? outcome.frames[0];
  const nowMs = frame?.atMs ?? 0;
  const visibleEvents = outcome.events.filter((e) => e.atMs <= nowMs);
  const delta = frame ? displayedChange(frame.equity, outcome.startEquity) : '0';
  const liquidated = visibleEvents.some((e) => e.what === 'liquidation');
  const closedOut =
    !liquidated &&
    frame &&
    frame.positions.length === 0 &&
    visibleEvents.some((e) => e.what === 'stop' || e.what === 'target' || e.what === 'fill');

  return (
    <section className={`rp-future-card ${liquidated ? 'is-liq' : ''}`} aria-label={`Future ${tag}: ${outcome.label}`}>
      <header className="rp-future-head">
        <div className="rp-future-title">
          <span className="rp-badge" style={{ borderColor: accent, color: accent }}>
            Future {tag}
          </span>
          <strong>{outcome.label}</strong>
        </div>
        <span className={`rp-status-pill ${liquidated ? 'down' : closedOut ? 'up' : 'flat'}`}>
          {liquidated ? 'Liquidated' : closedOut ? 'Flat' : `${frame?.positions.length ?? 0} open`}
        </span>
      </header>

      <div className="rp-future-nums">
        <div>
          <span className="rp-k">Equity</span>
          <strong className="rp-v">{frame ? usd(frame.equity) : usd(outcome.startEquity)}</strong>
        </div>
        <div>
          <span className="rp-k">Since start</span>
          <strong className={`rp-v ${deltaTone(delta)}`}>{signedUsd(delta)}</strong>
        </div>
      </div>

      {outcome.refused ? (
        <div className="rp-refused-note" role="status">
          The simulation declined this decision at the start. {outcome.refused}
        </div>
      ) : null}

      <ul className="rp-event-list">
        {visibleEvents.length === 0 ? (
          <li className="rp-dim">{stepIndex >= outcome.frames.length - 1 ? 'Held through all ten minutes.' : 'Holding…'}</li>
        ) : (
          visibleEvents.map((e, idx) => (
            <li key={`${e.atMs}-${idx}`} className={`rp-ev rp-ev-${e.what}`}>
              <span className="rp-ev-t">{utcClock(e.atMs)}</span>
              <span className="rp-ev-w">{e.words}</span>
              {e.realisedPnl && cmp(round(e.realisedPnl, 2, 'half-up'), '0') !== 0 ? (
                <span className={`rp-ev-p ${deltaTone(e.realisedPnl)}`}>
                  {signedUsd(e.realisedPnl)}
                  {e.what !== 'funding' ? ' since entry' : ''}
                </span>
              ) : null}
            </li>
          ))
        )}
      </ul>
    </section>
  );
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
  return `Your ${coinOf(pos.symbol)} stop at ${px(decision.stopPrice)} was never reached. The ${long ? 'low' : 'high'} was ${px(extreme)}, ${px(abs(distance))} away.`;
}

export function OutcomeView({
  scenario,
  result,
  lastDecision,
  running,
  onTryAgain,
  onProveIdentical,
}: {
  readonly scenario: ReplayScenarioPublic;
  readonly result: ReplayRunResult;
  readonly lastDecision: ReplayDecision;
  readonly running: boolean;
  readonly onTryAgain: () => void;
  readonly onProveIdentical: () => void;
}) {
  const totalSteps = Math.max(1, result.stepMarks.length);
  const [elapsedMs, setElapsedMs] = useState<number>(() => (prefersReducedMotion() ? DURATION_MS : 0));
  const [playing, setPlaying] = useState<boolean>(() => !prefersReducedMotion());
  const [chartSymbol, setChartSymbol] = useState<string>(scenario.primaryMarket);
  const [showAllActual, setShowAllActual] = useState<boolean>(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const rafRef = useRef<number | null>(null);
  const startWallRef = useRef<number>(0);
  const offsetRef = useRef<number>(0);

  // Reset cleanly whenever a new run result arrives
  useEffect(() => {
    const instant = prefersReducedMotion();
    offsetRef.current = instant ? DURATION_MS : 0;
    setElapsedMs(instant ? DURATION_MS : 0);
    setPlaying(!instant);
    setChartSymbol(scenario.primaryMarket);
    setShowAllActual(false);
  }, [result, scenario.primaryMarket]);

  const groupedActual = useMemo(() => groupActualFills(result.actualEvents), [result.actualEvents]);
  const publicFills = useMemo(() => {
    if (!result.actualEvents.length || result.actualEvents.some((e) => e.fee === null)) return null;
    // A public opening fill realizes nothing. A reduction includes its profit since entry.
    const gross = result.actualEvents.reduce((sum, e) => (e.realisedPnl === null ? sum : add(sum, e.realisedPnl)), '0');
    const fees = result.actualEvents.reduce((sum, e) => add(sum, e.fee ?? '0'), '0');
    return fillTotals(gross, fees);
  }, [result.actualEvents]);

  useEffect(() => {
    if (!playing) return;
    startWallRef.current = performance.now() - offsetRef.current;
    const tick = (now: number) => {
      const next = Math.min(DURATION_MS, now - startWallRef.current);
      offsetRef.current = next;
      setElapsedMs(next);
      if (next < DURATION_MS) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        setPlaying(false);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, replayNonce]);

  const progress = Math.min(1, elapsedMs / DURATION_MS);
  const finished = elapsedMs >= DURATION_MS;
  const stepIndex = Math.min(totalSteps - 1, Math.floor(progress * (totalSteps - 1)));
  const currentMs = result.stepMarks[stepIndex]?.atMs ?? result.startMs;

  const liveA = result.baseline.frames[Math.min(stepIndex, result.baseline.frames.length - 1)] ?? result.baseline.frames[0];
  const liveB = result.changed.frames[Math.min(stepIndex, result.changed.frames.length - 1)] ?? result.changed.frames[0];
  const liveDiff = liveA && liveB ? displayedChange(liveB.equity, liveA.equity) : '0';

  const marksForSymbol = useMemo(() => {
    return result.stepMarks.flatMap((s) => {
      const found = s.marks.find((m) => m.symbol === chartSymbol);
      return found ? [{ atMs: s.atMs, price: found.markPrice }] : [];
    });
  }, [result.stepMarks, chartSymbol]);

  const leadForSymbol = useMemo(
    () => scenario.leadCandles.find((s) => s.symbol === chartSymbol)?.candles ?? [],
    [scenario.leadCandles, chartSymbol],
  );
  const revealedForSymbol = useMemo(
    () => result.revealedCandles.find((s) => s.symbol === chartSymbol)?.candles ?? [],
    [result.revealedCandles, chartSymbol],
  );
  const posForSymbol = useMemo(() => scenario.positions.find((p) => p.symbol === chartSymbol) ?? null, [scenario.positions, chartSymbol]);

  const { rows, totalA, totalB, difference, verified } = useMemo(() => receiptView(result), [result]);
  const markets = useMemo(() => marketRows(result), [result]);
  const top = markets?.[0];
  const fillText = top ? fillsFor(result, top.symbol) : '';
  const priceDetail =
    top && markets && markets.length > 1
      ? cmp(top.diff, '0') === 0
        ? 'Same price effect across the markets. See each position below.'
        : `${coinOf(top.symbol)} contributed the most (${signedUsd(top.diff)}). ${fillText} See each market below.`
      : fillText || (top ? `${coinOf(top.symbol)} · No simulated trades outside liquidation.` : '');
  const miss = finished ? missedStop(result, lastDecision, scenario) : null;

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
    if (finished) {
      handleRestart();
    } else {
      setPlaying((p) => !p);
    }
  };

  const minuteNum = Math.min(10, Math.floor((currentMs - result.startMs) / 60_000) + 1);
  const diffColor = result.identical
    ? '#b0d7c2'
    : deltaTone(finished ? difference : liveDiff) === 'up'
      ? '#7aff90'
      : deltaTone(finished ? difference : liveDiff) === 'down'
        ? '#f38877'
        : '#b0d7c2';

  return (
    <div className="rp-outcome">
      {/* Live synchronized playback header + Difference hero */}
      <div className="rp-hero-bar">
        <div className="rp-hero-left">
          <div className="rp-hero-kicker">
            <span>{scenario.title}</span>
            <span>·</span>
            <span>
              {utcClock(result.startMs)} → {utcClock(result.endMs)} UTC
            </span>
          </div>
          <div className="rp-hero-diff-row">
            <span className="rp-hero-label">{finished ? 'Final difference · B minus A' : `B minus A · Minute ${minuteNum} of 10`}</span>
            <strong className="rp-hero-diff" style={{ color: diffColor }}>
              {signedUsd(finished ? difference : liveDiff)}
            </strong>
            {finished && verified && result.identical ? (
              <span className="rp-proof-pill">Identical decisions · Identical receipts</span>
            ) : null}
          </div>
        </div>

        <div className="rp-hero-controls">
          <div className="rp-clock-pill" aria-live="off">
            {(elapsedMs / 1000).toFixed(1)}s / 10.0s
          </div>
          <button type="button" className="rp-btn" onClick={handleTogglePlay}>
            {finished ? 'Replay 10s' : playing ? 'Pause' : 'Resume'}
          </button>
          {!finished ? (
            <button type="button" className="rp-btn" onClick={handleSkip}>
              Skip to receipt
            </button>
          ) : null}
          <button type="button" className="rp-btn rp-btn-primary" disabled={running} onClick={onTryAgain}>
            Try another decision
          </button>
        </div>
      </div>

      {/* Smooth 10s progress bar */}
      <div
        className="rp-progress-track"
        role="progressbar"
        aria-valuenow={Math.round(progress * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="rp-progress-fill" style={{ width: `${(progress * 100).toFixed(2)}%`, background: diffColor }} />
      </div>

      {/* Market switcher if scenario has multiple markets (e.g. BTC & ETH) */}
      {result.revealedCandles.length > 1 ? (
        <div className="rp-mkt-tabs">
          {result.revealedCandles.map((s) => (
            <button
              key={s.symbol}
              type="button"
              className={`rp-mkt-pill ${chartSymbol === s.symbol ? 'on' : ''}`}
              onClick={() => setChartSymbol(s.symbol)}
            >
              {coinOf(s.symbol)}
            </button>
          ))}
        </div>
      ) : null}

      {/* Dual charts: Shared Market Tape + Synchronized Dual Equity Curves */}
      <div className="rp-charts-grid">
        <LiveTapeChart
          symbol={chartSymbol}
          leadCandles={leadForSymbol}
          revealedCandles={revealedForSymbol}
          stepMarks={marksForSymbol}
          stepIndex={stepIndex}
          startMs={result.startMs}
          endMs={result.endMs}
          entryPrice={posForSymbol?.entryPrice ?? null}
          liquidationPrice={posForSymbol?.liquidationPrice ?? null}
          stopPrice={
            !result.changed.refused &&
            lastDecision?.kind === 'protect' &&
            lastDecision.symbol === chartSymbol &&
            lastDecision.stopAction === 'set'
              ? lastDecision.stopPrice
              : null
          }
          baselineEvents={result.baseline.events}
          changedEvents={result.changed.events}
          actualEvents={result.actualEvents}
        />
        <DualEquityChart
          baselineFrames={result.baseline.frames}
          changedFrames={result.changed.frames}
          stepIndex={stepIndex}
          startMs={result.startMs}
          endMs={result.endMs}
          identical={result.identical}
          baselineLabel={result.baseline.label}
          changedLabel={result.changed.label}
        />
      </div>

      {/* Side-by-side live future cards */}
      <div className="rp-futures-grid">
        <FutureCard tag="A" outcome={result.baseline} stepIndex={stepIndex} accent="#9ea4a7" />
        <FutureCard tag="B" outcome={result.changed} stepIndex={stepIndex} accent={diffColor} />
      </div>

      {/* Dollar-by-dollar exact receipt — unlocks when the 10 seconds finish (or on Skip) so the ending stays unspoiled */}
      {!finished ? (
        <section className="rp-receipt-card is-pending" aria-live="polite">
          <div className="rp-receipt-head">
            <div>
              <h2>Receipt unlocks when the ten minutes finish</h2>
              <p className="rp-dim">
                Both futures are running through the exact same {utcClock(result.startMs)}–{utcClock(result.endMs)} UTC market (
                {(elapsedMs / 1000).toFixed(1)}s / 10.0s).
              </p>
            </div>
            <button type="button" className="rp-btn" onClick={handleSkip}>
              Skip to receipt
            </button>
          </div>
        </section>
      ) : (
        <section className="rp-receipt-card is-ready" aria-label="Where every dollar of the difference came from">
          <div className="rp-receipt-head">
            <div>
              <h2>Where every dollar of the difference came from</h2>
              <p className="rp-dim">
                Both versions started at {usd(result.startEquity)} and stepped through the same {utcClock(result.startMs)}–
                {utcClock(result.endMs)} UTC market. Neither touched your account.
              </p>
            </div>
            {verified ? (
              <span className="rp-exact-badge">✓ Adds up to the cent</span>
            ) : (
              <span role="alert" className="rp-err">
                Receipt mismatch. Run again before using these figures.
              </span>
            )}
          </div>

          {miss ? <p role="status">{miss}</p> : null}
          {result.traderChangeBeforeFunding != null && (
            <div className="rp-trader-change">
              <strong>Trader’s estimated change {signedUsd(result.traderChangeBeforeFunding)}</strong> · Worst eligible ten minutes,
              including public trades and fees before funding.
              <div className="rp-dim">
                {result.identical ? 'A and B repeat the same decision.' : 'A holds the opening positions. B makes your decision.'} Neither
                repeats the trader’s later orders.
              </div>
            </div>
          )}
          <div className="rp-dim">
            Changes start at the opening mark. We assume unlimited depth at the simulated bid or ask. Actual slippage is unknown.
            {lastDecision && (lastDecision.kind === 'protect' || lastDecision.kind === 'open') && lastDecision.stopPrice
              ? ' Stops fill at the trigger within a modeled minute or at the opening quote after a gap.'
              : ''}
          </div>
          {/* Summary four-column strip */}
          <div className="rp-summary-strip">
            <div>
              <span className="rp-k">Start equity</span>
              <strong>{usd(result.startEquity)}</strong>
            </div>
            <div>
              <span className="rp-k">A · {result.baseline.label}</span>
              <strong>{usd(result.baseline.endEquity)}</strong>
              <small className={deltaTone(totalA)}>{signedUsd(totalA)}</small>
            </div>
            <div>
              <span className="rp-k">B · {result.changed.label}</span>
              <strong>{usd(result.changed.endEquity)}</strong>
              <small className={deltaTone(totalB)}>{signedUsd(totalB)}</small>
            </div>
            <div>
              <span className="rp-k">Net difference (B − A)</span>
              <strong className={deltaTone(difference)}>{signedUsd(difference)}</strong>
              <small className="rp-dim">
                {verified
                  ? result.identical
                    ? 'Identical receipts'
                    : rows.some((r) => r.key === 'funding')
                      ? 'After fees and funding'
                      : 'Net change'
                  : 'Unverified'}
              </small>
            </div>
          </div>

          {/* Line-by-line receipt table */}
          <div className="rp-table-wrap">
            <table className="rp-table">
              <thead>
                <tr>
                  <th>Source</th>
                  <th className="rp-col-wide">What happened</th>
                  <th className="num">Future A</th>
                  <th className="num">Future B</th>
                  <th className="num">Difference</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((line) => {
                  const detail = line.key === 'price' && priceDetail ? priceDetail : line.detail;
                  return (
                    <Fragment key={line.key}>
                      <tr>
                        <td className="rp-td-src">
                          <div>{line.label}</div>
                        </td>
                        <td className="rp-td-detail rp-col-wide">{detail}</td>
                        <td className="num rp-dim">{line.a !== null ? signedUsd(line.a) : '—'}</td>
                        <td className="num rp-dim">{line.b !== null ? signedUsd(line.b) : '—'}</td>
                        <td className={`num rp-td-diff ${deltaTone(line.cents)}`}>{signedUsd(line.cents)}</td>
                      </tr>
                      <tr className="rp-td-sub">
                        <td colSpan={4}>{detail}</td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    <strong>Total difference</strong>
                  </td>
                  <td className="rp-col-wide rp-dim">
                    {usd(result.changed.endEquity)} − {usd(result.baseline.endEquity)}
                  </td>
                  <td className="num">{signedUsd(totalA)}</td>
                  <td className="num">{signedUsd(totalB)}</td>
                  <td className={`num rp-td-total ${deltaTone(difference)}`}>{signedUsd(difference)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {markets && markets.length > 1 && rows.some((r) => r.key === 'price') && (
            <section className="rp-markets">
              <h3>Price &amp; exit by market</h3>
              <div className="rp-market-row rp-k">
                <span>Market</span>
                <span>A</span>
                <span>B</span>
                <span>B − A</span>
              </div>
              {markets.map((m) => (
                <div key={m.symbol} className="rp-market-row">
                  <strong>{m.symbol ? coinOf(m.symbol) : 'Rounding'}</strong>
                  <span>{signedUsd(m.a)}</span>
                  <span>{signedUsd(m.b)}</span>
                  <strong className={deltaTone(m.diff)}>{signedUsd(m.diff)}</strong>
                  <small>{m.symbol ? fillsFor(result, m.symbol) : 'Each market is rounded separately to cents.'}</small>
                </div>
              ))}
            </section>
          )}

          {/* Real trader's actual fills on Hyperliquid during these 10 minutes (grouped & capped for readability) */}
          {groupedActual.length > 0 ? (
            <div className="rp-actual-box">
              <div className="rp-actual-head">
                <div>
                  <h3>What actually happened on Hyperliquid during these 10 minutes</h3>
                  {publicFills && (
                    <p className="rp-actual-sub">
                      Realized {signedUsd(publicFills.gross)} · {cmp(publicFills.paid, '0') < 0 ? 'Rebate' : 'Fees'}{' '}
                      {signedUsd(sub('0', publicFills.paid))}
                      {cmp(publicFills.adjustment, '0') !== 0 && <> · Rounding {signedUsd(publicFills.adjustment)}</>} · After fees{' '}
                      {signedUsd(publicFills.net)} before funding
                    </p>
                  )}
                  <p className="rp-actual-sub rp-dim">
                    Realized P&amp;L on public fills is measured from the trader’s original entry. The receipt measures changes from the
                    start of these ten minutes.
                  </p>
                </div>
                {groupedActual.length > 6 ? (
                  <button type="button" className="rp-link" onClick={() => setShowAllActual((v) => !v)}>
                    {showAllActual ? 'Show fewer' : `Show all ${groupedActual.length} events`}
                  </button>
                ) : null}
              </div>
              <ul className="rp-event-list">
                {(showAllActual ? groupedActual : groupedActual.slice(0, 6)).map((e, i) => (
                  <li key={`real-${i}`} className={`rp-ev rp-ev-${e.what}`}>
                    <span className="rp-ev-t">{utcClock(e.atMs, true)}</span>
                    <span className="rp-ev-w">{e.words}</span>
                    {e.realisedPnl ? <span className={`rp-ev-p ${deltaTone(e.realisedPnl)}`}>{signedUsd(e.realisedPnl)}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Honest gaps */}
          {result.gaps.length > 0 ? (
            <div className="rp-gaps-box">
              <h3>{scenario.source === 'recorded' ? 'What this replay can’t know' : 'How we picked these minutes and what’s estimated'}</h3>
              <ul>
                {result.gaps.map((g, i) => (
                  <li key={i}>{g}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Action footer */}
          <div className="rp-receipt-actions">
            <button type="button" className="rp-btn rp-btn-primary" disabled={running} onClick={onTryAgain}>
              Try another decision
            </button>
            <button type="button" className="rp-btn" onClick={handleRestart}>
              Replay 10s
            </button>
            {!result.identical ? (
              <button type="button" className="rp-btn" disabled={running} onClick={onProveIdentical}>
                Prove identical ({lastDecision === null ? 'Do nothing × 2' : 'Same decision × 2'})
              </button>
            ) : null}
          </div>
        </section>
      )}
    </div>
  );
}
