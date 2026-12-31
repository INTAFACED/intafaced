import { until } from '@intafaced/feature-test-kit';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import { PARTNER_DESK_PROCEDURES, type DeskView, type OrderView } from '@intafaced/partner-desk-contract';
import { describe, expect, it } from 'vitest';
import { sure } from '@intafaced/feature-kit';
import type { ApiError } from '../support/api-error.js';
import { Person, newWallet } from '../support/client.js';
import { SECRET, sendElsewhere, tell } from '../support/elsewhere.js';
import { forward, inAWorld, moveClock } from '../support/side-by-side.js';
import type { World } from '../support/world.js';

/**
 * Nobody sees another person's data: what a leader is told about members, what a member is told about the others, and when. Each test has an
 * exchange, a database and a service of its own, and they run side by side. The two longest come first.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** Tomorrow on the venue's clock, so that every hour of it is still to come. */
const tomorrow = Date.parse(`${dayOf(Date.now() + DAY)}T00:00:00Z`);
const monthOf = (ms: number): string => {
  const d = new Date(ms);
  return `?from=${dayOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))}&to=${dayOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))}`;
};
const day = (ms: number): string => `?from=${dayOf(ms)}&to=${dayOf(ms + DAY)}`;

/** The answers to every call that the desk's contract names, as `person` gets them, word for word: also each "no". */
async function everyAnswer(world: World, person: Person, { deskId, code, orderIds }: { deskId: string; code: string; orderIds: string[] }) {
  const headers = person.signedIn;
  const answers: { call: string; status: number; text: string }[] = [];
  const ask = async (method: string, path: string, body?: unknown): Promise<void> => {
    const res = await fetch(world.serviceUrl + path, {
      method,
      headers: { ...headers, 'idempotency-key': `probe-${answers.length}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    answers.push({ call: `${method} ${path}`, status: res.status, text: [...res.headers].flat().join('\n') + (await res.text()) });
  };
  const now = await world.venueTime();
  // Signing out comes last: whoever is signed out is told nothing.
  const calls = [...PARTNER_DESK_PROCEDURES].sort((a, b) => Number(a.path.endsWith('/end')) - Number(b.path.endsWith('/end')));
  for (const record of calls) {
    if (record.transport !== 'http') throw new Error('this test knows only calls over HTTP');
    const { method, path, samples } = record;
    const body = method === 'GET' ? undefined : (samples?.find((s) => s.verdict === 'accept')?.input ?? {});
    const ids = path.includes('/orders/:id') ? orderIds : [deskId];
    for (const id of ids) await ask(method, path.replace(':id', id).replace(':code', code), body);
    if (!path.endsWith('/statement')) continue;
    const periods = [day(tomorrow), day(now), day(now - DAY), monthOf(now), monthOf(tomorrow), '?from=2020-01-01&to=2020-01-02', '?from=x'];
    for (const period of periods)
      for (const more of ['', '&format=csv', '&version=1', '&version=2', '&version=1&format=csv'])
        await ask(method, path.replace(':id', deskId) + period + more);
  }
  return answers;
}
/** What names a person or one of their orders: the wallet, any piece of it, our ids and the venue's. */
async function namesOf(world: World, people: Person[], orders: OrderView[]): Promise<string[]> {
  const accounts = people.flatMap((p) => [p.address, p.agent.address.toLowerCase()]).flatMap((a) => [a.slice(2, 12), a.slice(-10)]);
  const { fills } = await world.venueState();
  const theirs = fills.filter((f) => people.some((p) => p.address === f.user.toLowerCase()));
  return [...accounts, ...orders.flatMap((o) => [o.id, o.cloid.slice(2), `"${o.venueOrderId}"`]), ...theirs.map((f) => String(f.tid))];
}
const found = (text: string, names: string[]): string[] => names.filter((name) => text.toLowerCase().includes(name.toLowerCase()));

describe.concurrent("the leader's list shows what the pay needs", () => {
  // Catches: five wallets of the leader's own that switch a number for today on, and with it what the one real member just did.
  it.each([
    ['today has no number, however many traded', false],
    ['in practice today is rounded, hourly and only with five who traded', true],
  ])('%s; the pay is exact for closed days alone; no answer names a member', (_what, practice) =>
    inAWorld(practice ? { PARTNER_DESK_PRACTICE: 'on' } : {}, async (world) => {
      const { leader, desk, member: first } = await world.desk();
      const members = [first];
      while (members.length < 5) members.push(await world.member(desk));
      const orders: OrderView[] = [];
      const trade = async (n: number, size: string) => {
        const member = members[n]!;
        const prepared = await member.prepare(`t${orders.length}`, { size });
        const signature = await member.sign(prepared);
        // After a jump of the clock everything is read again at once, and a slow computer says "Nothing was sent. Try again".
        const send = () =>
          member.submit(prepared.order.id, signature).catch((e: ApiError) => (e.code === 'venue.unavailable' ? null : Promise.reject(e)));
        orders.push(sure(await until('the order to go out', send, (o) => o !== null)));
      };
      const told = async (): Promise<DeskView['earned']> => (await leader.desk(desk.id)).earned;
      /** Moves to the start of an hour of that day, and says what the leader reads then. */
      const hour = async (n: number) => {
        await moveClock(world, tomorrow + n * HOUR + 60_000);
        return (await told()).today;
      };
      const nothingYet = { about: null, until: null, words: expect.stringContaining('Counted when the day closes') };

      await hour(9);
      await trade(0, '0.0211');
      expect((await told()).today, 'the hour is not over').toEqual(nothingYet);
      expect(await hour(10), 'one').toEqual(nothingYet);
      await trade(1, '0.02');
      expect(await hour(11), 'two').toEqual(nothingYet);
      await trade(2, '0.02');
      await trade(3, '0.02');
      await trade(0, '0.02');
      expect(await hour(12), 'four, one of them twice').toEqual(nothingYet);
      await trade(4, '0.02');
      expect((await told()).today, 'five, and the fifth in this very hour').toEqual(nothingYet);
      const five = await hour(13);
      // Exactly 1.51375: five times 0.25, and 0.26375.
      if (practice) expect(five).toMatchObject({ about: '1.5', until: `${dayOf(tomorrow)}T13:00:00.000Z` });
      else expect(five, 'five have traded').toEqual(nothingYet);
      await trade(1, '0.2');
      expect((await told()).today, 'it moves with the hour and not with a trade').toEqual(five);
      expect((await hour(14)).about).toBe(practice ? '4' : null);
      const open = { month: '0', total: '0', closedDays: 0, lastClosedDay: null };
      expect(await told()).toMatchObject(open);
      expect((await leader.desk(desk.id)).members).toEqual(
        [1, 2, 3, 4, 5].map((member) => ({ member, here: true, feeSigned: true, trades: false, broughtAbout: '0', madeUp: false })),
      );
      expect(await leader.statementAsLeader(desk.id, day(tomorrow))).toMatchObject({
        state: 'open',
        result: null,
        earned: null,
        recipients: [],
      });

      // Nobody asks for the statement: the day closes by itself.
      await moveClock(world, tomorrow + DAY + 65_000);
      const exact = formatAmount(
        orders.flatMap((o) => o.paid.filter((p) => p.role === 'recipient')).reduce((sum, p) => sum + parseAmount(p.amount), 0n),
      );
      const closed = await until('the day to close by itself', told, (e) => e.closedDays === 1);
      const isSameMonth = dayOf(tomorrow).slice(0, 7) === dayOf(tomorrow + DAY).slice(0, 7);
      expect(exact).toBe('4.01375');
      expect(closed).toMatchObject({ month: isSameMonth ? exact : '0', total: exact, lastClosedDay: dayOf(tomorrow), today: nothingYet });
      const view = await leader.desk(desk.id);
      expect(view.members.map((m) => [m.member, m.trades, m.broughtAbout])).toEqual([
        [1, true, '0.51'],
        [2, true, '2.7'],
        [3, true, '0.25'],
        [4, true, '0.25'],
        [5, true, '0.25'],
      ]);
      expect(view.group).toEqual({ members: 5, feeSigned: 5, trading: 5 });
      expect(await leader.statementAsLeader(desk.id, day(tomorrow))).toMatchObject({
        state: 'closed',
        result: 'matched',
        earned: exact,
        recipients: [{ address: leader.address, earned: exact, credited: exact, difference: '0' }],
      });

      // One member trades on. Between two looks nothing the leader reads moves, and the month they are in stays without a number.
      const before = await leader.desk(desk.id);
      await trade(2, '0.0333');
      await until(
        'the trade to be known here',
        () => members[2]!.order(orders.at(-1)!.id),
        (o) => o.fills.length === 1,
      );
      expect(await leader.desk(desk.id)).toEqual(before);
      await moveClock(world, tomorrow + DAY + 2 * HOUR);
      expect((await leader.desk(desk.id)).earned).toEqual(before.earned);
      expect(await leader.statementAsLeader(desk.id, monthOf(tomorrow + DAY))).toMatchObject({
        state: 'open',
        version: 0,
        versions: [],
        result: null,
        earned: null,
        recipients: [],
      });

      const names = await namesOf(world, members, orders);
      const where = { deskId: desk.id, code: desk.inviteCode, orderIds: [orders[0]!.id] };
      // The search finds them where they are: in the statement that the service keeps for itself.
      expect(found(JSON.stringify(await leader.statement(desk.id, day(tomorrow))), names).length).toBeGreaterThan(20);
      const answers = await everyAnswer(world, leader, where);
      for (const { call, status, text } of answers) {
        expect(status, call).toBeLessThan(500);
        expect(
          found(
            text,
            names.filter((name) => !call.includes(name)),
          ),
          call,
        ).toEqual([]);
        // Not by name, and not by what they did either.
        if (call.startsWith('GET /v1/desks/'))
          expect(text, call).not.toMatch(/BTC|ETH|"(account|side|price|size|fills|orders|volume|at)":/);
      }
      expect(answers.filter((a) => a.status === 200).length, 'most of them are real answers').toBeGreaterThan(15);
    }),
  );

  // Catches: a trade on the better desk that tells the leader more than one made here, or that the member can't find.
  it("a trade on INTAFACED's own desk reaches the leader inside the sums alone, and the member in full", () =>
    inAWorld({ INTERNAL_SERVICE_SECRET: SECRET }, async (world) => {
      const { leader, desk, member: first } = await world.desk();
      const members = [first];
      while (members.length < 4) members.push(await world.member(desk));
      // The first one's second account at Hyperliquid. This exchange has none, so somebody else's wallet stands in for it.
      const second = await world.member(desk);
      await moveClock(world, tomorrow + 9 * HOUR + 60_000);
      for (const member of members) await tell(world, await sendElsewhere(world, { member, desk, leader }));
      await tell(world, { ...(await sendElsewhere(world, { member: second, desk, leader })), member: first.address });

      const ordersOf = async (person: Person) => (await person.get<{ orders: OrderView[] }>('/v1/me')).orders;
      const orders: OrderView[] = [];
      for (const [member, count] of [[first, 2] as const, ...members.slice(1).map((one) => [one, 1] as const)])
        orders.push(
          ...(await until(
            'the member to read their orders in full',
            () => ordersOf(member),
            (rows) => rows.length === count && rows.every((o) => o.fills.length > 0),
          )),
        );
      // 0.02 at 50000 is 1000 dollars, 0.05% of it is 0.5, and half of that is the leader's.
      for (const order of orders)
        expect(order).toMatchObject({ coin: 'BTC', size: '0.02', paid: [{ address: leader.address, amount: '0.25' }, { amount: '0.25' }] });
      expect((await first.order(orders[0]!.id)).id).toBe(orders[0]!.id);

      await moveClock(world, tomorrow + 10 * HOUR + 60_000);
      expect((await leader.desk(desk.id)).earned.today.about, 'five accounts of four people are four').toBeNull();
      await moveClock(world, tomorrow + DAY + 65_000);
      await until(
        'the day to close by itself',
        () => leader.desk(desk.id),
        (view) => view.earned.closedDays === 1,
      );
      const view = await leader.desk(desk.id);
      expect(view.earned.total).toBe('1.25');
      expect(view.members.map((m) => m.broughtAbout).sort()).toEqual(['0', '0.25', '0.25', '0.25', '0.5']);
      expect(await leader.statementAsLeader(desk.id, day(tomorrow))).toMatchObject({ result: 'matched', earned: '1.25' });
      const names = await namesOf(world, [...members, second], orders);
      for (const { call, text } of await everyAnswer(world, leader, {
        deskId: desk.id,
        code: desk.inviteCode,
        orderIds: [orders[0]!.id],
      })) {
        const inQuestion = (name: string) => call.includes(name);
        expect(
          found(
            text,
            names.filter((name) => !inQuestion(name)),
          ),
          call,
        ).toEqual([]);
        if (call.startsWith('GET /v1/desks/'))
          expect(text, call).not.toMatch(/BTC|ETH|"(account|side|price|size|fills|orders|volume|at)":/);
      }
    }));

  it("a member's own answers hold nothing of another member, whatever they ask for", () =>
    inAWorld({}, async (world) => {
      const { leader, desk, member: one } = await world.desk();
      const two = await world.member(desk);
      const [first, second] = [await one.trade('one'), await two.trade('two')];
      const names = await namesOf(world, [one], [first]);
      const answers = await everyAnswer(world, two, { deskId: desk.id, code: desk.inviteCode, orderIds: [first.id, second.id] });
      for (const { call, text } of answers)
        expect(
          found(
            text,
            names.filter((name) => !call.includes(name)),
          ),
          call,
        ).toEqual([]);
      const own = answers.find((a) => a.call === `GET /v1/orders/${second.id}`);
      expect(found(own!.text, [second.id, second.fills[0]!.tradeId]), 'their own trade in full').toHaveLength(2);
      // With what the leader earned from it.
      expect(JSON.parse(own!.text.slice(own!.text.indexOf('{')))).toMatchObject({
        paid: [{ address: leader.address, amount: '0.25' }, {}],
      });
      expect(answers.find((a) => a.call === `GET /v1/orders/${first.id}`)?.status).toBe(404);
    }));
});

it.concurrent('the invitation says it before somebody joins, and the terms they agree to hold it', () =>
  inAWorld({}, async (world) => {
    const { desk } = await world.desk();
    const terms = JSON.stringify(await (await fetch(`${world.serviceUrl}/v1/invites/${desk.inviteCode}`)).json());
    expect(terms).toContain(
      'Your leader sees a number instead of you, how far you are and about what you bring in: not who you are, and not which trades. Trades on Hyperliquid are public, so in a small group, or one that is mostly your leader’s own accounts, they could still work out which are yours.',
    );
  }),
);

it.concurrent(
  'who joined, signed and left is told by the hour, and the service keeps that hour itself, also when nobody looks and across a restart',
  () =>
    inAWorld({}, async (world) => {
      const now = await world.venueTime();
      // Ten minutes past an hour that begins after everybody in this test has joined on the clock of the database.
      const start = now - (now % HOUR) + 2 * HOUR + 10 * 60_000;
      const { leader, desk, member } = await world.desk();
      expect((await leader.desk(desk.id)).members).toEqual([]);
      const kept = (n: number) =>
        until(
          'the hour to be kept',
          () => world.sql`SELECT 1 FROM partner_desk.members WHERE told_hour_ms = ${start - 10 * 60_000 + n * HOUR}`,
          (rows) => rows.length > 0,
        );
      const look = async () => (await leader.desk(desk.id)).members.map((m) => [m.member, m.here, m.feeSigned]);
      const from = async () => (await leader.desk(desk.id)).joinedFrom;
      expect(await from()).toEqual([]);
      await moveClock(world, start);
      await kept(0);
      expect(await look()).toEqual([[1, true, true]]);
      expect(await from()).toEqual([{ trade: null, joined: 1 }]);
      const { approval } = await member.leave(desk.id);
      await member.approve(desk.id, sure(approval));
      expect(await look(), 'somebody left in this hour').toEqual([[1, true, true]]);
      await world.restart();
      expect(await look(), 'a restart is no way to see it sooner').toEqual([[1, true, true]]);
      await (await world.person()).join(desk.id, desk.inviteCode, { trade: 'k7Qd' });
      await moveClock(world, start + HOUR);
      await kept(1);
      expect(await look()).toEqual([
        [1, false, false],
        [2, true, false],
      ]);
      expect(await from()).toEqual([
        { trade: 'k7Qd', joined: 1 },
        { trade: null, joined: 1 },
      ]);
      expect((await leader.desk(desk.id)).group).toEqual({ members: 1, feeSigned: 0, trading: 0 });
    }),
);

it.concurrent('somebody without money at the exchange is in at once, and allows the fee when it is there', () =>
  inAWorld({}, async (world) => {
    const { desk } = await world.desk();
    const nobody = await new Person(world.serviceUrl, newWallet()).signIn();
    expect((await nobody.join(desk.id, desk.inviteCode)).approval).toBeNull();
    expect(await nobody.get('/v1/me')).toMatchObject({ memberOf: { deskId: desk.id }, needsDeposit: true, approvalStillToSign: null });
    await expect(nobody.acceptSplit(desk.id, desk.split.version)).rejects.toMatchObject({ code: 'account.not_on_venue' });
    // Out again, with nothing to end at the exchange, and in again.
    expect((await nobody.leave(desk.id)).approval).toBeNull();
    expect(await nobody.get('/v1/me')).toMatchObject({ memberOf: null, approvalStillToSign: null, needsDeposit: false });
    await nobody.join(desk.id, desk.inviteCode);
    await world.give(nobody.address, '500');
    // The service asks at most every two seconds whether money has come.
    await forward(world, 2_000);
    const { approval } = await until(
      'the approval after the deposit',
      () =>
        nobody
          .acceptSplit(desk.id, desk.split.version)
          .catch((e: ApiError) => (e.code === 'account.not_on_venue' ? null : Promise.reject(e))),
      (m) => m !== null,
    ).then(sure);
    expect(await nobody.approve(desk.id, sure(approval))).toMatchObject({ state: 'confirmed' });
    expect(await nobody.get('/v1/me')).toMatchObject({ needsDeposit: false, approvalNeeded: false });
  }),
);
