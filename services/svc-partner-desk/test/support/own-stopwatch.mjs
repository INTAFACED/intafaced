/**
 * Loaded into the built service before its first line, by `side-by-side.ts` alone. The service goes by a stopwatch of its own for how long it
 * keeps an answer, for example the exchange's time for a second. Whoever started the process can put it forward, instead of waiting for real.
 * It only ever goes forward, everything else in the process is as it ships, and nothing here has a say in what is answered.
 */
const real = performance.now.bind(performance);
let ahead = 0;
performance.now = () => real() + ahead;

process.on('message', (asked) => {
  const ms = asked?.stopwatchForwardMs;
  if (typeof ms !== 'number' || !(ms > 0)) return;
  ahead += ms;
  process.send?.({ stopwatchForwardMs: ms });
});
