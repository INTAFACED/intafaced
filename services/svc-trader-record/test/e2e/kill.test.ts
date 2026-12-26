import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { StopPoint } from '../../src/stop-point.js';
import { CLOSES } from '../support/answers.js';
import { DAY, HOUR, Trader } from '../support/trader.js';
import { compare } from '../support/truth.js';
import { World } from '../support/world.js';

/**
 * The real server process is killed at a named point, a new one takes over on the same database, and what it has is held against what
 * the venue has: no row missing, none twice, one record.
 */
let w: World;
const today = Math.floor(Date.now() / DAY) * DAY;
let n = 0;

function trader(): Trader {
  const t = new Trader(`6b${(++n).toString(16).padStart(4, '0')}`);
  for (let i = 0; i < 25; i++) t.deposit(today - 6 * DAY + i * 1_000, '100');
  // Several of the same millisecond, all along.
  for (let i = 0; i < 100; i++)
    t.trade(
      today - 5 * DAY + 60_000 + Math.floor(i / 3) * 1_000,
      'BTC',
      i % 2 === 0 ? 'B' : 'A',
      `${60_000 + i}`,
      '0.01',
      i < 70 ? {} : { twap: 1 + (i % 2) },
    );
  // Held for 25 hours, with funding for each.
  return t.trade(today - 4 * DAY + 60_000, 'BTC', 'B', '60000', '0.01').trade(today - 4 * DAY + 25.5 * HOUR, 'BTC', 'A', '60100', '0.01');
}

beforeAll(async () => {
  w = await World.create(inject('postgres'));
});
afterAll(() => w?.stop());

describe('the server is killed while it builds a record', () => {
  const points: [StopPoint, number][] = [
    ...(['ledger', 'funding', 'fills', 'twaps'] as const).flatMap((source) =>
      [1, 2, 3].flatMap(
        (time) =>
          [
            [`${source}.read`, time],
            [`${source}.written`, time],
          ] as [StopPoint, number][],
      ),
    ),
    ...[1, 2, 3, 4].map((time) => ['reading.saved', time] as [StopPoint, number]),
    ['record.built', 1],
    ['record.stored', 1],
  ];
  it.each(points)('%s, time %i', async (point, time) => {
    const t = trader();
    await w.put(t.account(), { page: 10 });
    const doomed = await w.start({ TRADER_RECORD_STOP_AT: `${point}:${time}` });
    const id = await w.ask(t.address);
    await doomed.stoppedAt(point);
    await doomed.kill();

    await w.start();
    const record = await w.finished(id);
    expect(record.result?.completeness, record.result?.says).toBe('complete');
    expect(compare({ result: record.result!, rows: await w.events(id) }, t, CLOSES)).toEqual({ wrong: [], stated: [] });

    const stored = await w.sql`SELECT tid::text, time_ms::text FROM fills WHERE address = ${t.address} ORDER BY tid`;
    const real = [...t.fills, ...t.twaps.map((x) => x.fill)]
      .map((f) => ({ tid: String(f.tid), time_ms: String(f.time) }))
      .sort((a, b) => Number(a.tid) - Number(b.tid));
    expect(stored.map((r) => ({ ...r }))).toEqual(real);
    const [count] = await w.sql`SELECT (SELECT count(*)::int FROM funding WHERE address = ${t.address}) AS funding,
      (SELECT count(*)::int FROM ledger_updates WHERE address = ${t.address}) AS ledger,
      (SELECT count(*)::int FROM records WHERE address = ${t.address}) AS records,
      (SELECT count(*)::int FROM record_files JOIN records USING (content_id) WHERE id = ${id}) AS files,
      (SELECT count(*)::int FROM record_events JOIN records USING (content_id) WHERE id = ${id}) AS events`;
    expect({ ...count }).toEqual({ funding: 25, ledger: 25, records: 1, files: 2, events: record.result!.events });
    expect((await w.verify(await w.file(id, 'csv'))).genuine).toBe(true);
    await w.service.kill();
  });

  it('killed after five of ten pages, it goes on from there and does not start over', async () => {
    const pages = async (): Promise<number> => (await w.reads()).filter((type) => type === 'userFillsByTime').length;
    const read = async (seed: string, stopAt: string | null): Promise<number> => {
      const t = new Trader(seed).deposit(today - 6 * DAY, '1000');
      // An hour apart, because the last minute before a stop is read again on purpose.
      for (let i = 0; i < 100; i++) t.trade(today - 5 * DAY + 60_000 + i * HOUR, 'BTC', i % 2 === 0 ? 'B' : 'A', `${60_000 + i}`, '0.01');
      await w.put(t.account(), { page: 11 });
      await w.reads();
      const service = await w.start({ TRADER_RECORD_STOP_AT: stopAt });
      const id = await w.ask(t.address);
      if (stopAt !== null) {
        await service.stoppedAt('fills.written');
        await service.kill();
        await w.start();
      }
      const { result } = await w.finished(id);
      expect(result?.completeness, result?.says).toBe('complete');
      await w.service.kill();
      return pages();
    };
    const undisturbed = await read('6bfffe', null);
    expect(undisturbed).toBeGreaterThan(10);
    expect(await read('6bffff', 'fills.written:5')).toBeLessThanOrEqual(undisturbed + 1);
  });
});
