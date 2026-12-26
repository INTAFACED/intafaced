/** The exchange's public answers, read politely: a budget of weight a minute, and a full stop for a minute when it says no. Runs in a browser and in node. */
export const STEP = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000, '2h': 7_200_000 };
export function door({ perMinute = 400, url = 'https://api.hyperliquid.xyz/info', now = Date.now, ask = fetch } = {}) {
  let spent = [], line = Promise.resolve(), hold = 0; const stats = { calls: 0, weight: 0, refused: 0 };
  const used = () => { const t = now() - 60_000; spent = spent.filter((s) => s[0] > t); return spent.reduce((a, s) => a + s[1], 0); };
  const turn = (guess) => { const mine = line.then(async () => { for (;;) { const wait = Math.max(hold - now(), used() + guess > perMinute && spent.length ? spent[0][0] + 60_050 - now() : 0); if (wait <= 0) break; await new Promise((r) => setTimeout(r, wait)); } const s = [now(), guess]; spent.push(s); return s; }); line = mine.catch(() => 0); return mine; };
  const post = async (body, guess, per) => {
    for (let tries = 0; ; tries++) {
      const s = await turn(guess); stats.calls++; let r; const stop = AbortSignal.timeout(20_000);
      try { r = await ask(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: stop }); } catch (e) { if (tries >= 2) throw new Error('no answer'); continue; }
      if (r.status === 429) { stats.refused++; hold = now() + 61_000; if (tries >= 1) throw new Error('busy'); continue; }
      if (r.status >= 500 && tries < 2) { hold = Math.max(hold, now() + 1500); continue; } if (!r.ok) throw new Error('refused ' + r.status);
      const j = await r.json(); s[1] = 20 + (Array.isArray(j) ? Math.ceil(j.length / per) : 0); stats.weight += s[1]; return j;
    }
  };
  const pages = async (body, from, most, size, seen) => { const all = []; let start = from; for (let i = 0; i < most; i++) { const p = await post({ ...body, startTime: start }, 20 + Math.ceil(size / 20), 20); all.push(...p); seen?.(all.length); if (p.length < size) return { all, whole: true }; const last = p.reduce((a, x) => Math.max(a, x.time), 0); if (last <= start) return { all, whole: false }; start = last; } return { all, whole: false }; };
  return {
    stats, used,
    /** Up to the newest 10,000, which is all the exchange keeps. */
    fills: (user, from, seen) => pages({ type: 'userFillsByTime', user }, from, 6, 2000, seen),
    funding: async (user, from) => { const { all, whole } = await pages({ type: 'userFunding', user }, from, 30, 500); const once = new Map(all.map((r) => [`${r.time}:${r.delta.coin}`, r])); return { all: [...once.values()], whole }; },
    rates: async (coin, from, to) => { const m = new Map(); let start = from; for (let i = 0; i < 20 && start < to; i++) { const p = await post({ type: 'fundingHistory', coin, startTime: start, endTime: to }, 45, 20); for (const r of p) m.set(`${coin}:${Math.floor(r.time / 3_600_000) * 3_600_000}`, r.fundingRate); if (p.length < 500) break; start = p.at(-1).time + 1; } return m; },
    bars: async (coin, step, from, to) => (await post({ type: 'candleSnapshot', req: { coin, interval: step, startTime: from, endTime: to } }, 20 + Math.ceil(Math.min(5000, (to - from) / STEP[step]) / 60), 60)).map((b) => [b.t, b.o, b.h, b.l, b.c, STEP[step]]),
    books: (user) => post({ type: 'subAccounts', user }, 20, 20),
  };
}
/** The finest candles the exchange still has for that stretch (it keeps the last 5,000 of each kind), at most `most` of them. */
export function stepFor(from, to, now, most = 1500) { for (const [k, ms] of Object.entries(STEP)) if (from >= now - 4990 * ms && (to - from) / ms <= most) return k; return '2h'; }
