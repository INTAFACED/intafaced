/**
 * What a share of the venue's points is enough for, with every real wait. It takes long and only runs when asked:
 * SHARES="1100 400 200". One line for each share and each thing that has to work: how often it had to be tried, how long it took, and how many
 * points it cost. "never" is 12 minutes without success (SHARE_PATIENCE says otherwise), following every "try again in N seconds". The result is in README.md.
 */
import { expect, it } from 'vitest';
import { ApiError, call, type Person } from '../support/client.js';
import { World } from '../support/world.js';

const shares = (process.env.SHARES ?? '').split(' ').filter(Boolean).map(Number);
const MINUTE = 60_000;
const PATIENCE_MS = Number(process.env.SHARE_PATIENCE ?? 12) * MINUTE;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The points the service has used by now. */
const points = async (world: World): Promise<number> =>
  (await world.venueState()).requests.filter((r) => !r.fromTest).reduce((sum, r) => sum + r.points, 0);

/** Tries as a patient person would, and says what it took. */
async function patiently<T>(world: World, share: number, what: string, act: () => Promise<T>): Promise<T | null> {
  const began = Date.now();
  const before = await points(world);
  const said = new Set<string>();
  let done: T | null = null;
  let tries = 0;
  while (done === null && Date.now() - began < PATIENCE_MS) {
    tries += 1;
    done = await act().catch(async (error: unknown) => {
      const text = error instanceof ApiError ? error.message : String(error);
      said.add(
        text
          .replace(/^\d+ \S+: /, '')
          .replace(/\d+/g, 'N')
          .slice(0, 110),
      );
      await pause(Math.min(60, Number(/(\d+) seconds/.exec(text)?.[1] ?? 10)) * 1_000 + 200);
      return null;
    });
  }
  const seconds = Math.round((Date.now() - began) / 1_000);
  process.stdout.write(
    `SIZE ${JSON.stringify({ share, what, works: done !== null, tries, seconds, points: (await points(world)) - before, said: [...said] })}\n`,
  );
  return done;
}
/** Asks every five seconds, as a page does, until it is so. */
async function asked<T>(read: () => Promise<T>, good: (value: T) => boolean): Promise<T> {
  for (const end = Date.now() + PATIENCE_MS - 5_000; ; await pause(5_000)) {
    const value = await read().catch(() => null);
    if (value !== null && good(value)) return value;
    if (Date.now() > end) throw new Error('it never came');
  }
}
const ORDER = { side: 'buy', size: '0.02', limitPrice: '50000' } as const;
const quiet = async () => pause(MINUTE + 2_000);

it.skipIf(shares.length === 0).concurrent.each(shares)(
  '%i points: people who are new',
  async (share) => {
    const world = await World.open({ VENUE_WEIGHT_PER_MINUTE: String(share) }, true);
    try {
      const tried = <T>(what: string, act: () => Promise<T>) => patiently(world, share, what, act);
      const [poor, rich, friend, member] = [await world.person('0'), await world.person(), await world.person('0'), await world.person()];
      const opens = (leader: Person) => () =>
        leader.createDesk('First', [
          { address: leader.address, share: 30_000 },
          { address: friend.address, share: 20_000 },
        ]);
      const first = await tried('a new leader with an empty wallet opens a desk with two payout addresses', opens(poor));
      await quiet();
      const second = await tried('a new leader with money opens a desk with two payout addresses', opens(rich));
      const desk = second ?? first;
      if (desk === null) return;
      await quiet();
      await member.approveAgent(world.venueUrl);
      type Approval = Parameters<Person['approve']>[1];
      const me = () => member.get<{ memberOf: object | null; approvalStillToSign: Approval | null }>('/v1/me');
      const signed = async (approval: Approval | null) => {
        const result = approval && (await member.approve(desk.id, approval));
        if (result && result.state !== 'confirmed') throw new Error(`the approval is ${result.state}`);
        return true;
      };
      const joined = await tried('a new member joins and signs the fee', async () => {
        const now = await me();
        return signed(now.memberOf === null ? (await member.join(desk.id, desk.inviteCode)).approval : now.approvalStillToSign);
      });
      if (joined === null) return;
      await quiet();
      await tried('their first order, with a new trading key', () => member.trade(`first-${Date.now()}`, ORDER));
      await quiet();
      await tried('a member leaves and ends the fee', async () => {
        const now = await me();
        return signed(now.memberOf === null ? now.approvalStillToSign : (await member.leave(desk.id)).approval);
      });
    } finally {
      await world.close();
    }
  },
  1_500_000,
);

it.skipIf(shares.length === 0).concurrent.each(shares)(
  '%i points: members who trade',
  async (share) => {
    // Set up without a limit.
    const world = await World.open({ VENUE_WEIGHT_PER_MINUTE: '1000000' }, true);
    try {
      const { leader, desk, member } = await world.desk();
      const other = await world.member(desk);
      for (const m of [member, other]) {
        const o = await m.trade('before', ORDER);
        await asked(
          () => m.order(o.id),
          (x) => x.fills.length > 0,
        );
      }
      world.settings.VENUE_WEIGHT_PER_MINUTE = String(share);
      await world.restart();
      const tried = <T>(what: string, act: () => Promise<T>) => patiently(world, share, what, act);
      const order = await tried('an order goes out', () => member.trade(`order-${Date.now()}`, ORDER));
      if (order)
        await tried('its price and fee are shown', () =>
          asked(
            () => member.order(order.id),
            (o) => o.fills.length > 0,
          ),
        );
      await tried('the leader sees that it adds up', () =>
        asked(
          () => leader.statement(desk.id),
          (s) => s.result === 'adds_up' && s.totals.orders === 3,
        ),
      );
      await quiet();
      await tried('a position is closed', () => member.trade(`close-${Date.now()}`, { ...ORDER, side: 'sell', reduceOnly: true }));
      await quiet();
      await world.set({ answer: 'lost_before_handling', answerFor: 1_000_000 });
      const lost = await other.trade('lost', ORDER);
      await tried('it is certain that an order never arrived', () =>
        asked(
          () => other.order(lost.id),
          (o) => o.state === 'not_placed',
        ),
      );
    } finally {
      await world.close();
    }
  },
  1_800_000,
);

/**
 * The hard case. So many others place an order a minute meanwhile. Everybody has as many old orders as the venue lists, and each account in
 * doubt made as many trades elsewhere, just after the order, as one answer holds: 2,000 each. Both lists cost 120 points then instead of 20.
 * With SHARE_DOUBTED=0 nobody is in doubt, for SHARE_MINUTES: what the others are refused then does not come from a look.
 */
const OTHERS = Number(process.env.SHARE_OTHERS ?? 4);
const DOUBTED = Number(process.env.SHARE_DOUBTED ?? 1);
const OLD = Number(process.env.SHARE_OLD ?? 2_000);
const CALM_MINUTES = Number(process.env.SHARE_MINUTES ?? 12);
const HARD_PATIENCE_MS = Number(process.env.SHARE_PATIENCE ?? 15) * MINUTE;
it.skipIf(shares.length === 0).concurrent.each(shares)(
  '%i points: an order is in doubt while others trade',
  async (share) => {
    const world = await World.open({ VENUE_WEIGHT_PER_MINUTE: '1000000' }, true);
    try {
      const { leader, desk, member } = await world.desk();
      const doubted = DOUBTED === 0 ? [] : [member];
      while (doubted.length < DOUBTED) doubted.push(await world.member(desk));
      const others: Person[] = [];
      while (others.length < OTHERS) others.push(await world.member(desk));
      for (const m of [...doubted, ...others]) {
        const o = await m.trade('before', ORDER);
        await asked(
          () => m.order(o.id),
          (x) => x.fills.length > 0,
        );
      }
      await world.set({ oldRows: OLD });
      world.settings.VENUE_WEIGHT_PER_MINUTE = String(share);
      await world.restart();
      let over = false;
      let placed = 0;
      const slowMs: number[] = [];
      const refused: { at: number; said: string; waited: number }[] = [];
      const trading = others.map(async (m, n) => {
        await pause((n * MINUTE) / OTHERS);
        for (let i = 0; !over; i += 1) {
          const began = Date.now();
          await m.trade(`t${i}`, { size: '0.001' }).then(
            () => {
              placed += 1;
              if (Date.now() - began > 1_500) slowMs.push(Date.now() - began);
            },
            (e: unknown) => refused.push({ at: Date.now(), said: String(e).slice(0, 160), waited: Date.now() - began }),
          );
          await pause(MINUTE);
        }
      });
      const page = (async () => {
        for (; !over; await pause(30_000)) await leader.statement(desk.id).catch(() => null);
      })();
      // The others are in their stride before it happens.
      await quiet();
      const { time } = await call<{ time: number }>(world.venueUrl, 'POST', '/info', { type: 'exchangeStatus' });
      await world.set({ busyElsewhere: { users: doubted.map((m) => m.address), trades: OLD, from: time } });
      const from = Date.now();
      const after = (at: number): number => Math.round((at - from) / 1_000);
      const lost: { m: Person; id: string }[] = [];
      const never: string[] = [];
      for (const m of doubted) {
        const sent = await patiently(world, share, 'an order that gets lost goes out', async () => {
          const p = await m.prepare(`lost-${Date.now()}`, ORDER);
          never.push((JSON.parse(p.actionJson) as { orders: { c: string }[] }).orders[0]!.c);
          await world.set({ loseOrders: never });
          return m.submit(p.order.id, await m.sign(p));
        });
        lost.push({ m, id: sent!.id });
      }
      const certainAfter = await Promise.all(
        lost.map(async ({ m, id }) => {
          for (; Date.now() - from < HARD_PATIENCE_MS; await pause(5_000))
            if ((await m.order(id).catch(() => null))?.state === 'not_placed') return after(Date.now());
          return null;
        }),
      );
      if (DOUBTED === 0) await pause(CALM_MINUTES * MINUTE);
      // With SHARE_CLOSE the others go on until the statement counts the order no longer, and nothing of it keeps its day open.
      let couldCloseAfter: number | null = null;
      let saidMeanwhile: string[] = [];
      for (
        const end = Date.now() + 25 * MINUTE;
        process.env.SHARE_CLOSE && !certainAfter.includes(null) && Date.now() < end;
        await pause(5_000)
      ) {
        const s = await leader.statement(desk.id).catch(() => null);
        if (s?.ordersNeverShown) saidMeanwhile = [...new Set([...saidMeanwhile, ...s.warnings])];
        const [open] = await world.sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM partner_desk.order_intents
          WHERE signed_body IS NOT NULL AND (state IN ('sent', 'unconfirmed') OR (state = 'not_placed' AND absent_ms < expires_after + 600000))`;
        if (s?.ordersNeverShown === 0 && open!.n === 0) {
          couldCloseAfter = after(Date.now());
          break;
        }
      }
      const until = Date.now();
      over = true;
      await Promise.all([...trading, page]);
      const all = (await world.venueState()).requests.filter((r) => !r.fromTest && r.at >= from && r.at <= until);
      const own = all.filter((r) => doubted.some((m) => m.address === r.user));
      /** Points for each kind of question: on average in a minute, and the most in one. */
      const kinds: Record<string, string> = {};
      for (const type of new Set(all.map((r) => r.type))) {
        const minutes = new Map<number, number>();
        for (const r of all)
          if (r.type === type)
            minutes.set(Math.floor((r.at - from) / MINUTE), (minutes.get(Math.floor((r.at - from) / MINUTE)) ?? 0) + r.points);
        const sum = [...minutes.values()].reduce((a, b) => a + b, 0);
        kinds[type] = `${Math.round((sum * MINUTE) / (until - from))}, most ${Math.max(...minutes.values())}`;
      }
      // Only a look asks these, and the long list of trades only costs so much for an account in doubt. What it did cost counts for a minute.
      const looking = own.filter((r) => ['webData2', 'historicalOrders', 'frontendOpenOrders'].includes(r.type) || r.points >= 100);
      const inTime = refused.filter((r) => r.at >= from && r.at <= until);
      process.stdout.write(
        `DOUBT ${JSON.stringify({
          share,
          others: OTHERS,
          doubted: DOUBTED,
          oldOrders: OLD,
          certainAfter,
          couldCloseAfter,
          saidMeanwhile,
          placed,
          slowMs,
          refused: inTime.length,
          refusedBefore: refused.length - inTime.length,
          refusedWithinAMinuteOfALook: inTime.filter((r) => looking.some((l) => r.at >= l.at - 2_000 && r.at <= l.at + MINUTE)).length,
          refusedAfter: inTime.map((r) => `${after(r.at)} s, waited ${r.waited} ms: ${/again in [^.]*/.exec(r.said)?.[0]}`),
          said: [...new Set(refused.map((r) => r.said.replace(/\d+ seconds/, 'N seconds')))],
          looks: looking.map((r) => `${r.type} ${r.points} at ${after(r.at)}`),
          pointsAMinute: kinds,
          pointsForTheAccountsInDoubt: own.reduce((sum, r) => sum + r.points, 0),
          mostPointsInAMinute: (await world.pointsInAMinute()).find((x) => x.share === share)?.most,
        })}\n`,
      );
    } finally {
      await world.close();
    }
  },
  7_200_000,
);

it.skipIf(shares.length > 0)('only runs when asked', () => expect(shares).toEqual([]));
