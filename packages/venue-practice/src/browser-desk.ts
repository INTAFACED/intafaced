/**
 * The account of one browser, asked the way the desk asks our service: the same questions, the same answers and the same refusals (svc-trade's
 * `user-venue-rest.ts`, `user-venue-door.ts` and `protections.ts`), so that one order path and one review serve both. Nothing here knows how to reach a
 * server, and there is no key: a seal that never leaves this page says that a press was made here.
 */
import { add, compare, div, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  cancelsTakenTogether,
  decodeVenueWire,
  entryWithExitsOf,
  entryWithExitsProblem,
  exitProtectsNow,
  firesAtOnce,
  HISTORY_PAGE_SIZES,
  historyPage,
  isTriggerEntry,
  orderOriginOf,
  ordersTakenTogether,
  parseHistoryQuery,
  triggerEntryProblem,
  triggerFiresAbove,
  venueClientOrderId,
  VenueHistoryQueryError,
  VenueRefusalError,
  VenueWireError,
  venueWireText,
  type AsOf,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueHistoryRange,
  type UserVenueMarket,
  type UserVenueOrder,
  type VenueIntent,
  type VenueRefusal,
  type VenueSignature,
  type VenueSigner,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { BrowserStore } from './browser-store.js';
import type { PracticeVenue } from './venue.js';

/** What our service sets for its own exchange, and what holds here in the same way. */
export interface DeskTerms {
  /** Our fee, and the address that earns it. */
  readonly builder: { readonly address: string; readonly feeBps: string };
  /** How far from the best price a market order may fill. */
  readonly marketSlippageBps: number;
  /** The same for a close and a stop, which have to get out. */
  readonly closeSlippageBps: number;
}
export interface DeskQuestion {
  readonly method: string;
  /** Without `/api/v1/venue`. */
  readonly path: string;
  readonly query: Readonly<Record<string, string | undefined>>;
  readonly body: string | null;
}
export interface DeskAnswer {
  readonly status: number;
  readonly text: string;
}
export interface BrowserDeskOptions {
  readonly venue: PracticeVenue;
  /** Whose account it is. Nobody else has one here. */
  readonly owner: string;
  /** What a press on this page signs with. */
  readonly seal: string;
  readonly terms: DeskTerms;
  readonly clock: () => Date;
  /** The furthest price on the exchange's grid that a stop or a close may fill at, exactly as the desk works it out. */
  readonly onGrid: (side: 'buy' | 'sell', at: { readonly moved: string; readonly reference: string; readonly tick: string }) => string;
  /** What the public list says of each market just now. A market it doesn't have isn't shown. */
  readonly listed: (symbol: string) => Partial<UserVenueMarket> | null;
  /** Where the names of actions are kept with what they did, so that a page that was opened again can still say it. */
  readonly done?: Pick<BrowserStore, 'name' | 'outcomeOf'>;
}

interface Action {
  readonly prepared: PreparedVenueAction;
  signedAt: Date | null;
  outcome: VenueSubmitOutcome | null;
}

export class DeskRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
const no = (code: string, message: string, status = 409): never => {
  throw new DeskRefusal(code, message, status);
};
const invalid = (message: string): never => no('trade.venue_request_invalid', message, 400);

const WORDS: Readonly<Record<number, string>> = { 404: 'NotFound', 422: 'InvalidOrder', 503: 'ExchangeNotAvailable' };
/** The kind of the action before the first colon, as in every business key of ours. */
const KEY = /^[a-z][a-z0-9.-]*:.+$/;
const PROTECTION_ID = /^[A-Za-z0-9_-]{1,64}$/;
interface ExitKind {
  readonly role: 'take_profit' | 'stop_loss';
  readonly atLimit: boolean;
}
const EXITS: ReadonlyMap<string, ExitKind> = new Map([
  ['take_profit', { role: 'take_profit', atLimit: false }],
  ['stop_loss', { role: 'stop_loss', atLimit: false }],
  ['stop_market', { role: 'stop_loss', atLimit: false }],
  ['take_profit_limit', { role: 'take_profit', atLimit: true }],
  ['stop_limit', { role: 'stop_loss', atLimit: true }],
]);
const kindOf = (kind: string): ExitKind | null => EXITS.get(kind) ?? null;
/** What a page sends says itself what it is. The rest of it is read field by field, where it is used. */
const field = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined;
const isIntent = (value: unknown): value is VenueIntent => typeof field(value, 'kind') === 'string';
const isOrder = (value: unknown): value is PlaceUserOrderIntent => field(value, 'kind') === 'place_order';
const isOwner = (value: unknown): value is VenueSigner => field(value, 'role') === 'owner' && typeof field(value, 'address') === 'string';
const isSignature = (value: unknown): value is VenueSignature =>
  ['signature', 'digest', 'signedBy'].every((name) => typeof field(value, name) === 'string');
const isAmount = (value: unknown): value is Amount => typeof value === 'bigint';
const positive = (value: unknown, name: string): Amount => {
  const amount = isAmount(value) ? value : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? parseAmount(value) : ZERO;
  return amount > ZERO ? amount : invalid(`${name} must be a positive decimal string`);
};
const same = (a: unknown, b: unknown): boolean => venueWireText(sorted(a)) === venueWireText(sorted(b));
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value !== null && typeof value === 'object' && !(value instanceof Date)
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, one]) => one !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, one]) => [key, sorted(one)]),
        )
      : value;
const rests = ({ status }: UserVenueOrder): boolean => status === 'open' || status === 'partially_filled';
const ordersOf = (intent: VenueIntent): readonly PlaceUserOrderIntent[] =>
  intent.kind === 'place_order'
    ? [intent]
    : intent.kind === 'place_orders'
      ? intent.orders
      : intent.kind === 'replace_order'
        ? [intent.order]
        : [];

/** Two orders that ask for the same. The worst price of a market order moves with each review, so it isn't part of it. */
const says = (o: PlaceUserOrderIntent) => [
  o.symbol,
  o.side,
  o.type,
  o.amount,
  o.type === 'market' ? null : o.price,
  o.reduceOnly,
  o.trigger ? [o.trigger.role, o.trigger.price] : null,
];
const asked = (intent: VenueIntent): string | null => {
  if (intent.kind !== 'place_order' && intent.kind !== 'place_orders') return null;
  const orders = ordersOf(intent);
  const entry = entryWithExitsOf(orders)?.entry;
  return venueWireText(entry ? [says(entry)] : orders.map(says));
};
const refusedBy = (outcome: VenueSubmitOutcome | null): boolean => outcome?.definite === true && !outcome.accepted;

type Query = DeskQuestion['query'];
type Body = Readonly<Record<string, unknown>>;

export class BrowserDesk {
  /** What was made ready here. After a reload it is gone, and so is every press on it: the account itself says what was done. */
  private readonly actions = new Map<string, Action>();
  private readonly account: UserVenueAccount;
  private readonly signer: VenueSigner;
  private readonly builderBps: Amount;
  private allowed: Promise<unknown> | null = null;

  constructor(private readonly options: BrowserDeskOptions) {
    this.account = { venueId: options.venue.venue.id, owner: options.owner.toLowerCase(), subAccount: null };
    this.signer = { role: 'owner', address: this.account.owner };
    this.builderBps = parseAmount(options.terms.builder.feeBps);
  }

  private get venue(): PracticeVenue {
    return this.options.venue;
  }

  async ask(question: DeskQuestion): Promise<DeskAnswer> {
    try {
      const value = await this.valueOf(question);
      return { status: 200, text: venueWireText(value) };
    } catch (error) {
      return this.refusal(error, question.method === 'GET');
    }
  }

  private refusal(error: unknown, reads: boolean): DeskAnswer {
    const said = (status: number, body: Body): DeskAnswer => ({
      status,
      text: JSON.stringify({ code: WORDS[status] ?? 'BadRequest', ...body, ...(reads ? {} : { sent: false }) }),
    });
    if (error instanceof VenueRefusalError)
      return said(error.refusal.code === 'venue_down' ? 503 : 422, {
        message: error.refusal.detail,
        intafacedCode: `trade.venue.${error.refusal.code}`,
        refusal: error.refusal,
      });
    if (error instanceof DeskRefusal) return said(error.status, { message: error.message, intafacedCode: error.code });
    if (error instanceof VenueWireError) return said(400, { message: error.message, intafacedCode: 'trade.venue_request_invalid' });
    throw error;
  }

  private valueOf({ method, path, query, body }: DeskQuestion): Promise<unknown> {
    if (method === 'GET') {
      if (path === '/status') return Promise.resolve(this.status());
      if (path === '/markets') return this.markets();
      if (path === '/best-prices') return this.bestPrices(query);
      if (path === '/protections') return Promise.resolve({ protections: [] });
      if (path === '/protection-agent') return Promise.resolve(this.agent());
      if ((query.owner ?? '').toLowerCase() !== this.account.owner || query.subAccount) return Promise.resolve(this.notThis());
      if (path === '/fills') return this.fills(query);
      if (path === '/orders/history') return this.orderHistory(query);
      if (path === '/builder-fee-approval') return this.feeAllowed();
      const read = Object.hasOwn(READS, path) ? READS[path] : undefined;
      return read ? read(this.venue, this.account, query) : Promise.resolve(this.notOffered());
    }
    const parsed: unknown = body === null ? null : JSON.parse(body);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
      return Promise.resolve(invalid('the body must be a JSON object'));
    const sent = decodeVenueWire<Body>(parsed);
    if (method !== 'POST') return Promise.resolve(this.notOffered());
    if (path === '/submit') return this.submit(sent);
    const own = typeof sent.owner === 'string' && sent.owner.toLowerCase() === this.account.owner && !sent.subAccount;
    if (!own) return Promise.resolve(this.notThis());
    if (path === '/preview') return this.preview(sent);
    if (path === '/prepare') return this.prepare(sent);
    if (path === '/protections') return this.protect(sent);
    if (path === '/protections/move') return this.move(sent);
    return Promise.resolve(this.notOffered());
  }

  private notOffered(detail = 'this isn’t part of an account that lives in this browser'): never {
    throw new VenueRefusalError({ venueId: this.account.venueId, code: 'not_offered', detail });
  }

  private notThis(): never {
    return no('trade.venue_account_unknown', 'this browser holds one account, and this is not it', 404);
  }

  // What the exchange is, and its markets

  private status() {
    const { venue } = this.venue;
    const { builder, closeSlippageBps } = this.options.terms;
    return {
      enabled: true,
      available: true,
      venue: { id: venue.id, displayName: venue.displayName, proofLevel: venue.proofLevel, practice: true },
      ordersPerAction: ordersTakenTogether(venue),
      reversesTogether: ordersTakenTogether(venue) >= 2,
      amendsInPlace: false,
      replacesCarryBuilderFee: true,
      movesTriggersInPlace: true,
      replacedOrdersPostOnly: false,
      cancelsPerAction: cancelsTakenTogether(venue),
      exitsWithEntry: true,
      entersOnTrigger: true,
      // There is no session and no key: each press is made here, by whoever sits before this browser.
      tradesSignedBy: 'owner_wallet',
      withdrawalChainId: null,
      withdrawalNetworks: [],
      scheduledCancel: null,
      test: true,
      label: 'TEST',
      chainId: this.venue.chainId,
      deposit: null,
      walletReads: null,
      builder: { address: builder.address, feeBps: this.builderBps },
      builderAddress: builder.address,
      closeSlippageBps,
    };
  }

  private async markets(): Promise<AsOf<readonly UserVenueMarket[]>> {
    const read = await this.venue.markets(this.account);
    const value = read.value.flatMap((market) => {
      const now = this.options.listed(market.symbol);
      return now ? [{ ...market, ...now, listing: { routing: 'show', delisted: false } }] : [];
    });
    return { ...read, value };
  }
  private async market(symbol: string): Promise<UserVenueMarket> {
    const found = (await this.venue.markets(this.account)).value.find((m) => m.symbol === symbol);
    return found ?? no('trade.venue.unknown_market', `${symbol} isn’t traded here`, 422);
  }
  private async bestPrices({ symbol }: Query) {
    if (!symbol) return invalid('symbol is required');
    const best = await this.venue.bestPrices(symbol);
    return {
      ...best,
      slippageCapBps: { known: true, value: String(this.options.terms.marketSlippageBps) },
      spreadLimitBps: { known: false },
    };
  }

  // The account

  private async fills({ since }: Query) {
    const read = await this.venue.fills(this.account, timeOf(since));
    if (read.value.length === 0) return read;
    const orders = new Map(
      (await this.venue.orderHistory(this.account)).value.flatMap(({ order }) =>
        order.venueClientOrderId ? [[order.venueClientOrderId, order] as const] : [],
      ),
    );
    const value = read.value.map((fill: UserVenueFill) => {
      const order = fill.origin || fill.venueClientOrderId === null ? undefined : orders.get(fill.venueClientOrderId);
      return order ? { ...fill, origin: orderOriginOf(order) } : fill;
    });
    return { ...read, value };
  }

  private async orderHistory(query: Query) {
    const { owner: _owner, subAccount: _sub, venueId: _venue, ...asks } = query;
    try {
      const wanted = parseHistoryQuery({ limit: String(HISTORY_PAGE_SIZES[0]), ...asks });
      if (wanted.label !== null) return { ...historyPage({ ...(await this.venue.orderHistory(this.account)), value: [] }, wanted) };
      return historyPage(await this.venue.orderHistory(this.account), wanted, this.venue.venue.displayName);
    } catch (error) {
      if (error instanceof VenueHistoryQueryError) return no(error.code, error.message, 400);
      throw error;
    }
  }

  // An order: looked at, made ready, sent

  private withFee(order: PlaceUserOrderIntent): PlaceUserOrderIntent {
    const spotBuy = !order.symbol.endsWith('-PERP') && order.side === 'buy';
    return { ...order, builderFee: spotBuy ? null : { builder: this.options.terms.builder.address, feeBps: this.builderBps } };
  }

  private checkOrder(order: unknown): PlaceUserOrderIntent {
    if (!isOrder(order)) return invalid('an order is a place_order');
    if (typeof order.symbol !== 'string' || !/^\S{1,64}$/.test(order.symbol)) invalid('symbol must be a market symbol');
    if (order.side !== 'buy' && order.side !== 'sell') invalid('side must be buy or sell');
    if (order.type !== 'limit' && order.type !== 'market') invalid('type must be limit or market');
    positive(order.amount, 'amount');
    positive(order.price, 'price');
    if (!['GTC', 'IOC', 'ALO'].includes(order.timeInForce)) invalid('timeInForce must be GTC, IOC or ALO');
    if (typeof order.reduceOnly !== 'boolean') invalid('reduceOnly must be true or false');
    if (typeof order.clientOrderKey !== 'string') invalid('clientOrderKey must be the business key of this order');
    return order;
  }

  /** An order that waits for its price to open a trade must still have something to wait for. */
  private async checkWaits(order: PlaceUserOrderIntent): Promise<void> {
    if (!isTriggerEntry(order)) return;
    const problem = triggerEntryProblem(order);
    if (problem) invalid(problem);
    const { mark, tickSize } = await this.market(order.symbol);
    if (!mark.known) return no('trade.no_reference_price', `there is no price for ${order.symbol} now. Nothing was sent`, 422);
    const { price, role } = order.trigger;
    if (firesAtOnce(order, mark.value)) {
      const above = triggerFiresAbove(order.side, role);
      no(
        'trade.venue_entry_fires_now',
        `the mark price is ${formatAmount(mark.value)}, already ${above ? 'at or above' : 'at or below'} ${formatAmount(price)}, so this order would fire at once. Nothing was sent`,
      );
    }
    if (order.type !== 'market') return;
    const bound = this.worst(order.side, { from: price, tick: tickSize, bps: this.options.terms.marketSlippageBps });
    if (order.side === 'buy' ? order.price > bound : order.price < bound)
      no(
        'trade.venue.price_outside_protection',
        `this order could fill further away than its price protection allows. Nothing was sent`,
        422,
      );
  }

  /** How far past the market an order may still trade: a slip in a price is caught here, as our service catches it. */
  private async checkReach(order: PlaceUserOrderIntent): Promise<void> {
    if (order.trigger || order.timeInForce === 'ALO') return;
    const { closeSlippageBps, marketSlippageBps } = this.options.terms;
    const most = BigInt(Math.max(closeSlippageBps, marketSlippageBps) * (order.reduceOnly ? 2 : 1));
    const past = (from: Amount) => (order.side === 'buy' ? order.price - from : from - order.price) * 10_000n > from * most;
    const { mark } = await this.market(order.symbol);
    if (mark.known && !past(mark.value)) return;
    const best = (await this.venue.bestPrices(order.symbol)).value;
    const now = (order.side === 'buy' ? best.ask : best.bid) ?? (mark.known ? mark.value : null);
    if (now === null || !past(now)) return;
    no(
      'trade.venue.price_outside_protection',
      `This ${order.side} could trade at ${formatAmount(order.price)}, more than ${Number(most) / 100}% ${order.side === 'buy' ? 'above' : 'below'} the price now (${formatAmount(now)}). Choose a price closer to the market. Nothing was sent`,
      422,
    );
  }

  private worst(side: 'buy' | 'sell', { from, tick, bps }: { from: Amount; tick: Amount; bps: number }): Amount {
    const share = parseAmount(String(side === 'sell' ? 10_000 - bps : 10_000 + bps));
    const moved = div(mul(from, share), parseAmount('10000'), side === 'sell' ? 'floor' : 'ceil');
    return this.onGrid(side, { moved, reference: from, tick });
  }
  private onGrid(side: 'buy' | 'sell', { moved, reference, tick }: { moved: Amount; reference: Amount; tick: Amount }): Amount {
    if (moved <= ZERO) return ZERO;
    const at = { moved: formatAmount(moved), reference: formatAmount(reference), tick: formatAmount(tick) };
    return parseAmount(this.options.onGrid(side, at));
  }
  private stopWorst(side: 'buy' | 'sell', from: Amount, tick: Amount): Amount {
    return this.worst(side, { from, tick, bps: this.options.terms.closeSlippageBps });
  }

  private async preview(sent: Body) {
    const order = this.withFee(this.checkOrder(sent.intent));
    await this.checkWaits(order);
    await this.checkReach(order);
    const read = await this.venue.preview(this.account, order);
    return { ...read, value: { ...read.value, builderFeeBps: order.builderFee?.feeBps ?? null, feeDiscount: null } };
  }

  /** A stop and a target that go out with an order: on the right side of the price, and priced as they were reviewed. */
  private async checkExits(intent: VenueIntent): Promise<void> {
    const group = intent.kind === 'place_orders' ? entryWithExitsOf(intent.orders) : null;
    if (!group) return;
    const problem = entryWithExitsProblem(group);
    if (problem) invalid(problem);
    const { entry, exits } = group;
    const market = await this.market(entry.symbol);
    const held = (await this.venue.positions(this.account)).value.find((p) => p.symbol === entry.symbol && p.size !== ZERO);
    if (held && (held.side === 'long') === (entry.side === 'sell') && held.size >= entry.amount)
      no(
        'trade.venue_exits_protect_nothing',
        `this order only makes your ${held.side} smaller, so a take profit or stop loss on it would protect nothing: take them off this order. Nothing was sent`,
        400,
      );
    const mark = market.mark.known ? market.mark.value : null;
    const pastMark = mark !== null && (entry.side === 'buy' ? entry.price >= mark : entry.price <= mark);
    const waits = entry.type === 'limit' && entry.timeInForce !== 'IOC' && !pastMark;
    const against = waits ? entry.price : mark;
    for (const exit of exits) {
      const { trigger } = exit;
      if (!trigger) return invalid('every order signed with an entry is a take profit or a stop loss of that entry');
      const kind = trigger.role === 'take_profit' ? 'take profit' : 'stop loss';
      const above = (trigger.role === 'take_profit') === (exit.side === 'sell');
      if (against !== null && (above ? trigger.price <= against : trigger.price >= against))
        no(
          'trade.protection_wrong_side',
          `the ${kind} is on the wrong side of the ${waits ? "entry's limit price" : 'mark price'} (${formatAmount(against)}): it must be ${above ? 'above' : 'below'} it. Nothing was sent`,
          400,
        );
      const worst = this.stopWorst(exit.side, trigger.price, market.tickSize);
      if (exit.type !== 'market' || exit.price !== worst)
        no(
          'trade.venue_exit_price_changed',
          `the ${kind}'s worst price is ${formatAmount(worst)} now, and the order you reviewed says ${formatAmount(exit.price)}: review it again. Nothing was sent`,
        );
    }
  }

  /** One take profit and one stop loss for the whole position may wait together, and no second of a kind. */
  private async checkWholeClose(intent: VenueIntent, replaces: readonly string[]): Promise<void> {
    if (intent.kind === 'place_orders' && entryWithExitsOf(intent.orders)) return;
    const closes = ordersOf(intent).filter((o) => o.reduceOnly && (o.trigger != null || o.timeInForce !== 'IOC'));
    if (closes.length === 0) return;
    const [positions, resting] = [(await this.venue.positions(this.account)).value, (await this.venue.openOrders(this.account)).value];
    const replaced = intent.kind === 'replace_order' ? [intent.venueClientOrderId] : replaces;
    const roleOf = (o: { readonly trigger?: { readonly role: 'take_profit' | 'stop_loss' } | null }) => o.trigger?.role ?? null;
    for (const order of closes) {
      const position = positions.find((p) => p.symbol === order.symbol && p.size !== ZERO);
      if (!position || (position.side === 'long') === (order.side === 'buy') || order.amount < position.size) continue;
      const whole = resting.filter(
        (o) =>
          o.symbol === order.symbol &&
          o.reduceOnly &&
          o.side === order.side &&
          rests(o) &&
          o.waitsForEntry !== true &&
          o.remaining >= position.size &&
          !(o.venueClientOrderId !== null && replaced.includes(o.venueClientOrderId)),
      );
      const [target, stop] = [whole.find((o) => roleOf(o) === 'take_profit'), whole.find((o) => roleOf(o) === 'stop_loss')];
      const role = roleOf(order);
      if (role === 'take_profit' ? target : role === 'stop_loss' ? stop : target && stop)
        no(
          'trade.venue_whole_close_taken',
          `one take profit and one stop loss for the whole position may rest together on ${order.symbol}, and there is one already. Nothing was sent`,
        );
    }
  }

  /** Cancelling never leaves an open trade with less stop than it has now, unless that is what was asked for. */
  private async checkStopKept(intent: VenueIntent, replacedBy: string | null): Promise<void> {
    const gone = new Set(
      intent.kind === 'cancel_orders'
        ? intent.orders.map((o) => o.venueClientOrderId.toLowerCase())
        : intent.kind === 'cancel_order'
          ? [venueClientOrderId(this.account.venueId, intent.clientOrderKey).toLowerCase()]
          : [],
    );
    if (gone.size === 0) return;
    const [resting, positions] = [(await this.venue.openOrders(this.account)).value, (await this.venue.positions(this.account)).value];
    const idOf = (o: UserVenueOrder) => o.venueClientOrderId?.toLowerCase() ?? '';
    const leaves = (o: UserVenueOrder) => gone.has(idOf(o)) || gone.has(o.venueOrderId?.toLowerCase() ?? '');
    const newer = replacedBy === null || gone.has(replacedBy) ? null : replacedBy;
    for (const position of positions) {
      const stops = resting.filter(
        (o) =>
          o.symbol === position.symbol &&
          o.reduceOnly &&
          o.trigger?.role === 'stop_loss' &&
          exitProtectsNow(o) &&
          (o.side === 'sell') === (position.side === 'long'),
      );
      const covered = (orders: readonly UserVenueOrder[]) => {
        const sum = orders.reduce((total, o) => total + o.remaining, 0n);
        return sum < position.size ? sum : position.size;
      };
      if (covered(stops.filter((o) => !leaves(o))) >= covered(stops.filter((o) => newer === null || idOf(o) !== newer))) continue;
      no(
        'trade.venue_stop_left_open',
        `cancelling this would leave the ${position.side} position on ${position.symbol} with less stop than it has now: place the new stop first, or say that the stop goes. Nothing was sent`,
      );
    }
  }

  private keyOf(intent: VenueIntent, actionKey: unknown): string {
    const key =
      intent.kind === 'place_order'
        ? intent.clientOrderKey
        : intent.kind === 'place_orders'
          ? intent.actionKey
          : intent.kind === 'cancel_order'
            ? (actionKey ?? `cancel:${intent.clientOrderKey}`)
            : intent.kind === 'update_isolated_margin'
              ? intent.changeKey
              : actionKey;
    if (typeof key !== 'string' || key.length < 3 || key.length > 200 || !KEY.test(key))
      return no('trade.venue_action_key_invalid', `the action key ${JSON.stringify(key ?? null)} is not a business key`, 400);
    return key;
  }
  /** A press that was refused, or a stop that is moved back to where it was, is a new action: it gets the next free name after the first. */
  private nextKey(base: string, over: (was: Action) => boolean): string {
    let key = base;
    for (let n = 2; ; n += 1) {
      const was = this.actions.get(key);
      if (!was || !over(was)) return key;
      key = `${base}:${n}`;
    }
  }

  private async prepare(sent: Body, { replaces = [] }: { readonly replaces?: readonly string[] } = {}) {
    const { intent: named, signer } = sent;
    if (!isIntent(named)) return invalid('intent is required');
    if (!isOwner(signer) || signer.address.toLowerCase() !== this.account.owner)
      return no('trade.venue.signature_mismatch', 'only this browser signs for its account', 422);
    if (!PREPARES.has(named.kind)) return this.notOffered();
    for (const order of ordersOf(named)) this.checkOrder(order);
    const intent: VenueIntent =
      named.kind === 'place_order'
        ? this.withFee(named)
        : named.kind === 'place_orders'
          ? { ...named, orders: named.orders.map((order) => this.withFee(order)) }
          : named.kind === 'replace_order'
            ? { ...named, order: this.withFee(named.order) }
            : named;
    const base = this.keyOf(intent, sent.actionKey);
    const over =
      intent.kind === 'cancel_order' || intent.kind === 'cancel_orders' || (intent.kind === 'place_order' && sent.retryRefused === true)
        ? (was: Action) => refusedBy(was.outcome)
        : intent.kind === 'move_trigger' || intent.kind === 'update_leverage'
          ? (was: Action) => was.outcome?.definite === true
          : () => false;
    const key = this.nextKey(base, over);
    const reviewedAt = typeof sent.reviewedAt === 'string' ? Date.parse(sent.reviewedAt) : Number.NaN;
    const standing = this.actions.get(key);
    if (!standing?.signedAt && sent.removesStop !== true)
      await this.checkStopKept(intent, typeof sent.replacedBy === 'string' ? sent.replacedBy.toLowerCase() : null);
    if (standing) return this.again(key, standing, intent);
    await this.checkExits(intent);
    await this.checkWholeClose(intent, replaces);
    for (const order of ordersOf(intent)) {
      await this.checkWaits(order);
      await this.checkReach(order);
    }
    if (intent.kind === 'replace_order') await this.checkKeepsExits(intent.venueClientOrderId);
    if (!Number.isNaN(reviewedAt)) {
      const wanted = asked(intent);
      const sentAlready = [...this.actions.values()].some(
        (one) =>
          one.signedAt !== null && one.signedAt.getTime() >= reviewedAt && !refusedBy(one.outcome) && asked(one.prepared.intent) === wanted,
      );
      if (wanted !== null && sentAlready)
        no('trade.venue_same_order_sent', 'the same order went out after this review was opened. Nothing was sent');
    }
    if (ordersOf(intent).some((o) => o.builderFee)) await this.allowFee();
    const prepared = await this.venue.prepare(this.account, this.signer, intent);
    // Everything above waited, and the same press may have come twice meanwhile: the first one stands.
    const first = this.actions.get(key);
    if (first) return this.again(key, first, intent);
    this.actions.set(key, { prepared, signedAt: null, outcome: null });
    return { actionKey: key, prepared, reused: false, signed: false, lastOutcome: null, environment: 'demo', test: true };
  }
  private again(key: string, { prepared, signedAt, outcome }: Action, intent: VenueIntent) {
    if (!same(prepared.intent, intent))
      no('idempotency.conflict', `the key ${key} was already used for a different action; a new action needs a new key`);
    return { actionKey: key, prepared, reused: true, signed: signedAt !== null, lastOutcome: outcome, environment: 'demo', test: true };
  }
  /** An order with a stop beside it isn't changed: nobody could say whether the stop stays with it. */
  private async checkKeepsExits(changed: string): Promise<void> {
    const cloid = changed.toLowerCase();
    const held = (await this.venue.openOrders(this.account)).value.some(
      (o) => o.waitsForEntry === true && o.parentClientOrderId?.toLowerCase() === cloid,
    );
    if (held)
      no(
        'trade.venue_order_holds_exits',
        'a take profit or stop loss waits with this order: cancel the order, then place it again. Nothing was sent',
      );
  }

  /** Stops here wait in the account itself: nobody else has to be allowed to send them. */
  private agent() {
    return {
      agentAddress: this.account.owner,
      agentName: '',
      approved: true,
      validUntil: null,
      activeUses: 0,
      otherUses: 0,
      waitingExits: 0,
    };
  }
  private async feeAllowed(): Promise<AsOf<Amount>> {
    const read = await this.venue.builderFeeApproval(this.account, this.options.terms.builder.address);
    return { ...read, value: read.value > this.builderBps ? read.value : this.builderBps };
  }
  /** Our fee is agreed to with the account itself. Said once to the engine, because it takes no order with a fee that nobody allowed. */
  private allowFee(): Promise<unknown> {
    return (this.allowed ??= (async () => {
      const { address } = this.options.terms.builder;
      if ((await this.venue.builderFeeApproval(this.account, address)).value >= this.builderBps) return;
      const prepared = await this.venue.prepare(this.account, this.signer, {
        kind: 'approve_builder_fee',
        builder: address,
        maxFeeBps: this.builderBps,
      });
      const outcome = await this.venue.submit(prepared, this.sealed(prepared));
      if (outcome.definite && !outcome.accepted) throw new VenueRefusalError(outcome.refusal);
    })().catch((error: unknown) => {
      this.allowed = null;
      throw error;
    }));
  }
  private sealed({ digest }: PreparedVenueAction): VenueSignature {
    return { digest, signature: this.options.seal, signedBy: this.account.owner };
  }

  private async submit(sent: Body) {
    const key = typeof sent.actionKey === 'string' ? sent.actionKey.trim() : '';
    const action = this.actions.get(key);
    if (!action) return no('trade.venue_action_unknown', `no prepared action under ${JSON.stringify(key)}: prepare it first`, 404);
    if (action.outcome?.definite) return { actionKey: key, outcome: action.outcome, readBack: null, replayed: true };
    const { signature } = sent;
    if (!isSignature(signature)) return invalid('signature must be { digest, signature, signedBy }');
    // The engine takes one action once, whoever sends it and however often: this only says since when it is on its way.
    action.signedAt ??= this.options.clock();
    this.options.done?.name(action.prepared.nonce, key);
    try {
      const outcome = await this.venue.submit(action.prepared, signature);
      if (outcome.definite) action.outcome = outcome;
      return { actionKey: key, outcome: action.outcome ?? outcome, readBack: null, replayed: false };
    } catch (error) {
      // A refusal comes before the engine did anything, and what couldn't be written didn't happen.
      if (!(await this.done(action))) action.signedAt = null;
      throw error;
    }
  }
  private async done({ prepared }: Action): Promise<boolean> {
    if (prepared.venueClientOrderId === null) return false;
    return (await this.venue.orderByClientId(this.account, prepared.venueClientOrderId)).value !== null;
  }

  // A stop or a target of an open trade

  private async protect(sent: Body) {
    const { kind, side, symbol, clientOrderId } = sent;
    const is = typeof kind === 'string' ? kindOf(kind) : null;
    if (kind === 'trailing_stop') return this.notOffered('a trailing stop isn’t offered here');
    if (!is) return invalid('kind must be take_profit, take_profit_limit, stop_loss, stop_market or stop_limit');
    if (side !== 'buy' && side !== 'sell') return invalid('side must be buy or sell');
    if (typeof symbol !== 'string') return invalid('symbol is required');
    if (typeof clientOrderId !== 'string' || !PROTECTION_ID.test(clientOrderId))
      return invalid('clientOrderId must be 1 to 64 letters, digits, - or _');
    if ((sent.triggerSource ?? 'mark') !== 'mark') return no('trade.trigger_source_unset', 'a stop here waits for the mark price', 400);
    const amount = positive(sent.quantity, 'quantity');
    const triggerPrice = positive(sent.triggerPrice, 'triggerPrice');
    const limit = is.atLimit ? positive(sent.limitPrice, 'limitPrice') : null;
    const market = await this.market(symbol);
    const position = (await this.venue.positions(this.account)).value.find((p) => p.symbol === symbol && p.size !== ZERO);
    if (!position || (position.side === 'long') === (side === 'buy'))
      return no(
        'trade.conditional_would_increase',
        `a ${side} here would open or enlarge a position on ${symbol}, and a protection only closes one`,
        400,
      );
    if (compare(amount, position.size) > 0)
      no(
        'trade.protection_above_position',
        `${formatAmount(amount)} is more than the position holds (${formatAmount(position.size)})`,
        400,
      );
    this.checkRightSide({ role: is.role, side, triggerPrice }, market);
    const replaces = [sent.replaces ?? []].flat().filter((id): id is string => typeof id === 'string' && id !== '');
    const resting = (await this.venue.openOrders(this.account)).value.filter(
      (o) => o.symbol === symbol && o.reduceOnly && o.side === side && exitProtectsNow(o) && o.trigger?.role === is.role,
    );
    const replaced = replaces.map(
      (id) =>
        resting.find((o) => o.venueClientOrderId?.toLowerCase() === id.toLowerCase())?.venueClientOrderId ??
        no('trade.trigger_not_resting', `no ${is.role.replace('_', ' ')} ${id} waits on ${symbol}: nothing was prepared`),
    );
    const answer = await this.prepare(
      {
        signer: this.signer,
        intent: {
          kind: 'place_order',
          symbol,
          side,
          type: is.atLimit ? 'limit' : 'market',
          amount,
          price: limit ?? this.stopWorst(side, triggerPrice, market.tickSize),
          timeInForce: is.atLimit ? 'GTC' : 'IOC',
          reduceOnly: true,
          trigger: { price: triggerPrice, source: 'mark', role: is.role },
          parentClientOrderKey: null,
          clientOrderKey: `protection:${this.account.owner}:${String(kind)}:${clientOrderId}`,
          builderFee: null,
        } satisfies PlaceUserOrderIntent,
      },
      { replaces: replaced },
    );
    return { restsOn: 'venue', actionKey: answer.actionKey, prepared: answer.prepared, reused: answer.reused };
  }

  private checkRightSide(
    { role, side, triggerPrice }: { role: 'take_profit' | 'stop_loss'; side: 'buy' | 'sell'; triggerPrice: Amount },
    market: UserVenueMarket,
  ): void {
    if (!market.mark.known) return;
    const now = market.mark.value;
    const above = (role === 'take_profit') === (side === 'sell');
    if (above ? triggerPrice > now : triggerPrice < now) return;
    no(
      'trade.protection_wrong_side',
      `That price is on the wrong side of the mark price (now ${formatAmount(now)}): it must be ${above ? 'above' : 'below'} it. Nothing was saved.`,
      400,
    );
  }

  private async move(sent: Body) {
    const { symbol, venueClientOrderId: id } = sent;
    if (typeof symbol !== 'string' || typeof id !== 'string') return invalid('symbol and venueClientOrderId are required');
    const cloid = id.toLowerCase();
    const triggerPrice = positive(sent.triggerPrice, 'triggerPrice');
    const market = await this.market(symbol);
    const order = (await this.venue.openOrders(this.account)).value.find(
      (o) => o.symbol === symbol && exitProtectsNow(o) && o.venueClientOrderId?.toLowerCase() === cloid,
    );
    if (!order?.trigger || !order.reduceOnly || !order.venueClientOrderId)
      return no('trade.trigger_not_resting', `no stop or take profit ${cloid} waits on ${symbol}: nothing was moved`);
    if (triggerPrice % market.tickSize !== ZERO)
      invalid(`the trigger price must be on ${symbol}'s tick (${formatAmount(market.tickSize)})`);
    const { role, price: from } = order.trigger;
    this.checkRightSide({ role, side: order.side, triggerPrice }, market);
    const price =
      order.type === 'limit'
        ? this.onGrid(order.side, { moved: add(order.price, sub(triggerPrice, from)), reference: triggerPrice, tick: market.tickSize })
        : this.stopWorst(order.side, triggerPrice, market.tickSize);
    if (price <= ZERO) invalid('the stop limit would move its limit price to zero or below');
    const answer = await this.prepare({
      signer: this.signer,
      intent: { kind: 'move_trigger', symbol, venueClientOrderId: order.venueClientOrderId, triggerPrice, price } satisfies VenueIntent,
      actionKey: `trigger-move:${this.account.owner}:${cloid}:${formatAmount(triggerPrice)}`,
    });
    return {
      symbol,
      venueClientOrderId: order.venueClientOrderId,
      role,
      from,
      triggerPrice,
      price,
      actionKey: answer.actionKey,
      prepared: answer.prepared,
      reused: answer.reused,
      does: 'move',
      next: 'done',
    };
  }

  // What became of an action

  /**
   * Whether an action whose answer was lost was done. One this page doesn't know was never sent by it: the account would show it. Of an action of another
   * account nothing is known here, and "never sent" would let somebody send it twice.
   */
  async settle(actionKey: string): Promise<{ state: 'never_sent' | 'accepted' | 'refused' | 'waiting'; detail: string | null }> {
    const key = actionKey.trim();
    if (
      key
        .toLowerCase()
        .match(/0x[0-9a-f]{40}(?![0-9a-f])/g)
        ?.some((address) => address !== this.account.owner)
    )
      no('trade.venue_action_unknown', 'this is an action of another account: only that account can say what became of it', 404);
    const action = this.actions.get(key);
    if (!action) {
      const did = this.options.done?.outcomeOf(key);
      if (did?.definite) return did.accepted ? { state: 'accepted', detail: null } : { state: 'refused', detail: did.refusal.detail };
      return { state: (await this.stands(key)) ? 'accepted' : 'never_sent', detail: null };
    }
    if (!action.signedAt) {
      const refusal: VenueRefusal = {
        venueId: this.account.venueId,
        code: 'never_sent',
        detail: 'withdrawn before it was signed and sent',
      };
      action.outcome ??= { definite: true, accepted: false, refusal, asOf: this.options.clock() };
      return { state: 'never_sent', detail: null };
    }
    const last = action.outcome;
    if (last?.definite) return last.accepted ? { state: 'accepted', detail: null } : { state: 'refused', detail: last.refusal.detail };
    return { state: (await this.done(action)) ? 'accepted' : 'waiting', detail: null };
  }
  /** What the account shows of an action from before this page was loaded: the order it placed, moved or cancelled. */
  private async stands(key: string): Promise<boolean> {
    const order = async (cloid: string) => (await this.venue.orderByClientId(this.account, cloid)).value;
    const named = (clientOrderKey: string) => venueClientOrderId(this.account.venueId, clientOrderKey);
    const [kind = '', , cloid = '', at = ''] = key.split(':');
    if (kind === 'trigger-move') {
      const moved = (await order(cloid))?.trigger;
      return moved != null && /^\d+(\.\d+)?$/.test(at) && moved.price === parseAmount(at);
    }
    if (kind === 'cancel') return (await order(named(key.slice(kind.length + 1))))?.status === 'canceled';
    return (await order(named(key))) !== null || (await order(named(`${key}:entry`))) !== null;
  }
  release(actionKey: string): { state: 'free' | 'sent' } {
    return { state: this.actions.get(actionKey.trim())?.signedAt ? 'sent' : 'free' };
  }

  /** The few records about somebody's account that aren't addresses of the exchange. Null: it isn't one of them. */
  async record(path: string, input: Readonly<Record<string, unknown>>): Promise<unknown> {
    const key = typeof input.actionKey === 'string' ? input.actionKey : '';
    const { id, displayName } = this.venue.venue;
    const limits = { venue: { id, name: displayName, test: true }, owner: this.account.owner, active: null, pending: null };
    switch (path) {
      case 'venueAction.settle':
        return this.settle(key);
      case 'venueAction.release':
        return this.release(key);
      case 'entryExits.list':
        return { exits: [] };
      case 'coolDown.get':
        return { ...limits, cooling: null, held: null };
      case 'dailyLoss.get':
        return { ...limits, asset: null, today: null };
      case 'tradeLimit.get':
        return { ...limits, countsFrom: null, counted: null };
      default:
        return this.notOffered();
    }
  }
}

const timeOf = (since: string | undefined): Date => {
  const at = new Date(since ?? 0);
  return Number.isNaN(at.getTime()) ? invalid('since is an ISO time') : at;
};
const RANGES: readonly UserVenueHistoryRange[] = ['day', 'week', 'month', 'all'];
const rangeOf = (range: string | undefined): UserVenueHistoryRange =>
  RANGES.find((one) => one === range) ?? invalid('range is day, week, month or all');
const needed = (value: string | undefined, name: string): string => value || invalid(`${name} is required`);
const PREPARES: ReadonlySet<string> = new Set([
  'place_order',
  'place_orders',
  'replace_order',
  'cancel_order',
  'cancel_orders',
  'move_trigger',
  'update_leverage',
  'update_isolated_margin',
]);
/** Everything else that the desk reads of an account, as our service answers it. */
const READS: Readonly<Record<string, (venue: PracticeVenue, account: UserVenueAccount, query: Query) => Promise<unknown>>> = {
  '/balances': (v, a) => v.balances(a),
  '/orders/open': (v, a) => v.openOrders(a),
  '/orders/by-client-id': (v, a, q) =>
    v.orderByClientId(a, q.clientOrderKey ? venueClientOrderId(a.venueId, q.clientOrderKey) : needed(q.clientOrderId, 'clientOrderId')),
  '/positions': (v, a) => v.positions(a),
  '/funding-payments': (v, a, q) => v.fundingPayments(a, timeOf(q.since)),
  '/liquidations': (v, a, q) => v.liquidations(a, timeOf(q.since)),
  '/liquidation': (v, a, q) => v.liquidationStatus(a, needed(q.symbol, 'symbol')),
  '/leverage': (v, a, q) => v.leverage(a, needed(q.symbol, 'symbol')),
  '/leverage-change': (v, a, q) =>
    v.leverageChange(a, needed(q.symbol, 'symbol'), Number(q.leverageBps), q.marginMode === 'isolated' ? 'isolated' : 'cross'),
  '/isolated-margin': (v, a, q) => v.isolatedMargin(a, needed(q.symbol, 'symbol')),
  '/account-summary': (v, a) => v.accountSummary(a),
  '/account-history': (v, a, q) => v.accountHistory(a, rangeOf(q.range)),
  '/account-mode': (v, a) => v.accountMode(a),
  '/position-mode': (v, a, q) => v.positionMode(a, needed(q.symbol, 'symbol')),
  '/fee-tier': async (v, a) => ({ ...(await v.feeStatus(a)), test: true }),
  '/arrivals': (v, a) => v.arrivals(a),
  '/departures': (v, a) => v.departures(a),
  '/own-moves': (v, a) => v.ownMoves(a),
  '/deposits': (v, a) => v.deposits(a),
  '/withdrawals': async (v) => ({ venueId: v.venue.id, value: [], asOf: new Date() }),
};
