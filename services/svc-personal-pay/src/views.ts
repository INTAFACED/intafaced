import type { Bill, Link, Overview, Payment, PaymentState, Person, Repeat } from '@intafaced/personal-pay-contract';
import { fieldOf } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { App } from './app.js';
import { sees } from './app.js';
import type { Db } from './db.js';
import { FROZEN, pausedNow } from './freeze.js';
import { goingFrom, heldBy, lies } from './held.js';
import { sumOf, toAmount } from './money.js';
import { otherPerson } from './people.js';
import {
  collectedHere,
  FEE,
  isHeld,
  linkRowId,
  linksWhere,
  paymentId,
  paymentsWhere,
  type LinkRow,
  type LinkView,
  type PaymentRow,
  type PaymentView,
} from './rows.js';

const iso = (seconds: bigint): string => new Date(Number(seconds) * 1000).toISOString();
export const DAY_MS = 86_400_000;
export const MOST_REMINDERS = 3;

function transactionOf(app: App, tx: `0x${string}` | null): Payment['transaction'] {
  const { explorer } = app.network.at;
  return tx === null ? null : { hash: tx, url: explorer === null ? null : `${explorer.replace(/\/$/, '')}/tx/${tx}` };
}
const personOf = (now: string | null, then: string, me: boolean): Person => ({
  handle: now,
  handleThen: now?.toLowerCase() === then.toLowerCase() ? null : then,
  me,
});

/** What the network says goes first. Only `outcome` is for good; until then nothing here says that something is over. */
export function stateOf(app: App, p: PaymentView): PaymentState {
  if (p.outcome !== null) return p.outcome;
  if (!p.is_signed && p.seen === null && p.stop_asked_at === null) return p.kind === 'ask' || p.kind === 'share' ? 'asked' : 'to_sign';
  if (!sees(app)) return 'unclear';
  if (p.seen === 'paid') return 'arrived';
  if (p.seen === 'stopped' || p.stop_asked_at !== null) return 'stopping';
  return p.valid_after >= (app.head?.time ?? 0n) ? 'planned' : 'sending';
}
export const nextReminder = (p: PaymentView): Date | null =>
  p.outcome !== null || p.is_signed || p.reminders >= MOST_REMINDERS ? null : new Date((p.reminded_at ?? p.created_at).getTime() + DAY_MS);

type Tried = Pick<PaymentRow, 'problem' | 'asked_signature'>;
const waiting = (row: Tried, app: App): Payment['waitsFor'] =>
  // What hadn't gone yet was kept back, and doesn't wait for anything any more.
  row.problem === FROZEN
    ? 'left_before_freeze'
    : row.problem === 'money'
      ? 'money'
      : (row.problem !== null && row.problem !== FEE) || row.asked_signature !== null || app.sends !== 'on'
        ? 'service'
        : null;
/** What would go by itself doesn't while they have frozen their account: it is kept back, unless it had been handed to the network. */
const keptFrom = (frozen: boolean, row: Pick<PaymentRow, 'sent_tx'>, why: Payment['waitsFor']): Payment['waitsFor'] =>
  !frozen ? why : row.sent_tx === null ? 'frozen' : 'left_before_freeze';

interface Reader {
  readonly me: string;
  /**
   * They have frozen their account. Only for a row that was read after that was known: one that had nothing of it handed in by then never goes, because
   * `watch.ts` writes that down first and asks once more before it goes.
   */
  readonly frozen?: boolean;
}
export function paymentOf(app: App, p: PaymentView, { me, frozen = false }: Reader): Payment {
  const state = stateOf(app, p);
  const [pays, asked] = [p.from_user === me, p.kind === 'ask' || p.kind === 'share'];
  const nextAt = nextReminder(p);
  const hasArrived = state === 'arrived' || state === 'paid';
  // One time of a repeat goes with all the others, until it was kept back: from then on it is a payment of its own.
  const alone = p.repeat_id === null || p.held_at !== null;
  /** It lies on the network, and nothing else is the matter with it. */
  const needsFee = pays && state === 'sending' && !frozen && p.problem === FEE && waiting(p, app) === null;
  const can: Payment['can'] = [];
  if (state === 'to_sign' && pays && alone && p.kept_back_why === null) can.push('sign');
  // Kept back in a freeze. Somebody may still have its first signature, so leaving it makes that worthless, and only then is its money free again.
  const isLeft = pays && isHeld(p) && (state === 'to_sign' || state === 'asked');
  if (state === 'asked')
    can.push(
      ...(!pays ? (['withdraw'] as const) : isLeft ? (p.kept_back_why === null ? (['pay'] as const) : []) : (['pay', 'decline'] as const)),
    );
  if (state === 'asked' && !pays && nextAt !== null && nextAt.getTime() <= Date.now()) can.unshift('remind');
  if (isLeft || (['sending', 'planned'].includes(state) && pays && alone)) can.push('stop');
  return {
    id: paymentId(p, me),
    kind: p.kind,
    state,
    final: p.outcome !== null,
    amount: toAmount(BigInt(p.units)),
    note: p.note,
    from: personOf(p.from_now, p.from_handle, pays),
    to: p.to_user === null ? { handle: null, handleThen: null, me: false } : personOf(p.to_now, p.to_handle, p.to_user === me),
    ...(p.to_user === null ? { toAddress: p.to_wallet } : {}),
    ...(pays && p.supplier ? { supplier: true as const } : {}),
    changed: pays && (state === 'to_sign' || state === 'asked') ? otherPerson(p.to_user, p.others) : null,
    // That somebody hasn't enough is theirs alone.
    waitsFor: !pays
      ? null
      : state === 'sending' || state === 'stopping'
        ? // Their stop goes out all the same.
          keptFrom(frozen && state === 'sending', p, waiting(p, app))
        : // Nobody has agreed to it yet, so it doesn't read as if it were settled.
          state === 'planned'
          ? keptFrom(frozen, p, p.asked_signature !== null ? 'service' : null)
          : null,
    ...(pays && isHeld(p) && p.outcome !== 'declined' && p.outcome !== 'withdrawn'
      ? {
          heldBack: true as const,
          ...(p.kept_back_why === null ? {} : { heldFor: p.kept_back_why }),
          ...(p.kept_no === null || p.outcome !== null ? {} : { setAside: true as const }),
        }
      : {}),
    ...(pays && p.repeat_id !== null && p.held_at !== null && !isHeld(p) ? { paidLate: true as const } : {}),
    // Whoever was paid learns the day of this one, and nothing of the others.
    ...((pays || hasArrived) && p.repeat_id !== null ? { startsAt: iso(p.valid_after + 1n) } : {}),
    ...(hasArrived && p.arrived_at !== null ? { arrivedAt: p.arrived_at.toISOString() } : {}),
    reminders: asked ? { count: p.reminders, nextAt: pays ? null : (nextAt?.toISOString() ?? null) } : null,
    bill: p.bill_given !== null && p.bill_title !== null ? { id: p.bill_given, title: p.bill_title } : null,
    // Whoever is paid sees the payment, and not how often more of them were promised.
    repeatId: pays ? p.repeat_given : null,
    payBefore: iso(p.valid_before),
    transaction: transactionOf(app, p.seen_tx),
    ...(needsFee ? { hurry: p.hurried_at === null ? ('offered' as const) : ('asked' as const) } : {}),
    can,
    createdAt: p.created_at.toISOString(),
  };
}

export interface BillRow {
  readonly id: string;
  readonly given: string;
  readonly owner: string;
  readonly title: string;
  readonly total: string;
  readonly own: string;
  readonly request_hash: string;
  readonly created_at: Date;
}
export function billOf(app: App, bill: BillRow, shares: readonly PaymentView[]): Bill {
  const got = (these: readonly PaymentView[]) => toAmount(sumOf(these.map((p) => BigInt(p.units))));
  return {
    id: bill.given,
    title: bill.title,
    total: toAmount(BigInt(bill.total)),
    own: toAmount(BigInt(bill.own)),
    collected: got(shares.filter((p) => p.outcome === 'paid' || (p.outcome === null && p.seen === 'paid'))),
    collectedFinal: got(shares.filter((p) => p.outcome === 'paid')),
    shares: shares.map((p) => paymentOf(app, p, { me: bill.owner })),
    createdAt: bill.created_at.toISOString(),
  };
}

export interface RepeatRow {
  readonly id: string;
  readonly given: string;
  readonly owner: string;
  readonly every: Repeat['every'];
  readonly times: number;
  readonly request_hash: string;
  readonly stop_asked_at: Date | null;
  readonly created_at: Date;
}
interface Times {
  readonly rows: readonly PaymentView[];
  readonly frozen?: boolean;
}
export function repeatOf(app: App, repeat: RepeatRow, { rows, frozen = false }: Times): Repeat {
  const payments = [...rows].sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
  const [first] = payments;
  if (!first) throw new Error('a repeat without payments');
  const [over, signed] = [
    payments.every((p) => p.outcome !== null),
    payments.some((p) => p.is_signed || p.seen !== null || p.held_at !== null),
  ];
  const state: Repeat['state'] = over
    ? repeat.stop_asked_at !== null
      ? 'stopped'
      : signed
        ? 'ended'
        : 'expired'
    : !signed
      ? 'to_sign'
      : !sees(app)
        ? 'unclear'
        : repeat.stop_asked_at !== null
          ? 'stopping'
          : 'active';
  return {
    id: repeat.given,
    state,
    final: over,
    from: personOf(first.from_now, first.from_handle, true),
    to: personOf(first.to_now, first.to_handle, false),
    amount: toAmount(BigInt(first.units)),
    note: first.note,
    every: repeat.every,
    times: repeat.times,
    payments: payments.map((p) => ({
      time: p.place ?? 0,
      startsAt: iso(p.valid_after + 1n),
      payment: paymentOf(app, p, { me: repeat.owner, frozen }),
    })),
    can: state === 'to_sign' ? ['sign'] : state === 'active' ? ['stop'] : [],
    createdAt: repeat.created_at.toISOString(),
  };
}

/**
 * Its money is its sender's again, or on the way there: taken back, or its time is over and nobody has it. From then on nothing ties it to whoever had
 * signed for it, because our next step gives it back whoever was first with its key.
 */
export const goesBack = (l: LinkRow, time: bigint): boolean =>
  l.outcome === 'returned' ||
  l.outcome === 'missed' ||
  l.seen === 'returned' ||
  (l.outcome === null && l.seen !== 'collected' && (l.back_signature !== null || time >= l.expires));
export function linkOf(app: App, l: LinkView, { me, frozen = false }: Reader): Link {
  const mine = l.owner === me;
  const leaving = l.seen === 'collected' || l.seen === 'returned' || l.collect_signature !== null || l.back_signature !== null;
  const over = (app.head?.time ?? 0n) >= l.expires;
  const back = goesBack(l, app.head?.time ?? 0n);
  const state: Link['state'] =
    l.outcome ??
    (!l.is_signed && l.seen === null
      ? isHeld(l)
        ? 'missed'
        : 'to_sign'
      : !sees(app)
        ? 'unclear'
        : l.seen === null && l.back_signature === null
          ? 'sending'
          : leaving || over
            ? 'leaving'
            : 'open');
  const collects = l.collector === me && !back;
  const arrived = l.seen === 'collected' || l.seen === 'returned';
  const knows = mine || collects;
  return {
    id: linkRowId(l, me),
    code: l.code,
    state,
    final: l.outcome !== null,
    goes: state === 'leaving' ? (back ? 'back' : 'to_collector') : null,
    arrived: state !== 'unclear' && arrived,
    amount: toAmount(BigInt(l.units)),
    // Whoever could still take it reads what it is for. Afterwards that is between the two.
    note: knows || (!leaving && !over && l.outcome === null) ? l.note : '',
    from: personOf(l.owner_now, l.owner_handle, mine),
    collectedBy:
      knows && !back && (l.seen === 'collected' || l.collect_to !== null)
        ? { handle: l.collector_handle, handleThen: null, me: collects }
        : null,
    collectedAt: knows && !back && l.seen === 'collected' ? (l.collected_at?.toISOString() ?? null) : null,
    claimKey: mine ? l.claim_key : null,
    // What goes back isn't kept by a freeze. One that lies there is: `linkAwake` lets nobody collect it.
    waitsFor: !mine
      ? null
      : state === 'open'
        ? frozen
          ? 'frozen'
          : null
        : !arrived && (state === 'sending' || state === 'leaving')
          ? keptFrom(frozen && !back, l, waiting(back && l.problem === FROZEN ? { ...l, problem: null } : l, app))
          : null,
    ...(mine && isHeld(l) ? { heldBack: true as const } : {}),
    openUntil: iso(l.expires),
    // It leads to the wallets of both.
    transaction: knows ? transactionOf(app, l.seen_tx) : null,
    can: mine
      ? state === 'to_sign'
        ? ['sign']
        : state === 'open' || state === 'sending'
          ? ['take_back']
          : []
      : state === 'open'
        ? ['collect']
        : [],
    createdAt: l.created_at.toISOString(),
  };
}

interface Read<Row, T> {
  readonly row: Row;
  readonly again: () => Promise<Row>;
  readonly see: (row: Row, reader: Reader) => T;
}
/**
 * One of theirs as they read it now. Whether they have frozen their account is asked only of what would otherwise go by itself, or could be collected. If
 * they have, it is read once more: it can have gone since it was read.
 */
export async function readBy<Row, T extends Payment | Link>(app: App, me: string, { row, again, see }: Read<Row, T>): Promise<T> {
  const one = see(row, { me });
  const goes = one.from.me && (['planned', 'sending', 'leaving', 'open'].includes(one.state) || one.waitsFor !== null);
  return goes && (await pausedNow(app, me)) === FROZEN ? see(await again(), { me, frozen: true }) : one;
}

/** For so long an overview waits for the network. Whoever looks at their payments isn't kept waiting for one figure. */
const LOOKS_MS = 2_000;
type Left = Pick<Overview, 'free' | 'freeAt' | 'held' | 'day'>;
/**
 * What this wallet can pay with, and what is signed away of it. What it has and what is signed away are both of the newest block that we have read, asked of
 * that very block, so a payment is in one of the two and never in both or in neither. `free` null: nobody can say right now.
 */
async function leftOf(app: App, me: string, { made, pays: wallet, asked }: Open): Promise<Left & { readonly elsewhere?: true }> {
  const { sql, head, promises } = app;
  // Nobody has shown that it is theirs, so they hear only what the network tells everybody, and nothing of what anybody did with it here.
  const isShown = asked?.cant !== 'not_connected';
  const held = toAmount(await goingFrom(sql, me, head?.time ?? null));
  if (!sees(app) || head === null || wallet === null) return { free: null, held, day: null };
  const tooLong = new Promise<null>((give) => void setTimeout(give, LOOKS_MS, null).unref());
  const purseOf = (one: Address) =>
    promises === null
      ? null
      : Promise.race([
          promises
            .purse({ id: me, wallet: one })
            .catch((err: unknown) => (fieldOf(err, 'code') === 'personal_pay.other_account' ? ('elsewhere' as const) : null)),
          tooLong,
        ]);
  if (promises !== null && isShown) {
    // Another part of the app may have promised something of it as well, and only svc-money knows that.
    const purse = await purseOf(wallet);
    if (purse === 'elsewhere') return { free: null, held, day: null, elsewhere: true };
    if (purse === null) return { free: null, held, day: null };
    return { free: purse.free, freeAt: purse.asOf, held: purse.promised ?? held, day: purse.day };
  }
  // The limit for the day is the person's, whichever wallet it is asked with.
  const [at, mine] = await Promise.all([
    Promise.race([lies(app, { id: me, wallet }, head).catch(() => null), tooLong]),
    isShown || made === null ? null : purseOf(made),
  ]);
  const day = mine === 'elsewhere' ? null : (mine?.day ?? null);
  if (at === null) return { free: null, held, day };
  const going = await heldBy(sql, { id: me, wallet }, { ...at, before: head.time });
  return { free: toAmount(at.has < going ? 0n : at.has - going), freeAt: iso(head.time), held, day };
}

/** More than looked at: they pressed, so a signature of theirs can come in, or it has one, or had one. */
const isMeant = (sql: Db, of: 'p' | 'l') =>
  sql`(${sql(of)}.pressed_at IS NOT NULL OR ${sql(of)}.is_signed OR ${sql(of)}.asked_signature IS NOT NULL OR ${sql(of)}.seen IS NOT NULL OR ${sql(of)}.held_at IS NOT NULL)`;
/** `made`: the wallet the app made for them. `pays`: the one that `free` is about. `asked`: one they brought and named, and why it can't pay. */
export interface Open {
  readonly made: Address | null;
  readonly pays: Address | null;
  readonly asked?: NonNullable<Overview['wallet']>;
}
export async function overviewOf(app: App, me: string, open_: Open): Promise<Overview> {
  const { made: wallet, asked } = open_;
  const { sql, network, head } = app;
  const payments = () =>
    paymentsWhere(
      sql,
      sql`p.from_user = ${me} AND (p.kind <> 'repeat' OR p.outcome IS NOT NULL OR p.seen IS NOT NULL)
        AND (p.kind <> 'send' OR ${isMeant(sql, 'p')})`,
    );
  // Where the money went, and only until that is known where it was to go: two can sign for one link, and one gets it.
  const theirLinks = () =>
    linksWhere(
      sql,
      wallet === null
        ? sql`l.owner = ${me} AND ${isMeant(sql, 'l')}`
        : sql`(l.owner = ${me} AND ${isMeant(sql, 'l')}) OR (${collectedHere(sql)} AND l.collect_to = ${wallet})`,
    );
  const [paid, theirs, bills, repeats, linked, { elsewhere, ...left }, frozen, halted] = await Promise.all([
    payments(),
    // What a repeat will pay some day is nothing that whoever is paid can count on, and what nobody signed is nothing at all. Neither takes a place here.
    paymentsWhere(sql, sql`p.to_user = ${me} AND (p.kind IN ('ask', 'share') OR p.seen = 'paid' OR p.outcome = 'paid')`),
    sql<BillRow[]>`SELECT * FROM bills WHERE owner = ${me} ORDER BY created_at DESC LIMIT 50`,
    sql<RepeatRow[]>`
      SELECT * FROM repeats r WHERE owner = ${me} AND (r.pressed_at IS NOT NULL
        OR EXISTS (SELECT 1 FROM payments p WHERE p.repeat_id = r.id AND ${isMeant(sql, 'p')}))
      ORDER BY created_at DESC LIMIT 50`,
    theirLinks(),
    leftOf(app, me, open_),
    pausedNow(app, me).then((paused) => paused === FROZEN),
    app.stop.stopped(),
  ]);
  // Once it is known that they froze it, what would go by itself is read anew (`Reader`).
  const [mine, links] = frozen ? await Promise.all([payments(), theirLinks()]) : [paid, linked];
  const [shares, times] = await Promise.all([
    bills.length === 0 ? [] : paymentsWhere(sql, sql`p.bill_id IN ${sql(bills.map((b) => b.id))}`, 1_000),
    repeats.length === 0 ? [] : paymentsWhere(sql, sql`p.repeat_id IN ${sql(repeats.map((r) => r.id))}`, 600),
  ]);
  const view = (rows: readonly PaymentView[]) => rows.map((p) => paymentOf(app, p, { me, frozen }));
  const asks = (p: PaymentView) => p.kind === 'ask' || p.kind === 'share';
  /** Asked for, and neither signed nor paid. */
  const open = (p: PaymentView) => asks(p) && !p.is_signed && p.seen === null;
  return {
    standing: {
      coin: app.settings.PERSONAL_PAY_COIN,
      network: network.at.name,
      chainId: network.at.chainId,
      token: network.at.token,
      service: app.sends ?? 'off',
      links: app.links,
      ...(app.settings.PERSONAL_PAY_ADDRESSES === 'on' ? { addresses: true as const } : {}),
      ...(halted ? { stopped: true as const } : {}),
      ...(app.together ? { fromSavings: true as const } : {}),
      seesNetwork: sees(app),
      asOf: head === null ? null : iso(head.time),
      settlesIn: head === null ? null : Number(head.time - head.finalTime),
    },
    toAnswer: view(mine.filter((p) => open(p) && p.outcome === null)),
    sent: view(mine.filter((p) => !open(p))),
    received: view(theirs.filter((p) => !asks(p))),
    asked: view(theirs.filter(asks)),
    bills: bills.map((b) =>
      billOf(
        app,
        b,
        shares.filter((p) => p.bill_id === b.id),
      ),
    ),
    repeats: repeats.map((r) => repeatOf(app, r, { rows: times.filter((p) => p.repeat_id === r.id), frozen })),
    links: links.map((l) => linkOf(app, l, { me, frozen })).filter((l) => l.from.me || l.collectedBy !== null),
    ...left,
    ...(asked === undefined ? {} : { wallet: elsewhere ? { ...asked, cant: 'other_account' as const } : asked }),
  };
}
