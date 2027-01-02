import { expect, it } from 'vitest';
import { MemoryMoney } from './memory.js';
import { dayLeftOf, dayNow, DAY_MS, NOTHING_SAID, ripe, withDay, type Said } from './rules.js';
import type { Terms } from './schemas.js';
import { toAmount, toInstant, toSeconds, toUnits } from './units.js';

const usd = (whole: number): bigint => toUnits(String(whole));
const most = { day: usd(1000), raised: usd(5000), bills: null };
const AT = Date.parse('2027-01-02T12:00:00Z');
const hex = (n: number, bytes: number): string => `0x${n.toString(16).padStart(bytes * 2, '0')}`;
const NEVER = { now: false, changedAt: null };
function dice(seed: number): (below: number) => number {
  let at = seed;
  return (below) => {
    at = (Math.imul(at, 1_103_515_245) + 12_345) >>> 0;
    return (at >>> 8) % below;
  };
}

// Catches: a limit that goes up early, by a second request, by lowering and raising again, by a freeze in between, or above the most there is.
it('at any moment the limit is no higher than one asked for a whole day before, with no freeze and no lower one since', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const roll = dice(seed);
    let [said, now, frozenAt]: [Said, number, number | null] = [NOTHING_SAID, AT, null];
    // Books of our own: each limit in force or waiting, as somebody would keep them on paper.
    let holds = 1000;
    let waits = null as { to: number; from: number } | null;
    const story: string[] = [];
    for (let step = 0; step < 40; step++) {
      // Mostly right around the moment at which a raise begins to count.
      const jump: number = waits !== null && roll(2) ? waits.from - now + [-1, 0, 1, -1_000, 1_000][roll(5)]! : roll(DAY_MS / 2);
      now += Math.max(0, jump);
      if (waits !== null && now >= waits.from) [holds, waits] = [waits.to, null];
      said = ripe(said, now, { now: false, changedAt: frozenAt });
      if (roll(6) === 0) {
        frozenAt = now;
        said = ripe(said, now, { now: true, changedAt: now });
        waits = null;
        now += 1 + roll(5_000);
        frozenAt = now;
        said = ripe(said, now, { now: false, changedAt: now });
        now += 1;
        story.push('froze');
      } else {
        const to = [1, 500, 1000, 1001, 3000, 5000, 9000][roll(7)]!;
        said = withDay(said, usd(to), { now, most });
        const want = Math.min(to, 5000);
        if (want <= holds) [holds, waits] = [want, null];
        else if (waits?.to !== want) waits = { to: want, from: now + DAY_MS };
        story.push(`${to} at ${new Date(now).toISOString()}`);
      }
      expect([seed, story.at(-1), toAmount(dayNow(said, { most })!)]).toEqual([seed, story.at(-1), String(holds)]);
      expect(said.next && Date.parse(said.next.from)).toBe(waits?.from ?? null);
    }
  }
});

it('a raise never counts by the clock alone: somebody has to have said that nothing was frozen', () => {
  const said = withDay(NOTHING_SAID, usd(5000), { now: AT, most });
  const later = AT + 3 * DAY_MS;
  expect(dayNow(said, { most })).toBe(usd(1000));
  expect(dayNow(ripe(said, AT + DAY_MS - 1, NEVER), { most })).toBe(usd(1000));
  expect(dayNow(ripe(said, AT + DAY_MS, NEVER), { most })).toBe(usd(5000));
  for (const pause of [
    { now: true, changedAt: AT + 5 },
    { now: false, changedAt: AT },
    { now: false, changedAt: AT + DAY_MS - 1 },
  ])
    expect(ripe(said, later, pause)).toEqual(NOTHING_SAID);
  // One that was over before they asked says nothing about it.
  expect(dayNow(ripe(said, later, { now: false, changedAt: AT - 1 }), { most })).toBe(usd(5000));
});

it('without a higher most nobody gets above what everybody has, whatever was written down before', () => {
  const closed = { day: usd(1000), bills: null };
  expect(withDay(NOTHING_SAID, usd(5000), { now: AT, most: closed })).toEqual(NOTHING_SAID);
  const raised: Said = { ...NOTHING_SAID, day: usd(5000) };
  expect(dayNow(raised, { most: closed })).toBe(usd(1000));
  expect(dayNow({ ...NOTHING_SAID, day: usd(90_000) }, { most })).toBe(usd(5000));
  expect(dayNow(NOTHING_SAID, { most: { day: null, bills: null } })).toBeNull();
});

// Catches: a thief with the phone who gets more than $1,000 out on the first day, whichever part of the app they try and whatever they ask in between.
it('whoever takes the phone gets no more than the first limit within a day, and the raise brings the rest only then', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const [roll, world] = [dice(seed), new MemoryMoney(toSeconds('2027-01-02T12:00:00Z'), most)];
    const [me, wallet] = [world.someone(), world.wallet()];
    world.give(wallet, '100000');
    const began = toSeconds(world.now);
    // What really left, and when. A payment that was agreed to and never handed in took nothing.
    const out: { at: bigint; units: bigint }[] = [];
    let waits: Terms[] = [];
    const handIn = () => {
      waits = waits.filter((one) => {
        const is = world.pay(wallet, one);
        if (is === 'paid') out.push({ at: toSeconds(world.now), units: toUnits(one.amount) });
        return is === 'early';
      });
    };
    let asked: bigint | null = null;
    for (let step = 0; step < 80; step++) {
      world.pass(1 + roll(3_000));
      handIn();
      if (roll(4) === 0) {
        const to = ['5000', '5000', '3000', '1000', '400'][roll(5)]!;
        await world.payer(me).day(to);
        if (asked === null && toUnits(to) > usd(1000)) asked = toSeconds(world.now);
        continue;
      }
      const amount = ['5000', '1500', '1000', '400', '50'][roll(5)]!;
      const from = roll(4) ? null : toInstant(toSeconds(world.now) + BigInt(roll(100_000)));
      const one: Terms = {
        key: `payment:${step}`,
        amount,
        to: hex(0xb000 + step, 20),
        toUser: null,
        nonce: hex(step + 1, 32),
        validFrom: from,
        diesAt: toInstant(toSeconds(from ?? world.now) + 3_600n),
        what: { kind: 'person', title: '', payee: 'sam' },
        refunds: null,
      };
      if (roll(2) || from !== null) {
        if ((await world.door(roll(2) ? 'people-pay' : 'get-paid').take({ userId: me, wallet, takes: [one] })).ok) waits.push(one);
        handIn();
      } else if ((await world.spending().take({ userId: me, key: one.key, asset: 'USDC', amount, counts: 'day', happened: false })).ok)
        out.push({ at: toSeconds(world.now), units: toUnits(amount) });
    }
    const until = asked === null ? began + 1_000_000n : asked + 86_400n;
    for (const { at } of out) {
      const day = out.filter((one) => one.at > at - 86_400n && one.at <= at).reduce((sum, one) => sum + one.units, 0n);
      expect([seed, at < until ? day <= usd(1000) : day <= usd(5000)]).toEqual([seed, true]);
    }
  }
});

it('a raise that is lowered and asked for again waits a whole day again, and a payment in its first second goes', async () => {
  const world = new MemoryMoney(toSeconds('2027-01-02T12:00:00Z'), most);
  const [me, wallet] = [world.someone(), world.wallet()];
  const payer = world.payer(me);
  world.give(wallet, '9000');
  let n = 0;
  const pays = async (amount: string) =>
    (await world.spending().take({ userId: me, key: `k${n++}`, asset: 'USDC', amount, counts: 'day', happened: false })).ok;
  const first = await payer.day('5000');
  expect([first.day, first.start, first.most, first.next?.day]).toEqual(['1000', '1000', '5000', '5000']);
  world.pass(86_399);
  expect(await pays('1500')).toBe(false);
  expect((await payer.day('5000')).next).toEqual(first.next);
  // Another one than the one that waits begins anew, also one that is lower.
  const other = await payer.day('4000');
  expect(Date.parse(other.next!.from) - Date.parse(first.next!.from)).toBe(86_399_000);
  await payer.day('1000');
  expect((await payer.open()).ward.next).toBeNull();
  const again = await payer.day('5000');
  world.pass(86_399);
  expect(await pays('1500')).toBe(false);
  world.pass(1);
  expect(toInstant(toSeconds(world.now))).toBe(toInstant(toSeconds(again.next!.from)));
  expect([await pays('1500'), await pays('3500.01'), await pays('3500')]).toEqual([true, false, true]);
  // Less holds at once, also below what went already.
  expect(await payer.day('1000')).toMatchObject({ day: '1000', left: '0', next: null });
  // Frozen: nobody asks for more, less is fine, and a freeze ends what waits.
  await payer.day('3000');
  world.freeze(me, true);
  await expect(payer.day('4000')).rejects.toThrow('money.frozen');
  expect((await payer.day('900')).day).toBe('900');
  world.freeze(me, false);
  world.pass(2 * 86_400);
  expect((await payer.open()).ward).toMatchObject({ day: '900', next: null });
});

it('what is left offers the raise and says from when one counts', async () => {
  const world = new MemoryMoney(toSeconds('2027-01-02T12:00:00Z'), most);
  const me = world.someone();
  const read = async () => (await world.spending().read({ userId: me, asset: 'USDC' })).day;
  expect((await read()).raise).toEqual({ to: '5000', next: null });
  const { next } = await world.payer(me).day('3000');
  expect((await read()).raise).toEqual({ to: '5000', next });
  await world.payer(me).day('5000');
  world.pass(86_400);
  expect(await read()).toMatchObject({ limit: '5000' });
  expect((await read()).raise).toBeUndefined();
});
// Catches: the limit everybody begins with told as one of their own, and one of their own told as ours.
it('says of the limit everybody begins with that they never set it', () => {
  const when = { now: AT, most },
    told = (said: Said) => dayLeftOf(said, [], when).everybodys;
  expect(told(NOTHING_SAID)).toBe(true);
  expect(told(withDay(NOTHING_SAID, usd(200), when))).toBeUndefined();
});
