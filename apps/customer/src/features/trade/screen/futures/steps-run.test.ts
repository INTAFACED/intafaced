import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BreakevenAnswer, ProtectionRequest, VenueApi, VenueIntent, VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { checkSteps, readSteps, type Placed, type StepsAsk, type StepsDoor, type StepsPlan } from './steps-plan';
import { runSteps, stepsAtStart, wayOn, type StepsNow } from './steps-run';

const ASOF = '2026-12-01T00:00:00Z';
const ENTRY = '39040';
const OLD = '0xaa01';
const BTC = {
  symbol: 'BTC-PERP',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  tickSize: '1',
  lotSize: '0.001',
  minOrderNotional: '10',
  triggerSources: ['mark'],
} as VenueMarket;
const HALF_THEN_ENTRY: StepsAsk = {
  symbol: 'BTC-PERP',
  steps: [
    { do: 'close', percent: 50 },
    { do: 'stop', at: 'entry' },
  ],
};

const stopAt = (id: string, price: string, size: string, role: 'stop_loss' | 'take_profit' = 'stop_loss') =>
  ({
    venueClientOrderId: id,
    symbol: 'BTC-PERP',
    side: 'sell',
    status: 'open',
    remaining: size,
    amount: size,
    reduceOnly: true,
    trigger: { role, price, state: 'waiting' },
  }) as VenueOrder;
const accepted = (order: Partial<VenueOrder> | null): ActionResult => ({
  kind: 'outcome',
  outcome: { definite: true, accepted: true, order } as Extract<ActionResult, { kind: 'outcome' }>['outcome'],
  reused: false,
  clientOrderId: '0xc1',
  nonce: '1',
});
const REFUSED: ActionResult = {
  kind: 'outcome',
  outcome: { definite: true, accepted: false, refusal: { venueId: 'v', code: 'venue_rejected', detail: 'TEST no' } } as Extract<
    ActionResult,
    { kind: 'outcome' }
  >['outcome'],
  reused: false,
  clientOrderId: '0xc1',
  nonce: '1',
};
const UNKNOWN: ActionResult = { kind: 'unknown', clientOrderId: '0xc1', nonce: '1' };

let trader = 0;

function venueWith(change: { stops?: readonly VenueOrder[]; mark?: string } = {}) {
  const position = { side: 'long', entryPrice: '39000', markPrice: change.mark ?? '40000', unrealisedPnl: '25', margin: '100' };
  const has = {
    size: '0.025',
    mark: position.markPrice,
    stops: [...(change.stops ?? [stopAt(OLD, '38000', '0.025')])],
    silent: false,
    sent: [] as string[],
    close: 'fills' as 'fills' | 'refuses' | 'silent' | 'fills none',
    stop: 'set' as Placed,
    cancel: 'cancels' as 'cancels' | 'refuses',
    leastCover: '0.025',
  };
  const ok = <T>(value: T) => ({ ok: true as const, data: { venueId: 'test', asOf: ASOF, value } });
  const held = () => (has.size === '0' ? [] : [{ ...position, symbol: 'BTC-PERP', size: has.size, markPrice: has.mark } as VenuePosition]);
  const watch = () => {
    const cover = has.stops.reduce((sum, stop) => sum + parseAmount(stop.remaining), 0n);
    const size = parseAmount(has.size);
    if (cover < size && cover < parseAmount(has.leastCover)) has.leastCover = formatAmount(cover);
  };
  const fill = (amount: string) => {
    has.size = formatAmount(parseAmount(has.size) - parseAmount(amount));
    return accepted({ status: 'filled', filled: amount, amount });
  };
  const run = vi.fn<RunAction>(async (intent: VenueIntent) => {
    if (intent.kind === 'place_order') {
      has.sent.push(`close ${intent.amount}`);
      if (has.close === 'refuses') return REFUSED;
      if (has.close === 'silent') return UNKNOWN;
      return has.close === 'fills' ? fill(intent.amount) : accepted({ status: 'canceled', filled: '0', amount: intent.amount });
    }
    has.sent.push('cancel old');
    if (has.cancel === 'refuses') return REFUSED;
    has.stops = has.stops.filter((stop) => stop.venueClientOrderId !== OLD);
    watch();
    return accepted(null);
  });
  const place = vi.fn(async (request: ProtectionRequest): Promise<Placed> => {
    has.sent.push(`stop ${request.quantity} at ${request.triggerPrice}`);
    if (has.stop === 'set') has.stops.push(stopAt('0xbb02', request.triggerPrice!, request.quantity));
    watch();
    return has.stop;
  });
  const unread = { ok: false as const, reason: 'unreachable' as const, message: 'TEST down' };
  const venue = {
    positions: async () => (has.silent ? unread : ok(held())),
    openOrders: async () => (has.silent ? unread : ok(has.stops)),
    protections: async () => ({ ok: true as const, data: { protections: [] } }),
    orderByClientId: async (_owner: string, id: string) => ok(has.stops.find((stop) => stop.venueClientOrderId === id) ?? null),
    bestPrices: async () => ({
      ok: true as const,
      data: { ...ok({ symbol: 'BTC-PERP', bid: '39990', ask: '40010' }).data, slippageCapBps: { known: false as const } },
    }),
    preview: async () => unread,
  } as Partial<VenueApi> as VenueApi;
  const door: StepsDoor = {
    owner: `0x${String((trader += 1)).padStart(40, '0')}`,
    venue,
    run,
    market: BTC,
    closeSlippageBps: 1_000,
    cancelsById: true,
    t: (...[name]) => name,
    answerWords: () => 'TEST no',
    breakeven: async () => ({
      ok: true,
      data: {
        symbol: 'BTC-PERP',
        side: 'sell',
        quantity: has.size,
        entryPrice: '39000',
        openingFees: '0.4',
        closeFeeBps: '4.5',
        exactPrice: ENTRY,
        triggerPrice: ENTRY,
        steps: [{ does: 'place_stop' } as BreakevenAnswer['steps'][number]],
        replaces: [],
        next: 'call_again',
      },
    }),
    place,
  };
  return { has, door, run, place };
}

const planned = async (door: StepsDoor, ask = HALF_THEN_ENTRY): Promise<StepsPlan> => {
  const read = await readSteps(door, ask);
  if (!read.ok) throw new Error(read.why);
  return read.value!;
};
async function go(door: StepsDoor, plan: StepsPlan, from: StepsNow = stepsAtStart(plan)): Promise<StepsNow> {
  const done = runSteps(door, plan, from, () => undefined);
  await vi.runAllTimersAsync();
  return done;
}

beforeEach(() => void vi.useFakeTimers({ now: new Date(ASOF) }));
afterEach(() => void vi.useRealTimers());

describe('half off and stop to entry in one confirm', () => {
  // Catches: the old stop cancelled before the new one rests, or a new stop for the size before the close; every order type-checks in any sequence.
  it('closes half, sets the stop on what the venue then holds, and only then cancels the old stop', async () => {
    const { has, door, run, place } = venueWith();
    const now = await go(door, await planned(door));
    expect(has.sent).toEqual(['close 0.012', `stop 0.013 at ${ENTRY}`, 'cancel old']);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side: 'sell', amount: '0.012', reduceOnly: true });
    expect(place.mock.calls[0]![0]).toMatchObject({ kind: 'stop_market', side: 'sell', replaces: OLD });
    expect(now).toMatchObject({ stands: { size: '0.013', stops: [ENTRY], whole: true }, filled: '0.012' });
    expect(wayOn(now)).toBeNull();
    expect(has.leastCover).toBe('0.025');
  });

  // Catches: a step that fails or stays silent and the next one sent anyway, or the old stop gone while the new one isn't there; each branch compiles.
  it.each<[string, (has: ReturnType<typeof venueWith>['has']) => void, readonly string[], ReturnType<typeof wayOn>]>([
    ['the close is refused', (has) => (has.close = 'refuses'), ['close 0.012'], { step: 'close', how: 'review' }],
    ['the close gets no answer', (has) => (has.close = 'silent'), ['close 0.012'], { step: 'close', how: 'finish' }],
    ['the close fills nothing', (has) => (has.close = 'fills none'), ['close 0.012'], { step: 'close', how: 'review' }],
    [
      'the stop is refused',
      (has) => (has.stop = { refused: 'TEST no', again: false }),
      ['close 0.012', `stop 0.013 at ${ENTRY}`],
      { step: 'stop', how: 'review' },
    ],
    [
      'the stop gets no answer',
      (has) => (has.stop = 'unknown'),
      ['close 0.012', `stop 0.013 at ${ENTRY}`],
      { step: 'stop', how: 'finish' },
    ],
    [
      'the old stop does not cancel',
      (has) => (has.cancel = 'refuses'),
      ['close 0.012', `stop 0.013 at ${ENTRY}`, 'cancel old'],
      { step: 'old', how: 'finish' },
    ],
  ])('when %s, nothing after it starts and the old stop still rests', async (_name, breaks, sent, next) => {
    const { has, door } = venueWith();
    const plan = await planned(door);
    breaks(has);
    const now = await go(door, plan);
    expect(has.sent).toEqual(sent);
    expect(wayOn(now)).toEqual(next);
    expect(has.stops.map((stop) => stop.venueClientOrderId)).toContain(OLD);
    expect(now.stands).toMatchObject({ whole: true });
    expect(has.leastCover).toBe('0.025');
  });

  // Catches: a stop sent where the price has just gone, which would close the rest at once, or one sized by a guess while the venue is silent.
  it.each<[string, (has: ReturnType<typeof venueWith>['has']) => void, 'review' | 'finish']>([
    ['the price passes the entry', (has) => (has.mark = '39000'), 'review'],
    ['the venue stops answering', (has) => (has.silent = true), 'finish'],
  ])('when %s after the close, no stop is sent and the old one stays', async (_name, breaks, how) => {
    const { has, door, run } = venueWith();
    const plan = await planned(door);
    const close = run.getMockImplementation()!;
    run.mockImplementation(async (...sent) => {
      const answer = await close(...sent);
      breaks(has);
      return answer;
    });
    const now = await go(door, plan);
    expect(has.sent).toEqual(['close 0.012']);
    expect(wayOn(now)).toEqual({ step: 'stop', how });
    expect(has.stops).toHaveLength(1);
  });

  // Catches: Finish sending a second close under a new key after a lost answer, which closes twice; both keys have the same type.
  it('Finish after a lost close sends the same order with the same signature, then sets the stop', async () => {
    const { has, door, run } = venueWith();
    const plan = await planned(door);
    has.close = 'silent';
    const lost = await go(door, plan);
    has.close = 'fills';
    const now = await go(door, plan, lost);
    expect(has.sent).toEqual(['close 0.012', 'close 0.012', `stop 0.013 at ${ENTRY}`, 'cancel old']);
    expect(run.mock.calls[1]![0]).toEqual(run.mock.calls[0]![0]);
    expect(run.mock.calls[1]![1]).toEqual({ resendLostWithSameSignature: true });
    expect(wayOn(now)).toBeNull();
  });
});

describe('what the review of several steps refuses', () => {
  // Catches: a review that opens on steps the venue would turn into a loss, a flip or an unprotected position; the parser and the types let all of them through.
  it.each<[string, Parameters<typeof venueWith>[0], StepsAsk['steps'], string]>([
    ['a stop at an entry the price has passed', { mark: '39000' }, HALF_THEN_ENTRY.steps, 'Stop passed below'],
    [
      'two stops that would each cover what is left',
      { stops: [stopAt(OLD, '38000', '0.025'), stopAt('0xaa03', '37000', '0.02')] },
      HALF_THEN_ENTRY.steps,
      'Several whole',
    ],
    [
      'a second target over a whole one',
      { stops: [stopAt('0xaa04', '45000', '0.025', 'take_profit')] },
      [{ do: 'target', at: '46000' }],
      'Target already',
    ],
    [
      'a stop after closing all of it',
      {},
      [
        { do: 'close', percent: 100 },
        { do: 'stop', at: 'entry' },
      ],
      'Nothing to protect',
    ],
    ['a flip among other steps', {}, [{ do: 'flip' }, { do: 'stop', at: 'entry' }], 'Flip alone'],
  ])('refuses %s and sends nothing', async (_name, world, steps, why) => {
    const { has, door } = venueWith(world);
    expect(await readSteps(door, { symbol: 'BTC-PERP', steps })).toEqual({ ok: false, why });
    expect(has.sent).toEqual([]);
  });

  // Catches: a confirm sent on the size the review was opened with after the position changed under it.
  it('a position that changed since the review was read is read again before anything is signed', async () => {
    const { has, door } = venueWith();
    const plan = await planned(door);
    expect(await checkSteps(door, plan)).toBe('same');
    has.size = '0.02';
    expect(await checkSteps(door, plan)).toBe('changed');
  });
});
