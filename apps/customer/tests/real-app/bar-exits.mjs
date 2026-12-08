// J-algo-dev-05 #3's judge: which exits of a bar backtest fell on a bar that reached both the stop loss and the take
// profit, and the price the stop must have filled at there. Pure, so its cases run without a stack (bar-exits.test.mjs).

/**
 * Edge's closed 1m bars (`[at, open, high, low, close, volume]`, prices as decimal strings on the wire) keyed by their
 * time, with open, high and low read as numbers: a string price would make the step's own matcher throw (`toBeCloseTo`
 * refuses a string open on a bar that gapped past the stop).
 */
export function barsByTime(rawBars) {
  return new Map(rawBars.map(([at, open, high, low]) => [at, { open: Number(open), high: Number(high), low: Number(low) }]));
}

/**
 * Each buy-then-sell pair whose sell is a stop-loss or take-profit exit on a bar that reached both levels, with the
 * stop's level and the price the stop fills at on that bar: the stop, or the bar's open had it opened past the stop.
 * `rows` are the room's trade rows (`{ ts, side, cells }`, cells[2] the reason, cells[5] the price); `stopPct` and
 * `targetPct` are percents of the entry, as decimal strings.
 */
export function exitsOnBothLevelBars(rows, bars, { stopPct, targetPct }) {
  const both = [];
  for (let i = 1; i < rows.length; i++) {
    const [entry, exit] = [rows[i - 1], rows[i]];
    if (entry.side !== 'buy' || exit.side !== 'sell' || !['Stop loss', 'Take profit'].includes(exit.cells[2])) continue;
    const bar = bars.get(Date.parse(exit.ts));
    if (!bar) continue;
    const entered = Number(entry.cells[5]);
    const target = entered * (1 + Number(targetPct) / 100);
    const stop = entered * (1 - Number(stopPct) / 100);
    if (bar.high >= target && bar.low <= stop) both.push({ exit, stop, bar, fill: bar.open <= stop ? bar.open : stop });
  }
  return both;
}
