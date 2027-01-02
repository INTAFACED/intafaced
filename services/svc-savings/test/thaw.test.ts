import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { beginOf, Line, only } from './support/line.js';
import { until, usd, World, type Human } from './support/world.js';

/** Somebody froze their account because a stranger empties their wallet. Once it is open again, savings don't fill that wallet before they had time to look. */
const SETTLE_S = 5;
let w: World, line: Line;
beforeAll(async () => {
  w = await World.create({ SAVINGS_SETTLE_SECONDS: String(SETTLE_S) });
  line = await Line.to(w.chain.url);
  w.env.SAVINGS_RPC_URL = line.url;
  await w.start();
});
afterAll(async () => {
  await w?.stop();
  line?.end();
});
afterEach(() => line.clear());
const opens = (who: Human): number => {
  w.identity.frozen.delete(who.id);
  return Date.now();
};
const cameBack = async (who: Human): Promise<number> => {
  await until('the wallet to be filled up', () => w.runs(who, 'out'), { good: (runs) => runs === 1 });
  expect(await w.has(who)).toBe(usd(200));
  return Date.parse((await w.see(who)).moves.find((move) => move.way === 'out' && move.state !== 'not_done')?.at ?? '');
};

// Catches: savings that fill an emptied wallet in the very second the account is open again.
it('emptied while it was frozen: it is filled up only after the wait', async () => {
  const eva = await w.saver(1_000);
  w.identity.frozen.add(eva.id);
  await w.empties(eva);
  await until('the freeze to be noticed', () => w.held(eva), { good: (at) => at !== null });
  const at = opens(eva);
  expect(await cameBack(eva)).toBeGreaterThanOrEqual(at + SETTLE_S * 1_000);
});

// Catches: a wait that begins only if we happened to look while the account was frozen.
it('a freeze that came and went while nobody looked counts just as well', async () => {
  const fay = await w.saver(1_000);
  // Nothing of theirs waits, so nobody asks.
  await until('their wait to be over', () => w.own(fay), { good: (own) => own.over_since === null });
  w.identity.frozen.add(fay.id);
  const at = opens(fay);
  await w.empties(fay);
  expect(await cameBack(fay)).toBeGreaterThanOrEqual(at + SETTLE_S * 1_000);
});

// Catches: a move from before the freeze that goes out after it, because the account is open again by the time we ask.
it('what was decided before a freeze never goes, also when the freeze is over by then', async () => {
  const gil = await w.saver(1_000);
  const stop = line.stopAt('eth_estimateGas', beginOf('bringBack'), ...only(gil, usd(200)));
  await w.empties(gil);
  await stop.here;
  w.identity.frozen.add(gil.id);
  const at = opens(gil);
  // The whole wait passes while it stands there.
  await until('the wait to be over', () => Date.now() - at, { good: (ms) => ms > SETTLE_S * 1_000 });
  stop.goOn();
  await until('it to be over', async () => (await w.moves(gil)).find((move) => move.way === 'out'), {
    good: (move) => move?.over === 'frozen',
  });
  await cameBack(gil);
});

// Catches: two services side by side, and the one that looked before the other noticed the end of the freeze fills the wallet in that very second (#23176).
it('a look from before the freeze was noticed fills nothing up, also when another service of ours notices it first', async () => {
  const ida = await w.saver(1_000);
  if (w.running === null) throw new Error('nothing runs');
  const { sql } = w.running.app;
  await until('their wait to be over', () => w.own(ida), { good: (own) => own.over_since === null });
  let first = true;
  let at = 0;
  // Our service has seen the emptied wallet and asks whether it may move. The freeze came and went just now, and another service has written that down.
  w.identity.asked = async (userId) => {
    if (userId !== ida.id || !first) return;
    first = false;
    w.identity.frozen.add(ida.id);
    at = opens(ida);
    await sql`UPDATE people SET over_since = NULL, held_at = ${w.identity.changedAt(ida.id)} WHERE user_id = ${ida.id}`;
  };
  try {
    await w.empties(ida);
    expect(await cameBack(ida)).toBeGreaterThanOrEqual(at + SETTLE_S * 1_000);
    expect(first).toBe(false);
  } finally {
    w.identity.asked = () => undefined;
  }
});
