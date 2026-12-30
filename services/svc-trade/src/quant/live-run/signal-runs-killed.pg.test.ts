import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { Death, signalWorld } from './signal-runs.testkit.js';

describe('a process that ends while a strategy trades', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    await db?.drop();
  }, 30_000);

  /** One trade, in and out. The process ends at one step of it, and another one goes on. */
  async function trade(death: Death) {
    const w = signalWorld(db.sql);
    try {
      const run = await w.start();
      const mortal = w.process({ death });
      const look = async () => {
        await mortal.runs.tick().catch(() => undefined);
        const seen = await w.look(run.subAccount);
        // Whatever is open has its stop at the exchange, also at the moment the process ended.
        expect(seen.stops).toHaveLength(seen.positions.length);
      };
      await w.signal(run, 'long');
      await look();
      await look();
      const isOpenAtTheEnd = death.isDead;
      const next = w.process();
      const goOn = async (looks: number) => {
        for (let i = 0; i < looks; i += 1) await (death.isDead ? next.runs.tick() : mortal.runs.tick().catch(() => undefined));
      };
      if (isOpenAtTheEnd) await goOn(2);
      w.wait(60_000);
      await w.signal(run, 'flat');
      await look();
      await look();
      await goOn(2);
      // Time enough for whatever was signed and never sent to be over.
      w.wait(130_000);
      await goOn(3);
      const end = await w.look(run.subAccount);
      return {
        entries: w.orders('place_orders'),
        closes: w.orders('place_order'),
        state: await w.state(run),
        unsettled: (await w.first.store.unsettled(run)).length,
        open: end.positions.length + end.stops.length,
        fills: end.fills.length,
        cents: formatAmount(end.equity) === formatAmount(await w.fromTheTrades(run.subAccount, a('1000'))),
      };
    } finally {
      w.close();
    }
  }

  // Catches: a stray error that turns a whole test run red, from the pieces of a statement that a dead process never got to ask.
  it('leaves no error behind when it is dead and still asks', async () => {
    const w = signalWorld(db.sql);
    const run = await w.start();
    const { live } = w.process({ death: new Death(1, 'before') });
    for (const ended of ['the process ended here', 'this process is dead'])
      await expect(live.move(run.userId, run.runId, ['running'], { permission: 'revoked' })).rejects.toThrow(ended);
    w.close();
  });

  // Catches: any one step after which a killed process leaves a second order, a position nobody closes, a lost stop, or a wrong cent.
  it('leaves at most one order, nothing unprotected and exact books, wherever it ends', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const whole = new Death(0, 'before');
    const healthy = await trade(whole);
    expect(healthy).toMatchObject({ entries: { different: 1 }, closes: { different: 1 }, open: 0, fills: 2, cents: true });
    expect(whole.steps.length).toBeGreaterThan(15);
    const ends = whole.steps.flatMap((step, i) => (['before', 'after'] as const).map((when) => ({ step, at: i + 1, when })));
    const wrong: unknown[] = [];
    const seen = { traded: 0, neverOpened: 0 };
    const one = async ({ step, at, when }: (typeof ends)[number]) => {
      const death = new Death(at, when);
      const end = await trade(death).catch((error: unknown) => ({ error: String(error) }));
      const isRight =
        !('error' in end) &&
        death.isDead &&
        end.entries.different <= 1 &&
        end.closes.different <= 1 &&
        end.state?.state === 'running' &&
        end.unsettled === 0 &&
        end.open === 0 &&
        (end.fills === 2 || end.fills === 0) &&
        end.cents;
      if (!isRight) wrong.push({ step, at, when, ...end });
      else if (end.fills === 2) seen.traded += 1;
      else seen.neverOpened += 1;
    };
    const waiting = [...ends];
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) await one(next);
      }),
    );
    expect(wrong).toEqual([]);
    expect(seen.traded).toBeGreaterThan(seen.neverOpened);
  }, 180_000);
});
