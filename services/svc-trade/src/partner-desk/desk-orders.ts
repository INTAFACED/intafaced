import type { Sql } from 'postgres';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { DeskTerms, OrdersPlacedElsewhere } from '@intafaced/partner-desk-contract';
import {
  decodeVenueWire,
  venueClientOrderId,
  type BuilderFeeShare,
  type OrderBuilderFee,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { DeskRefused, leaderPartSchema, sharesOf, type LeaderPartNote, type LeaderPartState, type PartnerDesk } from './desk-terms.js';

/** The exchanges that svc-partner-desk can read. It reads one of them at a time, and says no to an order from another. */
const OUR_PRACTICE = 'intafaced-practice';
const DESK_VENUES = ['hyperliquid-testnet', OUR_PRACTICE] as const;
export const deskVenueOf = (venueId: string) => DESK_VENUES.find((one) => one === venueId) ?? null;
/** An order without a clear answer is told as unknown after this long. The desk's service asks the exchange itself then. */
const UNANSWERED_MS = 2 * 60_000;
const AT_ONCE = 100;

export interface LeaderPartOrder {
  readonly userId: string;
  readonly businessKey: string;
  readonly signedAt: Date;
  readonly prepared: PreparedVenueAction;
  readonly lastOutcome: VenueSubmitOutcome | null;
  readonly leaderPart: LeaderPartNote;
}

export interface LeaderPartOrders {
  /** Signed orders about whose leader something is still to do: those with a clear answer, and those signed before `unansweredSince`. */
  due(venueIds: readonly string[], unansweredSince: Date, limit: number): Promise<readonly LeaderPartOrder[]>;
  settle(order: LeaderPartOrder, state: Exclude<LeaderPartState, 'to_report' | 'to_check'>, terms?: DeskTerms): Promise<void>;
}

export class SqlLeaderPartOrders implements LeaderPartOrders {
  constructor(private readonly sql: Sql) {}

  async due(venueIds: readonly string[], unansweredSince: Date, limit: number) {
    const rows = await this.sql<
      {
        user_id: string;
        business_key: string;
        signed_at: Date;
        prepared: unknown;
        last_outcome: unknown;
        leader_part: unknown;
        leader_part_state: LeaderPartState;
      }[]
    >`
      SELECT user_id, business_key, signed_at, prepared, last_outcome, leader_part, leader_part_state FROM trade.user_venue_actions
      WHERE leader_part_state IN ('to_report', 'to_check') AND signature IS NOT NULL
        AND venue_id = ANY(${[...venueIds]})
        AND (last_outcome->>'definite' = 'true' OR signed_at <= ${unansweredSince})
      ORDER BY signed_at LIMIT ${limit}`;
    return rows.map((row) => ({
      userId: row.user_id,
      businessKey: row.business_key,
      signedAt: new Date(row.signed_at),
      prepared: decodeVenueWire<PreparedVenueAction>(row.prepared),
      lastOutcome: row.last_outcome ? decodeVenueWire<VenueSubmitOutcome>(row.last_outcome) : null,
      leaderPart: { ...leaderPartSchema.parse(row.leader_part), state: row.leader_part_state },
    }));
  }

  async settle(order: LeaderPartOrder, state: LeaderPartState, terms?: DeskTerms) {
    const found = terms ? this.sql`, leader_part = jsonb_set(leader_part, '{terms}', ${this.sql.json(terms)}::jsonb)` : this.sql``;
    await this.sql`
      UPDATE trade.user_venue_actions SET leader_part_state = ${state}${found}
      WHERE user_id = ${order.userId} AND business_key = ${order.businessKey} AND leader_part_state IN ('to_report', 'to_check')`;
  }
}

/** An order whose owner was in a desk, and which carried nothing for its leader: what the leader has to get from us instead. */
export interface MissedLeaderPart {
  readonly venueClientOrderIds: readonly string[];
  readonly shares: readonly BuilderFeeShare[];
}

export async function missedLeaderParts(sql: Sql, venueId: string, until: Date): Promise<readonly MissedLeaderPart[]> {
  const rows = await sql<{ prepared: unknown; leader_part: unknown }[]>`
    SELECT prepared, leader_part FROM trade.user_venue_actions
    WHERE leader_part_state = 'missed' AND venue_id = ${venueId} AND signed_at < ${until}`;
  return rows.map((row) => {
    const prepared = decodeVenueWire<PreparedVenueAction>(row.prepared);
    return {
      venueClientOrderIds: newOrders(prepared).map((order) => venueClientOrderId(venueId, order.clientOrderKey)),
      shares: sharesOf(leaderPartSchema.parse(row.leader_part).terms),
    };
  });
}

export const TIF = { GTC: 'Gtc', IOC: 'Ioc', ALO: 'Alo' } as const;
const TENTHS_PER_BP = parseAmount('10');
const ONE = parseAmount('1');

const newOrders = ({ intent }: PreparedVenueAction): readonly PlaceUserOrderIntent[] =>
  intent.kind === 'place_order'
    ? [intent]
    : intent.kind === 'replace_order'
      ? [intent.order]
      : intent.kind === 'place_orders'
        ? intent.orders
        : [];

/** What the exchange said about each new order of an action. Null: nothing clear. */
function answersOf(order: LeaderPartOrder, count: number): readonly (VenueSubmitOutcome | null)[] {
  const outcome = order.lastOutcome;
  if (!outcome?.definite) return Array.from({ length: count }, () => null);
  if (!outcome.accepted) return Array.from({ length: count }, () => outcome);
  const { kind } = order.prepared.intent;
  if (kind === 'place_order') return [outcome];
  // The first answer to a replacement is about the order that goes.
  const legs = kind === 'replace_order' ? outcome.legs?.slice(1) : outcome.legs;
  return Array.from({ length: count }, (_, i) => legs?.[i] ?? null);
}

/** What the exchange said when it refused an order for the split of its fee, and for nothing the member has to do. */
function partRefusal(answer: VenueSubmitOutcome | null): string | null {
  if (!answer?.definite || answer.accepted) return null;
  const { code, detail } = answer.refusal;
  return code === 'venue_rejected' && /builder/i.test(detail) ? detail : null;
}

const refused = (answer: VenueSubmitOutcome | null): boolean => answer?.definite === true && !answer.accepted;

/** The orders as the desk's service takes them, without those the exchange refused. Null: none is left. */
export function reportOf(
  order: LeaderPartOrder,
  { terms, fee }: { readonly terms: DeskTerms; readonly fee: OrderBuilderFee },
  coins: ReadonlyMap<string, string>,
): OrdersPlacedElsewhere | null {
  const { prepared } = order;
  const placed = newOrders(prepared);
  const answers = answersOf(order, placed.length);
  const orders = placed.flatMap((one, i): OrdersPlacedElsewhere['orders'] => {
    const answer = answers[i] ?? null;
    if (refused(answer)) return [];
    const coin = coins.get(one.symbol);
    // A market that is gone since: the desk's service couldn't follow its order either.
    if (coin === undefined) throw new DeskRefused(`${one.symbol} is not a market any more`);
    const accepted = answer?.definite === true && answer.accepted ? answer : null;
    return [
      {
        cloid: venueClientOrderId(prepared.venueId, one.clientOrderKey),
        // Our practice exchange names an order in letters too. The desk's service finds the number by the id the order was sent with.
        venueOrderId: accepted?.venueRef && /^\d{1,20}$/.test(accepted.venueRef) ? accepted.venueRef : null,
        coin,
        side: one.side,
        size: formatAmount(one.amount),
        limitPrice: formatAmount(one.price),
        tif: one.trigger ? 'Gtc' : one.type === 'market' ? 'Ioc' : TIF[one.timeInForce],
        reduceOnly: one.reduceOnly,
        outcome: accepted ? 'accepted' : 'unknown',
      },
    ];
  });
  if (orders.length === 0) return null;
  const network = deskVenueOf(prepared.venueId);
  if (!network) throw new DeskRefused(`it doesn't read ${prepared.venueId}`);
  return {
    network,
    member: prepared.account.owner.toLowerCase(),
    account: (prepared.account.subAccount ?? prepared.account.owner).toLowerCase(),
    deskId: terms.deskId,
    termsVersion: terms.version,
    feeTenthsBp: Number((fee.feeBps * TENTHS_PER_BP) / ONE / ONE),
    nonce: prepared.nonce,
    preparedAt: prepared.preparedAt.toISOString(),
    expiresAt: new Date(prepared.expiresAtMs ?? prepared.preparedAt.getTime() + 2 * 86_400_000).toISOString(),
    orders,
  };
}

export type LeaderPartAlert = 'trade.leader_part_missed' | 'trade.leader_part_not_reported' | 'trade.leader_part_refused_by_venue';

interface Deps {
  readonly orders: LeaderPartOrders;
  readonly desk: PartnerDesk;
  readonly venues: readonly UserVenue[];
  readonly now: () => Date;
  readonly refusedByVenue: (terms: DeskTerms) => void;
  readonly alert: (alert: LeaderPartAlert, detail: Record<string, unknown>) => void;
}

export interface LeaderPartsRun {
  readonly reported: number;
  readonly missed: number;
  readonly refused: number;
}

/**
 * Finishes what an order left open about a leader's part: tells the desk's service of an order that carried it, and finds out afterwards
 * whether one that carried none should have. Telling twice changes nothing there, so a crash at any point only repeats a step.
 */
export async function finishLeaderParts(deps: Deps): Promise<LeaderPartsRun> {
  const run = { reported: 0, missed: 0, refused: 0 };
  const venues = new Map(deps.venues.map((venue) => [venue.venue.id, venue]));
  let failure: unknown = null;
  let failedInARow = 0;
  for (const order of await deps.orders.due([...venues.keys()], new Date(deps.now().getTime() - UNANSWERED_MS), AT_ONCE)) {
    const venue = venues.get(order.prepared.venueId);
    if (!venue) continue;
    try {
      const state = await finish(deps, order, venue);
      if (state !== 'done') run[state] += 1;
      failedInARow = 0;
    } catch (error) {
      // One order that can't be finished holds no other up. When the service is away, the rest waits for the next run.
      failure ??= error;
      failedInARow += 1;
      if (failedInARow >= 3) break;
    }
  }
  if (failure) throw failure;
  return run;
}

async function finish(deps: Deps, order: LeaderPartOrder, venue: UserVenue): Promise<keyof LeaderPartsRun | 'done'> {
  const { prepared, leaderPart } = order;
  const { orders, desk } = deps;
  const placed = newOrders(prepared);
  const detail = {
    venueId: prepared.venueId,
    businessKey: order.businessKey,
    account: prepared.account,
    signedAt: order.signedAt.toISOString(),
  };
  const done = async () => {
    await orders.settle(order, 'done');
    return 'done' as const;
  };
  const answers = answersOf(order, placed.length);
  if (answers.every(refused)) {
    const { terms } = leaderPart;
    const why = terms && placed.some((one) => one.builderFee?.shares) ? answers.map(partRefusal).find((said) => said !== null) : null;
    if (terms && why) {
      deps.refusedByVenue(terms);
      deps.alert('trade.leader_part_refused_by_venue', { ...detail, deskId: terms.deskId, version: terms.version, why });
    }
    return done();
  }
  if (leaderPart.state === 'to_check') {
    const terms = await desk.terms(prepared.account.owner.toLowerCase(), prepared.preparedAt);
    if (!terms) return done();
    deps.alert('trade.leader_part_missed', { ...detail, deskId: terms.deskId, version: terms.version });
    await orders.settle(order, 'missed', terms);
    return 'missed';
  }
  const fee = placed.find((one) => one.builderFee?.shares)?.builderFee;
  // A practice exchange that nobody's service reads pays the part in play money, and that is the end of it.
  if (!fee || !leaderPart.terms || (venue.venue.practice && prepared.venueId !== OUR_PRACTICE)) return done();
  try {
    const coins = new Map((await venue.markets(null)).value.map((market) => [market.symbol, market.baseAsset]));
    const report = reportOf(order, { terms: leaderPart.terms, fee }, coins);
    if (report) await desk.placedElsewhere(report);
    await orders.settle(order, 'done');
    return 'reported';
  } catch (error) {
    if (!(error instanceof DeskRefused)) throw error;
    deps.alert('trade.leader_part_not_reported', { ...detail, reason: error.message });
    await orders.settle(order, 'report_refused');
    return 'refused';
  }
}
