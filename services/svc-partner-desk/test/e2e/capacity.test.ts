/**
 * How many busy desks one server can keep checked, with the real waits and Hyperliquid's real request limit. It takes about
 * 20 minutes and only runs when asked: CAPACITY="1x8 5x4 1x16q" (payout addresses x desks). On every desk an order waits in
 * the book, and the members place orders as fast as they may; with an m one a minute each, with a q no others. Two leaders have their
 * page open. CAPACITY_SHARE is the share of the venue's points, 1,100 if it is not said. The result is in README.md.
 */
import { expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { type ApiError, type Person, addressOf, newWallet } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

const asked = (process.env.CAPACITY ?? '').split(' ').filter(Boolean);
/** How long each size runs. */
const MINUTES = Number(process.env.CAPACITY_MINUTES ?? 12);
const SHARE = process.env.CAPACITY_SHARE ?? '1100';
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

it.skipIf(asked.length === 0).concurrent.each(asked)(
  'payout addresses x desks: %s',
  async (size) => {
    const [addresses, desks] = size.replace(/[mq]$/, '').split('x').map(Number) as [number, number];
    const traffic = !size.endsWith('q');
    const aMinute = size.endsWith('m');
    // Set up without a limit. From the restart on everything is as on a real server.
    const settings: Record<string, string> = { VENUE_WEIGHT_PER_MINUTE: '1000000', STATEMENT_READ_GAP_MS: '0', ORDER_READ_GAP_MS: '0' };
    const world = await World.open(settings, true);
    try {
      const all: { leader: Person; member: Person; id: string; resting: string; oid: string | null }[] = [];
      for (let n = 0; n < desks; n += 1) {
        const leader = await world.person('0');
        const others = Array.from({ length: addresses - 1 }, () => addressOf(newWallet()));
        for (const other of others) await world.give(other, '0');
        const desk = await leader.createDesk(
          `Desk ${n}`,
          [leader.address, ...others].map((address) => ({ address, share: 50_000 / addresses })),
        );
        const member = await world.member(desk, '1000000');
        // An order that waits in the book all the time: its trades and its total are looked at again and again.
        const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
        all.push({ leader, member, id: desk.id, resting: resting.id, oid: resting.venueOrderId });
      }
      for (const name of Object.keys(settings)) delete settings[name];
      settings.VENUE_WEIGHT_PER_MINUTE = SHARE;
      await world.restart();
      const from = Date.now();
      let [placed, refused, over] = [0, 0, false];
      // How far `venue_read_at` lies back, and how far it jumps, for a leader who looks again every half minute.
      const seen = all.slice(0, 2).map(async ({ leader, id }) => {
        const [steps, ages]: [number[], number[]] = [[], []];
        for (let last: number | null = null; !over; await pause(30_000)) {
          const s = await leader.statement(id).catch(() => null);
          if (s === null || s.venue_read_at === null) continue;
          const to = Date.parse(s.venue_read_at);
          if (last !== null) steps.push(to - last);
          ages.push(Date.now() - to);
          last = to;
        }
        return { step: Math.max(...steps), age: Math.max(...ages), back: Math.min(...steps) };
      });
      // The same for every desk, also those whose page nobody opens. Read from the tables, so it costs no question.
      const quiet = (async () => {
        const last = new Map<string, number>();
        const most = { step: 0, age: 0 };
        for (; !over; await pause(5_000)) {
          const now = Date.now();
          const rows = await world.sql<{ desk_id: string; at: string | null }[]>`
            SELECT d.id AS desk_id, (SELECT min(x.at) FROM (
              SELECT greatest(a.agreed_to_ms, min(o.prepared_ms) - 1) AS at FROM partner_desk.order_intents o JOIN partner_desk.accounts a USING (account)
              WHERE o.desk_id = d.id AND NOT o.settled AND NOT o.size_unsure GROUP BY a.account) x) AS at FROM partner_desk.desks d`;
          for (const row of rows) {
            const to = Math.min(now - 360_000, row.at === null ? Number.POSITIVE_INFINITY : Number(row.at));
            most.step = Math.max(most.step, to - (last.get(row.desk_id) ?? to));
            most.age = Math.max(most.age, now - to);
            last.set(row.desk_id, to);
          }
        }
        return most;
      })();
      const busy = all.map(async ({ member }, n) => {
        if (aMinute) await pause((n * 60_000) / desks);
        for (let i = 0; traffic && !over; i += 1) {
          const went = await member.trade(`t${n}-${i}`, { size: '0.001' }).then(
            () => true,
            (e: ApiError) => e.status === undefined,
          );
          if (went) placed += 1;
          else refused += 1;
          await pause(aMinute ? 60_000 : went ? 1_000 : 5_000);
        }
      });
      await pause(MINUTES * 30_000);
      for (const { oid } of all) await world.fill(oid, '0.02');
      await pause(MINUTES * 30_000);
      over = true;
      await Promise.all(busy);
      const readAt = await Promise.all(seen);
      const everywhere = await quiet;
      const requests: Record<string, number> = {};
      for (const r of (await world.venueState()).requests) if (r.at >= from) requests[r.type] = (requests[r.type] ?? 0) + 1;
      const gaps = await world.sql<{ gap: string | null; n: number }[]>`
        SELECT max(gap) AS gap, count(*)::int AS n FROM (
          SELECT recipient, read_at - lag(read_at) OVER (PARTITION BY recipient ORDER BY read_at) AS gap FROM partner_desk.accrual_readings
          WHERE read_at >= ${from}) g GROUP BY recipient ORDER BY 1`;
      // How long it took until a trade was here.
      const [late] = await world.sql<{ longest: string | null; missing: number }[]>`
        SELECT max(seen_ms - filled_ms) AS longest, (SELECT count(*)::int FROM partner_desk.order_intents WHERE NOT settled AND state <> 'prepared') AS missing
        FROM partner_desk.fills WHERE filled_ms >= ${from}`;
      // Without the limit again, only to ask for the answers.
      settings.VENUE_WEIGHT_PER_MINUTE = '1000000';
      settings.STATEMENT_READ_GAP_MS = '0';
      await world.restart();
      // An order that was cut off by the restart is searched for up to ten minutes. That is "not certain yet", and counted as that.
      const answers: FullStatement[] = [];
      const answerBy = Date.now() + 90_000;
      for (const { leader, member, id, resting } of all) {
        await until(
          'the resting order',
          () => member.order(resting),
          (o) => o.state === 'filled',
        );
        answers.push(
          await until(
            'an answer',
            () => leader.statement(id),
            (s) => s.result !== 'pending' || Date.now() > answerBy,
          ),
        );
      }
      const reasons = answers.flatMap((s) =>
        s.recipients.filter((r) => r.check.result !== 'adds_up').map((r) => r.check.reason.slice(0, 60)),
      );
      process.stdout.write(
        `CAPACITY ${JSON.stringify({
          share: Number(SHARE),
          minutes: MINUTES,
          mostPointsInAMinute: (await world.pointsInAMinute()).find((x) => x.share === Number(SHARE))?.most,
          addresses,
          desks,
          traffic,
          desksThatAddUp: answers.filter((s) => s.result === 'adds_up').length,
          otherReasons: [...new Set(reasons)].map((x) => [x, reasons.filter((y) => y === x).length]),
          longestGapsSeconds: gaps.map((g) => Math.round(Number(g.gap ?? 0) / 1000)).slice(-5),
          longestUntilATradeWasHereSeconds: Math.round(Number(late!.longest ?? 0) / 1000),
          ordersStillOpenAtTheEnd: late!.missing,
          readingsPerAddress: gaps.map((g) => g.n).slice(0, 5),
          venueReadAtSeconds: readAt.map((x) => ({
            largestStep: Math.round(x.step / 1000),
            smallestStep: Math.round(x.back / 1000),
            furthestBack: Math.round(x.age / 1000),
          })),
          onAnyDeskSeconds: { largestStep: Math.round(everywhere.step / 1000), furthestBack: Math.round(everywhere.age / 1000) },
          ordersPlaced: placed,
          ordersRefused: refused,
          requests,
          said: answers.filter((s) => s.result !== 'adds_up').map((s) => [s.result, ...s.warnings, s.ordersWithFillsToCome]),
        })}\n`,
      );
      expect(answers.filter((s) => s.result === 'mismatch' || s.result === 'not_checkable')).toEqual([]);
    } finally {
      await world.close();
    }
  },
  1_500_000,
);
