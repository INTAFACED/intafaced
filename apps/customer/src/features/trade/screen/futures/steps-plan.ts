import type { DeskAsk, PositionStep } from '../../../../shared/desk-ask';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import type { ApiResult } from '../../../../shared/api';
import {
  draftId,
  type BreakevenAnswer,
  type ProtectionRequest,
  type VenueApi,
  type VenueMarket,
  type VenuePosition,
} from '../../venue-api';
import type { ReviewCheck, ReviewRead } from '../../venue/use-send-review';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { bestPricesNow, closeAmount, closeOrder, closePrice, type CloseOrder } from './close-order';
import { closeStillAsked, quotesOf } from './closes-asked';
import { priceAtTick } from '../../venue/own-step';
import { samePrice } from './exit-figures';
import { closeIdOf, closeLeg, exitDoorKeysOf, type CloseLeg } from './flatten-logic';
import type { CloseQuote } from './FlattenReviewSheet';
import { underSmallestOrder } from './smallest-order';
import type { stepsCopy } from './steps-copy';
import { isEngineStopOf, isStopOf, samePosition } from './stop-cover';
import { earlierExit } from './unanswered-exits';
import { canonical, closingSide, firesAtOnce, protectionClientId, whereItRests } from './venue-protect-logic';

export type StepsAsk = Pick<Extract<DeskAsk, { kind: 'steps' }>, 'symbol' | 'side' | 'steps'>;

export type Placed = 'set' | 'unknown' | { readonly refused: string; readonly again: boolean };

export interface StepsDoor {
  readonly owner: string;
  readonly venue: VenueApi;
  readonly run: RunAction;
  readonly market: VenueMarket;
  readonly closeSlippageBps: number | null;
  readonly cancelsById: boolean;
  readonly t: ReturnType<typeof stepsCopy.useCopy>['t'];
  readonly answerWords: (answer: ActionResult) => string;
  readonly breakeven: (clientOrderId: string) => Promise<ApiResult<BreakevenAnswer>>;
  readonly place: (request: ProtectionRequest, rests: 'venue' | 'engine') => Promise<Placed>;
}

export interface OldStop {
  readonly id: string;
  readonly price: string;
  readonly size: string;
  readonly actionKey: string | null;
}

interface ExitStep {
  readonly trigger: string;
  readonly rests: 'venue' | 'engine';
  readonly clientOrderId: string;
}

export interface StepsPlan {
  readonly ask: StepsAsk;
  readonly draft: string;
  readonly position: VenuePosition;
  readonly market: VenueMarket;
  readonly left: string;
  readonly close: {
    readonly percent: number;
    readonly intent: CloseOrder;
    readonly leg: CloseLeg;
    readonly quote: CloseQuote | null;
  } | null;
  readonly stop: (ExitStep & { readonly entry: string | null; readonly standing: boolean }) | null;
  readonly target: ExitStep | null;
  readonly stopsNow: readonly string[];
  readonly leaves: readonly OldStop[];
  readonly engineStays: boolean;
  readonly targetsStay: boolean;
  readonly readAt: string;
}

export const placeOf = (owner: string, position: Pick<VenuePosition, 'symbol' | 'side'>) => ({
  owner,
  elsewhere: null,
  id: closeIdOf(position),
});

export const heldIn = (positions: readonly VenuePosition[], symbol: string): VenuePosition | null =>
  positions.find((one) => one.symbol === symbol && parseAmount(one.size) > 0n) ?? null;

export const stopRequest = (
  door: Pick<StepsDoor, 'owner'>,
  { position, stop, target, leaves }: Pick<StepsPlan, 'position' | 'stop' | 'target' | 'leaves'>,
  { role, quantity }: { readonly role: 'stop' | 'target'; readonly quantity: string },
): ProtectionRequest => {
  const step = (role === 'stop' ? stop : target)!;
  const whole =
    role === 'stop' && step.rests === 'venue' ? leaves.find((old) => parseAmount(old.size) >= parseAmount(quantity)) : undefined;
  return {
    owner: door.owner,
    symbol: position.symbol,
    kind: role === 'stop' ? 'stop_market' : 'take_profit',
    side: closingSide(position.side),
    quantity,
    triggerSource: 'mark',
    triggerPrice: step.trigger,
    clientOrderId: step.clientOrderId,
    ...(whole ? { replaces: whole.id } : {}),
  };
};

export function passedWords({ t, market }: Pick<StepsDoor, 't' | 'market'>, request: ProtectionRequest, mark: string): string | null {
  const has = firesAtOnce(request, mark);
  if (has === null) return null;
  const words = { price: displayAmount(request.triggerPrice), mark: priceAtTick(mark, market.tickSize) };
  return request.kind === 'take_profit' ? t('Target passed', words) : t(`Stop passed ${has}`, words);
}

const offStep = (price: string, step: string) => parseAmount(step) > 0n && parseAmount(price) % parseAmount(step) !== 0n;
const one = <D extends PositionStep['do']>(steps: readonly PositionStep[], which: D) =>
  steps.find((step): step is Extract<PositionStep, { do: D }> => step.do === which) ?? null;

let asked = 0;
const exitId = () => protectionClientId(Date.now(), asked++);

export async function readSteps(door: StepsDoor, ask: StepsAsk): Promise<ReviewRead<StepsPlan>> {
  const { owner, venue, market, t } = door;
  const no = (why: string) => ({ ok: false, why }) as const;
  const { steps, symbol } = ask;
  const wantsClose = one(steps, 'close');
  const wantsStop = one(steps, 'stop');
  const wantsTarget = one(steps, 'target');
  if (steps.some((step) => step.do === 'flip')) return no(t('Flip alone'));
  if (new Set(steps.map((step) => step.do)).size !== steps.length) return no(t('One of each'));
  if (wantsClose && (!Number.isInteger(wantsClose.percent) || wantsClose.percent < 1 || wantsClose.percent > 100))
    return no(t('Bad share'));
  if (wantsClose?.percent === 100 && (wantsStop || wantsTarget)) return no(t('Nothing to protect'));

  const [positions, orders, exits, best] = await Promise.all([
    venue.positions(owner),
    venue.openOrders(owner),
    venue.protections(owner),
    wantsClose ? bestPricesNow(venue, market) : null,
  ]);
  if (!positions.ok || !orders.ok || !exits.ok) return no(t('Unread'));
  const position = heldIn(positions.data.value, symbol);
  if (!position || (ask.side && ask.side !== position.side))
    return no(ask.side ? t('Not held', { symbol, side: ask.side }) : t('Not held any', { symbol }));

  const draft = draftId();
  let close: StepsPlan['close'] = null;
  if (wantsClose) {
    if (closeStillAsked(placeOf(owner, position))) return no(t('Close asked'));
    const amount = closeAmount({ position, market }, wantsClose.percent);
    if (parseAmount(amount) <= 0n || underSmallestOrder(market, { size: amount, markPrice: position.markPrice }))
      return no(t('Close small', { size: displayAmount(amount), asset: market.baseAsset }));
    if ((wantsStop || wantsTarget) && parseAmount(amount) >= parseAmount(position.size)) return no(t('Nothing to protect'));
    const price = closePrice({ position, market }, best, door.closeSlippageBps);
    const intent = closeOrder({ owner, position, market, part: wantsClose.percent, id: draft, price });
    const leg = closeLeg({
      position: { ...position, size: amount },
      clientOrderKey: intent.clientOrderKey,
      type: intent.type,
      worst: price,
      retryRefused: false,
      checking: false,
    });
    const quote = (await quotesOf(venue, owner, [leg])).get(leg.id) ?? null;
    if (quote && 'refuses' in quote) return no(quote.refuses);
    close = { percent: wantsClose.percent, intent, leg, quote };
  }
  const left = close ? formatAmount(parseAmount(position.size) - parseAmount(close.intent.amount)) : position.size;

  const resting = orders.data.value.filter((order) => isStopOf(position, order));
  const engine = exits.data.protections.filter((exit) => isEngineStopOf(position, exit));
  const stopsNow = [...resting.map((order) => order.trigger!.price), ...engine.flatMap((exit) => exit.triggerPrice ?? [])];

  let stop: StepsPlan['stop'] = null;
  if (wantsStop) {
    const earlier = await earlierExit(venue, { owner, symbol, kind: 'stop_market' });
    if (earlier?.state === 'waiting') return no(t('Stop asked', { price: displayAmount(earlier.input.triggerPrice ?? null) }));
    const clientOrderId = exitId();
    const rests = whereItRests('stop_market', 'mark', market.triggerSources) === 'venue' ? 'venue' : 'engine';
    if (wantsStop.at === 'entry') {
      const answer = await door.breakeven(clientOrderId);
      if (!answer.ok) return no(t('Entry refused', { detail: answer.message }));
      const { triggerPrice: trigger, entryPrice: entry } = answer.data;
      stop = { trigger, entry, rests, clientOrderId: exitId(), standing: answer.data.steps.length === 0 && answer.data.next === 'done' };
    } else {
      const trigger = canonical(wantsStop.at);
      if (offStep(trigger, market.tickSize))
        return no(t('Price step', { price: displayAmount(trigger), step: displayAmount(market.tickSize) }));
      const [only] = resting;
      const standing =
        resting.length === 1 && samePrice(only!.trigger!.price, trigger) && parseAmount(only!.remaining) >= parseAmount(left);
      stop = { trigger, entry: null, rests, clientOrderId, standing };
    }
  }
  let target: StepsPlan['target'] = null;
  if (wantsTarget) {
    const rests = whereItRests('take_profit', 'mark', market.triggerSources);
    if (rests === 'none') return no(t('No target here'));
    const trigger = canonical(wantsTarget.at);
    if (offStep(trigger, market.tickSize))
      return no(t('Price step', { price: displayAmount(trigger), step: displayAmount(market.tickSize) }));
    const earlier = await earlierExit(venue, { owner, symbol, kind: 'take_profit' });
    if (earlier?.state === 'waiting') return no(t('Stop asked', { price: displayAmount(earlier.input.triggerPrice ?? null) }));
    const standing = orders.data.value.find(
      (order) =>
        order.symbol === symbol &&
        order.reduceOnly &&
        order.trigger?.role === 'take_profit' &&
        parseAmount(order.remaining) >= parseAmount(left),
    );
    if (standing) return no(t('Target already', { price: displayAmount(standing.trigger!.price) }));
    target = { trigger, rests, clientOrderId: exitId() };
  }
  const exitsAsked = { position, stop, target, leaves: [] };
  for (const role of ['stop', 'target'] as const) {
    if (!exitsAsked[role] || (role === 'stop' && stop!.standing)) continue;
    const passed = passedWords(door, stopRequest(door, exitsAsked, { role, quantity: left }), position.markPrice);
    if (passed) return no(passed);
  }

  const keyOf = exitDoorKeysOf(exits.data.protections);
  const leaves: OldStop[] = [];
  for (const order of stop && !stop.standing ? resting : []) {
    const id = order.venueClientOrderId;
    const actionKey = (id && keyOf.get(id.toLowerCase())) ?? null;
    if (id === null || (actionKey === null && !door.cancelsById)) return no(t('Old fixed', { price: displayAmount(order.trigger!.price) }));
    leaves.push({ id, price: order.trigger!.price, size: order.remaining, actionKey });
  }
  const covering = leaves.filter((old) => parseAmount(old.size) >= parseAmount(left));
  if (covering.length > 1) return no(t('Several whole'));
  return {
    ok: true,
    value: {
      ask,
      draft,
      position,
      market,
      left,
      close,
      stop,
      target,
      stopsNow,
      leaves,
      engineStays: stop !== null && engine.length > 0,
      targetsStay: orders.data.value.some((order) => order.symbol === symbol && order.reduceOnly && order.trigger?.role === 'take_profit'),
      readAt: positions.data.asOf,
    },
  };
}

export async function checkSteps(door: StepsDoor, plan: StepsPlan): Promise<ReviewCheck> {
  const [positions, orders] = await Promise.all([door.venue.positions(door.owner), door.venue.openOrders(door.owner)]);
  if (!positions.ok || !orders.ok) return { why: door.t('Unread') };
  const now = heldIn(positions.data.value, plan.position.symbol);
  if (!now || !samePosition(plan.position, now) || !samePrice(plan.position.entryPrice, now.entryPrice)) return 'changed';
  const stops = orders.data.value.filter((order) => isStopOf(now, order)).map((order) => order.trigger!.price);
  const were = plan.stopsNow.filter((price) => stops.some((one) => samePrice(one, price)));
  if (stops.length > were.length || plan.leaves.length > stops.length) return 'changed';
  for (const role of ['stop', 'target'] as const) {
    if (!plan[role] || (role === 'stop' && plan.stop!.standing)) continue;
    const passed = passedWords(door, stopRequest(door, plan, { role, quantity: plan.left }), now.markPrice);
    if (passed) return { why: passed };
  }
  return 'same';
}
