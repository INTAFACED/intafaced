/** What each of the two outcomes did, minute by minute. Every size, price and fee is the engine's own; a run says "estimated" because nobody stood in the queue. */
import { add, cmp, sub } from '../../base/dec';
import { stopCap } from '../../base/stop-words';
import type { ReplayFutureOutcome, ReplayRunResult } from '../../plug/replay';
import { clock, coinOf, px, quantity, signedUsd, usd } from './format';
import { cents } from './receipt';

interface Did {
  readonly atMs: number;
  readonly words: string;
  readonly fee: string | null;
}
const DOES = {
  fill: ['Bought', 'Sold'],
  stop: [`${stopCap('short')} bought`, `${stopCap('long')} sold`],
  target: ['Target bought', 'Target sold'],
} as const;

/** Parts of one order at one price in one second are one line. */
export function did(outcome: ReplayFutureOutcome, untilMs: number): readonly Did[] {
  const all: { atMs: number; what: string; symbol: string; price: string; size: string; fee: string | null }[] = [];
  for (const e of outcome.events) {
    if (e.atMs > untilMs || e.size === null || e.price === null) continue;
    const what =
      e.what === 'liquidation'
        ? 'Liquidated'
        : e.what === 'fill' || e.what === 'stop' || e.what === 'target'
          ? DOES[e.what][e.side === 'buy' ? 0 : 1]
          : null;
    if (!what) continue;
    const last = all.at(-1);
    if (last && last.atMs === e.atMs && last.what === what && last.symbol === e.symbol && last.price === e.price) {
      last.size = add(last.size, e.size);
      last.fee = last.fee !== null && e.fee !== null ? add(last.fee, e.fee) : null;
    } else all.push({ atMs: e.atMs, what, symbol: e.symbol, price: e.price, size: e.size, fee: e.fee });
  }
  return all.map((e) => ({ atMs: e.atMs, words: `${e.what} ${quantity(e.size)} ${coinOf(e.symbol)} at ${px(e.price)}`, fee: e.fee }));
}
/** What is still held in the last picture of it. */
function holds(outcome: ReplayFutureOutcome, step: number): string {
  const left = outcome.frames[Math.min(step, outcome.frames.length - 1)]?.positions.filter((p) => cmp(p.size, '0') > 0) ?? [];
  if (!left.length) return 'No open position';
  return left.map((p) => `${p.side === 'long' ? 'Long' : 'Short'} ${quantity(p.size)} ${coinOf(p.symbol)}`).join(' · ');
}

export function Happened({
  result,
  names,
  step,
  atMs,
}: {
  readonly result: ReplayRunResult;
  /** What was decided, and what it is compared with. */
  readonly names: readonly [string, string];
  readonly step: number;
  readonly atMs: number;
}) {
  const both = result.identical
    ? ([[names[0], result.changed]] as const)
    : ([
        [names[0], result.changed],
        [names[1], result.baseline],
      ] as const);
  return (
    <div className="rp-did">
      <div className="title">
        <h2>What happened</h2>
        <span className="dim">Estimated fills</span>
      </div>
      <div className="rp-did-list">
        {both.map(([name, outcome], i) => {
          const equity = outcome.frames[Math.min(step, outcome.frames.length - 1)]?.equity ?? outcome.startEquity,
            made = sub(cents(equity), cents(outcome.startEquity)),
            c = cmp(made, '0');
          return (
            <section key={i} aria-label={name}>
              <div className="rp-did-name">
                <b>{name}</b>
                <span className={`n ${c > 0 ? 'up' : c < 0 ? 'down' : ''}`}>{signedUsd(made)}</span>
              </div>
              {did(outcome, atMs).map((e, k) => (
                <div key={k} className="rp-did-row">
                  <span className="dim">{clock(e.atMs, true)}</span>
                  <span>{e.words}</span>
                  <span className="dim n">
                    {e.fee !== null && cmp(e.fee, '0') !== 0
                      ? `${cmp(e.fee, '0') < 0 ? 'Rebate' : 'Fee'} ${usd(e.fee.replace('-', ''))}`
                      : ''}
                  </span>
                </div>
              ))}
              <div className="rp-did-row">
                <span className="dim">{clock(atMs, true)}</span>
                <span>{holds(outcome, step)}</span>
                <span className="n">{usd(equity)}</span>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
