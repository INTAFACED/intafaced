import { AHEAD_DAYS, MOST_MONTHS } from '@intafaced/get-paid-contract';
import type {
  Ahead,
  Back,
  Came,
  Group,
  Member,
  Morning,
  MovedFor,
  Needs,
  Offer,
  OwnAddress,
  Page,
  Payment,
  Purchase,
  Seat,
  Trading,
  Why,
  Undone,
} from '@intafaced/get-paid-contract';
import type { App } from './app.js';
import { nowOf, sees } from './app.js';
import { stateOfPayment, type Verdict } from './judge.js';
import { sumOf, toAmount } from './money.js';
import { LASTS } from './months.js';
import { handsOf, likelyFor } from './by-hand.js';
import { paidIntoOf } from './paid-into.js';
import type { Row, Who } from './people.js';
import { saidNo } from './promises.js';
import { freeAt, liesNow } from './purse.js';
import { takenNow } from './taken.js';
import { EXAMPLE_TRADING } from './trading.js';
import {
  CANCELLED,
  caseOf,
  cameUnits,
  dueAfter,
  groupBy,
  canStopHere,
  isDearer,
  isGone,
  isIn,
  isOurs,
  isUndone,
  isNearEnd,
  isOnlyOnce,
  isProven,
  isSaid,
  isSkipped,
  isSold,
  isStray,
  isToSend,
  isTrial,
  isUnsigned,
  NOBODY,
  payingOf,
  priceOf,
  said,
  verdictOn,
  wholes,
  type GroupRow,
  type OfferRow,
  type PaymentRow,
  type Whole,
  notOnlyOpened,
  unfunded,
} from './rows.js';

export const iso = (seconds: bigint): string => new Date(Number(seconds) * 1000).toISOString();
const isoOr = (seconds: bigint | null): string | null => (seconds === null ? null : iso(seconds));
const DAY_MS = 86_400_000;

export function transactionOf(app: App, tx: `0x${string}` | null): Payment['transaction'] {
  const { explorer } = app.network.at;
  return tx === null ? null : { hash: tx, url: explorer === null ? null : `${explorer.replace(/\/$/, '')}/tx/${tx}` };
}
/** Handed to our own network by our sender, which took it. A wallet can have sent one to another network under the same name, so its word doesn't count. */
const isOut = (b: PaymentRow): boolean => !b.own_send && b.sent_tx !== null && b.problem === null;
/** So much of a payment went back, and so much is on its way back. */
function backsOf(pay: PaymentRow, backs: readonly PaymentRow[]) {
  const mine = backs.filter((b) => b.back_of === pay.id);
  const open = mine.filter((b) => !isIn(b) && !isGone(b) && b.signature !== null);
  const own = open.filter((b) => b.own_send);
  const alive = open.filter((b) => (b.own_send ? isToSend(b) : isOurs(b) && !isOut(b)));
  const there = mine.filter(isIn);
  return {
    back: sumOf(there.map(cameUnits)),
    coming: sumOf(open.filter(isOut).map((b) => BigInt(b.units))),
    // Signed, and our network hasn't got it. Nobody is told that it is on its way before, and it goes back nowhere else meanwhile.
    kept: sumOf(open.filter((b) => !isOut(b)).map((b) => BigInt(b.units))),
    own: own.findLast(isToSend) ?? own.at(-1) ?? null,
    /** Signed, and it leaves by our sender or after the payment is there for good. Until the payment is, its seller can take it back. */
    waiting: alive.filter((b) => pay.outcome === null || !b.own_send),
    agreed: sumOf(alive.map((b) => BigInt(b.units))),
    backByUs: alive.every((b) => !b.own_send),
    // Only what nothing can take back has reached them, and a second part isn't there because the first one is.
    backAt: there.every((b) => b.outcome === 'paid')
      ? isoOr(there.map((b) => b.seen_at).reduce((a, b) => (a === null || (b !== null && b > a) ? b : a), null))
      : null,
  };
}

function paymentOf(app: App, p: PaymentRow, { verdict, backs }: { verdict: Verdict; backs: readonly PaymentRow[] }): Payment {
  const byCard = p.how === 'card';
  const { state, why } = stateOfPayment(payingOf(p), {
    verdict,
    now: byCard ? 1n : verdict.at,
    sends: byCard || p.own_send || p.agreed || app.sends === 'on',
  });
  const { back, coming, backAt, agreed, backByUs } = backsOf(p, backs);
  return {
    id: p.id,
    how: p.how,
    n: p.n,
    amount: toAmount(isIn(p) ? cameUnits(p) : BigInt(p.units)),
    state,
    why,
    final: p.outcome !== null,
    ...(isUndone(p) ? { undone: true as const } : {}),
    ...(p.declined_at !== null && p.outcome === null && p.seen === null ? { refused: true as const } : {}),
    startsAt: iso(p.valid_after === 0n ? BigInt(Math.floor(p.created_at.getTime() / 1000)) : p.valid_after + 1n),
    payBefore: iso(p.valid_before),
    covers: p.covers_from === null || p.covers_until === null ? null : { from: iso(p.covers_from), until: iso(p.covers_until) },
    transaction: transactionOf(app, p.seen_tx),
    paidAt: isIn(p) ? isoOr(p.seen_at) : null,
    back: toAmount(back),
    backComing: toAmount(coming),
    backAt,
    ...(isIn(p) && agreed > 0n ? { backAgreed: toAmount(agreed), ...(backByUs ? { backByUs: true as const } : {}) } : {}),
    ...finalIn(app, p),
  };
}
/**
 * About how many seconds the network needs until nothing can take a block back. Null: nobody can say. Where time stands still while nobody waits (`keepTime`)
 * the age of the final block says nothing, and what counts is how many blocks are still to be made, one a round and never two in a second.
 */
function finalLag(app: App): bigint | null {
  const { head, practice, settings } = app;
  const now = nowOf(app);
  if (head === null || now === null) return null;
  if (practice === null) return now - head.final.time;
  return BigInt(Math.ceil((Number(head.block - head.final.number) * Math.max(1_000, settings.GET_PAID_POLL_MS)) / 1000));
}
/** About when nothing can undo it any more: the network is as far behind with that now as it will be then. Left out: it is so already, or nobody can say. */
function finalIn(app: App, p: PaymentRow): { readonly finalAt?: string } {
  const now = nowOf(app);
  const lag = finalLag(app);
  if (p.outcome !== null || p.seen !== 'paid' || p.seen_at === null || now === null || lag === null) return {};
  const at = p.seen_at + lag;
  return { finalAt: iso(at > now + SOON ? at : now + SOON) };
}
/** It is never said to be over already while it isn't. */
const SOON = 30n;

/** Why something to give back was given up before it left. It is given back anew, or not at all. */
const GIVEN_UP: ReadonlyMap<string | null, { readonly why: 'frozen' | null; readonly words: string }> = new Map([
  ['money.frozen', { why: 'frozen', words: 'your account was frozen' }],
  [CANCELLED, { why: null, words: 'you cancelled it' }],
  ['money.off', { why: null, words: 'you had stopped payments from your wallet' }],
]);
const givenUp = (b: PaymentRow) => (b.dead_at !== null && b.signature === null && b.seen === null ? GIVEN_UP.get(b.no_code) : undefined);
/** Money that goes back waits until the payment itself is there for good. Otherwise the network could take the one back and keep the other. */
export async function backOf(app: App, b: PaymentRow, pay: PaymentRow): Promise<Back> {
  const [who] = await app.sql<{ name: string }[]>`SELECT name FROM members WHERE id = ${b.member_id}`;
  // Something else that was signed from the seller's wallet contradicts itself. Then it isn't the payment that this waits for.
  const isContradicted = pay.outcome === 'paid' && b.asks && b.no_code === 'money.wallet_held';
  // svc-money has to see for itself that the payment is there for good, a moment after we do.
  const waits = pay.outcome !== 'paid' || (b.asks && b.problem === null);
  const kept = givenUp(b);
  const said = kept
    ? { state: 'stopped' as const, why: kept.why }
    : stateOfPayment(payingOf(b), {
        verdict: {
          held: new Map(waits ? [[b.id, isContradicted ? ('paused' as const) : ('final' as const)]] : []),
          dies: new Set(isGone(pay) ? [b.id] : []),
          excuses: new Set(),
          send: new Set(),
        },
        now: nowOf(app),
        sends: b.own_send || app.sends === 'on',
      });
  return {
    id: b.given ?? b.id,
    payment: pay.id,
    amount: toAmount(isIn(b) ? cameUnits(b) : BigInt(b.units)),
    to: who?.name ?? NOBODY,
    ...said,
    final: b.outcome !== null,
    transaction: transactionOf(app, b.seen_tx),
    createdAt: b.created_at.toISOString(),
  };
}

export async function groupOf(app: App, g: GroupRow): Promise<Group> {
  const chat = app.chats.get(g.chat);
  const waits = g.chat_id === null;
  return {
    id: g.given,
    chat: g.chat,
    title: g.title,
    state: waits ? 'waits' : g.trouble === null ? 'ready' : 'trouble',
    says: g.trouble,
    // While the chat doesn't answer, the rest of the page still does.
    // Discord lets a bot in only by its own link, so it is needed again when somebody has taken it out.
    door: chat && (waits || (g.chat === 'discord' && g.trouble !== null)) ? await chat.bringDoor(g.code).catch(() => null) : null,
    channelDoor: waits && chat && g.chat === 'telegram' ? await chat.door(g.code).catch(() => null) : null,
    createdAt: g.created_at.toISOString(),
  };
}

/**
 * The seller signs what goes back, and that names the exact amount and the wallet it goes to. Whoever hands it to the network can change none of it, so
 * ours does where we have a sender, which pays the fee and holds nobody's money. Only without one the seller's own wallet has to send it too.
 */
export const sellerSends = ({ settings, sends }: App): boolean => settings.GET_PAID_SENDS === 'buyer' && sends === null;
/** Whoever pays this without an account sends it themselves. Later months are only ever ours to send: nobody opens their wallet for each. */
export const theySend = ({ settings }: App, { kind }: Pick<OfferRow, 'kind'>): boolean =>
  settings.GET_PAID_SENDS === 'buyer' && kind !== 'member';

export function shutOf(
  app: App,
  offer: OfferRow,
  { group, paid, paused }: { group: Pick<GroupRow, 'chat_id' | 'trouble'> | null; paid: 'paid' | 'busy' | null; paused: boolean },
): Page['shut'] {
  if (isOnlyOnce(offer) && paid === 'paid') return paid;
  // Also while somebody has signed it and hasn't sent it: nothing goes to the old wallet any more.
  if (offer.state !== 'ended' && offer.moved_at !== null) return 'moved';
  if (offer.state !== 'ended' && paused) return 'paused';
  if (isOnlyOnce(offer) && paid !== null) return paid;
  if (offer.state !== 'open') return offer.state;
  if (offer.due_at !== null && offer.due_at.getTime() <= Date.now()) return 'overdue';
  if (group !== null && (group.chat_id === null || group.trouble !== null)) return 'door';
  return (app.sends === 'on' || theySend(app, offer)) && sees(app) ? null : 'service';
}

interface Leader {
  readonly user_id: string;
  readonly handle: string | null;
  readonly since: Date;
}
async function leaders(app: App, offers: readonly OfferRow[]): Promise<(o: OfferRow) => Purchase['leader']> {
  const ids = [...new Set(offers.map((o) => o.owner))];
  const rows = ids.length === 0 ? [] : await app.sql<Leader[]>`SELECT user_id, handle, since FROM people WHERE user_id IN ${app.sql(ids)}`;
  const by = new Map(rows.map((r) => [r.user_id, r]));
  return (o) => ({
    handle: by.get(o.owner)?.handle ?? null,
    since: (by.get(o.owner)?.since ?? o.created_at).toISOString(),
    wallet: o.to_wallet,
    trading: null,
  });
}
const invoiceOf = (o: OfferRow) =>
  o.number === null || o.bill_to === null || o.lines === null || o.due_at === null
    ? null
    : { number: o.number, to: o.bill_to, lines: o.lines, dueAt: o.due_at.toISOString() };

const networkOf = ({ network: { at }, settings }: App) => ({
  name: at.name,
  chainId: at.chainId,
  token: at.token,
  coin: settings.GET_PAID_COIN,
});
/** Whoever pays a bill or stands at a till isn't choosing somebody by how they trade. */
async function tradingOf({ trading, practice }: App, { kind, code, owner }: OfferRow): Promise<Trading | null> {
  if (trading === null || kind === 'invoice' || kind === 'sale') return null;
  return practice !== null && practice.example === code ? EXAMPLE_TRADING : trading.of(owner);
}
type Held = Pick<Page, 'shut' | 'busyUntil' | 'freeAt' | 'opensAt'>;
/**
 * What is sold once and held by a payment of somebody: until when, and from about when the next one can pay. What may be out on the network holds it until
 * the end of its time is there for good (`taken.ts`). A sale that has run out by then is paid by nobody any more.
 */
async function heldBy(app: App, offer: OfferRow): Promise<Held> {
  const { refusedUntil, busy } = await takenNow(app.sql, offer);
  const now = nowOf(app);
  const held: Held = { shut: 'busy', busyUntil: null, freeAt: null, opensAt: null };
  const isPastDue = (at: bigint): boolean => offer.due_at !== null && Number(at) >= Math.floor(offer.due_at.getTime() / 1000);
  if (refusedUntil !== null) return isPastDue(refusedUntil) ? { ...held, shut: 'overdue' } : { ...held, freeAt: iso(refusedUntil) };
  if (busy === null) return held;
  const { until, theirs } = busy;
  const isOver = now !== null && now >= until;
  const lag = finalLag(app);
  const opens = lag === null ? null : until + lag;
  if (isOver && opens !== null && isPastDue(opens)) return { ...held, shut: 'overdue' };
  return {
    ...held,
    busyUntil: theirs && !isOver ? iso(until) : null,
    opensAt: opens !== null && (theirs || isOver) && !isPastDue(opens) ? iso(opens) : null,
  };
}
export async function pageOf(
  app: App,
  offer: OfferRow,
  { group, shut, backTo }: { group: GroupRow | null; shut: Page['shut']; backTo: Page['backTo'] },
): Promise<Page> {
  const leader = await leaders(app, [offer]);
  const held = shut === 'busy' ? await heldBy(app, offer) : { shut, busyUntil: null, freeAt: null, opensAt: null };
  return {
    code: offer.code,
    kind: offer.kind,
    title: offer.title,
    amount: toAmount(BigInt(offer.units)),
    every: offer.every,
    freeDays: offer.free_days,
    months: offer.kind === 'member' ? MOST_MONTHS : 1,
    leader: { ...leader(offer), trading: await tradingOf(app, offer) },
    group: group === null ? null : { chat: group.chat, title: group.title, ready: group.chat_id !== null && group.trouble === null },
    invoice: invoiceOf(offer),
    shop: offer.shop,
    dueAt: offer.due_at?.toISOString() ?? null,
    backTo,
    ...held,
    sends: theySend(app, offer) ? 'buyer' : 'us',
    signed: offer.signed,
    network: networkOf(app),
    practice: app.practice !== null,
  };
}

async function seatOf(app: App, { member, group }: Whole, verdict: Verdict): Promise<Seat | null> {
  if (group === null) return null;
  const chat = app.chats.get(group.chat);
  const base = { chat: group.chat, title: group.title };
  if (member.seat === 'in' || member.seat === 'refused') return { ...base, state: member.seat, door: null };
  if (member.seat !== 'left' && !verdict.mayBeIn) return { ...base, state: 'out', door: null };
  const known = member.account !== null;
  // Where they ask in the chat itself, its own link does once they are known. Otherwise only their yes brings them in, each time anew.
  const byLink = known && !chat?.comes;
  const door = !verdict.mayBeIn ? null : byLink ? group.link : ((await chat?.door(member.door).catch(() => null)) ?? null);
  return { ...base, state: member.seat === 'left' ? 'left' : known ? 'ask' : 'link', door };
}

/** The address that their page made for it: what lies there, what has still to come, and what is left. */
async function addressOf(app: App, w: Whole, { state, next }: { state: Purchase['state']; next: bigint }): Promise<OwnAddress | null> {
  const { member, payments, rests } = w;
  // What a wallet has is nobody's to read here who merely names it.
  if (!member.by_address || member.wallet === null || !isProven(w)) return null;
  const at = await liesNow(app, member.wallet);
  const first = state === 'to_fund' ? payments[0] : undefined;
  const wants = first ? BigInt(first.units) : next;
  const none = { held: new Map(), dies: new Set<string>(), excuses: new Set<string>(), send: new Set<string>() };
  return {
    wallet: member.wallet,
    has: at && toAmount(at.has),
    misses: at === null || at.has >= wants ? '0' : toAmount(wants - at.has),
    until: first ? isoOr(caseOf(w, null).waitsUntil) : null,
    rest: at === null ? '0' : toAmount(await freeAt(app.sql, member.wallet, at)),
    sent: rests
      .filter((p) => p.signature !== null)
      .reverse()
      .map((p) => ({
        id: p.id,
        to: p.to_wallet ?? '',
        amount: toAmount(BigInt(p.units)),
        ...stateOfPayment(payingOf(p), { verdict: none, now: nowOf(app), sends: app.sends === 'on' }),
        final: p.outcome !== null,
        transaction: transactionOf(app, p.seen_tx),
      })),
  };
}

/**
 * What went back of a payment, as far as whoever bought with it may know. Paid with somebody else's card it went to that card's owner, who alone reads of
 * it (`movedOf`).
 */
export const backsToBuyer = ({ back_to }: Pick<PaymentRow, 'back_to'>, backs: readonly PaymentRow[]): readonly PaymentRow[] =>
  back_to === null ? backs : [];
export async function purchasesOf(app: App, all: readonly Whole[]): Promise<Purchase[]> {
  const leader = await leaders(
    app,
    all.map((w) => w.offer),
  );
  const now = nowOf(app);
  return Promise.all(
    all.map(async (w): Promise<Purchase> => {
      const { member, offer, payments, backs } = w;
      const verdict = verdictOn(app, w);
      const seat = await seatOf(app, w, verdict);
      const { next } = verdict;
      const price = priceOf(w);
      // Whoever was brought is in already, and has still to sign for the time after the day they have paid for.
      const state = verdict.state !== 'over' && isUnsigned(w) ? 'to_sign' : verdict.state;
      const running = state !== 'over' && state !== 'to_sign' && member.stop_asked_at === null && offer.state !== 'ended';
      const skipped = running && payments.some(isSkipped);
      const cheaper = running && payments.some((p) => isDearer(p, price));
      const again = running && now !== null && isNearEnd(w, now);
      const soon = next !== null && now !== null && next.validAfter - now <= LASTS[offer.every ?? 'month'].soon;
      const due = payments.find((p) => verdict.send.has(p.id) && !isIn(p));
      const wants = due ? BigInt(due.units) : (next?.units ?? 0n);
      const can: Purchase['can'] = [];
      if (state === 'to_sign') can.push('sign');
      if (running && canStopHere(w)) can.push('stop');
      if (running && now !== null && payments.some((p) => isToSend(p) && p.valid_before > now)) can.push('send');
      if (skipped || cheaper || again) can.push('renew');
      if (running && member.seat === 'left') can.push('stay');
      if (running && (seat?.state === 'ask' || (seat?.state === 'left' && seat.door !== null))) can.push('door');
      return {
        id: member.given,
        code: offer.code,
        title: offer.title,
        kind: offer.kind,
        leader: leader(offer),
        amount: toAmount(price),
        every: offer.every,
        state,
        paidUntil: isoOr(verdict.paidUntil),
        outAt: ['short', 'paused', 'ends'].includes(verdict.state) ? isoOr(verdict.inUntil) : null,
        next:
          next === null || now === null
            ? null
            : {
                at: iso(next.validAfter + 1n),
                amount: toAmount(next.units < price ? next.units : price),
                soon,
              },
        // Whoever has left is asked first whether they want to go on at all.
        asks: running && member.seat === 'left' ? 'stop' : skipped ? 'skipped' : cheaper ? 'cheaper' : again ? 'again' : null,
        off: '0',
        freeDays: isTrial(w) ? offer.free_days : 0,
        refused: state === 'to_sign' ? (saidNo(payments.find((p) => p.signature === null)?.no_code ?? null)?.message ?? null) : null,
        seat,
        payments: payments.map((p) => paymentOf(app, p, { verdict, backs: backsToBuyer(p, backs) })),
        address: await addressOf(app, w, { state, next: wants }),
        can,
        createdAt: member.created_at.toISOString(),
      };
    }),
  );
}
export async function purchaseOf(app: App, whole: Whole): Promise<Purchase> {
  const [one] = await purchasesOf(app, [whole]);
  if (!one) throw new Error('a purchase without a view');
  return one;
}

export function memberOf(app: App, w: Whole): Member {
  const { member, offer, group, payments, backs } = w;
  const verdict = verdictOn(app, w);
  // Until somebody has signed for the place, it still waits for whom the leader brought, whoever has opened its link.
  const waits = member.brought && isUnsigned(w);
  const now = nowOf(app);
  const isPast = now !== null && member.free_until <= now;
  return {
    id: member.id,
    offer: offer.given,
    name: member.name,
    brought: member.brought,
    // That somebody froze their account, or that we can't ask, is theirs to know. Their leader sees that it hasn't come.
    state: waits
      ? isPast
        ? 'over'
        : 'to_sign'
      : verdict.state === 'paused'
        ? verdict.paidUntil === null
          ? 'going'
          : 'short'
        : verdict.state,
    seat:
      group === null
        ? null
        : member.seat === 'none' || member.seat === 'asked'
          ? verdict.mayBeIn
            ? member.account === null
              ? 'link'
              : 'ask'
            : 'out'
          : member.seat,
    paidUntil: isoOr(waits ? member.free_until : verdict.paidUntil),
    outAt: now !== null && verdict.paidUntil !== null && verdict.paidUntil <= now ? isoOr(verdict.inUntil) : null,
    invite: waits ? member.invite : null,
    // A month that nobody has signed, or whose time is far, isn't the leader's money and isn't shown as if it were.
    payments: payments
      .filter((p) => isSold(p) || (p.signature !== null && now !== null && dueAfter(p) < now))
      .map((p) => paymentOf(app, p, { verdict, backs }))
      .map((p) => (p.why === 'paused' || p.why === 'frozen' ? { ...p, state: p.state === 'to_sign' ? 'held' : p.state, why: null } : p)),
    joinedAt: member.created_at.toISOString(),
  };
}
const isMember = (app: App, w: Whole): boolean => w.offer.kind === 'member' && !['over', 'to_sign'].includes(verdictOn(app, w).state);

export async function offerViews(app: App, offers: readonly OfferRow[], known?: readonly Whole[]): Promise<Offer[]> {
  if (offers.length === 0) return [];
  const all =
    known ??
    (await wholes(
      app.sql,
      app.sql`m.offer_id IN ${app.sql(offers.map((o) => o.id))} AND NOT ${unfunded(app.sql)} AND ${notOnlyOpened(app.sql)}`,
      5_000,
    ));
  const ids = offers.flatMap((o) => o.group_id ?? []);
  const groups = ids.length === 0 ? [] : await app.sql<GroupRow[]>`SELECT * FROM groups WHERE id IN ${app.sql(ids)}`;
  const views = new Map(await Promise.all(groups.map(async (g) => [g.id, await groupOf(app, g)] as const)));
  return offers.map((o): Offer => {
    const mine = all.filter((w) => w.offer.id === o.id);
    const came = mine.flatMap((w) => w.payments.filter(isSold));
    const sold = new Set(came.map((p) => p.id));
    const back = mine.flatMap((w) => w.backs.filter((b) => isIn(b) && b.back_of !== null && sold.has(b.back_of)));
    const invoice = invoiceOf(o);
    return {
      id: o.given,
      code: o.code,
      kind: o.kind,
      title: o.title,
      amount: toAmount(BigInt(o.units)),
      every: o.every,
      freeDays: o.free_days,
      group: o.group_id === null ? null : (views.get(o.group_id) ?? null),
      state: o.state,
      invoice: invoice === null ? null : { ...invoice, paid: came.length > 0 },
      shop: o.shop,
      dueAt: o.due_at?.toISOString() ?? null,
      paid: isOnlyOnce(o) && came.length > 0,
      wallet: o.to_wallet,
      signed: o.signed !== null,
      ...(o.moved_at === null ? {} : { moved: true as const }),
      members: o.kind === 'member' ? mine.filter((w) => isMember(app, w)).length : mine.filter((w) => w.payments.some(isSold)).length,
      got: toAmount(sumOf(came.map(cameUnits)) - sumOf(back.map(cameUnits))),
      createdAt: o.created_at.toISOString(),
    };
  });
}

interface Line {
  readonly w: Whole;
  readonly p: PaymentRow;
  readonly at: bigint;
  readonly back: bigint;
  readonly coming: bigint;
  /** Signed for a refund that their own wallet still has to send. */
  readonly kept: bigint;
  readonly own: PaymentRow | null;
  readonly waiting: readonly PaymentRow[];
  readonly backAt: string | null;
}
export const cameTo = (w: Whole): Line[] =>
  w.payments.flatMap((p) => (isIn(p) && p.seen_at !== null ? [{ w, p, at: p.seen_at, ...backsOf(p, w.backs) }] : []));
function toSendOf(app: App, own: PaymentRow | null): Came['toSend'] {
  if (own === null) return null;
  const now = nowOf(app);
  return {
    back: own.given ?? own.id,
    amount: toAmount(BigInt(own.units)),
    until: iso(own.valid_before),
    over: !isToSend(own) || (now !== null && own.valid_before <= now),
    ...(own.from_wallet === null ? {} : { from: own.from_wallet }),
  };
}
export const cameOf = (app: App, { w, p, at, back, coming, kept, own, waiting, backAt }: Line): Came => ({
  id: p.id,
  member: w.member.id,
  from: w.member.name,
  how: p.how,
  // With a shared card it is its owner's: that is where the dollars came from, and where a refund goes.
  wallet: p.back_to ?? p.from_wallet,
  ref: p.ref,
  for: w.offer.title,
  kind: w.offer.kind,
  web: w.offer.web === true,
  till: w.offer.shop !== null && w.offer.web !== true,
  code: w.offer.code,
  amount: toAmount(cameUnits(p)),
  back: toAmount(back),
  backComing: toAmount(coming),
  backAt,
  at: iso(at),
  stray: isStray(p),
  final: p.outcome !== null,
  ...(p.hand_tx === null ? {} : { byHand: true as const }),
  transaction: transactionOf(app, p.seen_tx),
  left: toAmount(cameUnits(p) - back - coming - kept),
  ...(sellerSends(app) && p.how === 'wallet' ? { ownBack: true as const } : {}),
  // Before the payment is there for good there is nothing to send, only what waits for that.
  toSend: own !== null && waiting.includes(own) ? null : toSendOf(app, own),
  ...(waiting.length === 0
    ? {}
    : {
        waiting: waiting.map((b) => ({
          back: b.given ?? b.id,
          amount: toAmount(BigInt(b.units)),
          ...(b.problem === 'money' ? { short: true as const } : {}),
        })),
      }),
  ...finalIn(app, p),
});

/** What had come and is gone again, the newest first: it stands in no list of what came, and its seller was told that it is paid. */
export const undoneOf = (app: App, all: readonly Whole[]): Undone[] =>
  all
    .flatMap(({ offer, payments }) => payments.flatMap((p) => (isUndone(p) && p.undone_at ? [{ offer, p, at: p.undone_at }] : [])))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map(({ offer, p, at }) => ({
      id: p.id,
      for: offer.title,
      kind: offer.kind,
      code: offer.code,
      amount: toAmount(BigInt(p.units)),
      at: at.toISOString(),
      again: p.outcome === null && p.stop_asked_at === null && p.dead_at === null && p.valid_before > (nowOf(app) ?? 0n),
    }));
const MOST_MOVED = 2_000;
/** The wallet of their account. Null: they have none, or nobody can say, and then a refund to it keeps its address. */
async function theirWallet({ sql, people }: App, who: Who): Promise<Row['wallet']> {
  const [known] = await sql<Pick<Row, 'wallet'>[]>`SELECT wallet FROM people WHERE user_id = ${who.id}`;
  return (
    known?.wallet ??
    (await people.me(who).then(
      ({ wallet }) => wallet,
      () => null,
    ))
  );
}
/**
 * What the newest transactions of this person were. Only one that somebody had said yes to here has a name, or whoever sends money by themselves would
 * have it stand as a sale. What goes back of a payment with a shared card is told to the card's owner, whose wallet it goes to, and not to whoever paid.
 */
export async function movedOf(app: App, who: Who): Promise<{ moved: MovedFor[] }> {
  const { sql } = app,
    me = who.id,
    wallet = await theirWallet(app, who);
  interface Found extends Pick<PaymentRow, 'id' | 'back_of' | 'units' | 'seen_units' | 'seen_at' | 'outcome'> {
    readonly hash: string;
    readonly back: boolean;
    readonly sells: boolean;
    /** They paid it themselves, with their own dollars. */
    readonly own: boolean;
    /** Something bought once, straight from a wallet. */
    readonly direct: boolean;
    readonly buyer: string;
    readonly seller: string | null;
    readonly title: string;
  }
  const rows = await sql<Found[]>`
    SELECT p.seen_tx AS hash, p.kind = 'back' AS back, o.owner = ${me} AS sells, m.name AS buyer,
      coalesce(o.shop, '@' || l.handle) AS seller, o.title,
      coalesce(m.user_id = ${me} AND paid.back_to IS NULL, false) AS own,
      p.kind = 'pay' AND p.how = 'wallet' AND NOT p.wallet_card AND o.kind <> 'member' AS direct,
      p.id, p.back_of, p.units, p.seen_units, p.seen_at, p.outcome
    FROM members m JOIN offers o ON o.id = m.offer_id JOIN payments p ON p.member_id = m.id LEFT JOIN people l ON l.user_id = o.owner
      LEFT JOIN payments paid ON paid.id = p.back_of
    WHERE (o.owner = ${me} OR (m.user_id = ${me} AND paid.back_to IS NULL) OR paid.back_to = ${wallet})
      AND p.kind IN ('pay', 'back') AND p.seen_tx IS NOT NULL AND ${said(sql)}
      AND (p.outcome = 'paid' OR (p.outcome IS NULL AND p.seen = 'paid'))
    ORDER BY p.seen_at DESC, p.id LIMIT ${MOST_MOVED}`;
  return {
    moved: rows.map(({ hash, back, sells, own, direct, buyer, seller, title, ...p }) => ({
      hash,
      did: sells ? (back ? 'gave_back' : 'sold') : back ? 'got_back' : 'bought',
      who: !sells ? seller : buyer === NOBODY ? null : buyer,
      for: title,
      ...(back && own && !sells && p.back_of !== null && p.seen_at !== null
        ? { back: { of: p.back_of, amount: toAmount(cameUnits(p)), at: iso(p.seen_at) } }
        : {}),
      ...(direct && own && !sells && p.seen_at !== null
        ? { paid: { id: p.id, amount: toAmount(cameUnits(p)), at: iso(p.seen_at), final: p.outcome !== null } }
        : {}),
    })),
  };
}
const QUARTER = 900n,
  MOST_GO = 50;
type Goes = Ahead['goes'][number];
/** Whoever has signed and is charged for none of it, and why. Trouble with the group itself isn't theirs, and stands at the group. */
const HELD: Partial<Record<Why, Goes['why']>> = { price: 'price', left: 'out', seat: 'out' };
/** What was signed for the days ahead and would be sent if its day were now, and whose time ends in them. */
export function aheadOf(judged: readonly { w: Whole; v: Verdict }[], now: bigint): Ahead {
  const until = now + BigInt(AHEAD_DAYS) * 86_400n;
  const days = new Map<bigint, { units: bigint; count: number }>();
  const goes: { readonly end: bigint; readonly one: Goes }[] = [];
  for (const { w, v } of judged) {
    const kept = w.member.free_until;
    // Their leader brought them, and they haven't said yes to anything yet.
    if (w.member.brought && isUnsigned(w) && w.offer.state !== 'ended' && kept > now && kept <= until)
      goes.push({ end: kept, one: { member: w.member.id, offer: w.offer.given, name: w.member.name, at: iso(kept), why: 'unsigned' } });
    if (w.offer.kind !== 'member' || !['on', 'going', 'door', 'short', 'paused', 'ends'].includes(v.state)) continue;
    const signed = w.payments.filter((p) => v.later.has(p.id));
    for (const p of signed) {
      const from = dueAfter(p) + 1n;
      if (from > until || v.later.get(p.id) !== null) continue;
      const at = from - (from % QUARTER);
      const day = days.get(at) ?? { units: 0n, count: 0 };
      days.set(at, { units: day.units + BigInt(p.units), count: day.count + 1 });
    }
    const held = signed[0] ? v.later.get(signed[0].id) : null;
    const why = v.state === 'ends' ? 'stopped' : signed.length === 0 ? 'unsigned' : held ? HELD[held] : undefined;
    if (why && v.paidUntil !== null && v.paidUntil > now && v.paidUntil <= until)
      goes.push({ end: v.paidUntil, one: { member: w.member.id, offer: w.offer.given, name: w.member.name, at: iso(v.paidUntil), why } });
  }
  goes.sort((a, b) => (a.end === b.end ? (a.one.member < b.one.member ? -1 : 1) : a.end < b.end ? -1 : 1));
  const all = [...days].sort(([a], [b]) => (a < b ? -1 : 1));
  return {
    until: iso(until),
    amount: toAmount(sumOf(all.map(([, d]) => d.units))),
    count: all.reduce((n, [, d]) => n + d.count, 0),
    days: all.map(([at, d]) => ({ at: iso(at), amount: toAmount(d.units), count: d.count })),
    goes: goes.slice(0, MOST_GO).map(({ one }) => one),
    more: Math.max(0, goes.length - MOST_GO),
  };
}
const MOST_CAME = 300,
  MOST_BUYS = 200,
  MOST_READ = 5_000;
/** What came, what of it was given back, and where the rest lies. */
function partsOf(lines: readonly Line[]) {
  const kept = (how: PaymentRow['how']) => sumOf(lines.filter(({ p }) => p.how === how).map(({ p, back }) => cameUnits(p) - back));
  return {
    got: sumOf(lines.map(({ p }) => cameUnits(p))),
    back: sumOf(lines.map(({ back }) => back)),
    wallet: kept('wallet'),
    spending: kept('card'),
  };
}
/** Everything in it is read from the same rows, so the sum on top is always the sum of its lines. */
export async function morningOf(app: App, me: string, since: Date): Promise<Morning> {
  const { sql } = app;
  const now = nowOf(app);
  const from = BigInt(Math.floor(since.getTime() / 1000));
  const [offers, groups, mine, bought] = await Promise.all([
    // A busy till would crowd out everything else they sell. Its sales stand in `came`.
    sql<OfferRow[]>`SELECT * FROM offers WHERE owner = ${me} AND kind <> 'sale' ORDER BY created_at DESC LIMIT 200`,
    sql<GroupRow[]>`SELECT * FROM groups WHERE owner = ${me} ORDER BY created_at DESC LIMIT 20`,
    wholes(sql, sql`o.owner = ${me} AND NOT ${unfunded(sql)} AND ${notOnlyOpened(sql)}`, MOST_READ),
    // Somebody who only looked at what to sign hasn't bought anything, and however often they looked, it crowds out nothing they pay for.
    wholes(
      sql,
      sql`m.user_id = ${me} AND EXISTS (SELECT 1 FROM payments p WHERE p.member_id = m.id AND p.kind = 'pay'
        AND (${said(sql)} OR p.seen IS NOT NULL OR p.outcome = 'paid'))`,
      MOST_BUYS,
    ),
  ]);
  const judged = mine.map((w) => ({ w, v: verdictOn(app, w) }));
  const lines = mine.flatMap(cameTo).filter(({ at }) => at >= from);
  lines.sort((a, b) => (a.at === b.at ? (a.p.id < b.p.id ? 1 : -1) : a.at < b.at ? 1 : -1));
  const came = lines.slice(0, MOST_CAME).map((line) => cameOf(app, line));
  const going = judged.flatMap(({ w, v }) => w.payments.filter((p) => v.send.has(p.id) && p.short_since === null));
  const unsure = lines.filter(({ p }) => p.outcome === null);
  const settles = app.head === null ? null : Number(app.head.time - app.head.final.time);
  const soon = (now ?? 0n) + 7n * 86_400n;
  const views = await offerViews(app, offers, mine);
  const members = judged.filter(({ w, v }) => w.offer.kind === 'member' && v.state !== 'to_sign' && v.state !== 'unclear');
  const running = members.filter(({ v }) => v.state !== 'over');
  // What went back again isn't theirs, so it isn't in it. A sum that misses somebody would be wrong, so then there is none.
  const parts = now === null || mine.length >= MOST_READ ? null : partsOf(lines);
  return {
    since: since.toISOString(),
    asOf: app.head === null ? null : iso(app.head.time),
    arrived: parts && toAmount(parts.wallet + parts.spending),
    parts: parts && {
      got: toAmount(parts.got),
      back: toAmount(parts.back),
      wallet: toAmount(parts.wallet),
      spending: toAmount(parts.spending),
    },
    coming:
      now === null
        ? null
        : {
            amount: toAmount(sumOf(going.map((p) => BigInt(p.units)))),
            count: going.length,
            certainIn: unsure.length === 0 && going.length === 0 ? null : settles,
          },
    came,
    more: lines.length - came.length,
    undone: undoneOf(app, mine).filter(({ at }) => Date.parse(at) >= since.getTime()),
    needs: [...needsOf(judged, { groups, lines }), ...(await byHandOf(app, me))],
    hands: await handsOf(app, me),
    short: judged
      .filter(({ v }) => v.state === 'short' && v.inUntil !== null)
      .map(({ w, v }) => ({
        member: w.member.id,
        name: w.member.name,
        amount: toAmount(priceOf(w)),
        until: iso(v.inUntil ?? 0n),
      })),
    ahead: now === null || mine.length >= MOST_READ ? null : aheadOf(judged, now),
    members: {
      now: running.length,
      fresh: running.filter(({ w }) => w.member.created_at >= since).length,
      left: members.filter(({ v }) => v.state === 'over' && (v.paidUntil ?? 0n) >= from).length,
      endsSoon: running.filter(({ v }) => v.next === null && v.paidUntil !== null && v.paidUntil < soon).length,
    },
    offers: views,
    groups: await Promise.all(groups.map((g) => groupOf(app, g))),
    chats: [...app.chats.keys()],
    buys: await purchasesOf(app, bought),
    practice: app.practice !== null,
    example: app.practice?.example ?? null,
    trading: (await app.trading?.read(me)) ?? null,
    paidInto: await paidIntoOf(app, me),
    network: networkOf(app),
  };
}

const byHandOf = async (app: App, me: string): Promise<Needs[]> =>
  (await likelyFor(app, me)).map((l) => ({
    what: 'by_hand',
    words: `$${toAmount(BigInt(l.units))} came from ${l.from.slice(0, 6)}…${l.from.slice(-4)} by transfer. Is it for “${l.title}”?`,
    payment: null,
    group: null,
    offer: l.offer,
  }));
function needsOf(
  judged: readonly { w: Whole; v: Verdict }[],
  { groups, lines }: { groups: readonly GroupRow[]; lines: readonly Line[] },
): Needs[] {
  const needs: Needs[] = [];
  for (const g of groups) {
    if (g.trouble === null) continue;
    const outside = judged.filter(
      ({ w, v }) => w.group?.id === g.id && v.mayBeIn && w.member.seat !== 'in' && w.member.buyer !== null,
    ).length;
    const waiting = outside === 0 ? '' : outside === 1 ? ' One person waits outside.' : ` ${outside} people wait outside.`;
    needs.push({ what: 'door', words: `${g.title ?? 'Your group'}: ${g.trouble}${waiting}`, payment: null, group: g.given });
  }
  for (const { w, p, back, coming, kept: ready } of lines) {
    // One that they only looked at, or cancelled, says nothing about what became of the others.
    const told = (b: PaymentRow) => b.no_code !== CANCELLED && (b.signature !== null || b.dead_at !== null);
    const last = w.backs.filter((b) => b.back_of === p.id && told(b)).at(-1);
    const kept =
      last &&
      (isGone(last) && last.signature !== null
        ? { words: last.own_send ? 'your wallet never sent it' : 'it couldn’t be sent in time' }
        : givenUp(last));
    if (kept && back + coming + ready < cameUnits(p))
      needs.push({
        what: 'back',
        words: `$${toAmount(BigInt(last.units))} didn’t go back to ${w.member.name}, because ${kept.words}. Give it back again if you still want to.`,
        payment: p.id,
        group: null,
      });
    if (isStray(p) && back + coming + ready < cameUnits(p))
      needs.push({
        what: 'stray',
        words: `${w.member.name} sent $${toAmount(cameUnits(p))} for “${w.offer.title}” by themselves, without buying it.`,
        payment: p.id,
        group: null,
      });
  }
  // The same wallet, the same thing, within a day. It can be meant, so it is asked and never decided.
  const once = lines.filter(({ w, p, back, coming, kept }) => w.offer.kind === 'once' && isSaid(p) && back + coming + kept === 0n);
  const twice = groupBy(once, ({ w }) => `${w.offer.id} ${w.member.wallet}`);
  for (const [, pays] of twice) {
    const [last, before] = pays;
    if (last && before && last.at - before.at < BigInt(DAY_MS / 1000))
      needs.push({ what: 'twice', words: `${last.w.member.name} paid “${last.w.offer.title}” twice.`, payment: last.p.id, group: null });
  }
  return needs;
}
