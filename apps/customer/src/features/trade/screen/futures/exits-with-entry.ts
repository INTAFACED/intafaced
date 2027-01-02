import { venueClientOrderId } from '@intafaced/venue-contracts';
import { venueBound } from '@intafaced/contracts/venue-price';
import type { ApiResult } from '../../../../shared/api';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { ActionResult } from '../../venue/send-action';
import type { OrderIntent, VenueIntent, VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import { exitStands, readOrderBack } from './exit-read-back';
import type { ExitKind } from './ticket-exits';
import { canonical, exitSource } from './venue-protect-logic';

/** What it is, its price, how far it follows the price where it does, and how much it closes where that isn't all of the entry. */
export type ExitLeg = readonly [
  ExitKind,
  string,
  ({ readonly by: 'price' | 'percent'; readonly retracement: string } | undefined)?,
  string?,
];
/** The most targets one entry takes. */
export const MOST_TARGETS = 5;
/** The name of each exit inside its press. The first target keeps the one it had when there was only one. */
export const exitLegName = (kind: ExitKind, at = 0): string => (at === 0 ? kind : `t${at + 1}:${kind}`);
export const EXIT_LEG_NAMES: readonly string[] = [
  exitLegName('stop_loss'),
  ...Array.from({ length: MOST_TARGETS }, (_, at) => exitLegName('take_profit', at)),
];

const ENTRY_LEG = ':entry';
const SETTLES_MS = 60_000;

export interface SentTogether {
  readonly intent: Extract<VenueIntent, { kind: 'place_orders' }>;
  readonly entryId: string;
  readonly exits: readonly {
    readonly kind: ExitKind;
    readonly trigger: string;
    readonly worst: string;
    readonly id: string;
    readonly amount: string;
  }[];
}

type Offer = { readonly status: Pick<VenueUp, 'exitsWithEntry' | 'closeSlippageBps' | 'venue'>; readonly market: VenueMarket };

export function signsExitsWithEntry({ status, market }: Offer, reduceOnly: boolean, exits: readonly ExitLeg[]): boolean {
  return (
    exits.length > 0 &&
    !reduceOnly &&
    status.exitsWithEntry === true &&
    status.closeSlippageBps != null &&
    market.kind === 'perpetual' &&
    exitSource(market.triggerSources) === 'mark'
  );
}

export const entryKeyOf = (actionKey: string): string => `${actionKey}${ENTRY_LEG}`;

export function exitWorstPrice(side: 'buy' | 'sell', trigger: string, tick: string, closeSlippageBps: number): string {
  const from = parseAmount(trigger);
  const share = BigInt(side === 'sell' ? 10_000 - closeSlippageBps : 10_000 + closeSlippageBps);
  const moved = side === 'sell' ? (from * share) / 10_000n : (from * share + 9_999n) / 10_000n;
  return venueBound(side, { moved: formatAmount(moved), reference: formatAmount(from), tick });
}

export function sentTogether(entry: OrderIntent, exits: readonly ExitLeg[], offer: Offer): SentTogether | null {
  const { status, market } = offer;
  if (!signsExitsWithEntry(offer, entry.reduceOnly, exits) || !entry.clientOrderKey.endsWith(ENTRY_LEG)) return null;
  const actionKey = entry.clientOrderKey.slice(0, -ENTRY_LEG.length);
  const side = entry.side === 'buy' ? 'sell' : 'buy';
  let targets = 0;
  const legs = exits.map(([kind, typed, trail, part]) => {
    const name = kind === 'take_profit' ? exitLegName(kind, targets++) : exitLegName(kind);
    const amount = part ?? entry.amount;
    const trigger = canonical(typed);
    const worst = exitWorstPrice(side, trigger, market.tickSize, status.closeSlippageBps ?? 0);
    const order: OrderIntent = {
      kind: 'place_order',
      symbol: entry.symbol,
      side,
      type: 'market',
      amount,
      price: worst,
      timeInForce: 'IOC',
      reduceOnly: true,
      clientOrderKey: `${actionKey}:${name}`,
      parentClientOrderKey: entry.clientOrderKey,
      trigger: { price: trigger, source: 'mark', role: kind, ...(trail ? { trail } : {}) },
      builderFee: null,
    };
    return { order, exit: { kind, trigger, worst, amount, id: venueClientOrderId(status.venue.id, order.clientOrderKey) } };
  });
  return {
    intent: { kind: 'place_orders', actionKey, orders: [entry, ...legs.map((leg) => leg.order)] },
    entryId: venueClientOrderId(status.venue.id, entry.clientOrderKey),
    exits: legs.map((leg) => leg.exit),
  };
}

export function entryAnswer(answer: ActionResult): ActionResult {
  if (answer.kind !== 'outcome' || !answer.outcome.accepted) return answer;
  const entry = answer.outcome.legs?.[0];
  if (!entry) return { kind: 'unknown', clientOrderId: answer.clientOrderId, nonce: answer.nonce };
  return { ...answer, outcome: entry };
}

export type ExitsNow =
  | { readonly is: 'standing' | 'waiting'; readonly filled: string; readonly set: ExitKind[] }
  | { readonly is: 'nothing' }
  | { readonly is: 'unread'; readonly what: 'order' }
  /** `filled`: what the entry did all the same. */
  | { readonly is: 'unread'; readonly what: ExitKind; readonly filled: string; readonly waits: boolean }
  | {
      readonly is: 'missing';
      readonly missing: ExitKind[];
      /** Which ones, where several are of one kind. */
      readonly gone: readonly string[];
      readonly filled: string;
      readonly waits: boolean;
      readonly set: ExitKind[];
      readonly refusal: string | null;
    };

export interface TogetherAsked {
  readonly sent: SentTogether;
  readonly answer: ActionResult;
  readonly sentAt: number;
}

export async function readExitsNow(
  { sent, answer, sentAt }: TogetherAsked,
  read: (clientOrderId: string) => Promise<ApiResult<{ value: VenueOrder | null }>>,
): Promise<ExitsNow> {
  const legs = answer.kind === 'outcome' && answer.outcome.accepted ? (answer.outcome.legs ?? []) : [];
  const orderOf = async (id: string, at: number) => {
    const leg = legs[at];
    return leg?.accepted && leg.order ? leg.order : readOrderBack(() => read(id));
  };
  const entry = await orderOf(sent.entryId, 0);
  if (typeof entry === 'string') return { is: 'unread', what: 'order' };
  const filled = canonical(entry.filled);
  const waits = entry.status === 'open' || entry.status === 'partially_filled';
  if (!waits && parseAmount(filled) <= 0n) return { is: 'nothing' };
  const set: ExitKind[] = [];
  const missing: { kind: ExitKind; id: string; refusal: string | null }[] = [];
  let unread: ExitKind | null = null;
  const orders = await Promise.all(
    sent.exits.map(({ id }, i) => {
      const leg = legs[i + 1];
      return leg && !leg.accepted ? leg.refusal.detail : orderOf(id, i + 1).then((order) => ({ order }));
    }),
  );
  for (const [i, { kind, id }] of sent.exits.entries()) {
    const at = orders[i];
    if (at === undefined || typeof at === 'string') missing.push({ kind, id, refusal: at ?? null });
    else if (typeof at.order !== 'string') {
      if (exitStands(at.order)) set.push(kind);
      else missing.push({ kind, id, refusal: null });
      // One that the exchange said it took is behind in its list, never missing because that list doesn't show it.
    } else if (at.order === 'none' && !legs[i + 1]?.accepted && Date.now() - sentAt >= SETTLES_MS)
      missing.push({ kind, id, refusal: null });
    else unread ??= kind;
  }
  if (missing.length > 0) {
    const refusal = missing.find((one) => one.refusal !== null)?.refusal ?? null;
    return { is: 'missing', missing: missing.map((one) => one.kind), gone: missing.map((one) => one.id), refusal, filled, waits, set };
  }
  if (unread) return { is: 'unread', what: unread, filled, waits };
  return { is: waits ? 'waiting' : 'standing', filled, set };
}
