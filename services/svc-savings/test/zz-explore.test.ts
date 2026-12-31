import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, it } from 'vitest';
import { until, units, usd, World, type Human } from './support/world.js';
const OUT = process.env.OUT ?? '/tmp/money-os/runs/explore.txt';
let w: World;
beforeAll(async () => {
  w = await World.create({ SAVINGS_MOVE_SECONDS: '20', SAVINGS_PAYING_SECONDS: '20', SAVINGS_SETTLE_SECONDS: '3' }, 2);
  await w.start();
});
afterAll(() => w?.stop());
const ask = async (who: Human, need: string) => {
  const id = randomUUID();
  for (let i = 0; i < 200; i++) {
    const one = await w.ok(who, call.SAVINGS_FILL, { body: { id, need } }).catch((e: unknown) => String(e));
    if (typeof one === 'string') {
      if (one.includes('unseen')) continue;
      return one.slice(0, 120);
    }
    if (one.state !== 'coming') return one.state;
    await aWhile(40);
  }
  return 'never';
};
/** Real time between the presses of two windows is what this search varies. */
// oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- the search is about what the service does in these very milliseconds
const aWhile = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const str = (n: bigint) => `${n / 1000000n}.${(n % 1000000n).toString().padStart(6, '0')}`;
it('explores', async () => {
  const end = Date.now() + Number(process.env.MS ?? 55000);
  let n = 0,
    bad = 0;
  while (Date.now() < end) {
    n++;
    try {
      const log: string[] = [];
      const who = await w.saver(1038.96, '93.5').catch(() => w.saver(1038.96, '93.5'));
      const a = await Promise.all([ask(who, '179.794078'), ask(who, '219.748319')]);
      const depth = Math.random() < 0.7 ? 1 : 2;
      const pay = async (amount: string, wait = 0) => {
        const terms = await w.order();
        const no = await w.takes(who, amount, terms).catch(String);
        if (no === null)
          void aWhile(wait)
            .then(() => w.collect(who, amount, terms))
            .catch(() => 0);
        return no ?? 'promised';
      };
      const R = Math.random;
      const late = R() < 0.3 ? 400 : 0;
      const before = R() < 0.5 ? pay('179.794078', late) : null;
      if (before && R() < 0.5) await before;
      const p2a = R() < 0.3 ? pay('219.748319') : null;
      await w.chain.replace(depth);
      const cut = Date.now();
      await w.chain.mine(1);
      await w.chain.again().catch(() => 0);
      const p1 = await (before ?? pay('179.794078', late));
      const p2 = p2a ? await p2a : R() < 0.5 ? await pay('219.748319') : null;
      if (R() < 0.3) {
        w.identity.frozen.add(who.id);
        await aWhile(R() * 200);
        w.identity.frozen.delete(who.id);
      }
      const again = R() < 0.4;
      if (again) {
        await w.pause();
        await w.start();
      }
      if (R() < 0.4) await aWhile(R() * 700);
      const seen = await until('to be seen', () => w.see(who), { good: (s) => s.free !== null && s.savings !== null });
      const all = units(seen.free ?? '0') + units(seen.savings?.canLeaveNow ?? '0') - 10000n;
      const one = (all * BigInt(n % 3 ? 57 : 20 + Math.floor(Math.random() * 61))) / 100n;
      const needs = [str(one), str(all - one)];
      const t0 = Date.now();
      const said = await Promise.all(needs.map((x) => ask(who, x)));
      const paid = [];
      for (const [i, x] of needs.entries()) paid.push(said[i] === 'there' || said[i] === 'enough' ? await pay(x) : '-');
      log.push(
        JSON.stringify({
          n,
          depth,
          late,
          again,
          p2,
          since: t0 - cut,
          took: Date.now() - t0,
          a,
          p1,
          free: seen.free,
          can: seen.savings?.canLeaveNow,
          moves: seen.moves.map((m) => [m.way, m.amount, m.state]),
          needs,
          said,
          paid,
        }),
      );
      if (paid.some((x) => x !== 'promised' && x !== '-')) {
        bad++;
        const sql = w.running?.app.sql;
        if (sql === undefined) throw new Error('nothing runs');
        log.push(
          'fills ' +
            JSON.stringify(
              await sql`SELECT need, share, least, block::text, laid, move_id, created_at FROM fills WHERE user_id = ${who.id} ORDER BY created_at`,
            ),
        );
        log.push(
          'moves ' +
            JSON.stringify(
              await sql`SELECT m.id, m.way, m.because, m.units, m.over, m.gave_up, m.promised_at, m.created_at, r.units AS got, r.block::text FROM moves m LEFT JOIN runs r ON r.run=m.run AND r.wallet=m.wallet AND r.way=m.way WHERE m.user_id = ${who.id} ORDER BY m.created_at`,
            ),
        );
        log.push('free ' + String(await w.free(who)) + ' has ' + String(await w.has(who)));
      }
      appendFileSync(OUT, log.join('\n') + '\n');
    } catch (err) {
      appendFileSync(OUT, `ERR ${String(err).slice(0, 200)}\n`);
      await w.chain.mine(1).catch(() => 0);
    }
  }
  appendFileSync(OUT, `tries ${n}, bad ${bad}\n`);
}, 1500000);
void usd;
