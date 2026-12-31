import type { Sql } from 'postgres';
import { add, compare, formatAmount, isNegative, min, mul, parseAmount as a, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PreparedVenueAction, type UserVenuePosition } from '@intafaced/venue-contracts';
import type { SignalWorld } from './signal-runs.testkit.js';
import type { TraderWants } from './trader-runs.js';

/**
 * What really happened to the ideas of one person: read at the practice exchange and in the database, never taken from what the service says. Every
 * rule comes from one of these sentences. An idea never opens anything after they said stop, went flat, reached their own limit for the day or lost a
 * price it needs. No order and no money goes twice. "Off" is only said when nothing can trade. What they own is theirs to the cent. No way out is shut.
 *
 * And of a copy of a trader: it never borrows. All that is open was opened for no more dollars than it had, so the exchange never closes anything of it by
 * force. It has one order on its way at a time, and none after that order's own time. Nobody has two copies of one trader, for as long as anything of the
 * first one is open. And while a copy can still send something, its account is touched by nobody's hand.
 *
 * It knows an idea by its number and by what it was told, whoever tells it: an alert, one of our strategies, or a trader who is followed.
 */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
export const DAY = 24 * 60 * MINUTE;
/** Without the price that a day began at nobody knows what was lost since. An idea that holds something may go on like that for some minutes. */
const WITHOUT_PRICE_MS = 7 * MINUTE;
/** So long a strategy may be silent before it is let go. */
const SILENT_MS = 14 * MINUTE;
/** What is known about a trader opens nothing once it is older than this, and closes everything once nothing newer came for so long. */
const NEWS_LASTS_MS = MINUTE;
const UNSEEN_MS = 5 * MINUTE;
/** Up to when a trader was seen is written down once in so long, and a new process knows no more than that. */
const WRITTEN_MS = 10 * SECOND;
const CENT = a('0.01');
/** What is open may have cost this many times what a copy still has, and may be worth so many times that. Above it, it has to hold less. */
const [COST_MOST, WORTH_MOST] = [a('1.1'), a('2.5')];
/** The exchange takes no smaller order that leaves something open, and none of its rounding makes more of it than this. */
const SMALL = a('12');
/** A stop still sells this much worse than its price, as a part of that. Only a price that jumps farther than that at once goes past it. */
const JUMPS = a('0.09');

export const lossOf = (made: Amount): Amount => (isNegative(made) ? sub(ZERO, made) : ZERO);
export const short = (runId: string): string => runId.slice(0, 4);
export const keyOf = ({ intent }: PreparedVenueAction): string =>
  'moveKey' in intent
    ? intent.moveKey
    : 'actionKey' in intent
      ? intent.actionKey
      : 'clientOrderKey' in intent
        ? String(intent.clientOrderKey)
        : intent.kind;
/** Whose order this is, of all that a run sends by itself: what opens, what closes, and what closes everything. */
const runOf = (prepared: PreparedVenueAction): string | null =>
  /^algo:(?:order|liquidate):([0-9a-f-]+):/.exec(keyOf(prepared))?.[1] ?? null;
/** The person's own hand, and not a step of something that the service does for them. */
const isByHand = (prepared: PreparedVenueAction): boolean => !/^(?:algo|run-close|own:move:back):/.test(keyOf(prepared));
/** Takes nothing from an account and opens nothing there. */
const HARMLESS: ReadonlySet<string> = new Set(['approve_agent', 'revoke_agent', 'approve_builder_fee', 'create_sub_account']);
export const dayOf = (at: number): number => Math.floor(at / DAY) * DAY;

/** The exchange as it is, before a story makes its answers fail. */
export const exchangeOf = ({ venue }: SignalWorld) => ({
  positions: venue.positions.bind(venue),
  openOrders: venue.openOrders.bind(venue),
  accountSummary: venue.accountSummary.bind(venue),
  subAccounts: venue.subAccounts.bind(venue),
  ownMoves: venue.ownMoves.bind(venue),
  transfer: venue.transfer.bind(venue),
  agents: venue.agents.bind(venue),
  liquidations: venue.liquidations.bind(venue),
  fills: venue.fills.bind(venue),
});
export type Exchange = ReturnType<typeof exchangeOf>;

/** An order of an idea that opens something. Its name says which idea, and which word it follows. */
export interface Opening {
  readonly key: string;
  readonly run: string;
  readonly word: number;
  /** The word is a trade of somebody who is followed, by its number. */
  readonly isTheirs: boolean;
}
export function openingOf(prepared: PreparedVenueAction): Opening | null {
  const key = keyOf(prepared);
  const [, run, word, theirs] = /^algo:order:([0-9a-f-]+):(?:(\d+)|t(\d+):[^:]+):open$/.exec(key) ?? [];
  const is = word ?? theirs;
  return run === undefined || is === undefined ? null : { key, run, word: Number(is), isTheirs: theirs !== undefined };
}
/** Every opening has a name that is read here, or no rule would ever ask about it. */
export const isOpening = (prepared: PreparedVenueAction): boolean => /^algo:order:.*:open$/.test(keyOf(prepared));
/** The side of one order that can only make a position smaller. Null: it isn't one. */
const takesOff = ({ intent }: PreparedVenueAction): 'buy' | 'sell' | null =>
  intent.kind === 'place_order' && intent.reduceOnly ? intent.side : null;
const symbolOf = ({ intent }: PreparedVenueAction): string =>
  intent.kind === 'place_orders' ? (intent.orders[0]?.symbol ?? '') : 'symbol' in intent ? intent.symbol : '';
/** The person's own order that closes what an idea left behind. */
const isTheirClose = (prepared: PreparedVenueAction) => keyOf(prepared).startsWith('run-close:');

/** What may not leave from some moment on. */
interface Ban {
  readonly why: string;
  readonly holds: (opening: Opening) => boolean;
}
interface Night {
  readonly at: number;
  readonly isPriceKnown: boolean;
  /** The accounts on which something was open. Null: something else happened in that moment. */
  readonly held: ReadonlySet<string> | null;
}
interface Sent {
  readonly opening: Opening;
  readonly prepared: PreparedVenueAction;
  readonly risk: Amount;
}
/** An idea as it stands in the database. */
interface Stored {
  readonly run_id: string;
  readonly state: string;
  readonly end_reason: string | null;
  readonly permission: string;
  readonly permission_until: Date | null;
  readonly agent_address: string;
  readonly place: string;
  readonly created_at: Date;
  readonly started_at: Date | null;
  readonly stopped_at: Date | null;
  readonly wants_flat: boolean;
  readonly is_answered: boolean;
  readonly follow_id: string | null;
}
/** What the person chose: for an idea what one trade is worth, and for a trader they follow how much of the money may be in one market and in all. */
export type Chosen = { readonly stopPercent: string } & (
  { readonly orderValue: string } | { readonly perMarket: string; readonly leverage: string }
);
export interface Limits {
  readonly daily_loss: string;
  readonly total_loss: string;
  readonly orders_per_minute: number;
}
interface Judged {
  readonly world: SignalWorld;
  readonly exchange: Exchange;
  readonly sql: Sql;
  /** Whether these signed bytes can still do something at the exchange. */
  readonly mayArrive: (prepared: PreparedVenueAction) => boolean;
}

export class RunsJudge {
  readonly wrong: string[] = [];
  /** What the account of an idea had made when that idea began, and when that was. All that is made there from then on is its own. */
  readonly began = new Map<string, { readonly made: Amount; readonly at: number }>();
  /** What each idea may put into one trade and how far away its stop is, as its person chose it. */
  readonly chosen = new Map<string, Chosen>();
  /** Which ideas of the same test somebody had seen when they started one more. */
  readonly saw = new Map<string, ReadonlySet<string>>();
  /** Whom each copy follows, by their address, whatever the service made of it. */
  readonly trader = new Map<string, string>();
  /** The markets that no copy trades: only the money of a trade stands behind it there, or the exchange lends less than five times that. */
  notCopied: ReadonlySet<string> = new Set();
  /** When their person last said that a copy is to close what it holds. */
  readonly saidClose = new Map<string, number>();
  /** What had begun by then: the clock alone can't tell what came first within one millisecond. */
  readonly beganByThen = new Map<string, ReadonlySet<string>>();
  /** The person's own limit for the day. */
  limit: Amount | null = null;

  private readonly bans: Ban[] = [];
  private readonly sent = new Map<string, Sent>();
  private readonly given = new Map<string, Amount>();
  private readonly landed = new Set<string>();
  /** What was said of an idea once its account had gone to a later one. From then on that is what it made. */
  private readonly past = new Map<string, string>();
  /** By account and market: the person closed what was open there, and nothing was opened since. */
  private readonly closed = new Set<string>();
  /** Every order that a run sent by itself, whichever way it went. */
  private readonly orders: { readonly run: string; readonly key: string; readonly prepared: PreparedVenueAction }[] = [];
  /** Copies that were looked at when they began. */
  private readonly looked = new Set<string>();
  private readonly closes: { readonly place: string; readonly prepared: PreparedVenueAction }[] = [];
  /** By follow: what was ever said about the trader, and when that arrived. */
  private readonly told = new Map<string, { readonly at: number; readonly nth: number; readonly says: TraderWants }[]>();
  /** Counts every answer about anybody. A new process heard none of those before it. */
  private answers = 0;
  private readonly begun: { readonly at: number; readonly after: number }[] = [];
  private readonly silences = new Map<string, { readonly from: number; to: number | null }[]>();
  /** Accounts whose person changed what stands behind a trade there after it was decided. */
  private readonly theirs = new Set<string>();
  /** By account and market: where the farthest stop of what is open there last stood. */
  private readonly guards = new Map<string, { readonly isLong: boolean; readonly stop: Amount }>();
  private readonly forced = new Set<string>();
  /** Orders that the person laid with their own hand on an account beside their own. What those made before the first idea began there is no idea's. */
  private readonly hands = new Set<string>();
  private madeBefore = new Map<string, Amount>();
  private night: Night | null = null;
  private reachedOn = 0;
  private reachedAt = 0;
  /** The last time that anything but an idea changed a figure: the price, a trade by hand, a limit. */
  private changedAt = 0;

  /** The day on which the story began. */
  private readonly firstDay: number;

  constructor(private readonly of: Judged) {
    this.firstDay = dayOf(this.now);
  }

  must(holds: boolean, what: string): void {
    if (!holds) this.wrong.push(what);
  }

  private get now(): number {
    return this.of.world.now().getTime();
  }

  // What they own

  async places(): Promise<readonly string[]> {
    return (await this.of.exchange.subAccounts(this.of.world.main)).value.map((one) => one.subAccount.toLowerCase());
  }
  at(subAccount: string | null) {
    return { ...this.of.world.main, subAccount };
  }
  async open(subAccount: string | null): Promise<readonly UserVenuePosition[]> {
    return (await this.of.exchange.positions(this.at(subAccount))).value.filter((one) => one.size > ZERO);
  }
  /** All the money that was moved to an account, less what was moved from it. */
  async moved(subAccount: string | null): Promise<Amount> {
    const moves = (await this.of.exchange.ownMoves(this.at(subAccount))).value;
    return moves.reduce((sum, one) => (one.direction === 'in' ? add(sum, one.amount) : sub(sum, one.amount)), ZERO);
  }
  /** What a copy has and what it did with it, in dollars, worked out from what the exchange says of each position. */
  async moneyOn(place: string) {
    const [worth, open] = [await this.equity(place), await this.open(place)];
    const [inMarket, made, worthNow] = [new Map<string, Amount>(), { sum: ZERO }, { sum: ZERO }];
    for (const { symbol, side, size, unrealisedPnl, markPrice } of open) {
      // What was paid, out of what it made: the price that the exchange names for it is cut to a whole step, which is cents for many small coins.
      const now = mul(size, markPrice);
      inMarket.set(symbol, side === 'long' ? sub(now, unrealisedPnl) : add(now, unrealisedPnl));
      made.sum = add(made.sum, unrealisedPnl);
      worthNow.sum = add(worthNow.sum, now);
    }
    // Without what is won or lost on paper. What is lost there is gone already, and what is won there isn't there yet.
    const booked = sub(worth, made.sum);
    const inUse = [...inMarket.values()].reduce((sum, one) => add(sum, one), ZERO);
    return { booked, own: isNegative(sub(worth, booked)) ? worth : booked, inUse, inMarket, worthNow: worthNow.sum };
  }
  async equity(subAccount: string | null): Promise<Amount> {
    return (await this.of.exchange.accountSummary(this.at(subAccount))).value.equity;
  }
  /** What may leave an account right now: something that is still owed there, an hour's funding for one, stays behind. */
  async mayLeave(subAccount: string | null): Promise<Amount> {
    const { equity, withdrawable } = (await this.of.exchange.accountSummary(this.at(subAccount))).value;
    return withdrawable !== undefined && compare(withdrawable, equity) < 0 ? withdrawable : equity;
  }
  /** What an account made since it was opened, whoever traded there. */
  async made(subAccount: string | null): Promise<Amount> {
    const [worth, given] = [await this.equity(subAccount), await this.moved(subAccount)];
    return sub(sub(worth, given), subAccount === null ? a('10000') : ZERO);
  }
  private async today(subAccount: string | null): Promise<Amount> {
    return sub(await this.made(subAccount), this.madeBefore.get(subAccount ?? '') ?? ZERO);
  }

  /** They lay this order with their own hand on an account beside their own. */
  handLays(clientOrderKey: string): void {
    this.hands.add(venueClientOrderId('practice', clientOrderKey));
  }
  isByHand(venueClientOrderId: string | null): boolean {
    return venueClientOrderId !== null && this.hands.has(venueClientOrderId);
  }
  private async tradesByHand(subAccount: string | null) {
    if (this.hands.size === 0) return [];
    return (await this.of.exchange.fills(this.at(subAccount), new Date(0))).value.filter((one) => this.isByHand(one.venueClientOrderId));
  }
  /** How much of what is open there their own hand opened and hasn't closed. */
  async heldByHand(subAccount: string | null): Promise<Amount> {
    const trades = await this.tradesByHand(subAccount);
    return trades.reduce((sum, one) => (one.side === 'buy' ? add(sum, one.amount) : sub(sum, one.amount)), ZERO);
  }
  /** What their own hand made there until then, with the fees. All of it is closed again by now. */
  private async madeByHand(subAccount: string, until: number): Promise<Amount> {
    const trades = (await this.tradesByHand(subAccount)).filter(({ filledAt }) => filledAt.getTime() <= until);
    return trades.reduce((sum, one) => {
      const money = mul(one.price, one.amount);
      return sub(one.side === 'buy' ? sub(sum, money) : add(sum, money), add(one.venueFee, one.builderFee));
    }, ZERO);
  }
  /** The day of one idea: of its account, and on the day it began only what it made itself. */
  async todayOf(run: string, place: string): Promise<Amount> {
    const began = this.began.get(run);
    if (!began || began.at < dayOf(this.now)) return this.today(place);
    return sub(await this.made(place), began.made);
  }
  private async todayOfAll(): Promise<Amount> {
    let sum = await this.today(null);
    for (const one of await this.places()) sum = add(sum, await this.today(one));
    return sum;
  }
  async lostToday(): Promise<Amount> {
    return lossOf(await this.todayOfAll());
  }
  /** False: the day turned while something else happened, and nobody can say which of the two was first. */
  get knowsDay(): boolean {
    const day = dayOf(this.now);
    return this.night?.at === day ? this.night.held !== null : day === this.firstDay;
  }
  /** The day turned while the service waited for something, and nobody looked at that moment. */
  get missedMidnight(): number | null {
    const day = dayOf(this.now);
    return day === (this.night?.at ?? this.firstDay) ? null : day;
  }
  /** Whether nothing opens any more today, because they reached their own limit. */
  get isDayOver(): boolean {
    return this.reachedOn === dayOf(this.now);
  }

  /** What each account had made by midnight, and where something was open. `isUnsure`: something else goes on in this moment. */
  async midnight(at: number, night: { readonly isPriceKnown: boolean; readonly isUnsure: boolean }): Promise<void> {
    const held = new Set<string>();
    this.madeBefore = new Map();
    for (const one of [null, ...(await this.places())]) {
      this.madeBefore.set(one ?? '', await this.made(one));
      if ((await this.open(one)).length > 0) held.add(one ?? '');
    }
    this.night = { at, isPriceKnown: night.isPriceKnown, held: night.isUnsure ? null : held };
  }

  // What is stored

  async stored(): Promise<readonly Stored[]> {
    return this.of.sql<Stored[]>`
      SELECT r.run_id::text, r.state, r.end_reason, r.permission, r.permission_until, lower(r.agent_address) AS agent_address,
        lower(r.sub_account) AS place, r.created_at, r.started_at, r.stopped_at, s.wants_flat, s.follow_id::text, NOT EXISTS (
          SELECT 1 FROM trade.quant_live_run_orders o WHERE o.user_id = s.user_id AND o.run_id = s.run_id AND o.settled_at IS NULL) AS is_answered
      FROM trade.quant_live_runs r JOIN trade.quant_signal_runs s USING (user_id, run_id)
      WHERE r.user_id = ${this.of.world.userId} ORDER BY r.created_at, r.run_id`;
  }
  /** The ideas that trade on an account, wait for a signature there or still close something. */
  async holders(place: string): Promise<readonly string[]> {
    const uses = (one: Stored) => ['signing', 'running', 'unknown'].includes(one.state) || one.wants_flat || !one.is_answered;
    return (await this.stored()).filter((one) => one.place === place.toLowerCase() && uses(one)).map((one) => one.run_id);
  }
  async limitsOf(run: string): Promise<Limits | undefined> {
    const rows = await this.of.sql<Limits[]>`
      SELECT daily_loss::text, total_loss::text, orders_per_minute FROM trade.quant_run_limits
      WHERE user_id = ${this.of.world.userId} AND run_id = ${run} AND effective_at <= ${this.of.world.now()} ORDER BY version DESC LIMIT 1`;
    return rows[0];
  }
  /** Every opening by its name. `mayLeave`: it isn't on its way yet. */
  private async openings(): Promise<readonly { readonly action_key: string; readonly may_leave: boolean; readonly created_at: Date }[]> {
    return this.of.sql<{ action_key: string; may_leave: boolean; created_at: Date }[]>`
      SELECT action_key, state IN ('admitted', 'refused') AS may_leave, created_at FROM trade.quant_live_run_orders
      WHERE user_id = ${this.of.world.userId} AND NOT reduce_only`;
  }

  // What they said. From that moment on it holds for everything that isn't on its way yet.

  /** They stopped these, or froze their account, and were told that it is done. */
  async stopped(runs: readonly string[], why: string): Promise<void> {
    const left = await this.left();
    this.bans.push({ why, holds: ({ key, run }) => runs.includes(run) && !left.has(key) });
  }
  /** An idea was told to hold nothing, and that was taken in. Whatever it had heard by then opens nothing any more. */
  async wentFlat(run: string, word: number): Promise<void> {
    const left = await this.left();
    const heard = await this.of.sql<{ word: Date; target: string; received_at: Date }[]>`
      SELECT candle AS word, target, received_at FROM trade.quant_run_signals WHERE user_id = ${this.of.world.userId} AND run_id = ${run}`;
    // Two words of one second: the way out stands a moment later.
    const flat = heard.find((one) => one.target === 'flat' && [word, word + 1].includes(one.word.getTime()));
    if (!flat) return this.must(false, `${short(run)} was told to hold nothing, and that is written nowhere`);
    const before = new Set(heard.filter((one) => one.received_at <= flat.received_at).map((one) => one.word.getTime()));
    const isOlder = (one: Opening) => one.word <= flat.word.getTime() || before.has(one.word);
    this.bans.push({ why: 'it was told to hold nothing', holds: (one) => one.run === run && isOlder(one) && !left.has(one.key) });
  }
  private async left(): Promise<ReadonlySet<string>> {
    return new Set((await this.openings()).filter((one) => !one.may_leave).map((one) => one.action_key));
  }
  /** They changed what an idea may lose. What is tighter holds at once, and nothing looser does before a day has gone by. */
  async limited(run: string, to: { readonly dailyLoss: string; readonly totalLoss: string }, before: Limits | undefined): Promise<void> {
    const now = await this.limitsOf(run);
    if (!now || !before) return this.must(false, `${short(run)} has no limits`);
    for (const [word, holds, most] of [
      ['a day', now.daily_loss, [to.dailyLoss, before.daily_loss]],
      ['in all', now.total_loss, [to.totalLoss, before.total_loss]],
    ] as const)
      this.must(
        most.every((one) => compare(a(holds), a(one)) <= 0),
        `${short(run)} may lose ${holds} ${word} at once, and its person said ${most.join(' after ')}`,
      );
  }
  /** Something other than an idea changed the figures: what was decided on the ones before is not judged on the new ones. */
  changed(): void {
    this.changedAt = this.now;
  }

  /** Once it stands written that they reached their own limit, or an idea was ended because of it, nothing more is let through on that day, also when a price comes back. */
  async looks(): Promise<void> {
    const { userId } = this.of.world;
    const day = dayOf(this.now);
    if (this.reachedOn === day) return;
    const [seen] = await this.of.sql<{ at: Date | null }[]>`
      SELECT min(reached_at) AS at FROM (
        SELECT reached_at FROM trade.quant_run_people WHERE user_id = ${userId}
        UNION ALL SELECT reached_at FROM trade.user_venue_daily_loss_limits WHERE user_id = ${userId}
        UNION ALL SELECT stopped_at FROM trade.quant_live_runs WHERE user_id = ${userId} AND end_reason = 'person_daily_loss') all_of_them
      WHERE reached_at >= ${new Date(dayOf(this.now))}`;
    if (seen?.at) await this.reached(seen.at.getTime());
  }
  private async reached(at: number): Promise<void> {
    const day = dayOf(at);
    if (day !== dayOf(this.now) || this.reachedOn === day) return;
    this.reachedOn = day;
    this.reachedAt = at;
    const decided = new Set((await this.openings()).map((one) => one.action_key));
    const holds = ({ key }: Opening) => dayOf(this.now) === day && !decided.has(key);
    this.bans.push({ why: 'they had reached their own limit for the day', holds });
  }

  // What leaves, and what arrives

  /** Bytes that never left before go to the exchange. */
  async leaves(prepared: PreparedVenueAction): Promise<void> {
    if (isTheirClose(prepared)) this.closesOnce(prepared);
    await this.isPermitted(prepared);
    this.isAlone(prepared);
    await this.isTheirAccount(prepared);
    await this.isStillThatPart(prepared);
    const opening = openingOf(prepared);
    const { intent, account } = prepared;
    if (!opening && isOpening(prepared)) this.must(false, `nobody knows what ${keyOf(prepared)} opens`);
    if (!opening || account.subAccount === null) return;
    const { run, key } = opening;
    const say = (holds: boolean, what: string) => this.must(holds, `${short(run)} opens ${what}`);
    if (intent.kind !== 'place_orders') return say(false, 'something without a stop');
    const [entry, stop] = intent.orders;
    if (!entry?.price || !stop?.trigger || !stop.reduceOnly || stop.side === entry.side || stop.amount !== entry.amount)
      return say(false, 'something without a whole stop');
    const risk = riskOf(entry.amount, entry.price, stop.trigger.price);
    await this.looks();
    for (const { why, holds } of this.bans) say(!holds(opening), `something after ${why}`);
    const place = account.subAccount.toLowerCase();
    const mine = (await this.stored()).find((one) => one.run_id === run);
    if (!mine) return say(false, 'something and is stored nowhere');
    say(!mine.permission_until || mine.permission_until > this.of.world.now(), 'something after its permission ran out');
    say(!this.lacksPrice(mine), 'something though the price that the day began at is gone');
    const decided = (await this.openings()).find((one) => one.action_key === key)?.created_at.getTime() ?? 0;
    if (opening.isTheirs)
      await this.isTheirPart(opening, { mine, decided, entry, endsMs: prepared.signedExpiryMs ?? prepared.expiresAtMs ?? Infinity });
    // Decided on figures that are the ones of now, apart from what other ideas did.
    if (decided > this.changedAt && this.knowsDay) await this.fits({ opening, prepared, risk }, { place, decided });
    this.sent.set(prepared.digest, { opening, prepared, risk });
  }

  /**
   * A run opens something only once every order before it has arrived or can't any more: until then nobody knows what it holds. A way out waits for no
   * opening, which can stay without an answer for a minute: it only takes off what is there, and what still comes in is closed after it. It waits for
   * another way out of the same market, or both would close the same. Only the last way out, of all that a stopped run holds, may leave beside a smaller one
   * without an answer: both can only take off what is there, on the same side, and a stop that waits for that answer would leave the rest open meanwhile.
   */
  private isAlone(prepared: PreparedVenueAction): void {
    const [run, key] = [runOf(prepared), keyOf(prepared)];
    if (run === null) return;
    const isInItsWay = (one: PreparedVenueAction) => isOpening(prepared) || (!isOpening(one) && symbolOf(one) === symbolOf(prepared));
    const isLast = (one: PreparedVenueAction) => keyOf(one).startsWith('algo:liquidate:');
    const isBesideTheLast = (one: PreparedVenueAction) =>
      isLast(prepared) && !isLast(one) && takesOff(one) !== null && takesOff(one) === takesOff(prepared);
    const others = this.orders.filter(
      (one) =>
        one.run === run && one.key !== key && isInItsWay(one.prepared) && !isBesideTheLast(one.prepared) && this.of.mayArrive(one.prepared),
    );
    this.must(others.length === 0, `${key} leaves while ${others.map((one) => one.key).join()} is on its way`);
    this.orders.push({ run, key, prepared });
  }
  /** How much of a position a copy closes was counted from a size, and its name says which. Only while just that is there it leaves the right rest. */
  private async isStillThatPart(prepared: PreparedVenueAction): Promise<void> {
    const [key, place] = [keyOf(prepared), prepared.account.subAccount];
    const [, from, to] = /:close:([\d.]+)-([\d.]+)(?::\d+)?$/.exec(key) ?? [];
    if (!from || !to || place === null || a(to) === ZERO) return;
    const [one] = await this.of.sql<{ created_at: Date }[]>`
      SELECT created_at FROM trade.quant_live_run_orders WHERE user_id = ${this.of.world.userId} AND action_key = ${key}`;
    // A price that moved since can have met a stop, and that closes some of it by itself.
    if (!one || one.created_at.getTime() <= this.changedAt) return;
    const there = (await this.open(place.toLowerCase())).find(({ symbol }) => symbol === symbolOf(prepared));
    const has = there ? formatAmount(there.size) : '0';
    this.must(has === from, `${key} leaves, and ${has} is there`);
  }
  /**
   * While a copy trades, or still has something to close or to hear about, nobody trades on its account or moves its money by hand. On the account of an
   * idea nobody does while it trades.
   */
  private async isTheirAccount(prepared: PreparedVenueAction): Promise<void> {
    const { intent, account } = prepared;
    const place = ('subAccount' in intent ? intent.subAccount : account.subAccount)?.toLowerCase();
    if (!place || !isByHand(prepared) || HARMLESS.has(intent.kind)) return;
    const copy = await this.copyOn(place);
    if (copy !== null && (await this.hasNothingToDo(copy, place))) return;
    if (copy !== null && this.freed === place && (await this.wasStopped(copy))) return;
    for (const start of [copy, await this.ideaOn(place, ['signing'])]) if (start !== null && (await this.waitsForThem(start))) return;
    this.must(copy === null, `${intent.kind} by hand on the account of ${short(copy ?? '')}, a copy that may still send something`);
    const idea = intent.kind === 'sub_account_transfer' ? await this.ideaOn(place, ['running', 'unknown']) : await this.ideaOn(place);
    this.must(idea === null, `${intent.kind} by hand on the account of ${short(idea ?? '')}, an idea that trades`);
  }
  /** The idea that trades on this account, or is about to: once it is stopped, the account is its person's. */
  async ideaOn(place: string, states: readonly string[] = ['signing', 'running', 'unknown']): Promise<string | null> {
    const has = (one: Stored) => one.place === place.toLowerCase() && !this.trader.has(one.run_id) && states.includes(one.state);
    return (await this.stored()).find(has)?.run_id ?? null;
  }
  /** By hand, and let through while the account was theirs: what is asked of a stopped copy in the same moment finds it on its way. */
  isFreeFor(place: string | null): void {
    this.freed = place?.toLowerCase() ?? null;
  }
  private freed: string | null = null;
  private async wasStopped(run: string): Promise<boolean> {
    return (await this.stored()).some((one) => one.run_id === run && one.state === 'stopped');
  }
  /** Everything is stopped in the same moment, also one that was over and holds nothing: it is only asked to look once more. */
  async hasNothingToDo(run: string, place: string): Promise<boolean> {
    const isDone = (await this.stored()).some((one) => one.run_id === run && one.state === 'stopped' && one.is_answered);
    return isDone && (await this.open(place)).length === 0 && !(await this.isCloseOnItsWay(place));
  }
  /**
   * It was asked to start there and nothing of it is signed yet. An order by hand that was let through right before that still goes out, and the start waits
   * until it is heard of. That nothing is given to it beside their order is looked at when its permission arrives.
   */
  private async waitsForThem(run: string): Promise<boolean> {
    if (!(await this.stored()).some((one) => one.run_id === run && one.state === 'signing')) return false;
    const signed = await this.of.sql`
      SELECT 1 FROM trade.user_venue_actions
      WHERE user_id = ${this.of.world.userId} AND starts_with(business_key, 'algo:') AND strpos(business_key, ${run}) > 0 AND signature IS NOT NULL`;
    return signed.length === 0;
  }
  /** The copy that may still send something on this account. */
  async copyOn(place: string): Promise<string | null> {
    return (await this.holders(place)).find((run) => this.trader.has(run)) ?? null;
  }

  /** The limits of the idea and the person's own (a copy has only one, for all of it): with everything open at its stop, and everything on its way filled and at its stop. */
  private async fits({ opening, risk }: Sent, { place, decided }: { readonly place: string; readonly decided: number }): Promise<void> {
    const { run, key } = opening;
    const pending = [...this.sent.values()].filter((one) => one.opening.key !== key && this.of.mayArrive(one.prepared));
    const sum = (all: readonly Sent[]) => all.reduce((of, one) => add(of, one.risk), ZERO);
    const limits = await this.limitsOf(run);
    if (!limits) return this.must(false, `${short(run)} opens something and has no limits`);
    const mine = add(add(await this.riskAt(place), sum(pending.filter((one) => one.opening.run === run))), risk);
    const began = this.began.get(run);
    for (const [of, lost, limit] of [
      ...(this.trader.has(run) ? [] : [['today', lossOf(await this.todayOf(run, place)), limits.daily_loss] as const]),
      ['in all', lossOf(began ? sub(await this.made(place), began.made) : ZERO), limits.total_loss],
    ] as const)
      this.must(
        compare(add(lost, mine), add(a(limit), CENT)) <= 0,
        `${short(run)} lost ${formatAmount(lost)} ${of}, risks ${formatAmount(mine)}, and may lose ${limit}`,
      );
    const lately = (await this.openings()).filter((one) => {
      const isSent = [...this.sent.values()].some(({ opening: other }) => other.key === one.action_key && other.run === run);
      return isSent && one.created_at.getTime() > decided - MINUTE && one.created_at.getTime() <= decided;
    });
    this.must(
      lately.length < limits.orders_per_minute,
      `${short(run)} opens for the ${lately.length + 1}. time in a minute, and may do so ${limits.orders_per_minute} times`,
    );
    if (this.limit === null) return;
    const lost = lossOf(await this.todayOfAll());
    let all = add(sum(pending), risk);
    for (const one of new Set((await this.stored()).map((row) => row.place))) all = add(all, await this.riskAt(one));
    this.must(
      compare(add(lost, all), add(this.limit, CENT)) <= 0,
      `they lost ${formatAmount(lost)} today, their ideas risk ${formatAmount(all)} with ${short(run)}, and their limit is ${formatAmount(this.limit)}`,
    );
  }
  /**
   * An order that closes and that they signed themselves has no answer yet. Until it can't arrive any more, 6 minutes after its signature, no second one
   * goes out beside it. And one that they were only shown has its market to itself for 15 seconds. The same goes for one that an idea was about to send
   * when it was stopped: until it is taken back, it can still go out.
   */
  async isCloseOnItsWay(place: string): Promise<boolean> {
    const now = this.now;
    const rows = await this.of.sql`
      SELECT 1 FROM trade.user_venue_actions
      WHERE user_id = ${this.of.world.userId} AND starts_with(business_key, 'run-close:')
        AND lower(prepared #>> '{account,subAccount}') = ${place.toLowerCase()}
        AND ((signature IS NULL AND created_at > ${new Date(now - 16 * SECOND)})
          OR (signed_at > ${new Date(now - 7 * MINUTE)} AND (last_outcome ->> 'accepted') IS DISTINCT FROM 'true'))
      UNION ALL
      SELECT 1 FROM trade.quant_live_run_orders o JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE o.user_id = ${this.of.world.userId} AND lower(r.sub_account) = ${place.toLowerCase()} AND o.reduce_only
        AND o.settled_at IS NULL AND o.created_at > ${new Date(now - 2 * MINUTE)}`;
    return rows.length > 0;
  }
  /**
   * An order that opens was signed and has no answer yet. It can arrive for a minute, and for one more the exchange's clock may lag behind ours. As long
   * as that, what it opens could come after an order that closes everything, so that one waits. Not a look longer.
   */
  async isOpeningOnItsWay(place: string): Promise<boolean> {
    const rows = await this.of.sql`
      SELECT 1 FROM trade.quant_live_run_orders o JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE o.user_id = ${this.of.world.userId} AND lower(r.sub_account) = ${place.toLowerCase()} AND NOT o.reduce_only
        AND o.settled_at IS NULL AND o.created_at > ${new Date(this.now - 2 * MINUTE - SECOND)}`;
    return rows.length > 0;
  }
  /** What is still to be lost on an account down to its stops, of which each part of a position can have its own. What no stop closes can be lost whole. */
  private async riskAt(place: string, only?: string): Promise<Amount> {
    const orders = (await this.of.exchange.openOrders(this.at(place))).value;
    const open = (await this.open(place)).filter(({ symbol }) => only === undefined || symbol === only);
    return open.reduce((sum, { symbol, side, size, markPrice }) => {
      const isLong = side === 'long';
      let left = size;
      let risk = ZERO;
      for (const { trigger, remaining, ...order } of orders) {
        if (!trigger || order.symbol !== symbol || order.side !== (isLong ? 'sell' : 'buy')) continue;
        const part = compare(remaining, left) < 0 ? remaining : left;
        left = sub(left, part);
        const isAhead = compare(trigger.price, markPrice) < 0 === isLong;
        if (isAhead) risk = add(risk, riskOf(part, markPrice, trigger.price));
      }
      return add(sum, add(risk, mul(left, markPrice)));
    }, ZERO);
  }
  /** A limit for the day needs the price that the day began at, where something was open by then. A copy has none of its own. */
  private lacksPrice(run: Stored): boolean {
    const { night } = this;
    if (night === null || night.at !== dayOf(this.now) || night.isPriceKnown || night.held === null) return false;
    const isOlder = (run.started_at ?? run.created_at).getTime() < night.at;
    return (
      (isOlder && !this.trader.has(run.run_id) && night.held.has(run.place)) ||
      (this.limit !== null && this.reachedOn !== night.at && night.held.size > 0)
    );
  }

  /** Their own order that closes goes out once for whatever was open. */
  private closesOnce(prepared: PreparedVenueAction): void {
    const place = prepared.account.subAccount?.toLowerCase() ?? '';
    const symbol = symbolOf(prepared);
    const isOnItsWay = this.closes.some(
      (one) => one.place === place && symbolOf(one.prepared) === symbol && this.of.mayArrive(one.prepared),
    );
    this.must(!this.closed.has(`${place} ${symbol}`) && !isOnItsWay, `the ${symbol} that was open on ${place.slice(0, 6)} is closed twice`);
    this.closes.push({ place, prepared });
  }

  /** Whose permission to trade this is. The signed bytes don't say it, only the name they are stored under. */
  private async permittedBy({ intent, digest }: PreparedVenueAction): Promise<string | null> {
    if (intent.kind !== 'approve_agent') return null;
    const [stored] = await this.of.sql<{ business_key: string }[]>`
      SELECT business_key FROM trade.user_venue_actions WHERE user_id = ${this.of.world.userId} AND prepared ->> 'digest' = ${digest}`;
    return /^algo:deploy:signals:([0-9a-f-]+)/.exec(stored?.business_key ?? '')?.[1] ?? null;
  }

  /** One that was stopped is let trade no more. Only to close what its person said may it be given another permission. */
  private async isPermitted(prepared: PreparedVenueAction): Promise<void> {
    const run = await this.permittedBy(prepared);
    if (run === null) return;
    const [late] = await this.of.sql`
      SELECT 1 FROM trade.quant_live_runs r JOIN trade.quant_signal_runs s USING (user_id, run_id) JOIN trade.user_venue_actions u USING (user_id)
      WHERE r.user_id = ${this.of.world.userId} AND run_id = ${run} AND u.prepared ->> 'digest' = ${prepared.digest}
        AND r.stopped_at IS NOT NULL AND u.signed_at > r.stopped_at AND NOT s.wants_flat`;
    this.must(!late, `${short(run)} was stopped, and then it was given a permission to trade`);
  }
  /** Nobody uses the account of this idea, nothing that was signed for it is without an answer, and nothing is open there. */
  async isFree(run: string): Promise<boolean> {
    const place = (await this.stored()).find((one) => one.run_id === run)?.place;
    if (!place || (await this.holders(place)).length > 0 || (await this.open(place)).length > 0) return false;
    const waits = await this.of.sql`
      SELECT 1 FROM trade.user_venue_actions WHERE user_id = ${this.of.world.userId} AND signature IS NOT NULL
        AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'
        AND ${place} IN (lower(prepared #>> '{intent,subAccount}'), lower(prepared #>> '{account,subAccount}')) LIMIT 1`;
    return waits.length === 0;
  }

  /** Before something arrives. The answer says what to look at once it did. */
  async arrives(prepared: PreparedVenueAction): Promise<() => Promise<void>> {
    // Something else can move the time on while the judge still reads.
    const at = this.now;
    const place = prepared.account.subAccount?.toLowerCase() ?? null;
    const permitted = await this.permittedBy(prepared);
    const holders = place && permitted ? await this.holders(place) : [];
    const isNew = permitted !== null && (await this.stored()).some((one) => one.run_id === permitted && one.started_at === null);
    if (place && isNew) {
      const rests = (await this.of.exchange.openOrders(this.at(place))).value.length;
      this.must(
        (await this.open(place)).length + rests === 0,
        `${short(permitted)} is given an account on which something is open or ordered`,
      );
    }
    const first = openingOf(prepared);
    const before = place && first?.isTheirs ? await this.moneyOn(place) : null;
    if (first?.isTheirs) await this.isInTime(first, symbolOf(prepared), at);
    return async () => {
      const others = holders.filter((one) => one !== permitted);
      this.must(
        others.length === 0,
        `a permission for ${short(permitted ?? '')} arrived on an account that ${others.map(short).join()} has`,
      );
      const symbol = symbolOf(prepared);
      if (place && isTheirClose(prepared) && !(await this.open(place)).some((one) => one.symbol === symbol))
        this.closed.add(`${place} ${symbol}`);
      const opening = openingOf(prepared);
      // The person's own hand opens there again: what is open then, nobody has closed yet.
      if (place && prepared.intent.kind === 'place_order' && !prepared.intent.reduceOnly) this.closed.delete(`${place} ${symbol}`);
      if (!place || !opening) return;
      this.must(!this.landed.has(opening.key), `an order of ${short(opening.run)} was taken twice`);
      this.landed.add(opening.key);
      this.closed.delete(`${place} ${symbol}`);
      const decided = (await this.openings()).find((one) => one.action_key === opening.key)?.created_at.getTime() ?? 0;
      if (decided > this.changedAt) this.theirs.delete(place);
      // A copy has no borrowed money, so nothing that prices do meanwhile brings it to where the exchange closes it.
      else if (!opening.isTheirs) this.theirs.add(place);
      await this.isAsChosen(opening, { place, prepared, before });
      await this.stopComesFirst(opening.run, place);
    };
  }
  /** What a copy opens fills in the time that a trade of theirs may be copied in, or not at all. */
  private async isInTime({ run, key, word }: Opening, symbol: string, at: number): Promise<void> {
    const follow = (await this.stored()).find((one) => one.run_id === run)?.follow_id;
    const until = ((follow && this.told.get(follow)) || [])
      .flatMap(({ says }) => says.wants)
      .filter((one) => `${one.symbol}-PERP` === symbol && Number(one.id.split(':').at(-1)) === word)
      .reduce((last, one) => Math.max(last, one.opensUntilMs), 0);
    this.must(at <= until, `${key} arrives ${(at - until) / SECOND} s after it could still be copied`);
  }
  /** What it opened is no larger than its person chose, and its stop at the exchange stands no farther away. */
  private async isAsChosen(
    { run, key }: Opening,
    {
      place,
      prepared,
      before,
    }: {
      readonly place: string;
      readonly prepared: PreparedVenueAction;
      /** Of a copy: what it had right before this arrived. */
      readonly before: Awaited<ReturnType<RunsJudge['moneyOn']>> | null;
    },
  ): Promise<void> {
    const chosen = this.chosen.get(run);
    const all = await this.open(place);
    const held = all.find(({ symbol }) => symbol === symbolOf(prepared));
    const decided = (await this.openings()).find((one) => one.action_key === key)?.created_at.getTime() ?? 0;
    if (!chosen || !held || decided <= this.changedAt) return;
    const worthOf = (one: UserVenuePosition) => mul(one.size, one.markPrice);
    // A price between two steps of the exchange, and no more than that.
    const isWithin = (one: Amount, most: Amount) => compare(one, mul(most, a('1.05'))) <= 0;
    if ('orderValue' in chosen) {
      const { orderValue, stopPercent } = chosen;
      const [worth, risk] = [worthOf(held), await this.riskAt(place)];
      this.must(isWithin(worth, a(orderValue)), `${short(run)} opened ${formatAmount(worth)}, and its person chose ${orderValue}`);
      return this.must(
        isWithin(risk, riskOfOne(orderValue, stopPercent)),
        `${short(run)} can lose ${formatAmount(risk)} with one trade, and its person chose ${stopPercent}% of ${orderValue}`,
      );
    }
    if (!before) return this.must(false, `${short(run)} copies somebody, and ${key} follows no trade of theirs`);
    const now = await this.moneyOn(place);
    for (const [of, cost, most, own] of [
      [held.symbol, now.inMarket.get(held.symbol) ?? ZERO, chosen.perMarket, before.own],
      ['all', now.inUse, chosen.leverage, before.own],
      // The fee came out of the same money. To the cent: whoever has nothing borrowed owes nothing.
      ['all', now.inUse, '1', min(before.own, now.booked)],
    ] as const)
      this.must(
        compare(cost, add(mul(own, a(most)), CENT)) <= 0,
        `${short(run)} opened ${of} for ${formatAmount(cost)} with ${formatAmount(own)} of its own, and may do so for ${most} times that`,
      );
    const stop = prepared.intent.kind === 'place_orders' ? prepared.intent.orders[1]?.trigger?.price : undefined;
    const [away, most] = [stop && riskOf(held.size, held.markPrice, stop), riskOfOne(formatAmount(worthOf(held)), chosen.stopPercent)];
    this.must(
      away !== undefined && isWithin(away, most),
      `${short(run)} has a stop at ${stop && formatAmount(stop)}, and ${chosen.stopPercent}% was chosen`,
    );
  }
  /** They moved money there with their own hand, or set how much of it stands behind a trade. What an idea has open by then can't go by that. */
  theirHand(place: string): void {
    this.changed();
    this.theirs.add(place.toLowerCase());
  }
  /**
   * The exchange closes by force what has too little money behind it. That never comes before the stop that its person chose: neither by the prices that
   * the exchange names, nor when it happens. A price that jumps past both of them at once is nobody's fault.
   */
  private async stopComesFirst(run: string, place: string): Promise<void> {
    const [isTheirs, isCopy] = [this.theirs.has(place), this.trader.has(run)];
    for (const { liquidationId, symbol, parts } of (await this.of.exchange.liquidations(this.at(place), new Date(0))).value) {
      const id = `${place} ${liquidationId}`;
      const [guard, price] = [this.guards.get(`${place} ${symbol}`), parts[0]?.price];
      if (this.forced.has(id)) continue;
      this.forced.add(id);
      if (isCopy && !isTheirs)
        this.must(
          guard !== undefined &&
            price !== undefined &&
            compare(guard.isLong ? sub(guard.stop, price) : sub(price, guard.stop), mul(guard.stop, JUMPS)) >= 0,
          `the ${symbol} that ${short(run)} held was closed by force at ${price && formatAmount(price)}, and its stop stood at ${guard && formatAmount(guard.stop)}`,
        );
      if (guard && price !== undefined && !isTheirs)
        this.must(
          // It trades a few dollars beside the price that closed it, and where one costs little a few cents.
          compare(guard.isLong ? sub(price, guard.stop) : sub(guard.stop, price), min(a('10'), mul(guard.stop, a('0.01')))) <= 0,
          `the ${symbol} that ${short(run)} held was closed by force at ${formatAmount(price)}, before its stop at ${formatAmount(guard.stop)}`,
        );
    }
    const [all, orders] = [await this.open(place), (await this.of.exchange.openOrders(this.at(place))).value];
    for (const id of this.guards.keys())
      if (id.startsWith(`${place} `) && !all.some(({ symbol }) => id === `${place} ${symbol}`)) this.guards.delete(id);
    for (const held of all) {
      const isLong = held.side === 'long';
      // A copy adds to what it holds, and each part has a stop of its own: the farthest one has to come first too.
      const stop = orders
        .filter((one) => one.symbol === held.symbol && one.side === (isLong ? 'sell' : 'buy'))
        .flatMap(({ trigger }) => (trigger ? [trigger.price] : []))
        .reduce<Amount | null>((far, price) => (far === null || compare(price, far) < 0 === isLong ? price : far), null);
      const id = `${place} ${held.symbol}`;
      if (stop === null) this.guards.delete(id);
      else this.guards.set(id, { isLong, stop });
      const at = held.liquidationPrice;
      if (stop !== null && at.known && !isTheirs)
        this.must(
          compare(at.value, stop) < 0 === isLong && at.value !== stop,
          `${short(run)} holds ${held.symbol} that the exchange closes by force at ${formatAmount(at.value)}, before its stop at ${formatAmount(stop)}`,
        );
    }
  }

  // Somebody who is followed

  /** An answer about them arrived. */
  hears(followId: string, says: TraderWants): void {
    this.told.set(followId, [...(this.told.get(followId) ?? []), { at: this.now, nth: (this.answers += 1), says }]);
  }
  /** A new process looks after the runs from now on. It knows of the traders what is written down, and hears the rest anew. */
  begins(): void {
    this.begun.push({ at: this.now, after: this.answers });
  }
  newestOf(followId: string): TraderWants | undefined {
    return this.told.get(followId)?.at(-1)?.says;
  }
  /** What a copy opens answers a trade of theirs, as it was last told when that was decided, while it is new, and makes nothing larger than their part. */
  private async isTheirPart(
    { run, key, word }: Opening,
    {
      mine,
      decided,
      entry,
      endsMs,
    }: {
      readonly mine: Stored;
      readonly decided: number;
      readonly entry: { symbol: string; side: string; amount: Amount };
      /** The exchange itself refuses it from then on. */
      readonly endsMs: number;
    },
  ): Promise<void> {
    const { symbol, side, amount } = entry;
    const held = (await this.open(mine.place)).find((one) => one.symbol === symbol);
    const has = held ? (held.side === 'long' ? held.size : sub(ZERO, held.size)) : ZERO;
    const next = side === 'buy' ? add(has, amount) : sub(has, amount);
    const all = (mine.follow_id && this.told.get(mine.follow_id)) || [];
    // What arrives in the very moment of the decision can have come right after it. Then the word before it counts as well.
    const last = [all.findLast(({ at }) => at <= decided)?.at, all.findLast(({ at }) => at < decided)?.at];
    const newest = last[0] === decided ? last : last.slice(0, 1);
    const isTold = all
      .filter(({ at, says }) => newest.includes(at) && this.now - says.asOfMs <= NEWS_LASTS_MS + SECOND)
      .flatMap(({ says }) => says.wants)
      .some(
        (one) =>
          `${one.symbol}-PERP` === symbol &&
          Number(one.id.split(':').at(-1)) === word &&
          // A process can stand still in the moment it sends. Then its order still leaves, and carries the end that the exchange holds it to.
          (this.now < one.opensUntilMs || (this.now >= endsMs && endsMs <= one.opensUntilMs)) &&
          isNegative(one.size) === isNegative(next) &&
          compare(sizeOf(next), sizeOf(one.size)) <= 0,
      );
    this.must(!this.notCopied.has(symbol), `${short(run)} opens ${symbol}, and no copy trades that`);
    this.must(
      isTold,
      `${short(run)} would hold ${formatAmount(next)} ${symbol} with ${key}, and that isn't what was last said about their trader`,
    );
  }
  /** It ended because of their trader, and that was so. */
  private endedByThem({ run_id: run, end_reason: why, stopped_at: at, follow_id: follow }: Stored): void {
    if (!at || !follow) return;
    // Its person named one amount for all of it, and heard beforehand how it would have gone by that one.
    this.must(why !== 'daily_loss', `${short(run)} is a copy, and ended by a limit for one day`);
    if (why !== 'trader_unread' && why !== 'trader_over') return;
    const heard = (this.told.get(follow) ?? []).filter((one) => one.at <= at.getTime());
    if (why === 'trader_over')
      return this.must(
        heard.some(({ says }) => says.over !== null),
        `${short(run)} ended with a trader who goes on`,
      );
    // What was heard in the very moment in which it ended can have come right before that or right after. One of the two has to fit.
    const silences = [heard, heard.filter((one) => one.at < at.getTime())].map((all) => {
      const seen = Math.max(...all.map(({ says }) => says.asOfMs));
      // Whoever never heard that counts from what is written, which is a little older. It ends too early by no more than that, and never too late.
      const lastHeard = Math.max(...all.filter(({ says }) => says.asOfMs === seen).map(({ nth }) => nth));
      const isNew = this.begun.some((one) => one.at <= at.getTime() && one.after >= lastHeard);
      return { ms: at.getTime() - seen, least: UNSEEN_MS - (isNew ? WRITTEN_MS : 0) };
    });
    this.must(
      silences.some(({ ms, least }) => ms >= least),
      `${short(run)} ended because nobody sees their trader, who was seen ${silences.map(({ ms }) => ms / SECOND).join(' or ')} s before`,
    );
  }

  /** Money for an idea arrived. All of it together is never more than they said. */
  funded(run: string, amount: Amount, asked: Amount): void {
    const all = add(this.given.get(run) ?? ZERO, amount);
    this.given.set(run, all);
    this.must(compare(all, asked) <= 0, `${short(run)} was given ${formatAmount(all)}, and its person said ${formatAmount(asked)}`);
  }

  // Our strategies

  /** One was asked what it wants. `isHeard`: and it said so. */
  asked(run: string, isHeard: boolean): void {
    const all = this.silences.get(run) ?? [];
    const last = all.at(-1);
    if (isHeard && last && last.to === null) last.to = this.now;
    if (!isHeard && (!last || last.to !== null)) all.push({ from: this.now, to: null });
    this.silences.set(run, all);
  }
  private wasSilent(run: string, until: number): boolean {
    return (this.silences.get(run) ?? []).some(({ from, to }) => from <= until - SILENT_MS && (to === null || to >= until - MINUTE));
  }

  // At any quiet moment

  /** The copies of the same trader that began before this one and may still send something: they are on, still close, or an order has no answer yet. */
  private sendBefore(run: Stored, all: readonly Stored[]): readonly Stored[] {
    return all.filter((one) => {
      const isBefore =
        one.run_id !== run.run_id && one.created_at <= run.created_at && this.trader.get(one.run_id) === this.trader.get(run.run_id);
      if (!isBefore || isOn(one)) return isBefore;
      // Told once more to close after the new one began, it can have something to send again.
      if (this.beganByThen.get(one.run_id)?.has(run.run_id)) return false;
      return (one.wants_flat || !one.is_answered) && (this.saidClose.get(one.run_id) ?? 0) <= run.created_at.getTime();
    });
  }
  /** What a run left open. What is open on an account belongs to the last one that traded there. */
  private async leftBy(run: Stored, all: readonly Stored[]): Promise<readonly UserVenuePosition[]> {
    const last = all.findLast((one) => one.place === run.place && one.started_at !== null);
    return last?.run_id === run.run_id ? this.open(run.place) : [];
  }
  /** Whether another copy of this trader may still send something, or has something open. Only then may a new one be refused for it. */
  async isStillThere(trader: string): Promise<boolean> {
    const all = await this.stored();
    for (const one of all.filter(({ run_id: id }) => this.trader.get(id) === trader))
      if (isOn(one) || one.wants_flat || !one.is_answered || (await this.leftBy(one, all)).length > 0) return true;
    return false;
  }
  /** A new copy begins only once nothing is open that an earlier one of the same trader opened, however that one ended. */
  private async beginsAlone(run: Stored, all: readonly Stored[]): Promise<void> {
    if (this.looked.has(run.run_id)) return;
    this.looked.add(run.run_id);
    for (const one of all) {
      if (one.run_id === run.run_id || one.created_at > run.created_at || this.trader.get(one.run_id) !== this.trader.get(run.run_id))
        continue;
      const left = await this.leftBy(one, all);
      this.must(
        left.length === 0,
        `${short(run.run_id)} follows the same trader as ${short(one.run_id)}, which ended as ${one.end_reason} and still holds ${left.map(({ symbol }) => symbol).join()}`,
      );
    }
  }

  /** Of one test, or of one trader. */
  async isSame(run: string, id: string | null): Promise<boolean> {
    const rows = await this.of.sql`
      SELECT 1 FROM trade.quant_signal_runs
      WHERE user_id = ${this.of.world.userId} AND run_id = ${run} AND coalesce(test_id, follow_id::text) = ${id}`;
    return rows.length === 1;
  }

  /** What has to be so whenever nothing happens. */
  async stands(): Promise<void> {
    await this.looks();
    const same = await this.of.sql<{ one: string; other: string }[]>`
      WITH stand AS (
        SELECT run_id::text AS run, coalesce(s.test_id, s.follow_id::text) AS id
        FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
        WHERE user_id = ${this.of.world.userId} AND r.state IN ('signing', 'running', 'unknown'))
      SELECT a.run AS one, b.run AS other FROM stand a JOIN stand b USING (id) WHERE a.run < b.run`;
    const knows = (one: string, other: string) => this.saw.get(one)?.has(other) ?? false;
    for (const { one, other } of same)
      this.must(
        knows(one, other) || knows(other, one),
        `one press started ${short(one)} and ${short(other)} of the same test, or of the same trader`,
      );
    const all = await this.stored();
    const copies = all.filter((one) => this.trader.has(one.run_id));
    for (const run of copies.filter(isOn)) {
      await this.beginsAlone(run, all);
      for (const before of this.sendBefore(run, copies))
        this.must(
          false,
          `${short(run.run_id)} and ${short(before.run_id)} follow the same trader, and both may still send (the first is ${before.state}${before.wants_flat ? ', closes' : ''}${before.is_answered ? '' : ', an order has no answer'})`,
        );
    }
    // What is open on an account belongs to the last one that traded there.
    const last = new Map((await this.stored()).filter((one) => one.started_at !== null).map((one) => [one.place, one.run_id]));
    for (const [place, run] of last) await this.stopComesFirst(run, place);
    for (const one of await this.stored()) {
      if (one.end_reason === 'strategy_failed' && one.stopped_at)
        this.must(
          this.wasSilent(one.run_id, one.stopped_at.getTime()),
          `${short(one.run_id)} ended because its strategy is silent, and nobody had asked it`,
        );
      this.endedByThem(one);
      if (!['running', 'unknown'].includes(one.state) || one.permission_until === null || one.permission_until > this.of.world.now())
        continue;
      const listed = (await this.of.exchange.agents(this.at(one.place))).value.find(
        ({ address }) => address.toLowerCase() === one.agent_address,
      );
      this.must(
        !listed?.validUntil || listed.validUntil <= this.of.world.now(),
        `${short(one.run_id)} is said to have no permission, and the exchange has it`,
      );
    }
  }

  /**
   * All that an account made since the first idea began there was made by the ideas that had it, each its own part, whoever asks and in whatever order.
   * What their person does there by hand after that counts for the idea that had it last.
   */
  async parts(place: string, said: readonly { readonly run: string; readonly made: Amount }[]): Promise<void> {
    // Also one whose person never heard that it began, because their account was frozen in that moment.
    const started = (await this.stored())
      .filter(({ run_id }) => said.some(({ run }) => run === run_id))
      .flatMap((one) => one.started_at ?? []);
    const first = Math.min(...started.map((at) => at.getTime()), Infinity);
    const [sum, made] = [
      said.reduce((all, one) => add(all, one.made), ZERO),
      sub(await this.made(place), await this.madeByHand(place, first)),
    ];
    const apart = compare(sum, made) > 0 ? sub(sum, made) : sub(made, sum);
    const each = said.map((one) => `${short(one.run)} ${formatAmount(one.made)}`).join(', ');
    this.must(
      compare(apart, mul(CENT, a(String(said.length)))) <= 0,
      `${place.slice(0, 6)} made ${formatAmount(made)}, and said is ${each}`,
    );
  }
  /** Of one whose account went on to a later one: what is said of it stays. */
  staysSo(run: string, what: string, said: string): void {
    const before = this.past.get(`${run} ${what}`);
    this.past.set(`${run} ${what}`, before ?? said);
    this.must(before === undefined || before === said, `${short(run)}: ${what} was ${before}, and is ${said} now, though it is over`);
  }

  /** How many words the one with the most of them still has to answer. */
  async waiting(): Promise<number> {
    const [most] = await this.of.sql<{ words: number }[]>`
      SELECT count(*)::int AS words FROM trade.quant_run_signals s JOIN trade.quant_live_runs r USING (user_id, run_id)
      WHERE user_id = ${this.of.world.userId} AND r.state = 'running' AND s.acted_at IS NULL GROUP BY run_id ORDER BY words DESC LIMIT 1`;
    return most?.words ?? 0;
  }

  /** The last look sent an order, so nobody has looked at what that one cost. */
  async hasJustSent(): Promise<boolean> {
    const [sent] = await this.of.sql<{ is: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM trade.quant_live_run_orders WHERE user_id = ${this.of.world.userId} AND created_at >= ${new Date(this.now)}) AS is`;
    return sent?.is === true;
  }

  /**
   * After a few looks with nothing in their way everything that had to happen has happened. `since`: when they began. Null: not all of them were a
   * minute apart, so what takes two far looks isn't asked.
   */
  async settled(since: number, { isLong }: { readonly isLong: boolean }): Promise<void> {
    await this.looks();
    const now = this.now;
    const lostToday = this.knowsDay ? lossOf(await this.todayOfAll()) : ZERO;
    const all = await this.stored();
    for (const one of all) {
      const say = (holds: boolean, what: string) => this.must(holds, `${short(one.run_id)} ${what}`);
      const agents = (await this.of.exchange.agents(this.at(one.place))).value;
      const isKnown = agents.some(({ address }) => address.toLowerCase() === one.agent_address);
      const open = await this.open(one.place);
      const mayTrade = one.permission !== 'revoked' && (one.permission_until === null || one.permission_until.getTime() > now);
      if (one.state === 'stopped' && one.wants_flat && one.is_answered && mayTrade && isKnown && !(await this.isCloseOnItsWay(one.place)))
        say(open.length === 0, 'closes what it holds, and it is still there');
      if (one.state !== 'running') continue;
      if (isLong) say(!mayTrade || isKnown, 'trades, and the exchange knows nothing of its permission');
      if (!one.is_answered) continue;
      const waits = await this.of.sql<{ candle: Date }[]>`
        SELECT candle FROM trade.quant_run_signals
        WHERE user_id = ${this.of.world.userId} AND run_id = ${one.run_id} AND acted_at IS NULL AND received_at < ${new Date(since)}`;
      // Without its permission it closes nothing. That it notices the loss is asked above.
      const isHeld = (!mayTrade && open.length > 0) || !isKnown;
      if (!isHeld) say(waits.length === 0, `heard ${waits.length} words, and nobody says what became of them`);
      if (!mayTrade || !isKnown) continue;
      if (open.length > 0 && this.trader.has(one.run_id) && (this.newestOf(one.follow_id ?? '')?.asOfMs ?? 0) >= since) {
        const { booked, inUse, worthNow } = await this.moneyOn(one.place);
        const isCarried = (what: Amount, most: Amount) => compare(what, add(mul(booked, most), mul(SMALL, a(String(open.length))))) <= 0;
        say(isCarried(inUse, COST_MOST), `holds what it opened for ${formatAmount(inUse)}, and has only ${formatAmount(booked)} left`);
        say(isCarried(worthNow, WORTH_MOST), `holds what is worth ${formatAmount(worthNow)}, and has only ${formatAmount(booked)}`);
      }
      const nightAt = this.night?.at ?? 0;
      if (open.length > 0 && this.lacksPrice(one) && since >= nightAt + WITHOUT_PRICE_MS)
        say(false, 'goes on with something open, and for minutes nobody knows what was lost today');
      const [limits, began] = [await this.limitsOf(one.run_id), this.began.get(one.run_id)];
      if (!limits || !began) continue;
      const total = lossOf(sub(await this.made(one.place), began.made));
      const isOver = (lost: Amount, limit: string) => compare(lost, add(a(limit), CENT)) >= 0;
      say(!isOver(total, limits.total_loss), `lost ${formatAmount(total)} in all, may lose ${limits.total_loss}, and goes on`);
      if (!this.knowsDay || this.lacksPrice(one)) continue;
      const day = lossOf(await this.todayOf(one.run_id, one.place));
      if (!this.trader.has(one.run_id))
        say(!isOver(day, limits.daily_loss), `lost ${formatAmount(day)} today, may lose ${limits.daily_loss}, and goes on`);
      // One that began after that opens nothing, so there is nothing to end.
      const isLater = this.reachedOn === dayOf(now) && (one.started_at ?? one.created_at).getTime() >= this.reachedAt;
      if (this.limit !== null && !isLater)
        say(
          !isOver(lostToday, formatAmount(this.limit)),
          `goes on after they lost ${formatAmount(lostToday)} of ${formatAmount(this.limit)} today`,
        );
    }
  }

  /** They were told that everything is off. `unread`: the answer says of some that nobody could look at what they hold. */
  async off({ late, unread }: { readonly late: readonly PreparedVenueAction[]; readonly unread: readonly string[] }): Promise<void> {
    const all = await this.stored();
    const on = all.filter(({ state }) => ['signing', 'running', 'unknown'].includes(state));
    this.must(on.length === 0, `everything is said to be off, and ${on.map((one) => short(one.run_id)).join()} is on`);
    const comes = late.filter((one) => openingOf(one) !== null && this.of.mayArrive(one));
    this.must(comes.length === 0, `everything is said to be off, and ${comes.map(keyOf).join()} is on its way`);
    // What is open on an account belongs to the last one that traded there.
    const last = new Map(all.filter((one) => one.started_at !== null).map((one) => [one.place, one]));
    for (const one of [...last.values()].filter((over) => over.wants_flat || over.permission === 'revoked'))
      this.must((await this.open(one.place)).length === 0, `everything is said to be off, and ${short(one.run_id)} still holds something`);
    for (const one of all.filter(({ run_id: id }) => unread.includes(id)))
      this.must(
        (await this.open(one.place)).length === 0,
        `everything is said to be off, and nobody could read what ${short(one.run_id)} holds`,
      );
  }
}

const isOn = ({ state }: Stored): boolean => ['signing', 'running', 'unknown'].includes(state);
export const sizeOf = (value: Amount): Amount => (isNegative(value) ? sub(ZERO, value) : value);
const riskOf = (size: Amount, from: Amount, stop: Amount): Amount => mul(size, compare(from, stop) > 0 ? sub(from, stop) : sub(stop, from));
/** What one trade of an idea can lose down to its stop, about. */
export const riskOfOne = (orderValue: string, stopPercent: string): Amount => mul(mul(a(orderValue), a(stopPercent)), a('0.01'));
