// A market that lives. The made-up one of the test stack (tooling/scripts/local-test-real-market.mjs) stands still until somebody moves it, so
// no stop ever fires and no figure ever changes. This walks its prices every second, makes one coin jump every minute, sends one far enough
// for a liquidation every few minutes, and cuts the line to it now and then. It holds still while a session checks its sums.
const START = { BTC: 60_000, ETH: 3_000, SOL: 150, XRP: 2.1, DOGE: 0.2, BNB: 600, LINK: 20, AVAX: 30, ADA: 0.7, SUI: 3.5 };
const TRADED = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE'];

export function livelyMarket(ready, d) {
  let still = 0;
  let going = true;
  const now = { ...START };
  const did = { moves: 0, jumps: 0, crashes: 0, cuts: 0, failed: 0, cutUntil: 0 };
  const ask = async (where, body) => {
    const res = await fetch(`${ready.venueUrl}${where}`, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!res?.ok) did.failed += 1;
  };
  const to = async (coin, price) => {
    now[coin] = Number(price.toPrecision(5));
    did.moves += 1;
    await ask('/test/set-mark', { symbol: `${coin}-PERP`, price: String(now[coin]) });
  };
  const rest = (ms) => new Promise((go) => setTimeout(go, ms));
  const over = (async () => {
    for (let beat = 1; going; beat++) {
      await rest(1100);
      if (still) continue;
      for (const coin of Object.keys(START)) {
        if (!d.chance(TRADED.includes(coin) ? 0.6 : 0.15)) continue;
        // Back towards where it began, or an hour of steps takes it anywhere.
        const pull = (START[coin] - now[coin]) / START[coin];
        await to(coin, now[coin] * (1 + (d.next() - 0.5) * 0.0024 + pull * 0.02));
      }
      const far = beat % 260 === 200 ? 0.45 : beat % 45 === 30 ? 0.03 + d.next() * 0.05 : 0;
      if (far) {
        const coin = d.pick(TRADED);
        const up = d.chance(0.5) ? 1 : -1;
        did[far > 0.4 ? 'crashes' : 'jumps'] += 1;
        for (let k = 0; k < 4 && going; k++) {
          await to(coin, now[coin] * (1 + (up * far) / 4));
          await rest(500);
        }
      }
      if (beat % 230 === 120) {
        did.cuts += 1;
        const seconds = 4 + d.up(9);
        did.cutUntil = Date.now() + (seconds + 12) * 1000;
        await ask('/test/cut-line', { seconds });
      }
    }
  })();
  return {
    did,
    /** Holds it still for as long as `during` takes; several may ask at once. */
    async stillFor(during) {
      still += 1;
      try {
        await rest(4500);
        return await during();
      } finally {
        still -= 1;
      }
    },
    async stop() {
      going = false;
      await over;
    },
  };
}
