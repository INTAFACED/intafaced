import type { PaymentState, Purchase, Why } from '@intafaced/get-paid-contract';

/**
 * The one place that says what everything is. It looks only at what was signed, at what the network shows now and at where somebody stands at the
 * door, never at what we said before. So a new block, one that is taken back and a restart are the same thing to it, and nothing has to be undone.
 *
 * No database, no network and no clock of its own: every time is the network's, in seconds.
 */
export interface Paying {
  readonly id: string;
  readonly n: number;
  readonly units: bigint;
  /** Null: it buys a thing and not a time. */
  readonly covers: { readonly from: bigint; readonly until: bigint } | null;
  readonly validAfter: bigint;
  readonly validBefore: bigint;
  readonly signed: boolean;
  /** Nobody has said yet whether its wallet can promise it: what is only asked for lets nobody in and is never sent. */
  readonly asks: boolean;
  readonly stopAsked: boolean;
  readonly dead: boolean;
  readonly shortSince: bigint | null;
  /** Whoever pays has frozen everything, or nobody could say whether they have. */
  readonly paused: boolean;
  /** Nothing of theirs has held it back so far: the wallet had enough and nobody froze it. */
  readonly willing: boolean;
  /** We have handed it to the network at least once, so it can still arrive. */
  readonly wasSent: boolean;
  /** Its time ran out through no fault of theirs, and that is written down: the time it was for costs nothing. */
  readonly excused: boolean;
  /** It fell due while their account was frozen, and they haven't said yes to it again. */
  readonly skipped: boolean;
  /** Their own wallet sends it, and hasn't been asked to yet. */
  readonly unsent?: boolean;
  /** Their own wallet sends it, so handing it over says nothing about whether it left. */
  readonly ownSend?: boolean;
  readonly seen: 'paid' | 'stopped' | null;
  readonly outcome: 'paid' | 'stopped' | 'missed' | null;
}
export type SeatIs = 'none' | 'asked' | 'in' | 'out' | 'left' | 'refused';
export interface Case {
  readonly kind: 'once' | 'invoice' | 'member' | 'sale';
  /** What it costs now. */
  readonly units: bigint;
  readonly offer: 'open' | 'closed' | 'ended';
  /** Null: there is no group. False: the doorman can't work there. */
  readonly door: boolean | null;
  readonly seat: SeatIs;
  /** The chat has said so a moment ago. False: it hasn't answered for a while, so nobody is charged for standing there. */
  readonly seatSeen: boolean;
  /** Since when they are where they are. */
  readonly seatAt: bigint | null;
  /** Until when it costs nothing. */
  readonly freeUntil: bigint;
  /** Those days were a gift to somebody new. False: they had paid their leader for them before they came here. */
  readonly isTrial: boolean;
  readonly stopAsked: boolean;
  /** In order. */
  readonly payments: readonly Paying[];
  /** The money has still to come to an address of its own, and this is how long it is waited for. Null: whoever pays has it already. */
  readonly waitsUntil: bigint | null;
  /** So long after the paid time somebody stays, and so long a payment for the next one can still go. */
  readonly grace: bigint;
  /** So long somebody may be in while a wallet that was emptied can't pay for the first time. */
  readonly trust: bigint;
  /** Null: we can't see the network, so nothing is concluded. */
  readonly now: bigint | null;
}
export interface Verdict {
  /** The time that this is said for. Null: we can't see the network. */
  readonly at: bigint | null;
  readonly paidUntil: bigint | null;
  /** They are in until then at the latest, if nothing more is paid. Null: they aren't to be in at all. */
  readonly inUntil: bigint | null;
  readonly mayBeIn: boolean;
  /** To be sent now. */
  readonly send: ReadonlySet<string>;
  /** Signed, due and kept back, and why. */
  readonly held: ReadonlyMap<string, Why>;
  /** Will never be sent any more: whoever it was for has been put out. */
  readonly dies: ReadonlySet<string>;
  /** Of those: the ones whose time is theirs all the same, because it was us who didn't send them. */
  readonly excuses: ReadonlySet<string>;
  /** The next one that goes by itself. */
  readonly next: Paying | null;
  /** Signed for a day still to come, with what would hold it back if that day were now. Null: nothing would. */
  readonly later: ReadonlyMap<string, Why | null>;
  readonly state: Purchase['state'];
}

/** It came, and whoever paid had said yes to it here. What somebody sends by themselves buys nothing: nobody has let them have it at that price. */
export const landed = (p: Paying): boolean => p.signed && (p.outcome === 'paid' || (p.outcome === null && p.seen === 'paid'));
/** Signed, and we may still send it one day. */
const isOpen = (p: Paying): boolean => p.signed && !p.stopAsked && !p.dead && p.outcome === null && p.seen === null;
const alive = (p: Paying): boolean => isOpen(p) && !p.skipped;

export function judge(c: Case): Verdict {
  const { payments, now } = c;
  const member = c.kind === 'member';
  const paid = payments.filter(landed);
  // Nobody is in for having opened a link. Whoever was brought along, or has free days, begins with their yes.
  const freeUntil = payments.some((p) => p.signed && !p.asks) ? c.freeUntil : 0n;
  /** They had said yes and stood in the group, and nothing of theirs held it back. That it wasn't sent in time is ours, and nobody is put out for it. */
  const isOurs = (p: Paying): boolean =>
    now !== null &&
    member &&
    p.signed &&
    !p.stopAsked &&
    !c.stopAsked &&
    !p.dead &&
    !p.skipped &&
    p.seen === null &&
    (p.outcome === null || p.outcome === 'missed') &&
    now >= p.validBefore &&
    p.willing &&
    p.shortSince === null &&
    p.units <= c.units &&
    c.offer !== 'ended' &&
    (c.door === null || c.seat === 'in');
  // Only for who was in when it began: the time right before it was free, paid for or excused itself. After a month that they missed they are out, and
  // one that we were late for doesn't bring them back in, or charge them for those after it.
  const excused: Paying[] = [];
  let inFor = freeUntil;
  for (const p of payments) {
    if (!landed(p)) {
      if (!p.excused && !(p.covers !== null && p.covers.from <= inFor && isOurs(p))) continue;
      excused.push(p);
    }
    if (p.covers !== null && p.covers.until > inFor) inFor = p.covers.until;
  }
  /** Time that is theirs. */
  const had = [...paid, ...excused].flatMap((p) => p.covers ?? []);
  const last = had.reduce((a, { until }) => (a > until ? a : until), freeUntil);
  const paidUntil = last > 0n ? last : null;
  if (now === null)
    return {
      at: null,
      paidUntil,
      inUntil: null,
      mayBeIn: false,
      send: new Set(),
      held: new Map(),
      dies: new Set(),
      excuses: new Set(),
      next: null,
      later: new Map(),
      state: 'unclear',
    };

  if (c.waitsUntil !== null && paid.length === 0) return waiting(c.waitsUntil, now);

  // The first payment is a promise while its time lasts: it is taken once they are in. Only the very first can be one: whoever never came or never had
  // the money isn't let in, and charged, by a later month that they signed at the same time.
  // Without free days it was made out for now. Where that still seems to lie ahead, another service of ours was some seconds faster.
  const [first] = payments;
  const isNew = paid.length + excused.length === 0 && freeUntil <= now;
  const promise = isNew && first && alive(first) && !first.asks && now < first.validBefore ? first : undefined;
  const never = isNew && first !== undefined && first.signed && promise === undefined && first.validAfter < now;
  const cheated = promise?.shortSince != null && now >= promise.shortSince + c.trust;
  const over = c.offer === 'ended';

  const stays: bigint[] = [];
  // The grace is for whoever has paid before. After free days an empty wallet gets no more time than without them.
  const isUnpaid = c.isTrial && had.length === 0 && first !== undefined && first.shortSince !== null && !first.skipped;
  const grace = c.stopAsked || over || isUnpaid ? 0n : c.grace;
  if (paidUntil !== null && paidUntil + grace > now) stays.push(paidUntil + grace);
  if (promise && !cheated && !over && !c.stopAsked)
    stays.push(promise.shortSince === null ? promise.validBefore : promise.shortSince + c.trust);
  const inUntil = member && stays.length > 0 ? stays.reduce((a, b) => (a > b ? a : b)) : null;
  const mayBeIn = inUntil !== null;

  const send = new Set<string>();
  const held = new Map<string, Why>();
  const dies = new Set<string>();
  const later = new Map<string, Why | null>();
  const whyNot = (p: Paying, isDue: boolean): Why | null => {
    if (!member) return null;
    if (p.units > c.units) return 'price';
    if (c.door === null) return null;
    if (!c.door || (isDue && c.seat === 'in' && !c.seatSeen)) return 'door';
    return c.seat === 'in' ? null : c.seat === 'left' ? 'left' : 'seat';
  };
  for (const p of payments) {
    // It waits for a new yes for as long as they stay in without it. The first one of all bought nothing yet, so then they buy it again.
    if (isOpen(p) && p.skipped && (!mayBeIn || over || c.stopAsked || now >= p.validBefore)) dies.add(p.id);
    if (!alive(p)) continue;
    if (p.asks && now < p.validBefore && !over && !c.stopAsked) {
      held.set(p.id, 'paused');
      continue;
    }
    // One month is paid once. After one of them came in, whatever else covers the same time isn't sent.
    const { covers } = p;
    const isPaid = covers !== null && !excused.includes(p) && had.some((q) => q.from < covers.until && covers.from < q.until);
    if (p.validAfter >= now) {
      if (!isPaid && !over && !c.stopAsked) later.set(p.id, whyNot(p, false));
      continue;
    }
    // Its time is over, or whoever it was for is out: nobody is charged for a door that is shut to them, not even when they have money again. Nor is one
    // sent again that had arrived when they said stop, and that the network has taken back since.
    if (now >= p.validBefore || over || c.stopAsked || (member && !mayBeIn) || isPaid) {
      dies.add(p.id);
      continue;
    }
    const why = whyNot(p, true);
    if (why === null) send.add(p.id);
    else held.set(p.id, why);
  }

  const next = over || c.stopAsked || never ? null : (payments.find((p) => alive(p) && !dies.has(p.id) && p.validAfter >= now) ?? null);
  const excuses = new Set(excused.flatMap((p) => (p.excused ? [] : [p.id])));
  return { at: now, paidUntil, inUntil, mayBeIn, send, held, dies, excuses, next, later, state: stateOf(now) };

  /** Signed for an empty address. Nobody is in for it, nothing of it is sent, and when nothing comes it was never anything. */
  function waiting(until: bigint, at: bigint): Verdict {
    const [one] = payments;
    const goes = one !== undefined && at < until && c.offer !== 'ended' && !c.stopAsked;
    const waits = goes && alive(one);
    const isNew = goes && !one.signed && one.outcome === null;
    return {
      at,
      paidUntil: null,
      inUntil: null,
      mayBeIn: false,
      send: new Set(),
      held: new Map(waits ? [[one.id, member && one.units > c.units ? ('price' as const) : ('funds' as const)]] : []),
      dies: new Set(waits ? [] : payments.filter(isOpen).map((p) => p.id)),
      excuses: new Set(),
      next: null,
      later: new Map(),
      state: waits ? 'to_fund' : isNew ? 'to_sign' : 'over',
    };
  }
  function stateOf(at: bigint): Purchase['state'] {
    const signed = payments.some((p) => p.signed || p.seen !== null || p.outcome !== null);
    if (!signed) return first === undefined || (first.outcome === null && at < first.validBefore && !over) ? 'to_sign' : 'over';
    if (paid.length === 0 && first?.asks && held.has(first.id)) return 'paused';
    const due = payments.find((p) => send.has(p.id));
    if (!member) return paid.length > 0 ? 'on' : due === undefined ? 'over' : due.paused ? 'paused' : 'going';
    if (paidUntil !== null && paidUntil > at) return c.stopAsked || over ? 'ends' : 'on';
    if (promise && mayBeIn) {
      const why = held.get(promise.id);
      // They signed more than it costs now, so nothing goes until they have signed the lower price, wherever they stand.
      if (why === 'price') return 'short';
      if (why !== undefined) return why === 'door' && c.seat === 'in' ? 'paused' : 'door';
      return promise.paused ? 'paused' : 'going';
    }
    // Between two months the next one is on its way. What we keep back ourselves, or what a freeze keeps back, is never called a wallet that is short.
    if (mayBeIn) {
      if (due) return due.paused ? 'paused' : due.shortSince === null ? 'going' : 'short';
      return payments.some((p) => held.get(p.id) === 'door') ? 'paused' : 'short';
    }
    return 'over';
  }
}

/** What one payment is, for whoever may see it. */
export function stateOfPayment(
  p: Paying,
  { verdict, now, sends }: { verdict: Pick<Verdict, 'held' | 'dies' | 'excuses' | 'send'>; now: bigint | null; sends: boolean },
): { readonly state: PaymentState; readonly why: Why | null } {
  const say = (state: PaymentState, why: Why | null = null) => ({ state, why });
  // Its time is over in the newest block. Until that block is there for good the network could still turn back to before it.
  if (p.outcome !== 'paid' && p.seen === null && (p.excused || verdict.excuses.has(p.id)))
    return say(p.outcome === null ? 'stopping' : 'missed', 'ours');
  if ((p.outcome === 'paid' || p.seen === 'paid') && !p.signed) return say(p.outcome === 'paid' ? 'paid' : 'arrived', 'stray');
  if (p.outcome !== null) return say(p.outcome, p.skipped && p.outcome === 'missed' ? 'frozen' : null);
  // Nobody signed it, so there is nothing to take back, stopped or not.
  if (!p.signed && p.seen === null) return say('to_sign');
  if (now === null) return say('unclear');
  if (p.seen === 'paid') return say('arrived');
  if (p.seen === 'stopped') return say('stopping');
  // Their own wallet had until now to send it, and the network has seen nothing. So nobody is told that it was sent.
  const ranOut = p.ownSend === true && now >= p.validBefore;
  if (p.stopAsked || p.dead || verdict.dies.has(p.id)) return say('stopping', p.wasSent && !ranOut ? 'sent' : p.skipped ? 'frozen' : null);
  if (p.skipped) return say('to_sign', 'frozen');
  // Signed for later isn't agreed to yet either, and then it may never go.
  if (p.validAfter >= now) return say('planned', p.asks ? 'paused' : null);
  const why = verdict.held.get(p.id);
  if (why !== undefined) return say('held', why);
  if (p.paused) return say('held', 'paused');
  if (p.shortSince !== null) return say('held', 'money');
  if (p.unsent) return say('held', 'yours');
  return sends ? say('sending') : say('held', 'service');
}
