/**
 * Loaded into the built service before its first line, by `side-by-side.ts` alone. The service goes by a stopwatch of its own for how long it
 * keeps an answer, for example the exchange's time for a second. Whoever started the process can put it forward, instead of waiting for real.
 * It only ever goes forward, everything else in the process is as it ships, and nothing here has a say in what is answered. The time of day goes
 * on with it only when that is asked for too (`dayToo`).
 */
const real = performance.now.bind(performance);
let ahead = 0;
performance.now = () => real() + ahead;

const RealDate = Date;
let dayAhead = 0;
/** A date without a value given is now, and now goes on too. */
const forwardTheDay = (ms) => {
  dayAhead += ms;
  globalThis.Date = class Date extends RealDate {
    constructor(...given) {
      super(...(given.length > 0 ? given : [Date.now()]));
    }
    static now() {
      return RealDate.now() + dayAhead;
    }
  };
};

process.on('message', (asked) => {
  const ms = asked?.stopwatchForwardMs;
  if (typeof ms !== 'number' || !(ms > 0)) return;
  ahead += ms;
  if (asked.dayToo === true) forwardTheDay(ms);
  process.send?.({ stopwatchForwardMs: ms });
});
