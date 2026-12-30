/** The same three kinds of idea everywhere: in the tests, the proof and the try-it script. */
export const WORDS =
  'Buy BTC on the 1 hour chart when the 8 EMA crosses above the 21 EMA. Sell when it crosses below. Use a 3% stop and $400 per trade.';

export const PINE = `//@version=5
strategy("RSI turn", overlay=false)
length = input.int(7, "Length")
strength = ta.rsi(close, length)
calm = ta.atr(14) < close * 0.05
plot(strength)
if ta.crossover(strength, 35) and calm
    strategy.entry("Long", strategy.long)
if ta.crossunder(strength, 65) and calm
    strategy.entry("Short", strategy.short)
strategy.exit("Out L", "Long", limit=strategy.position_avg_price * 1.02)
strategy.exit("Out S", "Short", limit=strategy.position_avg_price * 0.98)
`;
export const PINE_SETTINGS = { coin: 'BTC', interval: '1h', size: { usd: '400' }, stopPercent: '2' };

export const CODE = `// Buys strength: a close above the highest close of the last 24 candles. Leaves below the average of the last 12.
const closes = [];
function onBar(bar, { position }) {
  const before = closes.slice(-24);
  closes.push(bar.close);
  if (before.length < 24) return;
  if (position === 'flat' && bar.close > Math.max(...before)) return 'long';
  const last = closes.slice(-12);
  if (position === 'long' && bar.close < last.reduce((a, b) => a + b, 0) / last.length) return 'flat';
}
`;
export const CODE_SETTINGS = { coin: 'BTC', interval: '1h', size: { percentOfMoney: '40' }, stopPercent: '4' };

/** TEST values. The venue's fee is its published one; the rest a trader would choose. */
export const COSTS = { venueFeeBps: '4.5', spreadBps: '0.5', slippageBps: '1', delayMs: 2_000 };
