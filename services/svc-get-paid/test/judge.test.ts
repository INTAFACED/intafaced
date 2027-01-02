import { expect, it } from 'vitest';
import { judge, landed, stateOfPayment, type Case, type Paying, type SeatIs } from '../src/judge.js';
import { LASTS, monthsFrom } from '../src/months.js';

/** The same numbers every time, so whatever goes wrong goes wrong again. */
function dice(seed: number) {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { chance: (p: number) => next() < p, to: (n: number) => Math.floor(next() * n) };
}
/** `expect` takes longer than all the rest of a history. */
function must(good: boolean, why: string): void {
  if (!good) throw new Error(why);
}
const START = 1_800_000_000n;
const PRICE = 50_000_000n;

interface World {
  now: bigint;
  units: bigint;
  door: boolean | null;
  seat: SeatIs;
  seatSeen: boolean;
  has: bigint;
  stopAsked: boolean;
  offer: Case['offer'];
  payments: Paying[];
}
/** What the network has for good, whatever we thought of it. */
type Taken = { readonly n: number; readonly at: bigint };

function live(seed: number): readonly Taken[] {
  const { chance, to } = dice(seed);
  const every = chance(0.5) ? 'week' : 'month';
  const { grace, trust, hold } = LASTS[every];
  const group = chance(0.8);
  const signed = 1 + to(6);
  const freeUntil = chance(0.2) ? START + BigInt(1 + to(9)) * 86_400n : 0n;
  // Half of those days were a gift, and the others were paid to their leader before.
  const isTrial = freeUntil > 0n && seed % 2 === 0;
  // Every fourth pays from an exchange: the money comes later, or it never does.
  const waitsUntil = freeUntil === 0n && seed % 4 === 0 ? START + BigInt(1 + to(3)) * 86_400n : null;
  let funded = waitsUntil === null;
  // Every fifth has to be agreed to first, and that can take a while or end with a no.
  const asks = waitsUntil === null && seed % 5 === 0;
  const months = monthsFrom(freeUntil > 0n ? freeUntil : START, every, { count: 6, first: freeUntil === 0n });
  const w: World = {
    now: START + 1n,
    units: PRICE,
    door: group ? true : null,
    seat: 'none',
    seatSeen: true,
    has: PRICE * BigInt(to(8)),
    stopAsked: false,
    offer: 'open',
    payments: months.map((m, i) => ({
      id: String(i + 1),
      n: i + 1,
      units: PRICE,
      covers: { from: m.from, until: m.until },
      validAfter: m.validAfter,
      validBefore: m.validBefore + (i === 0 && waitsUntil !== null ? waitsUntil - START : 0n),
      signed: i < signed,
      asks: false,
      stopAsked: false,
      dead: false,
      shortSince: null,
      paused: false,
      willing: true,
      wasSent: false,
      excused: false,
      skipped: false,
      seen: null,
      outcome: null,
    })),
  };
  const taken: Taken[] = [];
  const steps = 25 + to(35);
  for (let step = 0; step < steps; step++) {
    // Something happens.
    const jump = to(10);
    // They come within the hour or they don't. After that days go by.
    w.now +=
      step < 6 ? BigInt(1 + to(300)) : jump < 3 ? BigInt(1 + to(120)) : jump < 9 ? BigInt(to(Number(grace))) : BigInt(to(9 * 86_400));
    if (chance(0.1)) w.has = PRICE * BigInt(to(8));
    if (chance(0.02)) w.units = chance(0.4) ? PRICE / 2n : PRICE * 2n;
    if (group && chance(0.1)) w.door = chance(0.75);
    // The chat has just answered, or not for a while.
    w.seatSeen = chance(0.9);
    // Somebody sends one by themselves that nobody signed here.
    if (chance(0.02)) w.payments = w.payments.map((p) => (!p.signed && p.outcome === null && chance(0.3) ? { ...p, outcome: 'paid' } : p));
    if (chance(0.01)) w.offer = chance(0.5) ? 'closed' : 'ended';
    if (group && chance(0.35)) w.seat = w.seat === 'in' ? (chance(0.1) ? 'left' : 'in') : 'asked';
    if (chance(0.01)) {
      w.stopAsked = true;
      w.payments = w.payments.map((p) => (p.outcome === null && p.seen === null ? { ...p, stopAsked: true } : p));
    }
    // The network takes back its newest block.
    if (chance(0.04)) w.payments = w.payments.map((p) => (p.outcome === null && p.seen === 'paid' ? { ...p, seen: null } : p));

    if (!funded && waitsUntil !== null && w.has >= PRICE && w.now < waitsUntil && !w.stopAsked && w.offer !== 'ended' && chance(0.5)) {
      funded = true;
      const late = w.now - START;
      // The later ones move with it, as `rows.ts` reads them.
      w.payments = w.payments.map((p, i) => {
        const covers = { from: p.covers!.from + late, until: p.covers!.until + late };
        return i === 0 ? { ...p, covers } : { ...p, covers, validAfter: covers.from - 1n, validBefore: covers.from + grace };
      });
    }
    if (asks) {
      if (step === 0) w.payments = w.payments.map((p) => ({ ...p, asks: p.signed }));
      else if (chance(0.3)) w.payments = w.payments.map((p) => ({ ...p, asks: false }));
      else if (chance(0.05)) w.payments = w.payments.map((p) => (p.asks ? { ...p, asks: false, signed: false } : p));
    }
    // Their account is frozen for a while, and whatever was due by then waits for a new yes. Some of them give it. Nothing goes from an empty address, so
    // nothing of that is held back.
    if (seed % 7 === 0 && (waitsUntil === null || funded) && chance(0.1))
      w.payments = w.payments.map((p) =>
        p.signed && !p.asks && p.validAfter < w.now && p.seen === null && p.outcome === null ? { ...p, skipped: true } : p,
      );
    const it: Case = { ...w, kind: 'member', seatAt: null, freeUntil, isTrial, waitsUntil: funded ? null : waitsUntil, grace, trust };
    const v = judge(it);
    if (it.waitsUntil !== null && !w.payments.some(landed)) {
      must(v.send.size === 0 && !v.mayBeIn && v.excuses.size === 0, `seed ${seed}: something for an empty address`);
      must(
        v.state === (w.now < it.waitsUntil && !w.stopAsked && w.offer !== 'ended' && !w.payments[0]!.dead ? 'to_fund' : 'over'),
        `seed ${seed}: ${v.state}`,
      );
    }
    for (const id of v.excuses) {
      const p = w.payments.find((x) => x.id === id)!;
      const ours = p.signed && p.willing && !p.stopAsked && !w.stopAsked && w.now >= p.validBefore && (!group || w.seat === 'in');
      must(ours && p.units <= w.units && !v.send.has(id), `seed ${seed}, step ${step}, payment ${id}: free for no reason`);
      // They were in when it began: the time right before it was free, paid for, or not charged because of us.
      const before = w.payments.some((q) => q.covers!.until === p.covers!.from && (landed(q) || q.excused || v.excuses.has(q.id)));
      must(
        before || (p.n === 1 && freeUntil > 0n),
        `seed ${seed}, step ${step}, payment ${id}: let in again by a month that we were late for`,
      );
    }
    if (w.payments[0]!.asks && !w.payments.some(landed) && !w.payments.some((p) => p.excused || v.excuses.has(p.id)))
      must(!v.mayBeIn && v.state !== 'going' && v.state !== 'on', `seed ${seed}: in, or paid, before anybody agreed to it`);
    const known = w.payments.filter((p) => landed(p) || p.excused || v.excuses.has(p.id));
    const paid = known.flatMap((p) => p.covers ?? []);

    // Free days are no payment: with an empty wallet nobody stays on after them for longer than without them.
    const due = w.payments[0]!;
    if (isTrial && known.length === 0 && w.now >= freeUntil && !due.skipped && due.shortSince !== null && w.now >= due.shortSince + trust)
      must(!v.mayBeIn, `seed ${seed}: free days that go on`);

    // Nobody who has paid stands outside, and nobody stays in for longer than the grace.
    if (paid.some((c) => c.from <= w.now && w.now < c.until)) must(v.mayBeIn, `seed ${seed}: paid and locked out`);
    const latest = paid.reduce((a, c) => (c.until > a ? c.until : a), freeUntil);
    const promised = known.length === 0 && w.now < START + hold + trust + (waitsUntil === null ? 0n : waitsUntil - START);
    if (w.now >= latest + grace && !promised && freeUntil === 0n) must(!v.mayBeIn, `seed ${seed}: in for nothing`);

    for (const id of v.send) {
      const p = w.payments.find((x) => x.id === id)!;
      const says = `seed ${seed}, step ${step}, payment ${id}`;
      must(p.signed && !p.dead && !p.stopAsked && p.seen === null && p.outcome === null, says);
      must(p.validAfter < w.now && w.now < p.validBefore, says);
      must(p.n === 1 || p.covers!.from <= w.now, `${says}: before the time it is for`);
      must(!p.asks, `${says}: nobody has agreed to it`);
      must(p.units <= w.units, `${says}: more than it costs`);
      must(v.mayBeIn && !v.dies.has(id) && !v.held.has(id), says);
      must(!group || (w.seat === 'in' && w.door === true && w.seatSeen), `${says}: charged outside`);
      must(!paid.some((c) => c.from < p.covers!.until && p.covers!.from < c.until), `${says}: the same month twice`);
    }
    for (const p of w.payments)
      if (p.skipped && p.seen === null && p.outcome === null)
        must(!v.send.has(p.id) && !v.excuses.has(p.id), `seed ${seed}, payment ${p.id}: goes after a freeze`);
    if (chance(0.3)) w.payments = w.payments.map((p) => (p.skipped && !p.dead && !v.dies.has(p.id) ? { ...p, skipped: false } : p));
    // While the network can't be seen, nothing is sent, nothing dies and nobody is judged.
    const blind = judge({ ...it, now: null });
    must(blind.send.size + blind.dies.size === 0 && !blind.mayBeIn && blind.state === 'unclear', `seed ${seed}: judged blind`);

    // The service writes down what it was told before anything else.
    w.payments = w.payments.map((p) => (v.excuses.has(p.id) ? { ...p, excused: true } : p));
    w.payments = w.payments.map((p) => (v.dies.has(p.id) ? { ...p, dead: true } : p));
    if (!v.mayBeIn && w.seat === 'in') w.seat = 'out';
    else if (v.mayBeIn && w.seat === 'asked' && w.door === true) w.seat = 'in';
    for (const id of v.send) {
      if (chance(0.3)) continue; // it got lost, or the service was killed
      w.payments = w.payments.map((p) => {
        if (p.id !== id) return p;
        if (w.has < p.units) return { ...p, shortSince: p.shortSince ?? w.now, willing: false };
        w.has -= p.units;
        taken.push({ n: p.n, at: w.now });
        return { ...p, seen: 'paid', outcome: chance(0.7) ? 'paid' : null, shortSince: null };
      });
    }
  }
  must(new Set(taken.map((t) => t.n)).size <= signed, `seed ${seed}: more months than were signed`);
  return taken;
}

// Catches: a month charged twice, somebody charged outside or after they were put out, more taken than it costs, and somebody who paid and can't get in.
it('ten thousand histories with empty wallets, lost answers, blocks that are taken back and a doorman who can’t work keep every rule', () => {
  let charged = 0;
  for (let seed = 1; seed <= 10_000; seed++) charged += live(seed).length;
  // It proves nothing if hardly anything happens in them.
  expect(charged).toBeGreaterThan(5_000);
});

const [WEEK] = monthsFrom(START, 'week', { count: 1, first: true });
const PAY: Paying = {
  id: '1',
  n: 1,
  units: PRICE,
  covers: { from: WEEK!.from, until: WEEK!.until },
  validAfter: WEEK!.validAfter,
  validBefore: WEEK!.validBefore,
  signed: true,
  asks: false,
  stopAsked: false,
  dead: false,
  shortSince: null,
  paused: false,
  willing: true,
  wasSent: false,
  excused: false,
  skipped: false,
  seen: null,
  outcome: null,
};
const CASE: Case = {
  kind: 'member',
  units: PRICE,
  offer: 'open',
  door: true,
  seat: 'in',
  seatSeen: true,
  seatAt: null,
  freeUntil: 0n,
  isTrial: false,
  waitsUntil: null,
  stopAsked: false,
  payments: [PAY],
  grace: 86_400n,
  trust: 180n,
  now: START + 5n,
};
it('a payment that is dead is never sent again, however much money comes', () => {
  expect([...judge(CASE).send]).toEqual(['1']);
  const v = judge({ ...CASE, payments: [{ ...PAY, dead: true }] });
  expect([v.send.size, v.mayBeIn, v.state]).toEqual([0, false, 'over']);
});
// Catches: somebody who is in already and is told to open the chat, and who is out some days later without a word about the price.
it('signed for more than it costs now, it waits for the lower price and not for the door', () => {
  const free = { ...CASE, freeUntil: START + 86_400n, isTrial: true, now: START + 86_460n };
  const [due] = monthsFrom(START + 86_400n, 'week', { count: 1, first: false });
  const pay = { ...PAY, covers: { from: due!.from, until: due!.until }, validAfter: due!.validAfter, validBefore: due!.validBefore };
  const cheaper = { ...free, units: PRICE / 2n, payments: [pay] };
  const v = judge(cheaper);
  expect([v.state, v.held.get('1'), v.mayBeIn]).toEqual(['short', 'price', true]);
  expect(judge({ ...cheaper, seat: 'none' }).state).toBe('short');
  expect(judge({ ...cheaper, payments: [{ ...pay, units: PRICE / 2n }] }).state).toBe('going');
  // Not in yet, and the chat that can't say whether they are.
  expect(judge({ ...free, payments: [pay], seat: 'none' }).state).toBe('door');
  expect(judge({ ...free, payments: [pay], seatSeen: false }).state).toBe('paused');
});
// Catches: free days that go on for the whole grace, again with each new empty wallet, and somebody a leader brought along who loses theirs.
it('an empty wallet after free days stays in no longer than without them, and whoever had paid before keeps the grace', () => {
  const free = { ...CASE, freeUntil: START + 86_400n, isTrial: true };
  const [due] = monthsFrom(START + 86_400n, 'week', { count: 1, first: false });
  const day = free.freeUntil;
  const pay = { ...PAY, covers: { from: due!.from, until: due!.until }, validAfter: due!.validAfter, validBefore: due!.validBefore };
  const short = { ...free, payments: [{ ...pay, shortSince: day + 10n, willing: false }] };
  const at = (one: Case, now: bigint) => judge({ ...one, now }).mayBeIn;
  expect([at(free, day - 1n), at(short, day + 100n), at(short, day + 200n)]).toEqual([true, true, false]);
  // Nor once that payment was given up for it.
  expect(at({ ...short, payments: [{ ...pay, shortSince: day + 10n, willing: false, dead: true }] }, day + 200n)).toBe(false);
  expect([at({ ...short, isTrial: false }, day + 200n), at({ ...short, payments: [pay] }, day + 200n)]).toEqual([true, true]);
  // What a freeze kept back is theirs to pay for as long as anybody's.
  expect(at({ ...short, payments: [{ ...pay, skipped: true }] }, day + 200n)).toBe(true);
});
// Catches: somebody who has read that they are out, and is charged for the months after it, because we were away for one of them.
it('whoever was out when a month began is not let in by it, and nothing after it is taken', () => {
  const free = START + 86_400n;
  const weeks = monthsFrom(free, 'week', { count: 4, first: false }).map((m, i) => ({
    ...PAY,
    id: String(i + 1),
    n: i + 1,
    covers: { from: m.from, until: m.until },
    validAfter: m.validAfter,
    validBefore: m.validBefore,
  }));
  const [one, two, three, four] = weeks as [Paying, Paying, Paying, Paying];
  const now = three.validAfter + 10n;
  const it = (payments: Paying[]) => judge({ ...CASE, freeUntil: free, isTrial: true, now, payments });
  // The money for the first one came too late, and nobody looked during the second.
  const out = it([{ ...one, willing: false, outcome: 'missed' }, two, three, four]);
  expect([[...out.excuses], [...out.send], out.mayBeIn]).toEqual([[], [], false]);
  expect(out.dies.has('3')).toBe(true);
  // We were away for both: they stayed in all the time, and the third one is charged.
  const ours = it([one, two, three, four]);
  expect([[...ours.excuses], [...ours.send], ours.mayBeIn]).toEqual([['1', '2'], ['3'], true]);
  const paid = it([{ ...one, outcome: 'paid' }, two, three, four]);
  expect([[...paid.excuses], [...paid.send]]).toEqual([['2'], ['3']]);
});
it.each(['once', 'member'] as const)(
  '%s: what had arrived before they said stop isn’t sent again once the network takes it back',
  (kind) => {
    const it: Case = {
      ...CASE,
      kind,
      door: null,
      seat: 'none',
      stopAsked: true,
      payments: [{ ...PAY, wasSent: true, covers: kind === 'once' ? null : PAY.covers }],
    };
    const v = judge(it);
    expect([v.send.size, [...v.dies], v.state]).toEqual([0, ['1'], 'over']);
    // Its own transaction can still come back, and then it counts.
    expect(stateOfPayment(it.payments[0]!, { verdict: v, now: it.now, sends: true })).toEqual({ state: 'stopping', why: 'sent' });
    expect(judge({ ...it, payments: [{ ...it.payments[0]!, seen: 'paid' }] }).state).toBe(kind === 'once' ? 'on' : 'ends');
  },
);
