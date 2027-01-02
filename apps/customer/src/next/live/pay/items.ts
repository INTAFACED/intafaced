/** What the service says of payments between people, as the screens know it. What isn't signed isn't there: nothing can leave for it. */
import type { Bill, Link, Overview, Payment, Person, Repeat } from '@intafaced/personal-pay-contract';
import type { Payee, PayAct, PayItem, PayState } from '../../plug/pay';

export const payee = (p: Person, lastPaid: number | null = null): Payee | null =>
  p.handle === null || p.me ? null : { handle: p.handle, was: p.handleThen, lastPaid };
/** They had this name, and somebody else has it now. */
export const onceOf = (p: Person): Pick<PayItem, 'once'> =>
  p.handle === null && !p.me && p.handleThen !== null ? { once: p.handleThen } : {};
/** Who is paid by it. When somebody else had that name the last time, the person agrees to it by name first, also where they were asked. */
export const paidBy = (p: Payment): Payee | null => {
  const who = payee(p.to);
  return who && p.changed ? { ...who, other: true, saw: p.changed.sawChange } : who;
};
const time = (t: string): number => Date.parse(t);

const PAYMENT: Record<Exclude<Payment['state'], 'to_sign'>, PayState> = {
  asked: 'asked',
  planned: 'planned',
  sending: 'on its way',
  arrived: 'arrived',
  paid: 'arrived',
  stopping: 'stopping',
  stopped: 'stopped',
  missed: 'never left',
  declined: 'said no',
  withdrawn: 'taken back',
  unclear: 'unsure',
};
const ACTS: Record<Exclude<Payment['can'][number], 'sign'>, readonly PayAct[]> = {
  pay: ['yes'],
  decline: ['no', 'no for good'],
  withdraw: ['take back'],
  remind: ['remind'],
  stop: ['stop'],
};
const actsOf = (can: Payment['can']): PayAct[] => can.flatMap((one) => (one === 'sign' ? [] : ACTS[one]));

/** The day it belongs to: when it arrived, as Money has it from the same network, or else when that time of a repeat was due. Null: neither is told. */
const cameAt = (p: Payment): number | null => (p.arrivedAt ? time(p.arrivedAt) : p.startsAt ? time(p.startsAt) : null);
export function ofPayment(p: Payment): PayItem | null {
  const asked = p.kind === 'ask' || p.kind === 'share';
  // An ask that somebody is about to pay is still an ask: until it is signed nothing has happened.
  if (p.state === 'to_sign' && !asked && !p.heldBack) return null;
  // Out to an address it is a payment of the wallet, and stands among those (`moves/sending`).
  if (p.toAddress !== undefined) return null;
  // Whoever is asked is the one who pays, so the request goes the other way than the money.
  const fromMe = p.from.me,
    way = asked ? (fromMe ? 'in' : 'out') : fromMe ? 'out' : 'in',
    at = cameAt(p) ?? time(p.createdAt);
  return {
    id: p.id,
    kind: asked ? 'ask' : 'payment',
    way,
    who: fromMe && p.changed ? paidBy(p) : payee(fromMe ? p.to : p.from, at),
    ...onceOf(fromMe ? p.to : p.from),
    amount: p.amount,
    note: p.note || p.bill?.title || null,
    ...(p.supplier ? { supplier: true as const } : {}),
    at,
    state: p.state !== 'to_sign' ? PAYMENT[p.state] : asked ? 'asked' : 'not paid',
    final: p.final,
    waits: p.waitsFor,
    ...(p.hurry ? { slow: p.hurry } : {}),
    ...(p.heldBack ? { heldBack: true as const } : {}),
    ...(p.heldFor ? { heldFor: p.heldFor } : {}),
    ...(p.setAside ? { setAside: true as const } : {}),
    ends: time(p.payBefore),
    // Its words were asked for and nobody signed: it can still be paid.
    may: [
      ...(fromMe && p.can.includes('sign') && !p.can.includes('pay') ? ([asked ? 'yes' : 'finish'] as const) : []),
      ...(p.hurry === 'offered' ? (['hurry'] as const) : []),
      ...actsOf(p.can),
    ],
    ...(p.reminders ? { reminded: { times: p.reminders.count, next: p.reminders.nextAt === null ? null : time(p.reminders.nextAt) } } : {}),
    proof: p.transaction?.url ?? null,
  };
}
export function ofBill(b: Bill): PayItem {
  const parts = b.shares.flatMap((s) => ofPayment(s) ?? []);
  return {
    id: b.id,
    kind: 'bill',
    way: 'out',
    who: null,
    amount: b.total,
    note: b.title,
    at: time(b.createdAt),
    state: parts.some((p) => p.state === 'asked')
      ? 'asked'
      : parts.length > 0 && parts.every((p) => p.state === 'arrived')
        ? 'arrived'
        : parts.every((p) => p.final)
          ? 'ended'
          : 'on its way',
    final: parts.every((p) => p.final),
    waits: null,
    ends: parts[0]?.ends ?? null,
    may: [],
    proof: null,
    parts,
    mine: b.own,
    got: b.collected,
  };
}
const REPEAT: Record<Exclude<Repeat['state'], 'to_sign'>, PayState> = {
  active: 'runs',
  stopping: 'stopping',
  stopped: 'stopped',
  ended: 'ended',
  expired: 'never left',
  unclear: 'unsure',
};
export function ofRepeat(r: Repeat): PayItem | null {
  if (r.state === 'to_sign') return null;
  const each = r.payments.flatMap(({ startsAt, payment }) =>
    payment.state === 'to_sign' && !payment.heldBack
      ? []
      : [
          {
            id: payment.id,
            at: time(startsAt),
            state: payment.state === 'to_sign' ? ('not paid' as const) : PAYMENT[payment.state],
            final: payment.final,
            ...(payment.arrivedAt ? { came: time(payment.arrivedAt) } : {}),
            ...(payment.transaction?.url ? { proof: payment.transaction.url } : {}),
            ...(payment.waitsFor === 'frozen' ? { waits: payment.waitsFor } : {}),
            ...(payment.heldBack ? { heldBack: true as const } : {}),
          },
        ],
  );
  return {
    id: r.id,
    kind: 'repeat',
    way: r.from.me ? 'out' : 'in',
    who: payee(r.from.me ? r.to : r.from, time(r.createdAt)),
    ...onceOf(r.from.me ? r.to : r.from),
    amount: r.amount,
    note: r.note || null,
    at: time(r.createdAt),
    state: REPEAT[r.state],
    final: r.final,
    waits: r.payments.find((p) => p.payment.waitsFor)?.payment.waitsFor ?? null,
    ends: null,
    may: r.can.includes('stop') ? ['stop'] : [],
    proof: null,
    every: r.every,
    each,
  };
}
const LINK: Record<Exclude<Link['state'], 'to_sign' | 'leaving'>, PayState> = {
  sending: 'on its way',
  open: 'waits',
  collected: 'collected',
  returned: 'back',
  missed: 'never left',
  unclear: 'unsure',
};
/** Its money is its sender's again, or on its way there. Then it is nobody else's, whoever had signed for it. */
export const isBack = (l: Link): boolean => l.goes === 'back' || l.state === 'returned' || l.state === 'missed';
export function ofLink(l: Link, url: string | null): PayItem | null {
  if (l.state === 'to_sign') return null;
  const mine = l.from.me,
    back = isBack(l),
    elses = !mine && (back || (!l.collectedBy?.me && (l.state === 'collected' || l.state === 'leaving'))),
    // In a wallet already: then it is there, and `final` says whether the network could still undo it. In somebody else's it is over for whoever looks.
    state: PayState = elses
      ? 'ended'
      : l.state !== 'leaving'
        ? LINK[l.state]
        : l.arrived
          ? back
            ? 'back'
            : 'collected'
          : back
            ? 'going back'
            : 'collecting';
  return {
    id: l.id,
    kind: 'link',
    way: mine ? 'out' : 'in',
    who: mine ? (l.collectedBy && !back ? payee(l.collectedBy) : null) : payee(l.from),
    ...(mine ? {} : onceOf(l.from)),
    amount: l.amount,
    note: (!elses && l.note) || null,
    at: time(l.createdAt),
    ...(state === 'collected' && l.collectedAt ? { collectedAt: time(l.collectedAt) } : {}),
    state,
    final: l.final,
    waits: l.waitsFor,
    ...(l.heldBack ? { heldBack: true as const } : {}),
    ends: time(l.openUntil),
    may: l.can.includes('take_back') ? ['take back'] : [],
    proof: elses ? null : (l.transaction?.url ?? null),
    ...(mine ? { url } : {}),
  };
}
/**
 * How long stopping usually takes, in whole minutes: until its block is one that nothing can change, and a little for getting into it. A network whose newest
 * blocks lie hours apart is one that stood still, and then nobody can say.
 */
export function minutesOf(settlesIn: number | null | undefined): number | null {
  const minutes = settlesIn == null || settlesIn < 0 ? null : Math.ceil((settlesIn + 30) / 60);
  return minutes === null || minutes > 60 ? null : minutes;
}
/** All of it, the newest first. A share of somebody's own bill stands in that bill, and a payment of a repeat in its repeat. */
export function itemsOf(o: Overview, urlOf: (link: Link) => string | null): PayItem[] {
  const all = new Map<string, PayItem>();
  const add = (x: PayItem | null): void => {
    if (x && !all.has(x.id)) all.set(x.id, x);
  };
  const billed = new Set(o.bills.flatMap((b) => b.shares.map((s) => s.id))),
    repeated = new Set(o.repeats.map((r) => r.id));
  o.bills.forEach((b) => add(ofBill(b)));
  o.repeats.forEach((r) => {
    add(ofRepeat(r));
    // What a freeze kept back is theirs to pay now, by itself, and is found by itself once they did.
    for (const { payment } of r.payments) if ((payment.heldBack && !payment.final) || payment.paidLate) add(ofPayment(payment));
  });
  o.links.forEach((l) => add(ofLink(l, urlOf(l))));
  const settles = minutesOf(o.standing.settlesIn);
  for (const p of [...o.toAnswer, ...o.sent, ...o.received, ...o.asked])
    if (!billed.has(p.id) && !(p.repeatId && repeated.has(p.repeatId))) add(ofPayment(p));
  return [...all.values()].map((x) => (x.state === 'stopping' && settles ? { ...x, settles } : x)).sort((a, b) => b.at - a.at);
}
/** The transactions, in small letters, of what arrived in a block that the network can still take back: of payments, shares, repeats and collected links. */
export function undoableOf(o: Overview): string[] {
  const paid = [
      o.toAnswer,
      o.sent,
      o.received,
      o.asked,
      ...o.bills.map((b) => b.shares),
      ...o.repeats.map((r) => r.payments.map((p) => p.payment)),
    ].flat(),
    there = [...paid.filter((p) => p.state === 'arrived'), ...o.links.filter((l) => l.arrived)];
  return [...new Set(there.flatMap((x) => (x.final || !x.transaction ? [] : [x.transaction.hash.toLowerCase()])))];
}
/** For so long the service takes the signature of a link after it was made. */
const LINK_SIGNS_MS = 3_600_000;
/** Until when a repeat can be signed. All of its times are signed at once, so after the end of the first one none of them can be. */
export const signsUntil = (r: Repeat): number => Math.min(...r.payments.map((p) => time(p.payment.payBefore)));
/** Payments that were made and that the service has no signature for. If somebody confirmed one elsewhere, it can still come in until `ends`. */
export function unsignedOf(o: Overview, now: number): PayItem[] {
  const single = o.sent.flatMap((p) =>
      p.state === 'to_sign' && p.kind === 'send' && p.from.me && !p.heldBack
        ? [{ ...p, kind: 'payment' as const, ends: time(p.payBefore) }]
        : [],
    ),
    each = o.repeats.flatMap((r) => (r.state === 'to_sign' && r.from.me ? [{ ...r, kind: 'repeat' as const, ends: signsUntil(r) }] : [])),
    links = o.links.flatMap((l) =>
      l.state === 'to_sign' && l.from.me
        ? [{ ...l, kind: 'link' as const, to: null, ends: Math.min(time(l.createdAt) + LINK_SIGNS_MS, time(l.openUntil)) }]
        : [],
    );
  return [...single, ...each, ...links].flatMap((x) =>
    x.ends <= now
      ? []
      : [
          {
            id: x.id,
            kind: x.kind,
            way: 'out' as const,
            who: x.to && payee(x.to, time(x.createdAt)),
            ...(x.to ? onceOf(x.to) : {}),
            amount: x.amount,
            note: x.note || null,
            at: time(x.createdAt),
            state: 'not there' as const,
            final: false,
            waits: null,
            ends: x.ends,
            // The secret of a link is only in the browser that made it, and went with a sign-out. So another one is made instead.
            may: x.kind === 'payment' ? (['finish', 'drop'] as const) : (['drop'] as const),
            proof: null,
            ...('every' in x ? { every: x.every, each: [] } : {}),
          },
        ],
  );
}
/** When money went over by it, and which way. Null: none did, or nobody knows. A payment on its way counts, a link once it is collected. */
function wentBy(x: PayItem): { at: number; way: PayItem['way'] } | null {
  const went = (one: { readonly state: PayState; readonly waits?: PayItem['waits'] }): boolean =>
    one.state === 'arrived' || (one.state === 'on its way' && one.waits !== 'frozen');
  switch (x.kind) {
    case 'payment':
      return went(x) ? { at: x.at, way: x.way } : null;
    // Whoever is asked is the one who pays.
    case 'ask':
      return went(x) ? { at: x.at, way: x.way === 'in' ? 'out' : 'in' } : null;
    case 'link':
      return x.state === 'collected' ? { at: x.collectedAt ?? x.at, way: x.way } : null;
    case 'repeat': {
      const times = (x.each ?? []).flatMap((e) => (went(e) ? [e.came ?? e.at] : []));
      return times.length ? { at: Math.max(...times), way: x.way } : null;
    }
    case 'bill':
      return null;
  }
}
/** Everybody they had to do with, the last one first, by the name of today. `was` is of the last time only: whoever saw a new name once knows it. */
export function peopleOf(items: readonly PayItem[]): Payee[] {
  const all = new Map<string, Payee>(),
    // A link that was made long ago may be collected today, and a repeat goes on after it was made.
    met = items
      .flatMap((one) => (one.parts ? [one, ...one.parts] : [one]))
      .map((x) => ({ who: x.who, went: wentBy(x), at: x.at }))
      .sort((a, b) => (b.went?.at ?? b.at) - (a.went?.at ?? a.at));
  for (const { who: now, went } of met) {
    if (!now) continue;
    const key = now.handle.toLowerCase(),
      { lastPaid, lastGot, ...who } = all.get(key) ?? { ...now, lastPaid: null },
      got = lastGot ?? (went?.way === 'in' ? went.at : null);
    all.set(key, { ...who, lastPaid: lastPaid ?? (went?.way === 'out' ? went.at : null), ...(got === null ? {} : { lastGot: got }) });
  }
  return [...all.values()];
}
