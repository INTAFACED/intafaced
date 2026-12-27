import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { expect, it, vi } from 'vitest';
import { createDb } from './drizzle.js';
import { postgresAvailable } from './testing.js';

const REAL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const LONGEST_PAUSE_MS = 750; // of databaseRetrySeconds
const live = await postgresAvailable(REAL);

it.skipIf(!live)(
  'a pool is back soon after its database is, however many of its connections failed meanwhile',
  async () => {
    const real = new URL(REAL);
    const open = new Set<Socket>();
    const cut = () => open.forEach((socket) => socket.destroy());
    const door = createServer((from) => {
      const to = connect(Number(real.port || 5432), real.hostname);
      for (const [one, other] of [
        [from, to],
        [to, from],
      ] as const) {
        open.add(one);
        one.on('error', () => other.destroy()).on('close', () => (open.delete(one), other.destroy()));
        one.pipe(other);
      }
    });
    await once(door.listen(0, '127.0.0.1'), 'listening');
    const { port } = door.address() as AddressInfo;
    const url = new URL(REAL);
    url.host = `127.0.0.1:${port}`;
    const db = createDb({ url: url.href, schema: 'public', max: 10 }, {});
    // The pool's clock runs with the real one, and jumps over the pause before a new try, once a round. A longer pause than
    // the pool's own is waited out in full, and counts in `back` like the jump does.
    const realTimeout = setTimeout;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
    let seen = process.hrtime.bigint();
    const clock = setInterval(() => {
      const passed = Number((process.hrtime.bigint() - seen) / 1_000_000n);
      seen += BigInt(passed) * 1_000_000n;
      vi.advanceTimersByTime(passed);
    }, 2);
    const everybody = async () => {
      const asked = Promise.allSettled(Array.from({ length: 10 }, () => db.sql`SELECT pg_sleep(0.01)`));
      await new Promise((resolve) => realTimeout(resolve, 10)); // the last round's sockets have closed, and the pause runs
      vi.advanceTimersByTime(LONGEST_PAUSE_MS);
      const all = await asked;
      return new Set(all.map((one) => one.status));
    };
    try {
      expect(await everybody()).toEqual(new Set(['fulfilled']));

      door.close();
      cut();
      for (let round = 0; round < 3; round += 1) expect(await everybody()).toEqual(new Set(['rejected']));

      await once(door.listen(port, '127.0.0.1'), 'listening');
      const back = Date.now();
      expect(await everybody()).toEqual(new Set(['fulfilled']));
      expect(Date.now() - back).toBeLessThan(5000);
    } finally {
      await db.sql.end({ timeout: 1 });
      clearInterval(clock);
      vi.useRealTimers();
      door.close();
      cut();
    }
  },
  20_000,
);
