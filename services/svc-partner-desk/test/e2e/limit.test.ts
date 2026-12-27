/**
 * Callers without money who only cause refusals, at random, against the real request limit. An honest member trades every few
 * seconds all the while. Counted is how often that member is turned away.
 *
 *   LIMIT_RUNS=6 LIMIT_SEED=1 npx vitest run test/e2e/limit.test.ts
 */
import { expect, it } from 'vitest';
import { ApiError, type Person, addressOf, newWallet } from '../support/client.js';
import { World } from '../support/world.js';

const RUNS = Number(process.env.LIMIT_RUNS ?? 2);
const FIRST = Number(process.env.LIMIT_SEED ?? 1);
const LASTS_MS = 65_000;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const codeOf = (act: Promise<unknown>): Promise<string> =>
  act.then(
    () => 'ok',
    (e: unknown) => (e instanceof ApiError ? e.code : 'connection'),
  );

it.each(Array.from({ length: RUNS }, (_, i) => FIRST + i))(
  'seed %i: the honest member trades, and leaves in the end',
  async (seed) => {
    let a = seed;
    const random = (n: number) => (a = (a * 48_271 + 11) % 2_147_483_647) % n;
    const world = await World.open({}, true);
    try {
      const { desk, member } = await world.desk();
      const poor: Person[] = [];
      const attackers = 2 + random(2);
      for (let i = 0; i < attackers; i += 1) poor.push(await world.member(desk, '1'));
      for (const p of poor) await world.give(p.address, '0');
      await world.restart();
      const until = Date.now() + LASTS_MS;
      const refused = new Map<string, number>();
      const note = (what: string) => refused.set(what, (refused.get(what) ?? 0) + 1);
      let sent = 0;

      const attacker = async (who: Person, n: number) => {
        for (let i = 0; Date.now() < until; i += 1) {
          const what = random(6);
          const key = `${n}-${i}`;
          let code: string;
          if (what === 0) code = await codeOf(who.trade(key, { size: '1' }));
          else if (what === 1) code = await codeOf(who.trade(key, { side: 'sell', reduceOnly: true }));
          else if (what === 2) code = await codeOf(who.createDesk(key, [{ address: addressOf(newWallet()), share: 1000 }]));
          else if (what === 3) code = await codeOf(who.acceptSplit(desk.id, 1));
          else if (what === 4) {
            const p = await who.prepare(key).catch(() => null);
            code = p ? await codeOf(who.submit(p.order.id, await who.sign(p, newWallet()))) : 'not prepared';
          } else
            code = await codeOf(
              who
                .with(newWallet())
                .signIn()
                .then((s) => s.createDesk(key, [{ address: addressOf(newWallet()), share: 1000 }])),
            );
          note(code);
          sent += 1;
          await pause(random(60));
        }
      };
      let traded = 0;
      const turnedAway: string[] = [];
      const honest = async () => {
        for (let i = 0; Date.now() < until; i += 1) {
          const code = await codeOf(
            member.trade(`h${i}`).then((o) => {
              if (o.state !== 'filled') throw new Error(o.state);
            }),
          );
          if (code === 'ok') traded += 1;
          else turnedAway.push(code);
          // Four a minute: inside what one member gets, with or without attackers.
          await pause(15_500);
        }
      };
      await Promise.all([honest(), ...poor.map(attacker)]);
      const { approval } = await member.leave(desk.id);
      const left = await member.approve(desk.id, approval!);
      const { requests } = await world.venueState();
      const busiest = busiestMinute(requests);
      const byType = new Map<string, number>();
      for (const r of requests) byType.set(r.type, (byType.get(r.type) ?? 0) + 1);
      process.stdout.write(
        `LIMIT seed ${seed}: ${poor.length} attackers, ${sent} calls ${JSON.stringify([...refused])}; honest member traded ${traded}, turned away ${JSON.stringify(turnedAway)}; most weight in a minute ${busiest}; asked ${JSON.stringify([...byType])}\n`,
      );
      expect(turnedAway).toEqual([]);
      expect(traded).toBeGreaterThanOrEqual(4);
      expect(left.state).toBe('confirmed');
      // External: Hyperliquid's own limit, counted here from what really arrived there.
      expect(busiest).toBeLessThanOrEqual(1_200);
    } finally {
      await world.close();
    }
  },
  300_000,
);

/** By the venue's published weights, without the part that depends on how much it answers. */
function busiestMinute(requests: readonly { type: string; at: number }[]): number {
  const light = ['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus'];
  const weight = (type: string) => (type.startsWith('exchange ') ? 1 : type === 'userRole' ? 60 : light.includes(type) ? 2 : 20);
  let most = 0;
  let sum = 0;
  let from = 0;
  requests.forEach((r) => {
    sum += weight(r.type);
    while (requests[from]!.at <= r.at - 60_000) sum -= weight(requests[from++]!.type);
    most = Math.max(most, sum);
  });
  return most;
}
